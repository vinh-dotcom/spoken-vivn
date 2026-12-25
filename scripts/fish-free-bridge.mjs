#!/usr/bin/env node
/**
 * OpenAI-compatible VoiceStudio bridge for Fish Audio Free TTS (`s3-pro-free` / `s2.1-pro-free`) <-> spoken.quest.
 * Zero external dependencies (Node.js 20+). Auto-loads `.env` via `./load-env.mjs`.
 *
 * Why this exists:
 *   Spoken's built-in fish.audio tab requires calling Fish Audio's paid `/v1/asr` endpoint to save
 *   reference clips (HTTP 402 when API credit = $0). This bridge skips `/v1/asr` completely by
 *   sending your local 10-30s audio clip + known transcript (via native MessagePack) + Spoken's
 *   `instructions` (Direction) directly to `POST https://api.fish.audio/v1/tts` using the free
 *   model header (`s3-pro-free` or `s2.1-pro-free`).
 *
 * Exposes the same VoiceStudio endpoints as cit-voicestudio-bridge.mjs:
 *   GET  /v1/audio/voices  -> returns <slot>@viVN profiles from scripts/fish-voice-map.json
 *   POST /v1/audio/speech  -> forwards to https://api.fish.audio/v1/tts and returns audio/mpeg
 *   GET  /health           -> checks bridge config, model, and which local reference clips exist
 *
 * Quick local test (no tunnel needed):
 *   node scripts/fish-free-bridge.mjs --test bloodelf-male "Xin chào nhà thám hiểm! Hôm nay trời đẹp thật đấy."
 *
 * Environment variables (can be set in `.env`):
 *   FISH_API_KEY       (required) Fish Audio API key with TTS scope
 *   FISH_MODEL         (default: s3-pro-free; allowed free models: s3-pro-free, s2.1-pro-free)
 *   FISH_ALLOW_PAID    (default: false; set "true" only if you intentionally want to allow paid models like s3-pro)
 *   BRIDGE_API_KEY     (recommended when exposed via Cloudflare Tunnel; verified via Bearer / X-API-Key)
 *   BRIDGE_HOST        (default: 127.0.0.1)
 *   BRIDGE_PORT        (default: 8010)
 *   FISH_VOICE_MAP     (default: ./scripts/fish-voice-map.json)
 *   FISH_API_BASE      (default: https://api.fish.audio)
 */

import "./load-env.mjs";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

const BRIDGE_HOST = process.env.BRIDGE_HOST || "127.0.0.1";
const BRIDGE_PORT = Number(process.env.BRIDGE_PORT || 8010);
const BRIDGE_API_KEY = (process.env.BRIDGE_API_KEY || "").trim();
const FISH_API_KEY = (process.env.FISH_API_KEY || "").trim();
const FISH_API_BASE = (process.env.FISH_API_BASE || "https://api.fish.audio").replace(/\/+$/, "");
const FISH_ALLOW_PAID = String(process.env.FISH_ALLOW_PAID || "").toLowerCase() === "true";
const DEFAULT_FISH_MODEL = (process.env.FISH_MODEL || "s3-pro-free").trim();
const FISH_VOICE_MAP_PATH = path.resolve(
  process.env.FISH_VOICE_MAP || path.join(__dirname, "fish-voice-map.json"),
);
const RACE_TAGS_PATH = path.join(__dirname, "race-tags-vivn.json");

// Guard against typos: Fish Audio silently bills unknown model headers as paid `s3-pro`!
const FREE_MODELS = new Set(["s3-pro-free", "s2.1-pro-free"]);
const PAID_MODELS = new Set(["s3-pro", "s2.1-pro", "s2-pro", "drama-3"]);
const ALL_KNOWN_MODELS = new Set([...FREE_MODELS, ...PAID_MODELS]);

const FISH_TIMEOUT_MS = 120_000;
const MAX_REQUEST_BYTES = 1 * 1024 * 1024;
const RETRYABLE_STATUS = new Set([429, 502, 503, 504]);
const RETRY_DELAYS_MS = [2_000, 5_000, 10_000];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------------------
// Zero-dependency MessagePack encoder (required by Fish Audio for inline audio bytes)
// ---------------------------------------------------------------------------

