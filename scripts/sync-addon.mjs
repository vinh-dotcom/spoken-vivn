#!/usr/bin/env node
/**
 * Sync Viet Craft addon CSV (forever-addon-*.csv) to spoken.quest for:
 *   - places    (FULL -> text, SHORT -> short, NAME -> name)
 *   - bosses    (STORY -> text, NAME -> name)
 *   - readables (PAGE_<id> -> text, NAME -> name)
 *
 * Zero external dependencies (Node.js 20+).
 *
 * Usage:
 *   export SPOKEN_TOKEN="spk_..."
 *   node scripts/sync-addon.mjs plan [--section all|places|bosses|readables] [--keyword vi|en]
 *   node scripts/sync-addon.mjs push [--section all|places|bosses|readables] [--limit N] [--yes]
 *   node scripts/sync-addon.mjs rollback <batchId>
 */

import "./load-env.mjs";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const API_BASE = process.env.SPOKEN_API_BASE || "https://spoken.quest/api/v1";
const ROOT = process.cwd();
const DEFAULT_DATA_DIR = path.join(ROOT, "viVN-vietcraft");
const OUT_DIR = path.join(ROOT, "sync-output");
const SECTIONS = ["places", "bosses", "readables"];

function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  const flags = {};
  const positional = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq !== -1) flags[a.slice(2, eq)] = a.slice(eq + 1);
      else if (i + 1 < rest.length && !rest[i + 1].startsWith("--")) flags[a.slice(2)] = rest[++i];
      else flags[a.slice(2)] = true;
    } else {
      positional.push(a);
    }
  }
  return { cmd, flags, positional };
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

async function fetchAllSection(section) {
  const items = [];
  let cursor = null;
  while (true) {
    const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
    const data = await apiRequest("GET", `/${section}${qs}`);
    items.push(...data.items);
    if (!data.nextCursor) break;
    cursor = data.nextCursor;
  }
  return items;
}

