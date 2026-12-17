#!/usr/bin/env node
/**
 * Sync Viet Craft CSV translations (mission, gossip, bubble) with spoken.quest Text API v1.
 * Zero external dependencies (Node.js 20+).
 *
 * Usage:
 *   export SPOKEN_TOKEN="spk_..."
 *   node scripts/sync-spoken.mjs whoami
 *   node scripts/sync-spoken.mjs pull
 *   node scripts/sync-spoken.mjs plan [--keyword vi|en] [--layer auto|original|override]
 *   node scripts/sync-spoken.mjs push [--layer auto|original|override] [--only new|update|all] [--source all|accept|progress|complete|gossip|followup|chatter] [--limit N] [--include-names] [--note "..."] [--yes]
 *   node scripts/sync-spoken.mjs rollback <batchId>
 */

import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const API_BASE = process.env.SPOKEN_API_BASE || "https://spoken.quest/api/v1";
const ROOT = process.cwd();
const DEFAULT_DATA_DIR = path.join(ROOT, "viVN-vietcraft");
const CACHE_DIR = path.join(ROOT, ".spoken-cache");
const OUT_DIR = path.join(ROOT, "sync-output");

// ---------------------------------------------------------------------------
// CLI arg helpers
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  const flags = {};
  const positional = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq !== -1) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else if (i + 1 < rest.length && !rest[i + 1].startsWith("--")) {
        flags[a.slice(2)] = rest[++i];
      } else {
        flags[a.slice(2)] = true;
      }
    } else {
      positional.push(a);
    }
  }
  return { cmd, flags, positional };
}

function requireToken() {
  const token = process.env.SPOKEN_TOKEN?.trim();
  if (!token) {
    console.error("Error: SPOKEN_TOKEN environment variable is required.");
    console.error('Run: export SPOKEN_TOKEN="spk_..."');
    process.exit(1);
  }
  return token;
}

async function apiRequest(method, endpoint, body = undefined) {
  const token = requireToken();
  const url = endpoint.startsWith("http") ? endpoint : `${API_BASE}${endpoint}`;
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
  };
  let payload;
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const res = await fetch(url, { method, headers, body: payload });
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

// ---------------------------------------------------------------------------
// RFC-4180 CSV parser (handles quoted newlines & escaped quotes)
// ---------------------------------------------------------------------------

