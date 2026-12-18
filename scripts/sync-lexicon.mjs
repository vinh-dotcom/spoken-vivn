#!/usr/bin/env node
/**
 * Validate, push, and export the Vietnamese Warcraft pronunciation lexicon (scripts/lexicon-vivn.json).
 * Zero external dependencies (Node.js 20+).
 *
 * Entries with `"disabled": true` in scripts/lexicon-vivn.json are:
 *   - excluded from `export-cit`
 *   - neutralized on `spoken.quest` during `push` (if present remotely, patched to `alias = grapheme`
 *     so Spoken passes the original English word through untouched without needing an ElevenLabs key)
 *   - omitted if you permanently prune them via the Spoken web UI (`prune-snippet`)
 *
 * Usage:
 *   node scripts/sync-lexicon.mjs validate
 *   node scripts/sync-lexicon.mjs export-cit [--out scripts/tu-dien-wow-cit.csv]
 *   node scripts/sync-lexicon.mjs pull
 *   node scripts/sync-lexicon.mjs push [--yes]
 *   node scripts/sync-lexicon.mjs prune-snippet
 */

import "./load-env.mjs";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API_BASE = process.env.SPOKEN_API_BASE || "https://spoken.quest/api/v1";
const DEFAULT_LEXICON_PATH = path.join(__dirname, "lexicon-vivn.json");
const DEFAULT_CIT_CSV_PATH = path.join(__dirname, "tu-dien-wow-cit.csv");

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
  if (!Array.isArray(data.items) || data.items.length === 0) {
    throw new Error("lexicon JSON must contain a non-empty items array");
  }
  const seen = new Map();
  const active = [];
  const disabled = [];

  for (let i = 0; i < data.items.length; i++) {
    const it = data.items[i];
    const grapheme = String(it.grapheme || "").trim();
    const alias = String(it.alias || "").trim();
    const ipa = String(it.ipa || "").trim();
    const confidence = it.confidence || "high";
    const note = typeof it.note === "string" ? it.note.trim() : "";
    const isDisabled = Boolean(it.disabled);

    if (!grapheme) throw new Error(`entry ${i}: grapheme is empty`);
    if (/\s/.test(grapheme)) throw new Error(`entry ${i}: "${grapheme}" contains whitespace`);
    if (Boolean(alias) === Boolean(ipa)) {
      throw new Error(`entry ${i}: "${grapheme}" must have exactly one of alias or ipa`);
    }
    if (!["high", "check"].includes(confidence)) {
      throw new Error(`entry ${i}: invalid confidence "${confidence}"`);
    }
    const key = grapheme.toLowerCase();
    if (seen.has(key)) {
      throw new Error(`duplicate grapheme "${grapheme}" (conflicts with "${seen.get(key)}")`);
    }
    seen.set(key, grapheme);

    const entry = {
      grapheme,
      ...(alias ? { alias } : { ipa }),
      confidence,
      ...(note ? { note } : {}),
    };
    if (isDisabled) disabled.push(entry);
    else active.push(entry);
  }
  return { active, disabled, total: active.length + disabled.length };
}

