#!/usr/bin/env node
/**
 * Re-generate previously created Spoken quest audio files for specific CIT voices or Spoken slots.
 * Zero external dependencies (Node.js 20+).
 *
 * Uses Spoken API v1: POST /api/v1/quests/generate
 *
 * Examples:
 *   # Dry-run: count how many already-generated files use these 3 CIT voices
 *   SPOKEN_TOKEN="spk_..." node scripts/regen-by-voice.mjs --voice "Wow Dwarf Nu 2,Wow Orc Nam 2,Wow Elf Nam 2"
 *
 *   # Live queue: re-generate only those already-generated files (state=current & state=stale)
 *   SPOKEN_TOKEN="spk_..." node scripts/regen-by-voice.mjs --voice "Wow Dwarf Nu 2,Wow Orc Nam 2,Wow Elf Nam 2" --yes
 *
 *   # Limit to files generated on or before a specific date (YYYY-MM-DD)
 *   SPOKEN_TOKEN="spk_..." node scripts/regen-by-voice.mjs --voice "Wow Orc Nam 2" --before 2026-12-18 --yes
 *
 *   # Or target explicit Spoken voice slots directly
 *   SPOKEN_TOKEN="spk_..." node scripts/regen-by-voice.mjs --slot "orc-male-standard,nightelf-male-official" --yes
 */

import "./load-env.mjs";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API_BASE = (process.env.SPOKEN_API_BASE || "https://spoken.quest/api/v1").replace(/\/+$/, "");
const VOICE_MAP_PATH = path.resolve(process.env.VOICE_MAP_PATH || path.join(__dirname, "voice-map.json"));

function parseArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const eq = a.indexOf("=");
    if (eq !== -1) {
      flags[a.slice(2, eq)] = a.slice(eq + 1);
    } else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
      flags[a.slice(2)] = argv[++i];
    } else {
      flags[a.slice(2)] = true;
    }
  }
  return flags;
}

