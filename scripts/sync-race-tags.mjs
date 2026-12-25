#!/usr/bin/env node
/**
 * Validate, pull, and push Spoken viVN voice Directions via PATCH /api/v1/race-tags.
 * Zero external dependencies (Node.js 20+). Auto-loads .env via ./load-env.mjs.
 *
 * NOTE: PATCH /api/v1/race-tags replaces the whole map on spoken.quest.
 * By default `push` merges remote entries with scripts/race-tags-vivn.json so any
 * custom tags you already set on the site are preserved. Pass `--replace` to overwrite
 * the remote map strictly with the local file.
 *
 * Usage:
 *   node scripts/sync-race-tags.mjs validate
 *   node scripts/sync-race-tags.mjs pull
 *   node scripts/sync-race-tags.mjs push [--replace] [--yes]
 */

import "./load-env.mjs";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API_BASE = (process.env.SPOKEN_API_BASE || "https://spoken.quest/api/v1").replace(/\/+$/, "");
const DEFAULT_TAGS_PATH = path.join(__dirname, "race-tags-vivn.json");

const RETRYABLE_STATUS = new Set([429, 502, 503, 504, 520, 521, 522, 523, 524]);
const RETRY_DELAYS_MS = [2_000, 4_000, 8_000, 15_000];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  const flags = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq !== -1) flags[a.slice(2, eq)] = a.slice(eq + 1);
      else if (i + 1 < rest.length && !rest[i + 1].startsWith("--")) flags[a.slice(2)] = rest[++i];
      else flags[a.slice(2)] = true;
    }
  }
  return { cmd, flags };
}

function loadAndValidate(filePath) {
  const data = JSON.parse(fs.readFileSync(filePath, "utf8"));
  const raw = data?.raceTags;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("race-tags JSON must contain a raceTags object");
  }
  const cleaned = {};
  for (const [key, val] of Object.entries(raw)) {
    if (typeof val !== "string" || !val.trim()) {
      throw new Error(`Invalid empty tag for "${key}"`);
    }
    const trimmed = val.trim();
    if (/[<>]/.test(trimmed)) {
      throw new Error(`Tag for "${key}" must not contain < or >`);
    }
    const isWrapped = trimmed.startsWith("[") && trimmed.endsWith("]");
    if (!isWrapped && /[[\]]/.test(trimmed)) {
      throw new Error(`Tag for "${key}" contains stray square brackets`);
    }
    cleaned[key] = trimmed;
  }
  return cleaned;
}

function requireToken() {
  const token = (process.env.SPOKEN_TOKEN || "").trim();
  if (!token) {
    console.error('Error: SPOKEN_TOKEN is required (set in .env or export SPOKEN_TOKEN="spk_...")');
    process.exit(1);
  }
  return token;
}

async function apiRequest(method, endpoint, body = undefined) {
  let lastErr;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      const res = await fetch(`${API_BASE}${endpoint}`, {
        method,
        headers: {
          Authorization: `Bearer ${requireToken()}`,
          Accept: "application/json",
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      let json = {};
      try {
        json = text ? JSON.parse(text) : {};
      } catch {
        // Non-JSON response
      }
      if (res.ok) return json;

      const msg =
        json?.error?.message ||
        json?.error ||
        json?.message ||
        text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200) ||
        res.statusText;
      lastErr = new Error(`HTTP ${res.status} on ${method} ${endpoint}: ${msg}`);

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

function bracketed(val) {
  const s = String(val || "").trim();
  return s.startsWith("[") && s.endsWith("]") ? s : `[${s}]`;
}

const { cmd, flags } = parseArgs(process.argv.slice(2));
const tagsPath = path.resolve(flags.file || DEFAULT_TAGS_PATH);

try {
  switch (cmd) {
    case "validate": {
      const tags = loadAndValidate(tagsPath);
      console.log(`PASS: ${Object.keys(tags).length} valid Direction entries in ${path.relative(process.cwd(), tagsPath)}`);
      break;
    }
    case "pull": {
      const remote = await apiRequest("GET", "/race-tags");
      const count = Object.keys(remote.raceTags || {}).length;
      console.log(`Remote raceTags (${remote.lang}): ${count} entries`);
      console.log(JSON.stringify(remote.raceTags || {}, null, 2));
      break;
    }
    case "push": {
      const localTags = loadAndValidate(tagsPath);
      const remote = await apiRequest("GET", "/race-tags");
      const remoteTags = remote.raceTags || {};
      const finalTags = flags.replace ? { ...localTags } : { ...remoteTags, ...localTags };

      let added = 0;
      let updated = 0;
      let unchanged = 0;
      const sampleDiff = [];
      for (const [k, v] of Object.entries(finalTags)) {
        const desired = bracketed(v);
        if (!(k in remoteTags)) {
          added++;
          if (sampleDiff.length < 8) sampleDiff.push(`  + ${k}: ${desired}`);
        } else if (bracketed(remoteTags[k]) !== desired) {
          updated++;
          if (sampleDiff.length < 8) sampleDiff.push(`  ~ ${k}: ${remoteTags[k]} -> ${desired}`);
        } else {
          unchanged++;
        }
      }
      const removed = Object.keys(remoteTags).filter((k) => !(k in finalTags)).length;

      console.log(
        `Mode: ${flags.yes ? "LIVE WRITE (--yes)" : "DRY-RUN"} | Strategy: ${flags.replace ? "REPLACE" : "MERGE"}`,
      );
      console.log(`Summary: total=${Object.keys(finalTags).length}, added=${added}, updated=${updated}, unchanged=${unchanged}, removed=${removed}`);
      if (sampleDiff.length > 0) {
        console.log("\nPreview:");
        console.log(sampleDiff.join("\n"));
      }

      if (!flags.yes) {
        console.log("\nRe-run with --yes to PATCH /api/v1/race-tags on spoken.quest.");
        break;
      }

      const res = await apiRequest("PATCH", "/race-tags", { raceTags: finalTags });
      console.log(`\nDONE: saved ${Object.keys(res.raceTags || {}).length} Direction entries on spoken.quest (${res.lang}).`);
      break;
    }
    default:
      console.log(`Spoken viVN Voice Directions CLI (PATCH /api/v1/race-tags)

Commands:
  validate                             Validate scripts/race-tags-vivn.json
  pull                                 Read current raceTags from spoken.quest
  push [--replace] [--yes]             Preview or upload Direction tags (merges with remote by default)`);
  }
} catch (err) {
  console.error("Fatal:", err.message);
  process.exit(1);
}
