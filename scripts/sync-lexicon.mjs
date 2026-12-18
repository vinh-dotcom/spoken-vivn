#!/usr/bin/env node
/**
 * Validate, push, and export the Vietnamese Warcraft pronunciation lexicon (scripts/lexicon-vivn.json).
 * Zero external dependencies (Node.js 20+).
 *
 * Usage:
 *   node scripts/sync-lexicon.mjs validate
 *   node scripts/sync-lexicon.mjs export-cit [--out scripts/tu-dien-wow-cit.csv]
 *   export SPOKEN_TOKEN="spk_..."
 *   node scripts/sync-lexicon.mjs pull
 *   node scripts/sync-lexicon.mjs push [--yes]
 */

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API_BASE = process.env.SPOKEN_API_BASE || "https://spoken.quest/api/v1";
const DEFAULT_LEXICON_PATH = path.join(__dirname, "lexicon-vivn.json");
const DEFAULT_CIT_CSV_PATH = path.join(__dirname, "tu-dien-wow-cit.csv");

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
  const cleaned = [];
  for (let i = 0; i < data.items.length; i++) {
    const it = data.items[i];
    const grapheme = String(it.grapheme || "").trim();
    const alias = String(it.alias || "").trim();
    const ipa = String(it.ipa || "").trim();
    const confidence = it.confidence || "high";
    const note = typeof it.note === "string" ? it.note.trim() : "";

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
    cleaned.push({
      grapheme,
      ...(alias ? { alias } : { ipa }),
      confidence,
      ...(note ? { note } : {}),
    });
  }
  return cleaned;
}

function requireToken() {
  const token = process.env.SPOKEN_TOKEN?.trim();
  if (!token) {
    console.error('Error: SPOKEN_TOKEN is required (export SPOKEN_TOKEN="spk_...")');
    process.exit(1);
  }
  return token;
}

async function apiRequest(method, endpoint, body = undefined) {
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
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  if (!res.ok) {
    const msg = json?.error?.message || json?.error || json?.message || text.slice(0, 300);
    throw new Error(`HTTP ${res.status} on ${method} ${endpoint}: ${msg}`);
  }
  return json;
}

function csvCell(val) {
  const s = String(val ?? "");
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const { cmd, flags } = parseArgs(process.argv.slice(2));
const lexPath = path.resolve(flags.file || DEFAULT_LEXICON_PATH);

try {
  switch (cmd) {
    case "validate": {
      const items = loadAndValidate(lexPath);
      console.log(`PASS: ${items.length} valid lexicon entries in ${path.relative(process.cwd(), lexPath)}`);
      break;
    }
    case "export-cit": {
      const items = loadAndValidate(lexPath);
      const outPath = path.resolve(flags.out || DEFAULT_CIT_CSV_PATH);
      const lines = ["\uFEFFTừ gốc,Cách đọc,Phân biệt hoa thường"];
      for (const it of items) {
        if (!it.alias) continue;
        lines.push(`${csvCell(it.grapheme)},${csvCell(it.alias)},không`);
      }
      fs.writeFileSync(outPath, lines.join("\n") + "\n", "utf8");
      console.log(`Exported ${lines.length - 1} entries to ${path.relative(process.cwd(), outPath)}`);
      break;
    }
    case "pull": {
      const remote = await apiRequest("GET", "/lexicon");
      console.log(
        JSON.stringify(
          {
            lang: remote.lang,
            version: remote.version,
            sync: remote.sync,
            updatedAt: remote.updatedAt,
            entryCount: remote.entries?.length ?? 0,
          },
          null,
          2,
        ),
      );
      break;
    }
    case "push": {
      const items = loadAndValidate(lexPath);
      const remote = await apiRequest("GET", "/lexicon");
      console.log(
        `Remote lexicon: lang=${remote.lang}, version=${remote.version}, existing=${remote.entries?.length ?? 0}, local=${items.length}`,
      );
      if (!flags.yes) {
        console.log("Dry-run preview (first 8 entries):");
        for (const it of items.slice(0, 8)) {
          console.log(`  ${it.grapheme} -> "${it.alias || it.ipa}" (${it.confidence})`);
        }
        console.log("\nRe-run with --yes to PATCH /api/v1/lexicon on spoken.quest.");
        break;
      }
      const res = await apiRequest("PATCH", "/lexicon", {
        expectedVersion: remote.version ?? null,
        items,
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
    default:
      console.log(`Spoken viVN Lexicon CLI

Commands:
  validate                             Validate scripts/lexicon-vivn.json
  export-cit [--out <path>]            Export CIT Voice Studio CSV (Từ gốc,Cách đọc,Phân biệt hoa thường)
  pull                                 Check current lexicon status on spoken.quest
  push [--yes]                         Preview or upload lexicon via PATCH /api/v1/lexicon`);
  }
} catch (err) {
  console.error("Fatal:", err.message);
  process.exit(1);
}