function parseCsv(content) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  let i = content.charCodeAt(0) === 0xfeff ? 1 : 0;
  for (; i < content.length; i++) {
    const ch = content[i];
    if (inQuotes) {
      if (ch === '"') {
        if (content[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
    } else {
      if (ch === '"') inQuotes = true;
      else if (ch === ",") {
        row.push(field);
        field = "";
      } else if (ch === "\r" || ch === "\n") {
        if (ch === "\r" && content[i + 1] === "\n") i++;
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
      } else field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  if (rows.length === 0) return [];
  const header = rows[0];
  return rows
    .slice(1)
    .filter((r) => r.length > 1)
    .map((r) => Object.fromEntries(header.map((h, idx) => [h, r[idx] ?? ""])));
}

function findLatestCsv(dir, prefix) {
  if (!fs.existsSync(dir)) return null;
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.startsWith(prefix) && f.endsWith(".csv"))
    .sort();
  return files.length ? path.join(dir, files[files.length - 1]) : null;
}

const KEYWORD_RE = /\{slowo_klucz=([^;{}]*);([^{}]*)\}/g;
const COLOR_HEX_RE = /\|c[0-9a-fA-F]{8}(.*?)\|r/gs;
const COLOR_NAMED_RE = /\|cn[A-Z0-9_]+:(.*?)\|r/gs;

function normalizeVi(raw, { keywordMode = "vi" } = {}) {
  let text = String(raw || "").replace(/\r\n/g, "\n").trim();
  if (!text) return "";
  text = text.replace(KEYWORD_RE, (_, enPart, viPart) =>
    keywordMode === "en" ? enPart.trim() : viPart.trim(),
  );
  text = text.replace(COLOR_HEX_RE, "$1").replace(COLOR_NAMED_RE, "$1");
  text = text.replace(/(?<!\|)\|n/g, "\n");
  text = text
    .replace(/<name>/gi, "$N")
    .replace(/<class>/gi, "$C")
    .replace(/<race>/gi, "$R");
  return text.trim();
}

function normEn(s) {
  return String(s || "").replace(/\r\n/g, "\n").replace(/\s+/g, " ").trim().toLowerCase();
}

function isPlaceholder(en, vi) {
  const e = normEn(en);
  const v = normEn(vi);
  return !v || e === "missing text" || v === "missing text" || v === "thiếu văn bản";
}

function loadAddonCsv(csvPath, { keywordMode = "vi" } = {}) {
  const rows = parseCsv(fs.readFileSync(csvPath, "utf8"));

  const byRes = new Map(); // resource_id -> { name, short, full, story, pages: Map }
  const fullByEn = new Map();
  const storyByEn = new Map();
  const pageByNum = new Map();
  const pageByEn = new Map();
  const nameByEn = new Map();

  for (const r of rows) {
    const id = r.resource_id;
    const seg = r.segment;
    const en = r.source_text_en_read_only || "";
    const vi = normalizeVi(r.translation_text_fill_here, { keywordMode });
    if (!vi) continue;

    if (!byRes.has(id)) byRes.set(id, { id, pages: new Map() });
    const rec = byRes.get(id);

    if (seg === "NAME") {
      rec.name = vi;
      rec.enName = en;
      if (en.trim() && vi.length <= 200) {
        nameByEn.set(normEn(en), { id, name: vi, en });
      }
    } else if (seg === "FULL") {
      rec.full = vi;
      rec.enFull = en;
      if (en.trim()) fullByEn.set(normEn(en), rec);
    } else if (seg === "SHORT") {
      rec.short = vi;
      rec.enShort = en;
    } else if (seg === "STORY") {
      rec.story = vi;
      rec.enStory = en;
      if (en.trim()) storyByEn.set(normEn(en), rec);
    } else if (seg.startsWith("PAGE_")) {
      if (isPlaceholder(en, vi)) continue;
      const pageNum = seg.slice(5);
      const entry = { resourceId: id, pageNum, text: vi, en, rec };
      rec.pages.set(pageNum, entry);
      pageByNum.set(pageNum, entry);
      if (en.trim()) pageByEn.set(normEn(en), entry);
    }
  }

  return { rows: rows.length, byRes, fullByEn, storyByEn, pageByNum, pageByEn, nameByEn };
}

function resolveSections(secFlag) {
  if (!secFlag || secFlag === "all") return SECTIONS;
  const list = String(secFlag)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const s of list) {
    if (!SECTIONS.includes(s)) throw new Error(`Unknown section "${s}". Expected: ${SECTIONS.join(", ")}`);
  }
  return list;
}

async function buildPlan(flags) {
  const dataDir = flags.dir ? path.resolve(flags.dir) : DEFAULT_DATA_DIR;
  const csvPath = flags.file ? path.resolve(flags.file) : findLatestCsv(dataDir, "forever-addon-");
  if (!csvPath) throw new Error(`No forever-addon-*.csv found in ${dataDir}`);
  const keywordMode = flags.keyword || "vi";
  const sections = resolveSections(flags.section);

  const info = await apiRequest("GET", "");
  if (!info.token.layers?.original) {
    throw new Error(`Token lacks original write permission (layers=${JSON.stringify(info.token.layers)})`);
  }

  console.log(`Loading ${path.relative(ROOT, csvPath)} (keyword=${keywordMode})...`);
  const addon = loadAddonCsv(csvPath, { keywordMode });

  const plan = {
    generatedAt: new Date().toISOString(),
    csvFile: path.basename(csvPath),
    keywordMode,
    sections: {},
  };

  for (const sec of sections) {
    const spItems = await fetchAllSection(sec);
    const updates = [];
    const warnings = [];
    const seenBookTitles = new Set();
    let unchanged = 0;
    let unmatched = 0;
    let textCount = 0;
    let shortCount = 0;
    let nameCount = 0;

    for (const it of spItems) {
      let desiredText = null;
      let desiredShort = null;
      let desiredName = null;

      if (sec === "places") {
        const rec = it.englishText ? addon.fullByEn.get(normEn(it.englishText)) : null;
        if (rec) {
          desiredText = rec.full || null;
          desiredShort = rec.short || null;
          desiredName = rec.name || (it.englishName ? addon.nameByEn.get(normEn(it.englishName))?.name : null);
        } else if (it.englishName) {
          desiredName = addon.nameByEn.get(normEn(it.englishName))?.name || null;
        }
      } else if (sec === "bosses") {
        const rec = it.englishText ? addon.storyByEn.get(normEn(it.englishText)) : null;
        if (rec) {
          desiredText = rec.story || null;
          desiredName = rec.name || (it.englishName ? addon.nameByEn.get(normEn(it.englishName))?.name : null);
        } else if (it.englishName) {
          desiredName = addon.nameByEn.get(normEn(it.englishName))?.name || null;
        }
      } else if (sec === "readables") {
        const numId = String(it.id).startsWith("b:") ? String(it.id).slice(2) : null;
        let hit = numId ? addon.pageByNum.get(numId) : null;
        if (hit && it.englishText && normEn(hit.en) !== normEn(it.englishText)) {
          // Verify page text matches EN; otherwise prefer exact EN match
          const enHit = addon.pageByEn.get(normEn(it.englishText));
          if (enHit) hit = enHit;
        }
        if (!hit && it.englishText) {
          hit = addon.pageByEn.get(normEn(it.englishText)) || null;
        }
        if (hit) {
          desiredText = hit.text;
        }
        // Readable names belong to the book owner; ownerless notes (b:n<uuid>) do not accept name writes.
        const bookId = it.group?.bookId;
        const isOwnerless = String(it.id).startsWith("b:n") || /^n[0-9a-f-]{8,}$/i.test(String(bookId || ""));
        if (bookId && !isOwnerless && !seenBookTitles.has(bookId) && it.englishName) {
          const title = (hit?.rec?.name) || addon.nameByEn.get(normEn(it.englishName))?.name || null;
          if (title) {
            seenBookTitles.add(bookId);
            desiredName = title;
          }
        }
      }

      if (desiredText && desiredText.length > 5000) {
        warnings.push({ id: it.id, reason: `text_too_long:${desiredText.length}` });
        desiredText = null;
      }
      if (desiredName && desiredName.length > 200) {
        warnings.push({ id: it.id, reason: `name_too_long:${desiredName.length}` });
        desiredName = null;
      }

      const sendText = desiredText && desiredText !== it.text ? desiredText : null;
      const sendShort =
        sec === "places" && desiredShort && (sendText || it.text) && desiredShort !== it.short
          ? desiredShort
          : null;
      const sendName = desiredName && desiredName !== it.name ? desiredName : null;

      if (!sendText && !sendShort && !sendName) {
        if (desiredText || desiredName) unchanged++;
        else unmatched++;
        continue;
      }

      const entry = { id: it.id };
      if (sendText) {
        entry.text = sendText;
        if (it.version != null) entry.expectedVersion = it.version;
        textCount++;
      }
      if (sendShort) {
        entry.short = sendShort;
        if (!sendText && it.version != null) entry.expectedVersion = it.version;
        shortCount++;
      }
      if (sendName) {
        entry.name = sendName;
        if (it.nameVersion != null) entry.expectedNameVersion = it.nameVersion;
        nameCount++;
      }
      updates.push(entry);
    }

    plan.sections[sec] = {
      summary: {
        spokenTotal: spItems.length,
        updatesQueued: updates.length,
        textUpdates: textCount,
        shortUpdates: shortCount,
        nameUpdates: nameCount,
        unchanged,
        unmatched,
        warnings: warnings.length,
      },
      items: updates,
      warnings,
    };
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, "addon-plan.json"), JSON.stringify(plan, null, 2));

  console.log("\n=== ADDON SYNC PLAN SUMMARY ===");
  const table = {};
  for (const [sec, data] of Object.entries(plan.sections)) {
    table[sec] = data.summary;
  }
  console.table(table);
  return plan;
}

async function pushPlan(flags) {
  const planPath = path.join(OUT_DIR, "addon-plan.json");
  const plan = fs.existsSync(planPath) && !flags.rebuild
    ? JSON.parse(fs.readFileSync(planPath, "utf8"))
    : await buildPlan(flags);

  const sections = resolveSections(flags.section);
  const batchSize = Math.min(Number(flags["batch-size"] || 500), 1000);
  const limit = flags.limit ? Number(flags.limit) : Infinity;
  const note = flags.note || `sync Viet Craft addon (${new Date().toISOString().slice(0, 10)})`;
  const apply = Boolean(flags.yes);
  const logPath = path.join(OUT_DIR, "batches.jsonl");

  for (const sec of sections) {
    const secPlan = plan.sections[sec];
    if (!secPlan) continue;
    let selected = secPlan.items;
    if (Number.isFinite(limit)) selected = selected.slice(0, limit);

    console.log(
      `\n[${sec}] Mode: ${apply ? "LIVE WRITE (--yes)" : "DRY-RUN"} | Items: ${selected.length}`,
    );
    if (selected.length === 0) continue;

    if (!apply) {
      for (const it of selected.slice(0, 3)) {
        console.log(`  - ${it.id}: name=${it.name || "-"} | text=${(it.text || "").slice(0, 70).replace(/\n/g, "\\n")}`);
      }
      continue;
    }

    const totals = { textUpdated: 0, nameUpdated: 0, unchanged: 0, errors: 0 };
    for (let start = 0; start < selected.length; start += batchSize) {
      const chunk = selected.slice(start, start + batchSize);
      const res = await apiRequest("PATCH", `/${sec}`, {
        layer: "original",
        note,
        items: chunk,
      });

      const sampleErrors = [];
      for (const r of res.results || []) {
        if (r.text?.status === "updated") totals.textUpdated++;
        else if (r.text?.status === "unchanged") totals.unchanged++;
        else if (r.text) {
          totals.errors++;
          if (sampleErrors.length < 5) sampleErrors.push(r);
        }
        if (r.name?.status === "updated") totals.nameUpdated++;
        else if (r.name?.status === "unchanged") totals.unchanged++;
        else if (r.name) {
          totals.errors++;
          if (sampleErrors.length < 5) sampleErrors.push(r);
        }
        if (r.error) {
          totals.errors++;
          if (sampleErrors.length < 5) sampleErrors.push(r);
        }
      }

      fs.appendFileSync(
        logPath,
        JSON.stringify({
          at: new Date().toISOString(),
          section: sec,
          batchId: res.batchId,
          layer: "original",
          sent: chunk.length,
          totals,
          sampleErrors,
        }) + "\n",
      );

      console.log(
        `  [${sec}] Batch ${Math.floor(start / batchSize) + 1}: batchId=${res.batchId} sent=${chunk.length} -> textUpdated=${totals.textUpdated}, nameUpdated=${totals.nameUpdated}, errors=${totals.errors}`,
      );
      if (sampleErrors.length > 0) {
        console.log(`    Sample error: ${JSON.stringify(sampleErrors[0])}`);
      }
    }
  }
}

const { cmd, flags, positional } = parseArgs(process.argv.slice(2));
try {
  if (cmd === "plan") {
    await buildPlan(flags);
  } else if (cmd === "push") {
    await pushPlan(flags);
  } else if (cmd === "rollback") {
    const batchId = positional[0];
    if (!batchId) throw new Error("Usage: node scripts/sync-addon.mjs rollback <batchId>");
    const res = await apiRequest("POST", `/batches/${encodeURIComponent(batchId)}/restore`);
    console.log(JSON.stringify(res, null, 2));
  } else {
    console.log(`Spoken viVN Addon Sync CLI (places, bosses, readables)

Commands:
  plan [--section all|places|bosses|readables] [--keyword vi|en]
  push [--section all|places|bosses|readables] [--limit N] [--note "..."] [--yes]
  rollback <batchId>`);
  }
} catch (err) {
  console.error("Fatal:", err.message);
  process.exit(1);
}