export function encodeMsgpack(value) {
  const chunks = [];

  function writeUInt8(n) {
    chunks.push(Buffer.from([n & 0xff]));
  }
  function writeUInt16(n) {
    const b = Buffer.allocUnsafe(2);
    b.writeUInt16BE(n, 0);
    chunks.push(b);
  }
  function writeUInt32(n) {
    const b = Buffer.allocUnsafe(4);
    b.writeUInt32BE(n, 0);
    chunks.push(b);
  }

  function encode(v) {
    if (v === null || v === undefined) {
      writeUInt8(0xc0);
      return;
    }
    if (typeof v === "boolean") {
      writeUInt8(v ? 0xc3 : 0xc2);
      return;
    }
    if (typeof v === "number") {
      if (Number.isInteger(v) && v >= -0x80000000 && v <= 0xffffffff) {
        if (v >= 0 && v <= 0x7f) {
          writeUInt8(v);
        } else if (v >= -32 && v < 0) {
          writeUInt8(v & 0xff);
        } else if (v >= 0 && v <= 0xff) {
          writeUInt8(0xcc);
          writeUInt8(v);
        } else if (v >= 0 && v <= 0xffff) {
          writeUInt8(0xcd);
          writeUInt16(v);
        } else if (v >= 0 && v <= 0xffffffff) {
          writeUInt8(0xce);
          writeUInt32(v);
        } else if (v >= -128 && v < 0) {
          const b = Buffer.allocUnsafe(2);
          b[0] = 0xd0;
          b.writeInt8(v, 1);
          chunks.push(b);
        } else if (v >= -32768 && v < 0) {
          const b = Buffer.allocUnsafe(3);
          b[0] = 0xd1;
          b.writeInt16BE(v, 1);
          chunks.push(b);
        } else {
          const b = Buffer.allocUnsafe(5);
          b[0] = 0xd2;
          b.writeInt32BE(v, 1);
          chunks.push(b);
        }
      } else {
        const b = Buffer.allocUnsafe(9);
        b[0] = 0xcb; // float64
        b.writeDoubleBE(v, 1);
        chunks.push(b);
      }
      return;
    }
    if (typeof v === "string") {
      const buf = Buffer.from(v, "utf8");
      const len = buf.length;
      if (len <= 31) {
        writeUInt8(0xa0 | len);
      } else if (len <= 0xff) {
        writeUInt8(0xd9);
        writeUInt8(len);
      } else if (len <= 0xffff) {
        writeUInt8(0xda);
        writeUInt16(len);
      } else {
        writeUInt8(0xdb);
        writeUInt32(len);
      }
      chunks.push(buf);
      return;
    }
    if (Buffer.isBuffer(v) || v instanceof Uint8Array) {
      const buf = Buffer.isBuffer(v) ? v : Buffer.from(v.buffer, v.byteOffset, v.byteLength);
      const len = buf.length;
      if (len <= 0xff) {
        writeUInt8(0xc4);
        writeUInt8(len);
      } else if (len <= 0xffff) {
        writeUInt8(0xc5);
        writeUInt16(len);
      } else {
        writeUInt8(0xc6);
        writeUInt32(len);
      }
      chunks.push(buf);
      return;
    }
    if (Array.isArray(v)) {
      const len = v.length;
      if (len <= 15) {
        writeUInt8(0x90 | len);
      } else if (len <= 0xffff) {
        writeUInt8(0xdc);
        writeUInt16(len);
      } else {
        writeUInt8(0xdd);
        writeUInt32(len);
      }
      for (const item of v) encode(item);
      return;
    }
    if (typeof v === "object") {
      const entries = Object.entries(v).filter(([, val]) => val !== undefined);
      const len = entries.length;
      if (len <= 15) {
        writeUInt8(0x80 | len);
      } else if (len <= 0xffff) {
        writeUInt8(0xde);
        writeUInt16(len);
      } else {
        writeUInt8(0xdf);
        writeUInt32(len);
      }
      for (const [k, val] of entries) {
        encode(k);
        encode(val);
      }
      return;
    }
    throw new Error(`Unsupported MessagePack value type: ${typeof v}`);
  }

  encode(value);
  return Buffer.concat(chunks);
}

// ---------------------------------------------------------------------------
// Hot-reloading fish-voice-map.json, race-tags-vivn.json, and audio clip cache
// ---------------------------------------------------------------------------

let cachedMap = null;
let cachedMapMtime = 0;

function loadFishMap() {
  const stat = fs.statSync(FISH_VOICE_MAP_PATH);
  if (!cachedMap || stat.mtimeMs !== cachedMapMtime) {
    cachedMap = JSON.parse(fs.readFileSync(FISH_VOICE_MAP_PATH, "utf8"));
    cachedMapMtime = stat.mtimeMs;
  }
  return cachedMap;
}