function parseCsv(content) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  // Strip UTF-8 BOM if present
  if (content.charCodeAt(0) === 0xfeff) i = 1;

  for (; i < content.length; i++) {
    const ch = content[i];
    if (inQuotes) {
      if (ch === '"') {
        if (content[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        row.push(field);
        field = "";
      } else if (ch === "\r") {
        if (content[i + 1] === "\n") i++;
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
      } else if (ch === "\n") {
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
      } else {
        field += ch;
      }
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  if (rows.length === 0) return [];
  const header = rows[0];
  const out = [];
  for (let r = 1; r < rows.length; r++) {
    const vals = rows[r];
    if (vals.length === 1 && vals[0] === "") continue;
    const obj = {};
    for (let c = 0; c < header.length; c++) {
      obj[header[c]] = vals[c] ?? "";
    }
    out.push(obj);
  }
  return out;
}

function findLatestCsv(dir, prefix) {
  if (!fs.existsSync(dir)) return null;
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.startsWith(prefix) && f.endsWith(".csv"))
    .sort();
  return files.length ? path.join(dir, files[files.length - 1]) : null;
}

// ---------------------------------------------------------------------------
// Text normalization & Spoken text-gate validation
// ---------------------------------------------------------------------------

const KEYWORD_RE = /\{slowo_klucz=([^;{}]*);([^{}]*)\}/g;
const COLOR_HEX_RE = /\|c[0-9a-fA-F]{8}(.*?)\|r/gs;
const COLOR_NAMED_RE = /\|cn[A-Z0-9_]+:(.*?)\|r/gs;
const GENDER_TAG_RE = /<([^<>\/]+)\/([^<>\/]+)>/g;
const SPOKEN_GENDER_RE = /\$[Gg]([^:;]+):([^:;]+);/g;

function normalizeViText(rawVi, rawEn = "", { keywordMode = "vi" } = {}) {
  let text = (rawVi || "").replace(/\r\n/g, "\n").trim();
  if (!text) return "";

  // 1. Unwrap {slowo_klucz=EN;VI}
  text = text.replace(KEYWORD_RE, (_, enPart, viPart) =>
    keywordMode === "en" ? enPart.trim() : viPart.trim(),
  );

  // 2. Strip WoW color codes and stray |5 declension before player tokens
  text = text.replace(COLOR_HEX_RE, "$1").replace(COLOR_NAMED_RE, "$1");
  text = text.replace(/\|5\s*(?=<(?:name|class|race)>)/gi, "");

  // 3. Convert <name>, <class>, <race> (case-insensitive) -> $N, $C, $R
  text = text
    .replace(/<name>/gi, "$N")
    .replace(/<class>/gi, "$C")
    .replace(/<race>/gi, "$R");

  // 4. Convert <male/female> -> $Gmale:female;
  // Convert when EN has <.../...> or when inside <a/b> there are no digits/URLs
  const enHasSlashTag = /<[^<>\/]+\/[^<>\/]+>/.test(rawEn || "");
  text = text.replace(GENDER_TAG_RE, (whole, left, right) => {
    const l = left.trim();
    const r = right.trim();
    if (!l || !r) return whole;
    if (enHasSlashTag || (!/[0-9:=]/.test(l) && !/[0-9:=]/.test(r) && l.length <= 35 && r.length <= 35)) {
      return `$G${l}:${r};`;
    }
    return whole;
  });

  // 5. Normalize line-break escape |n -> \n
  text = text.replace(/(?<!\|)\|n/g, "\n");

  return text.trim();
}

function resolveGenderSide(text, side) {
  if (!side) return text;
  return text.replace(SPOKEN_GENDER_RE, (_, m, f) => (side === "f" ? f : m));
}

function hasGenderBranch(text) {
  return /\$[Gg][^:;]+:[^:;]+;/.test(text);
}

/**
 * Merge two separately translated :m and :f strings into a single Spoken $Gmale:female; string.
 * Returns null if the strings are identical or their diff contains characters disallowed in $G.
 */
function mergeGenderPair(viM, viF) {
  if (!viM || !viF || viM === viF) return null;
  let pre = 0;
  const minLen = Math.min(viM.length, viF.length);
  while (pre < minLen && viM[pre] === viF[pre]) pre++;
  // Backtrack prefix to word boundary so we don't split a Vietnamese syllable in half
  while (pre > 0 && /[\p{L}\p{N}]/u.test(viM[pre - 1])) pre--;

  let suf = 0;
  while (
    suf < minLen - pre &&
    viM[viM.length - 1 - suf] === viF[viF.length - 1 - suf]
  ) {
    suf++;
  }
  while (suf > 0 && /[\p{L}\p{N}]/u.test(viM[viM.length - suf])) suf--;

  const midM = viM.slice(pre, viM.length - suf);
  const midF = viF.slice(pre, viF.length - suf);
  if (!midM || !midF) return null;
  if (/[:;<>$\n]/.test(midM) || /[:;<>$\n]/.test(midF)) return null;
  return `${viM.slice(0, pre)}$G${midM}:${midF};${viM.slice(viM.length - suf)}`;
}

/**
 * Mirrors apps/web/src/lib/text-gate.ts to catch unvoiceable characters before pushing.
 */
function checkTextGate(text, { layer = "original", isQuest = true } = {}) {
  const issues = [];
  if (!text) {
    issues.push("empty");
    return issues;
  }
  const maxLen = layer === "override" && isQuest ? 2000 : 5000;
  if (text.length > maxLen) {
    issues.push(`too_long:${text.length}>${maxLen}`);
  }
  // Remove balanced <...> directions/audio-tags
  let spoken = text.replace(/<[^<>]*>/g, "");
  // Substitute valid WoW tokens that Spoken resolves via playerWords
  spoken = spoken
    .replace(/\$[Gg][^:;]+:[^:;]+;/g, "X")
    .replace(/\$2oa\b/g, "X")
    .replace(/\$[NnCcRrBb](?![A-Za-zÀ-ỹ])/gu, "X");

  if (spoken.includes("$")) {
    const bad = spoken.match(/\$[^\s.,!?;:)"']*/g) || ["$"];
    issues.push(`invalid_dollar:${[...new Set(bad)].join(",")}`);
  }
  if (spoken.includes("<") || spoken.includes(">")) {
    issues.push("unbalanced_angle_bracket");
  }
  if (/(?<!\|)\|[\dA-Za-z]/.test(spoken)) {
    issues.push("client_escape_pipe");
  }
  if (text.includes("{") || text.includes("}")) {
    issues.push("remaining_braces");
  }
  return issues;
}

function normalizeEnForMatch(text) {
  if (!text) return "";
  return text
    .replace(/\r\n/g, "\n")
    .replace(/\$[Nn]\b|<name>/gi, "<name>")
    .replace(/\$[Cc]\b|<class>/gi, "<class>")
    .replace(/\$[Rr]\b|<race>/gi, "<race>")
    .replace(/\$[Bb]/g, " ")
    .replace(/\$[Gg]([^:;]+):([^:;]+);/g, "<$1/$2>")
    .replace(/<([^<>\/]+)\s*\/\s*([^<>\/]+)>/g, "<$1/$2>")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function tokenJaccard(a, b) {
  const sa = new Set(normalizeEnForMatch(a).split(/[^a-z0-9<>]+/).filter(Boolean));
  const sb = new Set(normalizeEnForMatch(b).split(/[^a-z0-9<>]+/).filter(Boolean));
  if (sa.size === 0 && sb.size === 0) return 1;
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const w of sa) if (sb.has(w)) inter++;
  return inter / (sa.size + sb.size - inter);
}

// ---------------------------------------------------------------------------
// Load Viet Craft CSVs
// ---------------------------------------------------------------------------

function loadVietCraftData(dataDir, { keywordMode = "vi" } = {}) {
  const missionPath = findLatestCsv(dataDir, "forever-mission-");
  const gossipPath = findLatestCsv(dataDir, "forever-gossip-");
  const bubblePath = findLatestCsv(dataDir, "forever-bubble-");

  if (!missionPath) throw new Error(`No forever-mission-*.csv found in ${dataDir}`);

  // 1. Missions: group by (questId, segment) ordered by line_nb
  const missionRows = parseCsv(fs.readFileSync(missionPath, "utf8"));
  const missionGroups = new Map();
  for (const r of missionRows) {
    const seg = r.segment;
    if (!["TITLE", "DESCRIPTION", "PROGRESS", "COMPLETION"].includes(seg)) continue;
    const key = `${r.resource_id}:${seg}`;
    if (!missionGroups.has(key)) missionGroups.set(key, []);
    missionGroups.get(key).push({
      lineNb: Number(r.line_nb || 0),
      en: r.source_text_en_read_only || "",
      vi: r.translation_text_fill_here || "",
      status: r.current_status_read_only || "",
    });
  }

  const missions = new Map(); // questId (string) -> { title, accept, progress, complete, en: {...} }
  let incompleteMissionSegments = 0;
  for (const [key, parts] of missionGroups) {
    const [questId, seg] = key.split(":");
    parts.sort((a, b) => a.lineNb - b.lineNb);
    const hasEmpty = parts.some((p) => !p.vi.trim());
    if (hasEmpty) {
      incompleteMissionSegments++;
      continue;
    }
    const enMerged = parts.map((p) => p.en.trim()).join("\n\n");
    const viMerged = parts.map((p) => p.vi.trim()).join("\n\n");
    const viNorm = normalizeViText(viMerged, enMerged, { keywordMode });

    if (!missions.has(questId)) missions.set(questId, { en: {} });
    const entry = missions.get(questId);
    const fieldMap = {
      TITLE: "title",
      DESCRIPTION: "accept",
      PROGRESS: "progress",
      COMPLETION: "complete",
    };
    const field = fieldMap[seg];
    entry[field] = viNorm;
    entry.en[field] = enMerged;
  }

  // Helper for gossip / bubble CSVs: group by resource_id, index by normalized EN
  function loadDialogueCsv(csvPath) {
    const byEn = new Map(); // normEn -> Set of { vi, en, speaker, resourceId }
    if (!csvPath) return { byEn, totalResources: 0, translatedResources: 0 };
    const rows = parseCsv(fs.readFileSync(csvPath, "utf8"));
    const groups = new Map();
    for (const r of rows) {
      const id = r.resource_id;
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push({
        lineNb: Number(r.line_nb || 0),
        en: r.source_text_en_read_only || "",
        vi: r.translation_text_fill_here || "",
        speaker: r.speaker || "",
      });
    }
    let translatedResources = 0;
    for (const [id, parts] of groups) {
      parts.sort((a, b) => a.lineNb - b.lineNb);
      if (parts.some((p) => !p.vi.trim())) continue;
      translatedResources++;
      const enMerged = parts.map((p) => p.en.trim()).join("\n\n");
      const viMerged = parts.map((p) => p.vi.trim()).join("\n\n");
      const viNorm = normalizeViText(viMerged, enMerged, { keywordMode });
      const normEn = normalizeEnForMatch(enMerged);
      if (!normEn) continue;
      if (!byEn.has(normEn)) byEn.set(normEn, []);
      byEn.get(normEn).push({
        resourceId: id,
        speaker: parts[0].speaker,
        en: enMerged,
        vi: viNorm,
      });
    }
    return { byEn, totalResources: groups.size, translatedResources };
  }

  const gossip = loadDialogueCsv(gossipPath);
  const bubble = loadDialogueCsv(bubblePath);

  return {
    files: { missionPath, gossipPath, bubblePath },
    missions,
    incompleteMissionSegments,
    gossip,
    bubble,
  };
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

async function cmdWhoami() {
  const info = await apiRequest("GET", "");
  console.log(JSON.stringify({ token: info.token, limits: info.limits, sections: info.sections }, null, 2));
}

async function cmdPull(flags) {
  const section = flags.section || "quests";
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const info = await apiRequest("GET", "");
  console.log(`Connected as lang=${info.token.lang}, access=${info.token.access}, layers=${JSON.stringify(info.token.layers)}`);

  const items = [];
  let cursor = null;
  let page = 0;
  const queryBase = flags.source ? `?source=${encodeURIComponent(flags.source)}` : "";

  while (true) {
    page++;
    const sep = queryBase ? "&" : "?";
    const qs = cursor ? `${queryBase}${sep}cursor=${encodeURIComponent(cursor)}` : queryBase;
    const data = await apiRequest("GET", `/${section}${qs}`);
    items.push(...data.items);
    if (page === 1 || page % 10 === 0 || !data.nextCursor) {
      console.log(`  page ${page}: fetched ${items.length} items...`);
    }
    if (!data.nextCursor) break;
    cursor = data.nextCursor;
  }

  const outPath = path.join(CACHE_DIR, `${section}.json`);
  const payload = {
    pulledAt: new Date().toISOString(),
    token: info.token,
    section,
    count: items.length,
    items,
  };
  fs.writeFileSync(outPath, JSON.stringify(payload, null, 2));
  console.log(`Saved ${items.length} items to ${path.relative(ROOT, outPath)}`);

  // Print quick breakdown of current Spoken state
  const bySource = {};
  for (const it of items) {
    const src = it.group?.source || "unknown";
    if (!bySource[src]) bySource[src] = { total: 0, translated: 0, untranslated: 0, withOverride: 0 };
    bySource[src].total++;
    if (it.text !== null) bySource[src].translated++;
    else bySource[src].untranslated++;
    if (it.override !== null) bySource[src].withOverride++;
  }
  console.log("\nCurrent state on spoken.quest:");
  console.table(bySource);
}

async function cmdPlan(flags) {
  const cachePath = path.join(CACHE_DIR, "quests.json");
  if (!fs.existsSync(cachePath)) {
    console.error(`Cache not found at ${cachePath}. Run: node scripts/sync-spoken.mjs pull`);
    process.exit(1);
  }
  const keywordMode = flags.keyword || "vi";
  const dataDir = flags.dir ? path.resolve(flags.dir) : DEFAULT_DATA_DIR;
  const cache = JSON.parse(fs.readFileSync(cachePath, "utf8"));
  const spokenItems = cache.items;
  const tokenLayers = cache.token?.layers || { original: false, override: false };
  const targetLayer =
    flags.layer && flags.layer !== "auto"
      ? flags.layer
      : tokenLayers.original
        ? "original"
        : "override";

  console.log(`Loading Viet Craft CSVs from ${path.relative(ROOT, dataDir)} (keyword=${keywordMode})...`);
  const vc = loadVietCraftData(dataDir, { keywordMode });
  console.log(
    `Loaded: ${vc.missions.size} missions, ${vc.gossip.translatedResources} gossips, ${vc.bubble.translatedResources} bubbles`,
  );

  // Detect untranslated :m / :f pairs so we send $G once instead of twice
  const momentMap = new Map();
  for (const it of spokenItems) {
    const base = it.id.replace(/:[mf]$/, "");
    const mk = `${base}#${it.variant ?? 0}`;
    if (!momentMap.has(mk)) momentMap.set(mk, []);
    momentMap.get(mk).push(it);
  }

  const seenGenderMoments = new Set();
  const seenQuestNames = new Set();

  const plan = {
    generatedAt: new Date().toISOString(),
    tokenLayers,
    targetLayer,
    keywordMode,
    summary: {
      spokenTotal: spokenItems.length,
      matchedTotal: 0,
      unchanged: 0,
      newTranslations: 0,
      updatedTranslations: 0,
      nameUpdates: 0,
      blockedNeedsOriginalRole: 0,
      skippedWarnings: 0,
      unmatched: 0,
      bySource: {},
    },
    items: [],
    nameItems: [],
    warnings: [],
    diffs: [],
  };

  function bumpSource(src, key) {
    if (!plan.summary.bySource[src]) {
      plan.summary.bySource[src] = {
        total: 0,
        matched: 0,
        unchanged: 0,
        new: 0,
        update: 0,
        warning: 0,
        unmatched: 0,
      };
    }
    plan.summary.bySource[src][key]++;
  }

  function lookupDialogue(primary, secondary, enText) {
    const normEn = normalizeEnForMatch(enText);
    if (!normEn) return null;
    const hits = primary.byEn.get(normEn) || secondary.byEn.get(normEn);
    if (!hits || hits.length === 0) return null;
    // Check if all hits agree on the same Vietnamese text
    const uniqueVi = [...new Set(hits.map((h) => h.vi))];
    if (uniqueVi.length === 1) return { vi: uniqueVi[0], ambiguous: false, hits: hits.length };
    // Multiple speakers had different translations for the same English line
    return { vi: uniqueVi[0], ambiguous: true, candidates: uniqueVi };
  }

  for (const it of spokenItems) {
    const src = it.group?.source || "unknown";
    bumpSource(src, "total");

    let candidateVi = null;
    let candidateName = null;
    let matchMeta = null;

    // Case A: Quest line q:{questId}:{accept|progress|complete}...
    const qm = it.id.match(/^q:(\d+):(accept|progress|complete)(?::w(\d+))?(?::([mf]))?$/);
    if (qm) {
      const [, questId, part, wording, gender] = qm;
      const mission = vc.missions.get(questId);
      if (mission && mission[part]) {
        const sim = tokenJaccard(it.englishText || "", mission.en[part] || "");
        // For variant > 0 or :w{n}, require English similarity to avoid cross-wording mismatches
        if (((it.variant ?? 0) > 0 || wording) && sim < 0.55) {
          plan.summary.unmatched++;
          bumpSource(src, "unmatched");
          continue;
        }
        candidateVi = mission[part];
        candidateName = mission.title || null;
        matchMeta = { type: "quest", questId, part, gender: gender || null, enSimilarity: Number(sim.toFixed(2)) };
      }
    } else if (src === "gossip" || src === "followup" || src === "chatter") {
      // Case B: Gossip / Followup / Chatter matched by normalized English text
      const primary = src === "gossip" ? vc.gossip : vc.bubble;
      const secondary = src === "gossip" ? vc.bubble : vc.gossip;
      const found = lookupDialogue(primary, secondary, it.englishText);
      if (found) {
        if (found.ambiguous) {
          plan.warnings.push({
            id: it.id,
            variant: it.variant ?? 0,
            source: src,
            reason: "ambiguous_dialogue_match",
            englishText: it.englishText,
            candidates: found.candidates,
          });
          plan.summary.skippedWarnings++;
          bumpSource(src, "warning");
          continue;
        }
        candidateVi = found.vi;
        matchMeta = { type: src };
      }
    }

    if (!candidateVi) {
      plan.summary.unmatched++;
      bumpSource(src, "unmatched");
      continue;
    }

    plan.summary.matchedTotal++;
    bumpSource(src, "matched");

    // Handle quest title updates (original layer only, once per questId)
    if (candidateName && matchMeta?.type === "quest" && !seenQuestNames.has(matchMeta.questId)) {
      seenQuestNames.add(matchMeta.questId);
      if (candidateName !== (it.name || "") && candidateName.length <= 200) {
        plan.summary.nameUpdates++;
        plan.nameItems.push({
          id: it.id,
          variant: it.variant ?? 0,
          questId: matchMeta.questId,
          name: candidateName,
          currentName: it.name,
          expectedNameVersion: it.nameVersion,
          englishName: it.englishName,
        });
      }
    }

    // Handle :m / :f gender-split quests
    const baseMoment = it.id.replace(/:[mf]$/, "");
    const momentKey = `${baseMoment}#${it.variant ?? 0}`;
    const siblings = momentMap.get(momentKey) || [it];
    const isGenderPair = siblings.length === 2 && siblings.every((s) => /:[mf]$/.test(s.id));

    let finalText = candidateVi;
    if (isGenderPair) {
      const bothUntranslated = siblings.every((s) => s.text === null);
      if (bothUntranslated) {
        if (seenGenderMoments.has(momentKey)) {
          // Already queued via the :m sibling
          continue;
        }
        seenGenderMoments.add(momentKey);
        if (!hasGenderBranch(finalText)) {
          let merged = null;
          if (src === "gossip" || src === "followup" || src === "chatter") {
            const sibM = siblings.find((s) => s.id.endsWith(":m"));
            const sibF = siblings.find((s) => s.id.endsWith(":f"));
            const primary = src === "gossip" ? vc.gossip : vc.bubble;
            const secondary = src === "gossip" ? vc.bubble : vc.gossip;
            const foundM = sibM ? lookupDialogue(primary, secondary, sibM.englishText) : null;
            const foundF = sibF ? lookupDialogue(primary, secondary, sibF.englishText) : null;
            if (foundM && !foundM.ambiguous && foundF && !foundF.ambiguous) {
              merged = mergeGenderPair(foundM.vi, foundF.vi);
            }
          }
          if (merged) {
            finalText = merged;
          } else {
            plan.warnings.push({
              id: it.id,
              variant: it.variant ?? 0,
              source: src,
              reason: "untranslated_gender_split_missing_$G",
              englishText: it.englishText,
              candidateVi: finalText,
            });
            plan.summary.skippedWarnings++;
            bumpSource(src, "warning");
            continue;
          }
        }
      } else if (hasGenderBranch(finalText)) {
        // Already split on Spoken; resolve the matching side (:m or :f)
        const side = it.id.endsWith(":f") ? "f" : "m";
        finalText = resolveGenderSide(finalText, side);
      }
    }

    // Compare against current Spoken value (depending on targetLayer)
    const currentEffective = targetLayer === "override" ? (it.override ?? it.text) : it.text;
    if (currentEffective === finalText) {
      plan.summary.unchanged++;
      bumpSource(src, "unchanged");
      continue;
    }

    // If targeting override layer, check Spoken's override rules
    const isNew = it.text === null;
    if (targetLayer === "override") {
      if (isNew) {
        plan.summary.blockedNeedsOriginalRole++;
      }
      if (hasGenderBranch(finalText)) {
        plan.warnings.push({
          id: it.id,
          variant: it.variant ?? 0,
          source: src,
          reason: "override_cannot_contain_$G",
          candidateVi: finalText,
        });
        plan.summary.skippedWarnings++;
        bumpSource(src, "warning");
        continue;
      }
    }

    // Validate against Spoken text-gate
    const gateIssues = checkTextGate(finalText, { layer: targetLayer, isQuest: true });
    if (gateIssues.length > 0) {
      plan.warnings.push({
        id: it.id,
        variant: it.variant ?? 0,
        source: src,
        reason: gateIssues.join("; "),
        currentText: it.text,
        candidateVi: finalText,
      });
      plan.summary.skippedWarnings++;
      bumpSource(src, "warning");
      continue;
    }

    const kind = isNew ? "new" : "update";
    if (isNew) plan.summary.newTranslations++;
    else plan.summary.updatedTranslations++;
    bumpSource(src, kind);

    plan.items.push({
      id: it.id,
      variant: it.variant ?? 0,
      source: src,
      kind,
      text: finalText,
      expectedVersion: it.version,
      enSimilarity: matchMeta?.enSimilarity,
    });

    if (kind === "update" && plan.diffs.length < 40) {
      plan.diffs.push({
        id: it.id,
        source: src,
        spokenText: it.text,
        vietCraftText: finalText,
      });
    }
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, "plan.json"), JSON.stringify(plan, null, 2));
  fs.writeFileSync(path.join(OUT_DIR, "warnings.json"), JSON.stringify(plan.warnings, null, 2));
  fs.writeFileSync(path.join(OUT_DIR, "diff-sample.json"), JSON.stringify(plan.diffs, null, 2));

  console.log("\n=== SYNC PLAN SUMMARY ===");
  console.log(`Target layer: ${plan.targetLayer} (token layers: ${JSON.stringify(plan.tokenLayers)})`);
  console.log(`Spoken total lines:         ${plan.summary.spokenTotal}`);
  console.log(`Matched from Viet Craft:    ${plan.summary.matchedTotal}`);
  console.log(`  - Already identical:      ${plan.summary.unchanged}`);
  console.log(`  - New translations:       ${plan.summary.newTranslations}`);
  console.log(`  - Updated translations:   ${plan.summary.updatedTranslations}`);
  console.log(`  - Quest title updates:    ${plan.summary.nameUpdates} (original layer only)`);
  console.log(`  - Skipped (warnings):     ${plan.summary.skippedWarnings}`);
  console.log(`Unmatched (not in CSV):     ${plan.summary.unmatched}`);
  if (plan.summary.blockedNeedsOriginalRole > 0) {
    console.log(
      `\nNOTE: ${plan.summary.blockedNeedsOriginalRole} matched lines currently have text=null on spoken.quest.`,
    );
    console.log(
      '      Writing new translations requires "layer": "original" (Text Maintainer grant on viVN).',
    );
  }
  console.log("\nBreakdown by source:");
  console.table(plan.summary.bySource);
  console.log(`\nFiles written to ${path.relative(ROOT, OUT_DIR)}/: plan.json, warnings.json, diff-sample.json`);
}

async function cmdPush(flags) {
  const planPath = path.join(OUT_DIR, "plan.json");
  if (!fs.existsSync(planPath)) {
    console.error(`Plan not found at ${planPath}. Run: node scripts/sync-spoken.mjs plan`);
    process.exit(1);
  }
  const plan = JSON.parse(fs.readFileSync(planPath, "utf8"));
  const info = await apiRequest("GET", "");
  const layers = info.token.layers;

  const layer =
    flags.layer && flags.layer !== "auto"
      ? flags.layer
      : layers.original
        ? "original"
        : "override";

  if (!layers[layer]) {
    console.error(
      `Refused: your token cannot write layer="${layer}" (token.layers=${JSON.stringify(layers)}).`,
    );
    if (layer === "original") {
      console.error(
        'To write original text, ask the spoken.quest site owner for the "text" (Text Maintainer) grant on viVN, or pass --layer override to update overrides on already-translated lines.',
      );
    }
    process.exit(1);
  }

  const only = flags.only || (layer === "override" ? "update" : "all");
  const sourceFilter = flags.source || "all";
  const limit = flags.limit ? Number(flags.limit) : Infinity;
  const batchSize = Math.min(Number(flags["batch-size"] || 500), 1000);
  const note = flags.note || `sync Viet Craft (${new Date().toISOString().slice(0, 10)})`;
  const apply = Boolean(flags.yes);

  const namesOnly = Boolean(flags["names-only"]);
  let selected;
  if (namesOnly) {
    if (layer !== "original") {
      console.error('Refused: --names-only requires layer="original".');
      process.exit(1);
    }
    const itemKeys = new Set(plan.items.map((i) => `${i.id}#${i.variant}`));
    selected = plan.nameItems
      .filter((n) => flags.all ? true : !itemKeys.has(`${n.id}#${n.variant}`))
      .map((n) => ({
        id: n.id,
        variant: n.variant ?? 0,
        kind: n.currentName == null ? "new" : "update",
        nameOnly: true,
        name: n.name,
        expectedNameVersion: n.expectedNameVersion,
      }));
  } else {
    selected = plan.items.filter((it) => {
      if (layer === "override" && it.kind === "new") return false;
      if (only !== "all" && it.kind !== only) return false;
      if (sourceFilter !== "all" && it.source !== sourceFilter) return false;
      return true;
    });
  }

  if (Number.isFinite(limit)) selected = selected.slice(0, limit);

  // Optionally attach quest name updates on original layer
  const nameById = new Map();
  if (!namesOnly && flags["include-names"] && layer === "original") {
    for (const n of plan.nameItems) {
      nameById.set(`${n.id}#${n.variant}`, n);
    }
  }

  console.log(
    `Push mode: ${apply ? "LIVE WRITE (--yes)" : "DRY-RUN PREVIEW (add --yes to write)"}${namesOnly ? " [NAMES ONLY]" : ""}`,
  );
  console.log(
    `Layer: ${layer} | Filter: only=${only}, source=${sourceFilter} | Selected items: ${selected.length} | Batch size: ${batchSize}`,
  );

  if (selected.length === 0) {
    console.log("Nothing to push.");
    return;
  }

  if (!apply) {
    console.log("\nSample items to be sent (first 5):");
    for (const it of selected.slice(0, 5)) {
      if (it.nameOnly) {
        console.log(`  - ${it.id} (nameV=${it.expectedNameVersion ?? "null"}): ${it.name}`);
      } else {
        console.log(`  - ${it.id} (v=${it.expectedVersion ?? "null"}, ${it.kind}): ${it.text.slice(0, 90).replace(/\n/g, "\\n")}`);
      }
    }
    console.log("\nRe-run with --yes to actually PATCH spoken.quest.");
    return;
  }

  const logPath = path.join(OUT_DIR, "batches.jsonl");
  const totals = { updated: 0, unchanged: 0, conflict: 0, invalid: 0, unknown_id: 0, internal: 0, other: 0 };

  for (let start = 0; start < selected.length; start += batchSize) {
    const chunk = selected.slice(start, start + batchSize);
    const body = {
      layer,
      ...(layer === "original" ? { note } : {}),
      items: chunk.map((it) => {
        if (it.nameOnly) {
          return {
            id: it.id,
            ...(it.variant ? { variant: it.variant } : {}),
            name: it.name,
            ...(it.expectedNameVersion != null ? { expectedNameVersion: it.expectedNameVersion } : {}),
          };
        }
        const entry = {
          id: it.id,
          ...(it.variant ? { variant: it.variant } : {}),
          text: it.text,
          ...(it.expectedVersion != null ? { expectedVersion: it.expectedVersion } : {}),
        };
        const nameRec = nameById.get(`${it.id}#${it.variant}`);
        if (nameRec) {
          entry.name = nameRec.name;
          if (nameRec.expectedNameVersion != null) {
            entry.expectedNameVersion = nameRec.expectedNameVersion;
          }
        }
        return entry;
      }),
    };

    const res = await apiRequest("PATCH", "/quests", body);
    const counts = {};
    const errors = [];
    for (const r of res.results || []) {
      const fieldRes = r.text || r.name;
      const st = r.error ? r.error.code : fieldRes?.status || "other";
      counts[st] = (counts[st] || 0) + 1;
      if (totals[st] !== undefined) totals[st]++;
      else totals.other++;
      if (r.error || (fieldRes?.status && !["updated", "unchanged"].includes(fieldRes.status))) {
        errors.push(r);
      }
    }

    const logEntry = {
      at: new Date().toISOString(),
      batchId: res.batchId,
      layer,
      sent: chunk.length,
      counts,
      sampleErrors: errors.slice(0, 10),
    };
    fs.appendFileSync(logPath, JSON.stringify(logEntry) + "\n");
    console.log(
      `Batch ${Math.floor(start / batchSize) + 1}: batchId=${res.batchId} sent=${chunk.length} results=${JSON.stringify(counts)}`,
    );
    if (errors.length > 0) {
      console.log(`  First error: ${JSON.stringify(errors[0])}`);
    }
  }

  console.log("\nPush complete. Totals:", totals);
  console.log(`Batch IDs saved to ${path.relative(ROOT, logPath)} (use with 'rollback <batchId>').`);
}

async function cmdRollback(positional) {
  const batchId = positional[0];
  if (!batchId) {
    console.error("Usage: node scripts/sync-spoken.mjs rollback <batchId>");
    process.exit(1);
  }
  const res = await apiRequest("POST", `/batches/${encodeURIComponent(batchId)}/restore`);
  console.log(JSON.stringify(res, null, 2));
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const { cmd, flags, positional } = parseArgs(process.argv.slice(2));

try {
  switch (cmd) {
    case "whoami":
      await cmdWhoami();
      break;
    case "pull":
      await cmdPull(flags);
      break;
    case "plan":
      await cmdPlan(flags);
      break;
    case "push":
      await cmdPush(flags);
      break;
    case "rollback":
      await cmdRollback(positional);
      break;
    default:
      console.log(`Spoken viVN Sync CLI

Commands:
  whoami                   Check SPOKEN_TOKEN permissions and limits
  pull                     Download current viVN lines from spoken.quest into .spoken-cache/
  plan [options]           Compare Viet Craft CSVs against Spoken cache and generate sync-output/plan.json
    --keyword vi|en        Keep Vietnamese (default) or English from {slowo_klucz=EN;VI}
    --layer auto|original|override
    --dir <path>           Path to Viet Craft CSV folder (default: ./viVN-vietcraft)
  push [options]           Preview or push planned updates to spoken.quest
    --layer auto|original|override
    --only all|new|update
    --source all|accept|progress|complete|gossip|followup|chatter
    --limit <N>            Push only the first N items (recommended for first test)
    --batch-size <N>       Items per PATCH request (default 500, max 1000)
    --include-names        Also update quest titles (original layer only)
    --note "..."           Edit note (original layer only)
    --yes                  Actually send PATCH requests (without this, prints preview only)
  rollback <batchId>       Undo a pushed batch via /api/v1/batches/<batchId>/restore`);
  }
} catch (err) {
  console.error("Fatal:", err.message);
  process.exit(1);
}
