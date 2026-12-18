#!/usr/bin/env node
/**
 * OpenAI-compatible VoiceStudio bridge for CIT Voice Studio (VieNeu-TTS) <-> spoken.quest.
 * Zero external dependencies (Node.js 20+).
 *
 * Exposes the two endpoints spoken.quest's VoiceStudio provider calls:
 *   GET  /v1/audio/voices  -> returns <slot>@viVN profiles mapped from scripts/voice-map.json
 *   POST /v1/audio/speech  -> forwards to CIT Voice Studio /api/tts/generate and returns audio/mpeg
 * Plus:
 *   GET  /health           -> checks bridge + local CIT Voice Studio status
 *
 * Environment variables:
 *   BRIDGE_HOST     (default: 127.0.0.1)
 *   BRIDGE_PORT     (default: 8010)
 *   BRIDGE_API_KEY  (recommended when exposed via Cloudflare Tunnel; verified via Bearer / X-API-Key)
 *   CIT_URL         (default: http://127.0.0.1:8001)
 *   CIT_API_KEY     (optional; only needed if CIT Voice Studio runs on another LAN host)
 *   VOICE_MAP_PATH  (default: ./scripts/voice-map.json)
 */

import "./load-env.mjs";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const BRIDGE_HOST = process.env.BRIDGE_HOST || "127.0.0.1";
const BRIDGE_PORT = Number(process.env.BRIDGE_PORT || 8010);
const BRIDGE_API_KEY = (process.env.BRIDGE_API_KEY || "").trim();
const CIT_URL = (process.env.CIT_URL || "http://127.0.0.1:8001").replace(/\/+$/, "");
const CIT_API_KEY = (process.env.CIT_API_KEY || "").trim();
const VOICE_MAP_PATH = path.resolve(process.env.VOICE_MAP_PATH || path.join(__dirname, "voice-map.json"));

const CIT_LIST_TIMEOUT_MS = 8_000;
const CIT_SPEECH_TIMEOUT_MS = 170_000;
const MAX_REQUEST_BYTES = 1 * 1024 * 1024;

// ---------------------------------------------------------------------------
// Hot-reloading voice-map.json
// ---------------------------------------------------------------------------

let cachedMap = null;
let cachedMtimeMs = 0;

function loadVoiceMap() {
  const stat = fs.statSync(VOICE_MAP_PATH);
  if (!cachedMap || stat.mtimeMs !== cachedMtimeMs) {
    cachedMap = JSON.parse(fs.readFileSync(VOICE_MAP_PATH, "utf8"));
    cachedMtimeMs = stat.mtimeMs;
  }
  return cachedMap;
}

// ---------------------------------------------------------------------------
// Auth & HTTP helpers
// ---------------------------------------------------------------------------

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

function citHeaders(json = false) {
  return {
    ...(CIT_API_KEY ? { "X-API-Key": CIT_API_KEY } : {}),
    ...(json ? { "Content-Type": "application/json" } : {}),
  };
}

// ---------------------------------------------------------------------------
// Text preparation for VieNeu-TTS v3 Turbo
// ---------------------------------------------------------------------------

const SUPPORTED_CIT_TAG = /^\[(cười|thở dài|hắng giọng|(?:nghỉ|pause)\s+\d+(?:\.\d+)?s?)\]$/i;

const TAG_ALIASES = [
  [/^\[(laugh|laughs|laughing|chuckle|chuckles|giggle|giggles|cười khúc khích|cười nhẹ|cười lớn)\]$/i, "[cười]"],
  [/^\[(sigh|sighs|sighing|thở dài nhẹ)\]$/i, "[thở dài]"],
  [/^\[(clears?\s+throat|ahem|cough|coughs|ho|ho khan|khịt mũi)\]$/i, "[hắng giọng]"],
];

export function prepareTextForCit(input, { stripUnsupportedTags = true } = {}) {
  let text = String(input || "").replace(/\r\n/g, "\n").trim();
  if (!text) return "";

  text = text.replace(/\[[^\[\]]+\]/g, (tag) => {
    if (SUPPORTED_CIT_TAG.test(tag)) return tag;
    for (const [re, mapped] of TAG_ALIASES) {
      if (re.test(tag)) return mapped;
    }
    return stripUnsupportedTags ? "" : tag;
  });

  // Clean up extra spaces left behind when stripping tags
  text = text.replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  return text;
}

// ---------------------------------------------------------------------------
// WAV -> MP3 fallback conversion via local ffmpeg
// ---------------------------------------------------------------------------