let cachedRaceTags = {};
let cachedRaceTagsMtime = 0;

function loadLocalDirections() {
  if (!fs.existsSync(RACE_TAGS_PATH)) return {};
  const stat = fs.statSync(RACE_TAGS_PATH);
  if (stat.mtimeMs !== cachedRaceTagsMtime) {
    try {
      const parsed = JSON.parse(fs.readFileSync(RACE_TAGS_PATH, "utf8"));
      cachedRaceTags = parsed?.raceTags || {};
      cachedRaceTagsMtime = stat.mtimeMs;
    } catch {
      cachedRaceTags = {};
    }
  }
  return cachedRaceTags;
}

const audioCache = new Map(); // absPath -> { mtimeMs, buf }

function resolveAudioPath(relOrAbs) {
  if (!relOrAbs || typeof relOrAbs !== "string") return null;
  const trimmed = relOrAbs.trim();
  if (!trimmed) return null;
  return path.isAbsolute(trimmed) ? trimmed : path.resolve(REPO_ROOT, trimmed);
}

function readAudioCached(absPath) {
  const stat = fs.statSync(absPath);
  const hit = audioCache.get(absPath);
  if (hit && hit.mtimeMs === stat.mtimeMs) return hit.buf;
  const buf = fs.readFileSync(absPath);
  audioCache.set(absPath, { mtimeMs: stat.mtimeMs, buf });
  return buf;
}

// ---------------------------------------------------------------------------
// Model validation & auth helpers
// ---------------------------------------------------------------------------

function resolveFishModel(requestedModel, fishMap) {
  const candidate = String(requestedModel || "").trim();
  // Spoken's Profile Model field may be e.g. "s3-pro-free", "s2.1-pro-free", or a generic string like "omnivoice"
  let chosen = ALL_KNOWN_MODELS.has(candidate)
    ? candidate
    : (fishMap?.defaults?.model || DEFAULT_FISH_MODEL || "s3-pro-free").trim();

  if (!ALL_KNOWN_MODELS.has(chosen)) {
    throw Object.assign(
      new Error(`Invalid Fish Audio model "${chosen}". Allowed free models: ${[...FREE_MODELS].join(", ")}`),
      { status: 400 },
    );
  }
  if (!FREE_MODELS.has(chosen) && !FISH_ALLOW_PAID) {
    throw Object.assign(
      new Error(
        `Refusing paid Fish Audio model "${chosen}" because FISH_ALLOW_PAID is not "true". Use "s3-pro-free" or "s2.1-pro-free" for $0 testing.`,
      ),
      { status: 400 },
    );
  }
  return chosen;
}

