// Checks data/state.json before it is published. Exits with an error if the
// data looks broken, so the workflow keeps the last good version instead.
// Run: node scripts/validate.mjs
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";

const errors = [];
const fail = m => errors.push(m);
const isDate = v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(new Date(v));
const isUrl = v => typeof v === "string" && /^https:\/\/[^\s"<>]+$/.test(v);
const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0, 10);

let S;
try { S = JSON.parse(await readFile(new URL("../data/state.json", import.meta.url), "utf8")); }
catch (e) { console.error("state.json does not parse:", e.message); process.exit(1); }

let prev = null;
try { prev = JSON.parse(execFileSync("git", ["show", "HEAD:data/state.json"], { encoding: "utf8", maxBuffer: 50e6, stdio: ["ignore", "pipe", "ignore"] })); } catch {}

// Shape
for (const k of ["models", "releases", "catalog", "news"]) if (!Array.isArray(S[k])) fail(`${k} is missing`);
if (!S.benchmarks || typeof S.benchmarks !== "object") fail("benchmarks missing");
if (!Array.isArray(S.local?.models)) fail("local.models missing");

// Values
for (const m of S.models || []) {
  if (!m.name || !m.lab) fail(`model without name/lab: ${JSON.stringify(m).slice(0, 80)}`);
  if (typeof m.eci === "number" && (m.eci < 50 || m.eci > 250)) fail(`implausible score ${m.eci} for ${m.name}`);
  if (m.priceOut != null && !(m.priceOut >= 0 && m.priceOut < 1000)) fail(`implausible price for ${m.name}`);
  if (m.date && (!isDate(m.date) || m.date > tomorrow)) fail(`bad date for ${m.name}`);
}
for (const c of S.catalog || []) {
  if (!c.model || !isDate(c.date) || c.date > tomorrow) fail(`bad catalog entry ${c.model}`);
  if (c.eci != null && (typeof c.eci !== "number" || c.eci < 0 || c.eci > 250)) fail(`bad catalog score for ${c.model}`);
}
for (const n of S.news || []) {
  if (!n.title || !isUrl(n.url) || !isDate(n.date) || n.date > tomorrow) fail(`bad news item: ${String(n.title).slice(0, 60)}`);
  if (/<script|javascript:/i.test(JSON.stringify(n))) fail(`unsafe content in news: ${String(n.title).slice(0, 60)}`);
}
for (const r of S.releases || []) {
  if (!r.model || !isDate(r.date) || r.date > tomorrow) fail(`bad release: ${r.model}`);
  if (r.url && !/^https?:\/\//.test(r.url)) fail(`bad release url: ${r.model}`);
}
for (const [k, rows] of Object.entries(S.benchmarks || {})) {
  if (!Array.isArray(rows)) { fail(`benchmark ${k} is not a list`); continue; }
  for (const b of rows) if (!b.model || !(b.score >= 0 && b.score <= 100)) fail(`bad ${k} score for ${b.model}`);
}
for (const m of S.local?.models || []) if (!m.name || !(m.memGB > 0) || m.memGB > 5000) fail(`bad local model ${m.name}`);

// Nothing important should suddenly shrink
if (prev) {
  for (const k of ["catalog", "models", "releases"]) {
    const a = prev[k]?.length || 0, b = S[k]?.length || 0;
    if (b < a * 0.9) fail(`${k} shrank from ${a} to ${b}`);
  }
  if ((S.news?.length || 0) < Math.min(10, prev.news?.length || 0)) fail("news list nearly emptied");
  const pTop = Math.max(...(prev.catalog || []).map(c => c.eci || 0)), nTop = Math.max(...(S.catalog || []).map(c => c.eci || 0));
  if (nTop < pTop - 5) fail(`top score fell from ${pTop} to ${nTop}`);
}

if (errors.length) { console.error("Validation failed:\n- " + errors.slice(0, 20).join("\n- ")); process.exit(1); }
console.log(`Validation passed: ${S.catalog.length} scored models, ${S.news.length} news, ${S.releases.length} releases.`);