function requireToken() {
  const token = process.env.SPOKEN_TOKEN?.trim();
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
        // Non-JSON error (e.g. Cloudflare HTML 502)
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

function csvCell(val) {
  const s = String(val ?? "");
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function buildNeutralizedEntry(entry) {
  const rawNote = entry.note || "";
  const note = rawNote.startsWith("[disabled]") ? rawNote : `[disabled] ${rawNote || "giữ nguyên tiếng Anh"}`.trim();
  return {
    grapheme: entry.grapheme,
    alias: entry.grapheme,
    confidence: "high",
    note,
  };
}

const { cmd, flags } = parseArgs(process.argv.slice(2));
const lexPath = path.resolve(flags.file || DEFAULT_LEXICON_PATH);

try {
  switch (cmd) {
    case "validate": {
      const { active, disabled, total } = loadAndValidate(lexPath);
      console.log(
        `PASS: ${total} valid lexicon entries (${active.length} active, ${disabled.length} disabled) in ${path.relative(process.cwd(), lexPath)}`,
      );
      break;
    }
    case "export-cit": {
      const { active, disabled } = loadAndValidate(lexPath);
      const outPath = path.resolve(flags.out || DEFAULT_CIT_CSV_PATH);
      const lines = ["\uFEFFTừ gốc,Cách đọc,Phân biệt hoa thường"];
      for (const it of active) {
        if (!it.alias) continue;
        lines.push(`${csvCell(it.grapheme)},${csvCell(it.alias)},không`);
      }
      fs.writeFileSync(outPath, lines.join("\n") + "\n", "utf8");
      console.log(
        `Exported ${lines.length - 1} active entries (skipped ${disabled.length} disabled) to ${path.relative(process.cwd(), outPath)}`,
      );
      break;
    }
    case "pull": {
      const remote = await apiRequest("GET", "/lexicon");
      const disabledRemote = (remote.entries || []).filter(
        (e) => e.alias && e.alias.toLowerCase() === e.grapheme.toLowerCase(),
      ).length;
      console.log(
        JSON.stringify(
          {
            lang: remote.lang,
            version: remote.version,
            sync: remote.sync,
            updatedAt: remote.updatedAt,
            entryCount: remote.entries?.length ?? 0,
            neutralizedCount: disabledRemote,
          },
          null,
          2,
        ),
      );
      break;
    }
    case "push": {
      const { active, disabled } = loadAndValidate(lexPath);
      const remote = await apiRequest("GET", "/lexicon");
      const remoteKeys = new Set((remote.entries || []).map((e) => e.grapheme.toLowerCase()));

      // Only neutralize disabled entries that currently exist remotely on spoken.quest
      const toNeutralize = disabled
        .filter((e) => remoteKeys.has(e.grapheme.toLowerCase()))
        .map(buildNeutralizedEntry);
      const payloadItems = [...active, ...toNeutralize];

      console.log(
        `Remote lexicon: lang=${remote.lang}, version=${remote.version}, existing=${remote.entries?.length ?? 0}`,
      );
      console.log(
        `Local lexicon : ${active.length} active + ${toNeutralize.length} disabled-to-neutralize (${disabled.length - toNeutralize.length} disabled absent remotely, skipped)`,
      );

      if (!flags.yes) {
        console.log("\nDry-run preview (first 5 neutralized disabled entries):");
        for (const it of toNeutralize.slice(0, 5)) {
          console.log(`  [disable] ${it.grapheme} -> "${it.alias}" (${it.note})`);
        }
        console.log("\nRe-run with --yes to PATCH /api/v1/lexicon on spoken.quest.");
        break;
      }

      const res = await apiRequest("PATCH", "/lexicon", {
        expectedVersion: remote.version ?? null,
        items: payloadItems,
      });
      const counts = {};
      for (const r of res.results || []) {
        counts[r.status] = (counts[r.status] || 0) + 1;
      }
      console.log(
        JSON.stringify(
          {
            lang: res.lang,
            version: res.version,
            sync: res.sync,
            syncError: res.syncError || null,
            counts,
          },
          null,
          2,
        ),
      );
      break;
    }
    case "prune-snippet": {
      const { disabled } = loadAndValidate(lexPath);
      const names = disabled.map((e) => e.grapheme.toLowerCase());
      console.log("Paste this into DevTools Console while signed in on https://spoken.quest/viVN/lexicon");
      console.log("(Requires an ElevenLabs API key saved in Spoken Profile; otherwise use `push --yes`):\n");
      console.log(
        `(async()=>{const drop=new Set(${JSON.stringify(names)});const cur=await fetch('/api/generation/lexicon?lang=viVN').then(r=>r.json());const kept=(cur.entries||[]).filter(e=>!drop.has(e.grapheme.toLowerCase()));const res=await fetch('/api/generation/lexicon?lang=viVN',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(kept)});console.log(res.status,await res.json());})();`,
      );
      break;
    }
    default:
      console.log(`Spoken viVN Lexicon CLI

Commands:
  validate                             Validate scripts/lexicon-vivn.json (active & disabled counts)
  export-cit [--out <path>]            Export active-only CIT Voice Studio CSV
  pull                                 Check current lexicon status on spoken.quest
  push [--yes]                         Preview or sync lexicon via PATCH /api/v1/lexicon (neutralizes disabled entries)
  prune-snippet                        Print DevTools snippet to permanently remove disabled entries on spoken.quest`);
  }
} catch (err) {
  console.error("Fatal:", err.message);
  process.exit(1);
}