function safeEqual(a, b) {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function isAuthorized(req) {
  if (!BRIDGE_API_KEY) return true;
  const auth = req.headers.authorization || "";
  if (auth.startsWith("Bearer ") && safeEqual(auth.slice(7).trim(), BRIDGE_API_KEY)) {
    return true;
  }
  const xKey = req.headers["x-api-key"];
  if (typeof xKey === "string" && safeEqual(xKey.trim(), BRIDGE_API_KEY)) {
    return true;
  }
  return false;
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_REQUEST_BYTES) {
        reject(Object.assign(new Error("Request body too large"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

// ---------------------------------------------------------------------------
// Serial FIFO queue (keeps free-tier concurrency safe and avoids 429 bursts)
// ---------------------------------------------------------------------------

let queueTail = Promise.resolve();
let queueDepth = 0;

function enqueue(task) {
  queueDepth++;
  const run = queueTail.then(task, task);
  queueTail = run.finally(() => {
    queueDepth--;
  });
  return run;
}

// ---------------------------------------------------------------------------
// Profile resolution & text preparation for Fish Audio S3 / S2.1
// ---------------------------------------------------------------------------

function inspectProfiles(fishMap) {
  const ready = [];
  const missing = [];
  for (const [name, p] of Object.entries(fishMap.profiles || {})) {
    if (p?.reference_id && String(p.reference_id).trim()) {
      ready.push({ profile: name, mode: "reference_id", reference_id: String(p.reference_id).trim() });
      continue;
    }
    const abs = resolveAudioPath(p?.audio);
    if (abs && fs.existsSync(abs) && String(p?.transcript || "").trim()) {
      ready.push({ profile: name, mode: "local_clip", audio: path.relative(REPO_ROOT, abs) });
    } else {
      missing.push({
        profile: name,
        expectedAudio: p?.audio || "(unset)",
        hasAudioFile: Boolean(abs && fs.existsSync(abs)),
        hasTranscript: Boolean(String(p?.transcript || "").trim()),
      });
    }
  }
  return { ready, missing };
}

function resolveSlotProfile(requestedVoice, fishMap) {
  const defaults = fishMap.defaults || {};
  const raw = String(requestedVoice || "").trim();
  const slot = raw.includes("@") ? raw.slice(0, raw.lastIndexOf("@")) : raw;

  const slotCfg = (fishMap.slots && fishMap.slots[slot]) || {};
  const profileKey = slotCfg.profile || defaults.profile || "";
  const profiles = fishMap.profiles || {};
  let profile = profiles[profileKey] || null;
  let resolvedProfileKey = profileKey;

  // Check if profile is usable (either reference_id or local audio + transcript exists)
  const isUsable = (p) => {
    if (!p) return false;
    if (p.reference_id && String(p.reference_id).trim()) return true;
    const abs = resolveAudioPath(p.audio);
    return Boolean(abs && fs.existsSync(abs) && String(p.transcript || "").trim());
  };

  if (!isUsable(profile)) {
    // Fallback to default profile if usable, else report clearly which clip is missing
    const fallbackKey = defaults.profile;
    const fallbackProfile = fallbackKey ? profiles[fallbackKey] : null;
    if (defaults.fallback_to_default && isUsable(fallbackProfile)) {
      console.warn(
        `[fish-bridge] Clip missing for slot "${slot}" (profile "${profileKey}"), falling back to "${fallbackKey}"`,
      );
      profile = fallbackProfile;
      resolvedProfileKey = fallbackKey;
    } else {
      const expected = profile?.audio || `fish-refs/${profileKey || slot}.mp3`;
      throw Object.assign(
        new Error(
          `Missing reference clip for slot "${slot}" (profile "${profileKey}"). Put a 10-30s clip at "${expected}" (or set "reference_id" in scripts/fish-voice-map.json).`,
        ),
        { status: 400 },
      );
    }
  }

  return {
    slot,
    profileKey: resolvedProfileKey,
    profile,
    speed: slotCfg.speed ?? profile.speed ?? defaults.speed ?? 1.0,
    temperature: slotCfg.temperature ?? profile.temperature ?? defaults.temperature ?? 0.7,
    top_p: slotCfg.top_p ?? profile.top_p ?? defaults.top_p ?? 0.7,
    direction: slotCfg.direction || "",
  };
}

function prepareFishText(input, instructions, fallbackDirection) {
  let text = String(input || "").replace(/\r\n/g, "\n").trim();
  if (!text) return "";

  // Fix Fish Audio trailing colon hallucination (same rule as Spoken's fish-tts.ts)
  text = text.replace(/[:：]$/, (c) => (c === ":" ? "." : "。"));

  // Prepend Spoken's Direction (`instructions`) in [brackets] if not already tagged at start
  const dir = String(instructions || fallbackDirection || "")
    .replace(/^\[+|\]+$/g, "")
    .trim();
  if (dir && !text.startsWith("[")) {
    text = `[${dir}] ${text}`;
  }
  return text;
}

// ---------------------------------------------------------------------------
// Fish Audio /v1/tts call (MessagePack for inline reference clips)
// ---------------------------------------------------------------------------

export async function synthesizeWithFish({ voice, input, model, instructions }) {
  if (!FISH_API_KEY) {
    throw Object.assign(new Error("Missing FISH_API_KEY in .env or environment"), { status: 500 });
  }
  const fishMap = loadFishMap();
  const chosenModel = resolveFishModel(model, fishMap);
  const resolved = resolveSlotProfile(voice, fishMap);

  const localDirs = loadLocalDirections();
  const fallbackDir = resolved.direction || localDirs[resolved.slot] || "";
  const text = prepareFishText(input, instructions, fallbackDir);
  if (!text) {
    throw Object.assign(new Error("Input text is empty"), { status: 400 });
  }

  const payload = {
    text,
    temperature: resolved.temperature,
    top_p: resolved.top_p,
    // Free Fish Audio models (s3-pro-free / s2.1-pro-free) reject custom prosody.speed with HTTP 400
    ...(!FREE_MODELS.has(chosenModel) && resolved.speed !== 1.0 ? { prosody: { speed: resolved.speed } } : {}),
    format: "mp3",
    sample_rate: 44100,
    mp3_bitrate: 128,
    latency: "normal",
    normalize: true,
    language: fishMap.defaults?.language || "vi",
  };

  let refMode = "inline";
  if (resolved.profile.reference_id && String(resolved.profile.reference_id).trim()) {
    payload.reference_id = String(resolved.profile.reference_id).trim();
    refMode = `id:${payload.reference_id.slice(0, 8)}`;
  } else {
    const absAudio = resolveAudioPath(resolved.profile.audio);
    const audioBuf = readAudioCached(absAudio);
    const transcript = String(resolved.profile.transcript || "").trim();
    payload.references = [{ audio: audioBuf, text: transcript }];
    refMode = `clip:${path.basename(absAudio)}(${(audioBuf.length / 1024).toFixed(0)}KiB)`;
  }

  const encoded = encodeMsgpack(payload);
  const startedAt = Date.now();
  let lastErr;

  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      const res = await fetch(`${FISH_API_BASE}/v1/tts`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${FISH_API_KEY}`,
          "Content-Type": "application/msgpack",
          model: chosenModel,
        },
        body: encoded,
        signal: AbortSignal.timeout(FISH_TIMEOUT_MS),
      });

      if (res.ok) {
        const contentType = (res.headers.get("content-type") || "").toLowerCase();
        const audio = Buffer.from(await res.arrayBuffer());
        if (!contentType.startsWith("audio/") && audio.subarray(0, 3).toString("ascii") !== "ID3" && audio[0] !== 0xff) {
          throw Object.assign(
            new Error(`Fish Audio answered 200 with non-audio (${contentType}): ${audio.toString("utf8").slice(0, 200)}`),
            { status: 502 },
          );
        }
        const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(2);
        console.log(
          `[fish] ${voice} -> profile="${resolved.profileKey}" (${refMode}) | model=${chosenModel} | ${text.length} chars | ${elapsedSec}s | ${(audio.length / 1024).toFixed(1)} KiB`,
        );
        return audio;
      }

      const errText = await res.text().catch(() => "");
      lastErr = Object.assign(
        new Error(`Fish Audio /v1/tts failed (HTTP ${res.status}, model=${chosenModel}): ${errText.slice(0, 300)}`),
        { status: res.status >= 400 && res.status < 500 ? res.status : 502 },
      );

      if (RETRYABLE_STATUS.has(res.status) && attempt < RETRY_DELAYS_MS.length) {
        const waitMs = RETRY_DELAYS_MS[attempt];
        console.warn(`  [retry ${attempt + 1}/${RETRY_DELAYS_MS.length}] HTTP ${res.status} — waiting ${waitMs / 1000}s...`);
        await sleep(waitMs);
        continue;
      }
      throw lastErr;
    } catch (err) {
      if (err === lastErr) throw err;
      lastErr = err;
      if (attempt < RETRY_DELAYS_MS.length) {
        const waitMs = RETRY_DELAYS_MS[attempt];
        console.warn(`  [retry ${attempt + 1}/${RETRY_DELAYS_MS.length}] ${err.message} — waiting ${waitMs / 1000}s...`);
        await sleep(waitMs);
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

// ---------------------------------------------------------------------------
// HTTP Server (same VoiceStudio protocol as cit-voicestudio-bridge.mjs)
// ---------------------------------------------------------------------------

function buildVoiceList(fishMap) {
  const locale = fishMap.locale || "viVN";
  const suffix = locale === "enUS" ? "" : `@${locale}`;
  return Object.keys(fishMap.slots || {}).map((slot) => {
    const profileName = `${slot}${suffix}`;
    return { id: profileName, voice_id: profileName, name: profileName };
  });
}

export function createFishBridgeServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = url.pathname.replace(/\/+$/, "") || "/";

    try {
      if (req.method === "GET" && pathname === "/health") {
        const fishMap = loadFishMap();
        const { ready, missing } = inspectProfiles(fishMap);
        return sendJson(res, FISH_API_KEY ? 200 : 503, {
          ok: Boolean(FISH_API_KEY),
          bridge: "fish-free-bridge",
          locale: fishMap.locale || "viVN",
          defaultModel: fishMap.defaults?.model || DEFAULT_FISH_MODEL,
          allowPaidModels: FISH_ALLOW_PAID,
          hasFishApiKey: Boolean(FISH_API_KEY),
          mappedSlots: Object.keys(fishMap.slots || {}).length,
          readyProfiles: ready.length,
          missingProfiles: missing.length,
          queueDepth,
          ready,
        });
      }

      if (!isAuthorized(req)) {
        return sendJson(res, 401, { error: "Unauthorized: invalid or missing API key" });
      }

      if (req.method === "GET" && pathname === "/v1/audio/voices") {
        const fishMap = loadFishMap();
        return sendJson(res, 200, { voices: buildVoiceList(fishMap) });
      }

      if (req.method === "POST" && pathname === "/v1/audio/speech") {
        const raw = await readBody(req);
        let body;
        try {
          body = JSON.parse(raw);
        } catch {
          return sendJson(res, 400, { error: "Invalid JSON body" });
        }
        const input = body?.input ?? body?.text;
        const voice = body?.voice ?? body?.voice_id ?? body?.profile_id;
        const model = body?.model;
        const instructions = body?.instructions;
        if (!input || typeof input !== "string") {
          return sendJson(res, 400, { error: 'Missing required string field "input"' });
        }
        if (!voice || typeof voice !== "string") {
          return sendJson(res, 400, { error: 'Missing required string field "voice"' });
        }

        const mp3 = await enqueue(() => synthesizeWithFish({ voice, input, model, instructions }));
        res.writeHead(200, {
          "Content-Type": "audio/mpeg",
          "Content-Length": mp3.length,
          "Cache-Control": "no-store",
        });
        return res.end(mp3);
      }

      return sendJson(res, 404, { error: `Not found: ${req.method} ${pathname}` });
    } catch (err) {
      const status = Number.isInteger(err?.status) ? err.status : 502;
      console.error(`[error] ${req.method} ${pathname} -> HTTP ${status}: ${err.message}`);
      return sendJson(res, status, { error: err.message });
    }
  });
}

// ---------------------------------------------------------------------------
// CLI entrypoint (supports `--test <slot> "<text>"` or server mode)
// ---------------------------------------------------------------------------

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);

  if (args[0] === "--test") {
    const slot = args[1] || "bloodelf-male";
    const text =
      args[2] ||
      "Ngươi tới đúng lúc lắm, nhà thám hiểm! Bọn chúng đang áp sát biên giới rồi — hãy chuẩn bị vũ khí ngay đi!";
    const outFile = args[3] || `test-fish-${slot}.mp3`;
    synthesizeWithFish({ voice: `${slot}@viVN`, input: text, model: DEFAULT_FISH_MODEL })
      .then((mp3) => {
        fs.writeFileSync(outFile, mp3);
        console.log(`Saved ${outFile} (${(mp3.length / 1024).toFixed(1)} KiB)`);
      })
      .catch((err) => {
        console.error(`[test failed] ${err.message}`);
        process.exit(1);
      });
  } else {
    const fishMap = loadFishMap();
    const { ready, missing } = inspectProfiles(fishMap);
    const server = createFishBridgeServer();
    server.listen(BRIDGE_PORT, BRIDGE_HOST, () => {
      console.log(`Fish Audio Free <-> spoken.quest VoiceStudio bridge listening on http://${BRIDGE_HOST}:${BRIDGE_PORT}`);
      console.log(`  Fish Audio model          : ${fishMap.defaults?.model || DEFAULT_FISH_MODEL} (allowPaid=${FISH_ALLOW_PAID})`);
      console.log(`  FISH_API_KEY              : ${FISH_API_KEY ? "SET" : "MISSING! Set FISH_API_KEY in .env"}`);
      console.log(`  Bridge API key protection : ${BRIDGE_API_KEY ? "ENABLED" : "DISABLED (set BRIDGE_API_KEY in .env!)"}`);
      console.log(`  Voice map                 : ${FISH_VOICE_MAP_PATH} (${Object.keys(fishMap.slots || {}).length} slots)`);
      console.log(`  Ready reference profiles  : ${ready.length}/${ready.length + missing.length}`);
      if (ready.length > 0) {
        console.log(`    Ready   : ${ready.map((r) => `${r.profile} (${r.mode})`).join(", ")}`);
      }
      if (missing.length > 0) {
        console.log(`    Pending : ${missing.map((m) => m.profile).join(", ")} (drop 10-30s clips into fish-refs/)`);
      }
    });
  }
}