function splitCsvArg(val) {
  if (!val || typeof val !== "string") return [];
  return val
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

const RETRYABLE_STATUS = new Set([429, 502, 503, 504, 520, 521, 522, 523, 524]);
const RETRY_DELAYS_MS = [2_000, 4_000, 8_000, 15_000];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function apiPost(endpoint, body, token) {
  let lastErr;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      const res = await fetch(`${API_BASE}${endpoint}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
      const rawText = await res.text();
      let data = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        // Non-JSON response (e.g. Cloudflare HTML 502/504 error page)
      }

      if (res.ok) return data;

      const detail =
        data.error ||
        data.message ||
        rawText.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 180) ||
        res.statusText ||
        "empty response";
      lastErr = new Error(`HTTP ${res.status}: ${detail}`);

      if (RETRYABLE_STATUS.has(res.status) && attempt < RETRY_DELAYS_MS.length) {
        const waitMs = RETRY_DELAYS_MS[attempt];
        console.warn(`  [retry ${attempt + 1}/${RETRY_DELAYS_MS.length}] ${lastErr.message} — waiting ${waitMs / 1000}s...`);
        await sleep(waitMs);
        continue;
      }
      throw lastErr;
    } catch (err) {
      if (err === lastErr) throw err;
      lastErr = err;
      if (attempt < RETRY_DELAYS_MS.length) {
        const waitMs = RETRY_DELAYS_MS[attempt];
        console.warn(`  [retry ${attempt + 1}/${RETRY_DELAYS_MS.length}] Network error (${err.message}) — waiting ${waitMs / 1000}s...`);
        await sleep(waitMs);
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

function resolveTargetSlots(flags) {
  const voiceMap = JSON.parse(fs.readFileSync(VOICE_MAP_PATH, "utf8"));
  const slots = voiceMap.slots || {};
  const explicitSlots = splitCsvArg(flags.slot);
  const voiceNames = splitCsvArg(flags.voice).map((v) => v.toLowerCase());

  if (explicitSlots.length === 0 && voiceNames.length === 0) {
    console.error("Usage: SPOKEN_TOKEN=... node scripts/regen-by-voice.mjs --voice \"Voice 1,Voice 2\" [--before YYYY-MM-DD] [--states current,stale] [--yes]");
    process.exit(1);
  }

  const matched = new Map(); // slot -> citVoiceId
  for (const s of explicitSlots) {
    if (!slots[s]) {
      console.warn(`[warn] Slot "${s}" not found in voice-map.json, including anyway.`);
    }
    matched.set(s, slots[s]?.voice_id || "(direct slot)");
  }

  if (voiceNames.length > 0) {
    const wanted = new Set(voiceNames);
    for (const [slot, cfg] of Object.entries(slots)) {
      const vid = String(cfg?.voice_id || "").trim();
      if (vid && wanted.has(vid.toLowerCase())) {
        matched.set(slot, vid);
      }
    }
  }

  return matched;
}

async function main() {
  const flags = parseArgs(process.argv.slice(2));
  const token = (process.env.SPOKEN_TOKEN || "").trim();
  if (!token) {
    console.error("Missing SPOKEN_TOKEN environment variable.");
    process.exit(1);
  }

  const targetSlots = resolveTargetSlots(flags);
  if (targetSlots.size === 0) {
    console.error("No Spoken slots matched the given --voice / --slot filter in scripts/voice-map.json.");
    process.exit(1);
  }

  const states = splitCsvArg(flags.states || "current,stale");
  const before = typeof flags.before === "string" ? flags.before.trim() : "";
  const apply = Boolean(flags.yes);

  console.log(`Mode: ${apply ? "LIVE QUEUE (--yes)" : "DRY-RUN (add --yes to queue)"}`);
  console.log(`Target slots (${targetSlots.size}): ${[...targetSlots.keys()].join(", ")}`);
  console.log(`Audio states: ${states.join(", ")}${before ? ` | generatedBefore=${before}` : ""}\n`);

  const rows = [];
  let totalFiles = 0;
  let totalChars = 0;
  const queuedBatches = [];

  for (const [slot, citVoice] of targetSlots.entries()) {
    for (const state of states) {
      const params = new URLSearchParams({ state, voice: slot });
      if (before) params.set("before", before);
      const filters = params.toString();

      const preview = await apiPost("/quests/generate", { filters, dryRun: true }, token);
      const files = preview.files || 0;
      const chars = preview.characters || 0;
      if (files === 0) continue;

      totalFiles += files;
      totalChars += chars;

      let batchId = "(dry-run)";
      if (apply) {
        const label = `re-gen ${slot} (${citVoice})`.slice(0, 100);
        const queued = await apiPost("/quests/generate", { filters, label }, token);
        batchId = queued.batchId || "(queued)";
        queuedBatches.push({ slot, state, citVoice, batchId, queued: queued.queued, alreadyQueued: queued.alreadyQueued });
        console.log(
          `  [queued] ${slot} (${state}) -> ${queued.queued ?? files} queued${queued.alreadyQueued ? `, ${queued.alreadyQueued} alreadyQueued` : ""} | batchId=${batchId}`,
        );
      } else {
        console.log(`  [found]  ${slot} (${state}) -> ${files} files (${chars.toLocaleString()} chars)`);
      }

      rows.push({
        slot,
        citVoice,
        state,
        files,
        characters: chars,
        provider: preview.provider,
        batchId,
      });
    }
  }

  if (rows.length === 0) {
    console.log("No existing audio files matched those voice slots. Nothing to regenerate.");
    return;
  }

  console.table(rows);
  console.log(`Total matched audio files: ${totalFiles} (${totalChars.toLocaleString()} characters)`);

  if (!apply) {
    console.log("\nDry-run only — nothing queued. Make sure CIT Voice Studio + bridge + Cloudflare Tunnel are running, then re-run with --yes.");
  } else {
    console.log(`\nQueued ${queuedBatches.length} batch(es) on spoken.quest. Monitor at https://spoken.quest/viVN/queue (or GET /api/v1/generations).`);
  }
}

main().catch((err) => {
  console.error(`[error] ${err.message}`);
  process.exit(1);
});