function convertWavToMp3(wavBuffer) {
  return new Promise((resolve, reject) => {
    const ff = spawn(
      "ffmpeg",
      ["-hide_banner", "-loglevel", "error", "-f", "wav", "-i", "pipe:0", "-f", "mp3", "-b:a", "128k", "pipe:1"],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    const out = [];
    const err = [];
    ff.stdout.on("data", (d) => out.push(d));
    ff.stderr.on("data", (d) => err.push(d));
    ff.on("error", (e) => {
      if (e.code === "ENOENT") {
        reject(
          new Error(
            "CIT Voice Studio returned WAV instead of MP3 and ffmpeg is not installed. Install ffmpeg (macOS: brew install ffmpeg) so the bridge can convert WAV to MP3.",
          ),
        );
      } else {
        reject(e);
      }
    });
    ff.on("close", (code) => {
      if (code === 0) resolve(Buffer.concat(out));
      else reject(new Error(`ffmpeg exited with code ${code}: ${Buffer.concat(err).toString("utf8").trim()}`));
    });
    ff.stdin.end(wavBuffer);
  });
}

// ---------------------------------------------------------------------------
// Serial FIFO queue (CIT Voice Studio processes one request at a time)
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
// CIT Voice Studio client calls
// ---------------------------------------------------------------------------

async function fetchCitVoices() {
  const res = await fetch(`${CIT_URL}/voices`, {
    headers: citHeaders(),
    signal: AbortSignal.timeout(CIT_LIST_TIMEOUT_MS),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    throw new Error(`CIT /voices returned HTTP ${res.status}: ${txt.slice(0, 200)}`);
  }
  const data = await res.json();
  if (!Array.isArray(data)) throw new Error("CIT /voices did not return an array");
  return data;
}

function buildVoiceLookup(citVoices) {
  const exact = new Set();
  const byLower = new Map();
  for (const v of citVoices) {
    const id = v.id || v.name;
    if (!id) continue;
    exact.add(id);
    if (!byLower.has(id.toLowerCase())) byLower.set(id.toLowerCase(), id);
    if (v.name && !byLower.has(v.name.toLowerCase())) byLower.set(v.name.toLowerCase(), id);
  }
  return { exact, byLower };
}

function matchCitVoice(target, lookup) {
  if (!target || lookup.exact.size === 0) return target;
  if (lookup.exact.has(target)) return target;
  const ci = lookup.byLower.get(target.toLowerCase());
  return ci || null;
}

function buildVoiceList(voiceMap, citVoices) {
  const locale = voiceMap.locale || "viVN";
  const suffix = locale === "enUS" ? "" : `@${locale}`;
  const lookup = buildVoiceLookup(citVoices);
  const byName = new Map();

  // 1. Add all mapped Spoken slots from voice-map.json
  for (const [slot, cfg] of Object.entries(voiceMap.slots || {})) {
    const profileName = `${slot}${suffix}`;
    const targetVoice = cfg?.voice_id || voiceMap.defaults?.voice_id;
    if (lookup.exact.size > 0 && targetVoice && !matchCitVoice(targetVoice, lookup)) {
      console.warn(
        `[bridge] Warning: slot "${slot}" maps to "${targetVoice}", which is not in CIT /voices (will fall back to "${voiceMap.defaults?.voice_id || "default"}")`,
      );
    }
    byName.set(profileName, {
      id: profileName,
      voice_id: profileName,
      name: profileName,
    });
  }

  // 2. Also pass through any custom cloned voice already named <slot>@viVN in CIT Voice Studio
  for (const v of citVoices) {
    const rawName = v.name || v.id;
    if (!rawName) continue;
    if (suffix && rawName.endsWith(suffix)) {
      byName.set(rawName, { id: rawName, voice_id: rawName, name: rawName });
    }
  }

  return [...byName.values()];
}

function resolveSlotConfig(requestedVoice, voiceMap, citLookup) {
  const defaults = voiceMap.defaults || {};
  const raw = String(requestedVoice || "").trim();

  // Direct match if the user cloned a voice in CIT literally named e.g. "orc-male-guard@viVN"
  const directMatch = raw ? matchCitVoice(raw, citLookup) : null;
  if (directMatch && citLookup.exact.size > 0) {
    return {
      voice_id: directMatch,
      speed: defaults.speed ?? 1.0,
      temperature: defaults.temperature ?? 0.8,
      use_pronunciation_dict: defaults.use_pronunciation_dict ?? true,
      strip_unsupported_tags: defaults.strip_unsupported_tags ?? true,
    };
  }

  const slot = raw.includes("@") ? raw.slice(0, raw.lastIndexOf("@")) : raw;
  const slotCfg = (voiceMap.slots && voiceMap.slots[slot]) || {};
  let voiceId = slotCfg.voice_id || defaults.voice_id || "";

  if (citLookup.exact.size > 0 && voiceId) {
    const matched = matchCitVoice(voiceId, citLookup);
    if (matched) {
      voiceId = matched;
    } else {
      const fallback = matchCitVoice(defaults.voice_id, citLookup) || defaults.voice_id || [...citLookup.exact][0];
      console.warn(`[bridge] Voice "${voiceId}" missing for slot "${slot}", falling back to "${fallback}"`);
      voiceId = fallback;
    }
  }

  return {
    voice_id: voiceId,
    speed: slotCfg.speed ?? defaults.speed ?? 1.0,
    temperature: slotCfg.temperature ?? defaults.temperature ?? 0.8,
    use_pronunciation_dict: slotCfg.use_pronunciation_dict ?? defaults.use_pronunciation_dict ?? true,
    strip_unsupported_tags: slotCfg.strip_unsupported_tags ?? defaults.strip_unsupported_tags ?? true,
  };
}

async function synthesizeWithCit({ voice, input }) {
  const voiceMap = loadVoiceMap();
  let citLookup = { exact: new Set(), byLower: new Map() };
  try {
    const list = await fetchCitVoices();
    citLookup = buildVoiceLookup(list);
  } catch {
    // Proceed with configured voice_id if /voices momentarily failed
  }

  const cfg = resolveSlotConfig(voice, voiceMap, citLookup);
  const cleanedText = prepareTextForCit(input, {
    stripUnsupportedTags: cfg.strip_unsupported_tags,
  });

  if (!cleanedText) {
    throw Object.assign(new Error("Input text is empty after tag cleanup"), { status: 400 });
  }

  const payload = {
    text: cleanedText,
    voice_id: cfg.voice_id,
    speed: cfg.speed,
    temperature: cfg.temperature,
    format: "mp3",
    use_pronunciation_dict: cfg.use_pronunciation_dict,
  };

  const startedAt = Date.now();
  const res = await fetch(`${CIT_URL}/api/tts/generate`, {
    method: "POST",
    headers: citHeaders(true),
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(CIT_SPEECH_TIMEOUT_MS),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw Object.assign(new Error(`CIT /api/tts/generate failed (HTTP ${res.status}): ${errText.slice(0, 300)}`), {
      status: res.status >= 400 && res.status < 500 ? res.status : 502,
    });
  }

  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  let audio = Buffer.from(await res.arrayBuffer());
  let converted = false;

  if (contentType.includes("wav") || (!contentType.includes("mpeg") && !contentType.includes("mp3") && audio.subarray(0, 4).toString("ascii") === "RIFF")) {
    audio = await convertWavToMp3(audio);
    converted = true;
  }

  const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(2);
  console.log(
    `[speech] ${voice} -> "${cfg.voice_id}" (speed=${cfg.speed}) | ${cleanedText.length} chars | ${elapsedSec}s | ${(audio.length / 1024).toFixed(1)} KiB${converted ? " (wav->mp3)" : ""}`,
  );
  return audio;
}

// ---------------------------------------------------------------------------
// HTTP Server
// ---------------------------------------------------------------------------

export function createBridgeServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = url.pathname.replace(/\/+$/, "") || "/";

    try {
      // Health check (no auth required)
      if (req.method === "GET" && pathname === "/health") {
        const voiceMap = loadVoiceMap();
        let citHealth = null;
        let citError = null;
        try {
          const r = await fetch(`${CIT_URL}/health`, {
            headers: citHeaders(),
            signal: AbortSignal.timeout(5_000),
          });
          citHealth = await r.json();
        } catch (err) {
          citError = err.message;
        }
        return sendJson(res, citError ? 503 : 200, {
          ok: !citError,
          bridge: "cit-voicestudio-bridge",
          locale: voiceMap.locale || "viVN",
          mappedSlots: Object.keys(voiceMap.slots || {}).length,
          queueDepth,
          citUrl: CIT_URL,
          cit: citHealth,
          ...(citError ? { citError } : {}),
        });
      }

      if (!isAuthorized(req)) {
        return sendJson(res, 401, { error: "Unauthorized: invalid or missing API key" });
      }

      // Spoken VoiceStudio: GET /v1/audio/voices
      if (req.method === "GET" && pathname === "/v1/audio/voices") {
        const voiceMap = loadVoiceMap();
        const citVoices = await fetchCitVoices();
        const voices = buildVoiceList(voiceMap, citVoices);
        return sendJson(res, 200, { voices });
      }

      // Spoken VoiceStudio: POST /v1/audio/speech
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
        if (!input || typeof input !== "string") {
          return sendJson(res, 400, { error: 'Missing required string field "input"' });
        }
        if (!voice || typeof voice !== "string") {
          return sendJson(res, 400, { error: 'Missing required string field "voice"' });
        }

        const mp3 = await enqueue(() => synthesizeWithCit({ voice, input }));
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

// Start server when run directly as CLI
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const voiceMap = loadVoiceMap();
  const server = createBridgeServer();
  server.listen(BRIDGE_PORT, BRIDGE_HOST, () => {
    console.log(`CIT Voice Studio <-> spoken.quest bridge listening on http://${BRIDGE_HOST}:${BRIDGE_PORT}`);
    console.log(`  CIT Voice Studio upstream : ${CIT_URL}`);
    console.log(`  Voice map                 : ${VOICE_MAP_PATH} (${Object.keys(voiceMap.slots || {}).length} slots, locale=${voiceMap.locale || "viVN"})`);
    console.log(`  Bridge API key protection : ${BRIDGE_API_KEY ? "ENABLED" : "DISABLED (set BRIDGE_API_KEY before exposing via tunnel!)"}`);
  });
}
