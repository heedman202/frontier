// Updates data/state.json with new scores, releases and news.
// Run: node scripts/update.mjs
// Optional env: GEMINI_API_KEY, GEMINI_MODEL, GROQ_API_KEY, GROQ_MODEL.
// Without keys it still runs, using simple keyword rules instead of AI.
import { readFile, writeFile } from "node:fs/promises";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = new URL("..", import.meta.url);
const STATE = new URL("data/state.json", root);
const STATUS = new URL("data/status.json", root);
const FEEDS = new URL("scripts/feeds.json", root);
const EPOCH_CSV = "https://epoch.ai/data/eci_scores.csv";
const UA = "Mozilla/5.0 (compatible; FrontierTracker/1.0)";
const NOW = new Date();
// Dates follow Mountain Time (the site owner's zone), so a story from 8pm on the 16th isn't filed under the 17th.
const TZ = "America/Denver";
const mtDate = d => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const TODAY = mtDate(NOW);
const TAGS = ["Models", "Products", "Open models", "Science", "Robotics", "Research", "Tools"];
const log = (...a) => console.log("[update]", ...a);
// Never hang a run: give up after 6 minutes and keep the last good data.
setTimeout(() => { console.log("[update] Took too long, stopping without saving"); process.exit(1); }, 6 * 60e3).unref();

/* ---------- helpers ---------- */
async function get(url, ms = 20000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { headers: { "user-agent": UA, accept: "*/*" }, signal: ctl.signal, redirect: "follow" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.text();
  } finally { clearTimeout(t); }
}
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", mdash: "—", ndash: "–" };
const decode = s => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e.toLowerCase()] ?? m);
const text = s => decode(String(s || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const tag = (xml, name) => { const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i")); return m ? m[1] : ""; };
const isoDate = v => { const d = new Date(v); return isNaN(d) ? null : d.toISOString().slice(0, 10); };
const lc = s => String(s || "").toLowerCase().trim();
const clip = (s, n) => { s = String(s || "").trim(); return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, "") + "…" : s; };
const newsDate = v => { const d = new Date(v); if (isNaN(d)) return null; const s = mtDate(d); return s > TODAY ? TODAY : s; };
const daysAgo = n => new Date(NOW - n * 864e5).toISOString().slice(0, 10);

function parseFeed(xml) {
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  return blocks.map(b => {
    let link = text(tag(b, "link"));
    if (!link) { const m = b.match(/<link[^>]*href="([^"]+)"[^>]*\/?>/i); link = m ? decode(m[1]) : ""; }
    const date = newsDate(text(tag(b, "pubDate")) || text(tag(b, "published")) || text(tag(b, "updated")) || text(tag(b, "dc:date")));
    return { title: text(tag(b, "title")), url: link, date, desc: clip(text(tag(b, "description")) || text(tag(b, "summary")) || text(tag(b, "content")), 400) };
  }).filter(x => x.title && /^https?:\/\//.test(x.url) && x.date);
}

function parseCSV(csv) {
  const rows = []; let row = [], f = "", q = false;
  for (let i = 0; i < csv.length; i++) {
    const c = csv[i];
    if (q) { if (c === '"') { if (csv[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(f); f = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && csv[i + 1] === "\n") i++; row.push(f); rows.push(row); row = []; f = ""; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  const [head, ...body] = rows.filter(r => r.length > 1);
  return body.map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

/* ---------- labs ---------- */
const ORG = { "Google DeepMind": "Google", "Google": "Google", "Meta AI": "Meta", "Mistral AI": "Mistral", "Z.ai (Zhipu AI)": "Z.ai", "Microsoft Research": "Microsoft", "Nvidia": "NVIDIA", "Technology Innovation Institute": "TII", "MosaicML": "Databricks" };
const BYNAME = [[/^palm/i, "Google"], [/^(qwen|codeqwen|qwq)/i, "Alibaba"], [/^deepseek/i, "DeepSeek"], [/^gpt|^o\d/i, "OpenAI"], [/^claude/i, "Anthropic"], [/^(gemini|gemma)/i, "Google"], [/^(llama|muse)/i, "Meta"], [/^grok/i, "xAI"], [/^kimi/i, "Moonshot"], [/^glm|^chatglm/i, "Z.ai"]];
function epochLab(r) {
  const o = (r.Organization || "").split(",")[0].trim();
  if (o) return ORG[o] || o;
  for (const [re, lab] of BYNAME) if (re.test(r["Display name"] || "")) return lab;
  return "Others";
}
const LAB_WORDS = [[/\b(openai|chatgpt|gpt-\d|sora|codex)\b/i, "OpenAI"], [/\b(anthropic|claude)\b/i, "Anthropic"], [/\b(google|gemini|deepmind|gemma|alphafold)\b/i, "Google"], [/\b(meta|llama|muse)\b/i, "Meta"], [/\b(xai|grok)\b/i, "xAI"], [/\bdeepseek\b/i, "DeepSeek"], [/\b(alibaba|qwen)\b/i, "Alibaba"], [/\b(moonshot|kimi)\b/i, "Moonshot"], [/\bmistral\b/i, "Mistral"], [/\bnvidia\b/i, "NVIDIA"], [/\b(microsoft|copilot)\b/i, "Microsoft"], [/\b(amazon|aws|bedrock)\b/i, "Amazon"]];
const guessLab = s => { for (const [re, lab] of LAB_WORDS) if (re.test(s)) return lab; return ""; };

/* ---------- AI ---------- */
// A model that hit its daily free limit is skipped for 3 hours (remembered across rounds of the same run).
const QUOTA_FILE = join(tmpdir(), "frontier-gemini-quota.json");
const quota = (() => { try { return JSON.parse(readFileSync(QUOTA_FILE, "utf8")); } catch { return {}; } })();
const overLimit = m => quota[m] && Date.now() - quota[m] < 3 * 3600e3;
async function askGemini(prompt) {
  const key = process.env.GEMINI_API_KEY; if (!key) return null;
  const all = [...new Set([process.env.GEMINI_MODEL || "gemini-flash-latest", "gemini-flash-lite-latest"])];
  const models = all.filter(m => !overLimit(m)); if (!models.length) models.push(all[all.length - 1]);
  let last;
  for (const model of models) for (const wait of [0, 6000]) {
    if (wait) await new Promise(r => setTimeout(r, wait));
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST", signal: AbortSignal.timeout(40000), headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json", temperature: 0.2 } })
    });
    if (r.ok) { const j = await r.json(); log("Gemini model:", model); return j.candidates?.[0]?.content?.parts?.map(p => p.text).join("") || ""; }
    const body = await r.text();
    last = "Gemini HTTP " + r.status + " (" + model + ") " + body.replace(/\s+/g, " ").slice(0, 160);
    log(last);
    if (r.status === 429 && /quota/i.test(body)) { quota[model] = Date.now(); try { writeFileSync(QUOTA_FILE, JSON.stringify(quota)); } catch {} break; }
    if (![429, 500, 503].includes(r.status)) break;
  }
  throw new Error(last);
}
async function askGroq(prompt) {
  const key = process.env.GROQ_API_KEY; if (!key) return null;
  const model = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";
  const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST", signal: AbortSignal.timeout(60000), headers: { "content-type": "application/json", authorization: "Bearer " + key },
    body: JSON.stringify({ model, temperature: 0.2, response_format: { type: "json_object" }, messages: [{ role: "user", content: prompt }] })
  });
  if (!r.ok) throw new Error("Groq HTTP " + r.status + " " + (await r.text()).slice(0, 200));
  const j = await r.json();
  return j.choices?.[0]?.message?.content || "";
}
async function askAI(prompt) {
  for (const [name, fn] of [["Gemini", askGemini], ["Groq", askGroq]]) {
    try { const out = await fn(prompt); if (out) { log("AI:", name); return JSON.parse(out.replace(/^```(?:json)?|```$/g, "").trim()); } }
    catch (e) { log(name, "failed:", e.message); }
  }
  return null;
}

const OFFTOPIC = /\b(russia\w*|ukrain\w*|china|chinese government|israel|gaza|iran|war|military|pentagon|police|crime|scam\w*|fraud|jobs report|unemployment|trump|biden|harris|senate|congress|election|lawsuit|sues|sued|court|judge|regulat\w*|legislat\w*|bill|policy|government|tariff|export control|antitrust|ftc|doj|stock|shares|ipo|valuation|raises \$|funding round|layoffs?|podcast|opinion|deal of the day|black friday|% off)\b/i;
const ONTOPIC = /\b(ai|a\.i\.|model|llm|gpt|claude|gemini|llama|qwen|deepseek|grok|kimi|mistral|robot\w*|agent\w*|chatbot|machine learning|neural|open[- ]weights?|open[- ]source|benchmark|reasoning)\b/i;
const NOT_ENGLISH = /\b(und|der|die|das|mit|für|neues|eine?n?|über)\b/gi;
const PROMO = /^(how|why) [A-Z][\w.&' -]+ (turns|uses|built|builds|transforms|scales|powers)|\b(sponsored|partner content|in partnership with|webinar|modernizing enterprise|data security an advantage)\b/i;
function heuristic(items) {
  const seen = [];
  const words = s => new Set(lc(s).replace(/[^a-z0-9 ]/g, " ").split(" ").filter(w => w.length > 3));
  return items.map((x, i) => {
    const t = x.title + " " + x.desc;
    const w = words(x.title);
    const dup = seen.some(o => { let n = 0; for (const a of w) if (o.has(a)) n++; return n >= Math.max(3, Math.min(w.size, o.size) * 0.6); });
    const keep = ONTOPIC.test(t) && !OFFTOPIC.test(t) && !PROMO.test(x.title) && (x.title.match(NOT_ENGLISH) || []).length + (/[äöüß]/i.test(x.title) ? 1 : 0) < 2 && !dup;
    if (keep) seen.push(w);
    const tagv = /robot/i.test(t) ? "Robotics" : /open[- ]?(weights?|source)|hugging face|download/i.test(t) ? "Open models" : /protein|biolog|medic|health|math|physics|chemistr|scien/i.test(t) ? "Science" : /research|paper|study|researchers/i.test(t) ? "Research" : /\b(model|gpt-?\d|gemini \d|claude \w+ \d|llama \d|qwen\d?)\b/i.test(t) ? "Models" : /launch|rolls? out|available|app|feature|introduc/i.test(t) ? "Products" : "Tools";
    return { i, keep, title: x.title, summary: clip(x.desc.split(/(?<=[.!?])\s/).slice(0, 2).join(" "), 300), tag: tagv, lab: x.lab || guessLab(t), impact: x.lab ? 2 : 1, release: null };
  });
}

/* ---------- main ---------- */
const S = JSON.parse(await readFile(STATE, "utf8"));
const before = JSON.stringify({ ...S, lastRefresh: 0, asOf: 0, log: 0 });
S.models ||= []; S.releases ||= []; S.catalog ||= []; S.news ||= []; S.log ||= [];
const changes = [];

// 1. Epoch capability scores
try {
  const rows = parseCSV(await get(EPOCH_CSV));
  const cat = new Map(); for (const c of S.catalog) { cat.set(lc(c.model), c); for (const a of c.also || []) cat.set(lc(a), { also: true }); }
  const labTop = {}; for (const m of S.models) if (typeof m.eci === "number") labTop[m.lab] = Math.max(labTop[m.lab] || 0, m.eci);
  const mods = new Map(S.models.map(m => [lc(m.name), m]));
  let added = 0, updated = 0;
  for (const r of rows) {
    const name = (r["Display name"] || r.Model || "").trim(), eci = Math.round(parseFloat(r.eci) * 10) / 10, date = isoDate(r.date);
    if (!name || !isFinite(eci) || !date) continue;
    const lab = epochLab(r), open = r["Accessibility group"] === "Open weights";
    const lo = Math.round(parseFloat(r.eci_ci_low) * 10) / 10, hi = Math.round(parseFloat(r.eci_ci_high) * 10) / 10;
    const c0 = cat.get(lc(name)); if (c0 && !c0.also && isFinite(lo) && isFinite(hi)) { c0.lo = lo; c0.hi = hi; }
    const c = c0;
    if (!c) { const e = { date, lab, model: name, eci }; if (open) e.open = true; S.catalog.push(e); cat.set(lc(name), e); added++; changes.push(`New score: ${name} ${eci}`); }
    else if (typeof c.eci === "number" && Math.abs(c.eci - eci) >= 0.1) { c.eci = eci; updated++; }
    const m = mods.get(lc(name));
    if (m && Math.abs((m.eci ?? 0) - eci) >= 0.1) { m.eci = eci; updated++; }
    else if (!m && date >= daysAgo(120) && eci >= (labTop[lab] || 0) - 3) { const e = { name, lab, date, eci }; if (open) e.open = true; S.models.push(e); mods.set(lc(name), e); }
  }
  S.catalog.sort((a, b) => a.date.localeCompare(b.date));
  log(`Epoch: ${rows.length} rows, ${added} new, ${updated} updated`);
} catch (e) { log("Epoch failed:", e.message); }

// Match a name from another source to a model name we already know.
const norm = s => lc(s).replace(/\b(high|medium|low|xhigh|max|thinking|preview|fallback)\b/g, "").replace(/[^a-z0-9]/g, "");
const knownNames = () => [...new Set([...S.models.map(m => m.name), ...S.catalog.flatMap(c => [c.model, ...(c.also || [])])])];
function matchName(raw) {
  const n = norm(raw); if (!n) return null;
  const known = knownNames();
  let hit = known.find(k => norm(k) === n);
  if (!hit) { const n2 = n.replace(/10$/, ""); hit = known.find(k => norm(k) === n2); }
  if (!hit) hit = known.filter(k => norm(k).length >= 8 && norm(k).length >= n.length * 0.7 && n.startsWith(norm(k))).sort((a, b) => norm(b).length - norm(a).length)[0];
  return hit || null;
}

// 1b. Prices from OpenRouter's public model list
try {
  const list = JSON.parse(await get("https://openrouter.ai/api/v1/models")).data || [];
  const byName = new Map();
  for (const m of list) {
    if (String(m.id).includes(":")) continue;
    const name = String(m.name || "").replace(/^[^:]+:\s*/, "");
    const pin = parseFloat(m.pricing?.prompt) * 1e6, pout = parseFloat(m.pricing?.completion) * 1e6;
    if (!(pin > 0 && pout > 0) || pout < pin || pout / pin > 20) continue;
    byName.set(norm(name), { pin: Math.round(pin * 1000) / 1000, pout: Math.round(pout * 1000) / 1000 });
  }
  let n = 0;
  for (const m of S.models) {
    const p = byName.get(norm(m.name)); if (!p) continue;
    if (m.priceIn !== p.pin || m.priceOut !== p.pout) {
      if (m.priceOut != null) changes.push(`Price: ${m.name} $${m.priceIn}/$${m.priceOut} → $${p.pin}/$${p.pout}`);
      m.priceIn = p.pin; m.priceOut = p.pout; n++;
    }
  }
  log(`Prices: ${byName.size} listed, ${n} updated`);
} catch (e) { log("Prices failed:", e.message); }

// 1c. Test results: ARC-AGI-2 and GPQA Diamond from Epoch, HLE-Diamond from Scale
function topRows(rows, max = 12) {
  const best = new Map();
  for (const r of rows) {
    const model = matchName(r.name); if (!model || !(r.score > 0)) continue;
    const prev = best.get(model); if (!prev || r.score > prev.score) best.set(model, { model, lab: r.lab, score: Math.round(r.score * 10) / 10 });
  }
  return [...best.values()].sort((a, b) => b.score - a.score).slice(0, max);
}
const BENCH_SRC = { hle: ["Scale SEAL", "https://labs.scale.com/leaderboard/hle-diamond"], arc: ["Epoch AI (ARC Prize data)", "https://epoch.ai/benchmarks"], gpqa: ["Epoch AI", "https://epoch.ai/benchmarks/gpqa-diamond"], swe: ["Epoch AI", "https://epoch.ai/benchmarks/swe-bench-verified"], fm: ["Epoch AI", "https://epoch.ai/frontiermath"] };
function setBench(k, rows) {
  if (rows.length < 3) return log(`Tests ${k}: too few rows, kept old results`);
  S.benchMeta ||= {}; S.benchMeta[k] = { source: BENCH_SRC[k][0], url: BENCH_SRC[k][1], checked: TODAY };
  const old = JSON.stringify(S.benchmarks[k] || []);
  S.benchmarks[k] = rows;
  if (JSON.stringify(rows) !== old) { const top = rows[0]; changes.push(`Test results updated: ${k} (top: ${top.model} ${top.score}%)`); }
  log(`Tests ${k}: ${rows.length} rows`);
}
S.benchmarks ||= {};
try {
  const { execFileSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const zip = tmpdir() + "/epoch_benchmarks.zip";
  const r = await fetch("https://epoch.ai/data/benchmark_data.zip", { headers: { "user-agent": UA }, signal: AbortSignal.timeout(60000) });
  if (!r.ok) throw new Error("HTTP " + r.status);
  await writeFile(zip, Buffer.from(await r.arrayBuffer()));
  const csv = f => parseCSV(execFileSync("unzip", ["-p", zip, f], { encoding: "utf8", maxBuffer: 50e6 }));
  const lab = r => ORG[(r.Organization || "").split(",")[0].trim()] || (r.Organization || "").split(",")[0].trim();
  setBench("arc", topRows(csv("arc_agi_2_external.csv").map(r => ({ name: (r.Name || r["Model version"]).replace(/\s*\(.*?\)\s*$/, ""), lab: lab(r), score: parseFloat(r.Score) * 100 }))));
  const clean = v => v.replace(/_[a-z0-9-]+$/i, "").replace(/-\d{4}-\d{2}-\d{2}$/, "").replace(/-(\d{8})$/, "").replace(/-/g, " ");
  setBench("swe", topRows(csv("swe_bench_verified.csv").map(r => ({ name: clean(r["Model version"]), lab: lab(r), score: parseFloat(r.mean_score) * 100 }))));
  setBench("fm", topRows(csv("frontiermath.csv").map(r => ({ name: clean(r["Model version"]), lab: lab(r), score: parseFloat(r.mean_score) * 100 }))));
  // METR: how long a task (in human time) an AI can finish half the time
  const pretty = v => clean(v).replace(/\b(gpt|o\d)\b/gi, m => m.toUpperCase()).replace(/\b([a-z])/g, m => m.toUpperCase());
  const metr = csv("metr_time_horizons_external.csv").map(r => {
    const h50 = parseFloat(r["Time horizon"]), date = isoDate(r["Release date"]);
    if (!(h50 > 0) || !date) return null;
    const name = matchName(clean(r["Model version"])) || pretty(r["Model version"]);
    return { name, lab: lab(r), date, h50: Math.round(h50 * 10) / 10, h80: Math.round(parseFloat(r["Time Horizon (80%)"]) * 10) / 10 || null, lo: Math.round(parseFloat(r.CI_low) * 10) / 10 || null, hi: Math.round(parseFloat(r.CI_high) * 10) / 10 || null, version: r["METR version"] || "" };
  }).filter(Boolean);
  if (metr.length >= 10) { const before = JSON.stringify(S.metr || []); S.metr = metr.sort((a, b) => a.date.localeCompare(b.date)); if (JSON.stringify(S.metr) !== before) changes.push(`METR task horizons: ${metr.length} models`); log(`METR: ${metr.length} rows`); }
  setBench("gpqa", topRows(csv("gpqa_diamond.csv").map(r => ({ name: r["Model version"].replace(/_[a-z0-9-]+$/i, "").replace(/-/g, " "), lab: lab(r), score: parseFloat(r.mean_score) * 100 }))));
} catch (e) { log("Epoch tests failed:", e.message); }
try {
  const html = (await get("https://labs.scale.com/leaderboard/hle-diamond")).replace(/\\"/g, '"');
  const LABN = { anthropic: "Anthropic", openai: "OpenAI", google: "Google", meta: "Meta", xai: "xAI", deepseek: "DeepSeek", alibaba: "Alibaba", moonshot: "Moonshot", zai: "Z.ai", mistral: "Mistral", minimax: "MiniMax", nvidia: "NVIDIA", thinkingmachines: "Thinking Machines", amazon: "Amazon" };
  const rows = [...html.matchAll(/"model":"([^"]+)","version":"[^"]+","rank":\d+,"score":([\d.]+)[^}]*?"company":"([^"]*)"/g)]
    .map(m => ({ name: m[1].replace(/\s+(high|medium|low|xhigh|max|thinking)$/i, ""), score: parseFloat(m[2]), lab: LABN[m[3]] || m[3] }));
  setBench("hle", topRows(rows));
} catch (e) { log("Scale HLE failed:", e.message); }

// 1d. New open models people can run themselves, from Hugging Face
// Memory at 4-bit compression (how Ollama and LM Studio usually run them): ~0.6 GB per billion parameters, plus ~1 GB.
function sizeFromName(id) { const m = [...String(id).matchAll(/(?:^|[-_ /.])(\d+(?:\.\d+)?)\s*([BT])(?![a-z])/gi)].map(x => parseFloat(x[1]) * (x[2].toUpperCase() === "T" ? 1000 : 1)); return m.length ? Math.max(...m) : null; }
const memFor = b => Math.round((b * 0.6 + 1) * 10) / 10;
const tierFor = g => g <= 6 ? "phone" : g <= 12 ? "laptop16" : g <= 26 ? "laptop32" : g <= 110 ? "workstation" : "server";
S.local ||= {}; S.local.models ||= [];
try {
  const ORGS = { Qwen: "Alibaba", google: "Google", "meta-llama": "Meta", facebook: "Meta", "deepseek-ai": "DeepSeek", mistralai: "Mistral", moonshotai: "Moonshot", "zai-org": "Z.ai", nvidia: "NVIDIA", microsoft: "Microsoft", openai: "OpenAI", "ibm-granite": "IBM", allenai: "Ai2", MiniMaxAI: "MiniMax", thinkingmachines: "Thinking Machines", amazon: "Amazon", tencent: "Tencent", LiquidAI: "Liquid AI", HuggingFaceTB: "Hugging Face" };
  const have = new Set(S.local.models.flatMap(m => [norm(m.name), lc(m.url)]));
  const SKIP = /(gguf|awq|gptq|fp8|fp4|nvfp4|int4|int8|mlx|bnb|exl2|onnx|base|lora|adapter|draft|eagle|mtp|reward|guard|embed|rerank|vision-encoder|tokenizer|docling|ocr|parse|gui|med|cell|bio|drive|robot|asr|tts|speech|voice|audio|safety|decision|research|distill|molmo|uncensor|ablit|oblit)/i;
  let cands = [];
  await Promise.all(Object.entries(ORGS).map(async ([org, labName]) => {
    try {
      const list = JSON.parse(await get(`https://huggingface.co/api/models?author=${org}&sort=createdAt&direction=-1&limit=15`));
      for (const m of list) {
        const date = isoDate(m.createdAt);
        if (!date || date < daysAgo(45) || SKIP.test(m.id) || !["text-generation", "image-text-to-text", "any-to-any"].includes(m.pipeline_tag)) continue;
        if ((m.likes || 0) < 150) continue;
        const url = "https://huggingface.co/" + m.id;
        if (have.has(lc(url)) || have.has(norm(m.id.split("/")[1]))) continue;
        cands.push({ id: m.id, url, date, lab: labName, likes: m.likes || 0 });
      }
    } catch (e) { log(`HF ${org} failed:`, e.message); }
  }));
  cands = cands.sort((a, b) => b.likes - a.likes).slice(0, 6);
  for (const c of cands) {
    try {
      const info = JSON.parse(await get(`https://huggingface.co/api/models/${c.id}?expand[]=safetensors&expand[]=cardData`));
      const total = info.safetensors?.total;
      if (total) c.params = total >= 1e12 ? (total / 1e12).toFixed(1).replace(/\.0$/, "") + "T" : Math.round(total / 1e9) + "B";
      const named = sizeFromName(c.id);
      if (named) c.params = named >= 1000 ? (named / 1000).toFixed(1).replace(/\.0$/, "") + "T" : named + "B";
      const b = named || (total ? total / 1e9 : 0);
      if (b) c.memGB = memFor(b);
      c.license = String(info.cardData?.license || "").replace(/^other$/, "custom");
    } catch (e) { log(`HF info ${c.id} failed:`, e.message); }
  }
  cands = cands.filter(c => c.memGB);
  if (cands.length) {
    const ai = await askAI(`You help pick open AI models for a beginner-friendly "run AI on your own computer" list. Today is ${TODAY}.
Candidates from Hugging Face (JSON): ${JSON.stringify(cands.map((c, i) => ({ i, id: c.id, lab: c.lab, params: c.params, license: c.license, date: c.date })))}
Keep only a lab's main general-purpose chat or assistant models that a normal person would download to talk to (like Qwen, Gemma, Llama, gpt-oss, Mistral, Inkling or Nemotron chat models). Drop everything else: fine-tunes, research checkpoints, specialist models (documents, OCR, screen control, medicine, biology, driving, robotics, coding-only, math-only), safety classifiers, and speech-only or image-only models. When unsure, drop it.
Return ONLY JSON: {"items":[{"i":0,"keep":true,"name":"friendly model name","goodAt":"one plain sentence on what it is good for","active":"active parameters like 3B if it is a mixture-of-experts model and you are sure, else empty"}]}
Never invent facts.`);
    if (!ai) log("Local models: AI unavailable, will try again next run");
    const out = Array.isArray(ai?.items) ? ai.items : [].map((c, i) => ({ i, keep: c.likes >= 150 && !/(docling|med|code|coder|ocr|vision|audio|speech|tts|asr|math|guard|safety)/i.test(c.id), name: c.id.split("/")[1], goodAt: `A new open model from ${c.lab}.`, active: "" }));
    for (const o of out) {
      const c = cands[o?.i]; if (!c || !o.keep) continue;
      const g = c.memGB, tier = tierFor(g);
      const name = clip(o.name || c.id.split("/")[1], 60);
      if (have.has(norm(name))) continue;
      const cat = S.catalog.find(x => norm(x.model) === norm(name));
      const e = { name, lab: c.lab, date: c.date, license: clip(c.license || "", 40), params: c.params || "", active: clip(o.active || "", 12), memGB: g, memEstimated: true, tier, goodAt: clip(o.goodAt || "", 200), url: c.url };
      if (cat?.eci) e.eci = cat.eci;
      S.local.models.push(e); have.add(norm(name)); changes.push(`Local model: ${name} (${tier})`);
    }
  }
  log(`Local models: ${cands.length} candidates checked`);
  // Keep scores current: pick up Epoch scores that arrive after a model was added.
  for (const m of S.local.models) {
    // Exact catalog names only. Catalog "also" names group smaller siblings for the release timeline
    // (gpt-oss-20b sits under gpt-oss-120b), so they must never lend their score to the small model.
    const n = norm(m.name), cat = S.catalog.find(x => norm(x.model) === n);
    if (cat?.eci && cat.eci !== m.eci) { m.eci = cat.eci; changes.push(`Local model score: ${m.name} ${cat.eci}`); }
  }
} catch (e) { log("Local models failed:", e.message); }

// 2. News feeds
const feeds = JSON.parse(await readFile(FEEDS, "utf8"));
const seenUrl = new Set(S.news.map(n => n.url)), seenTitle = new Set(S.news.map(n => lc(n.title)));
let cands = [];
// With an AI key, redo stories that were added by the keyword rules.
if (process.env.GEMINI_API_KEY || process.env.GROQ_API_KEY) {
  const rough = S.news.filter(n => n.rough && n.date >= daysAgo(3));
  if (rough.length) {
    S.news = S.news.filter(n => !rough.includes(n));
    for (const n of rough) { seenUrl.delete(n.url); seenTitle.delete(lc(n.title)); cands.push({ title: n.title, url: n.url, date: n.date, desc: n.summary, source: n.source, lab: "" }); }
    log(`Redoing ${rough.length} stories with AI`);
  }
}
await Promise.all(feeds.map(async f => {
  try {
    const items = parseFeed(await get(f.url)).filter(x => x.date >= daysAgo(3) && x.date <= TODAY);
    for (const x of items) if (!seenUrl.has(x.url) && !seenTitle.has(lc(x.title))) cands.push({ ...x, source: f.name, lab: f.lab || "" });
    log(`Feed ${f.name}: ${items.length} recent`);
  } catch (e) { log(`Feed ${f.name} failed:`, e.message); }
}));
const uniq = new Map(); for (const c of cands) if (!uniq.has(c.url)) uniq.set(c.url, c);
cands = [...uniq.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 40);

if (cands.length) {
  const recent = S.news.slice(0, 40).map(n => n.title);
  const prompt = `You curate a beginner-friendly AI news page. Today is ${TODAY}.
Here are new articles (JSON). For each one decide whether to keep it, and write plain-English text a non-expert understands.

Keep only stories about what AI can do or what was built: new models, product launches, research, science, robotics, open models, developer tools.
Drop: politics, regulation, government, lawsuits, elections, funding, stocks, deals and sales, opinion pieces, how-to guides, listicles, podcasts.
Drop a story if it covers the same event as another kept story in this list, or as one of these already published headlines: ${JSON.stringify(recent)}

Articles:
${JSON.stringify(cands.map((c, i) => ({ i, source: c.source, date: c.date, title: c.title, text: c.desc })))}

Return ONLY JSON: {"items":[{"i":0,"keep":true,"title":"short neutral headline in your own words","summary":"one or two plain sentences, only facts from the article","why":"for impact 2 or 3, one plain sentence on why it matters for what AI can do; else empty","status":"confirmed if it is an official announcement or a published result, reported if it rests on leaks, rumors or unverified claims","tag":"one of ${TAGS.join("|")}","lab":"company name if the story is about one company, else empty","impact":1,"release":null}]}
"impact": how much the story matters. Judge by the event's real size, never by its topic or how much it is being talked about.
3 = BIG. Use it rarely: most days have no 3 at all, some days one, almost never more than two. The test: within a day or two, would nearly everyone who keeps up with AI know about this, and would they still remember it a month from now? If you hesitate, it is a 2.
  The kind of thing that earns a 3: a new top model from a leading lab, a big jump on the hardest tests or a first-ever result, a major safety failure or security breach with real-world damage at large scale, a breakthrough that changes what AI can do, or a launch that lets AI do something big it could not do before (for example AI that can operate a whole computer for you by voice): a leap in what AI can do counts as much as a new model. Treat these as illustrations of that scale, not a checklist: anything else of the same size can be a 3, and stories in these same areas are usually not 3s.
  Not a 3, however hot the topic: everyday security stories (a new vulnerability, a scam or hacking technique, a warning, a report or survey), small model updates or new versions of existing models, new features that only add convenience or catch up with what other AI already does, product tweaks, partnerships, benchmark results that are not a big leap, demos, rumors and leaks, and anything only one niche cares about.
2 = notable: worth knowing for people who follow AI, but not headline news.
1 = niche or minor.
"release": only when the article announces that a company released a new AI model: {"model":"exact model name","open":true if anyone can download the weights,"note":"one plain sentence on what it is"}. Otherwise null.
Never invent facts, numbers or names.`;
  const ai = await askAI(prompt);
  const out = Array.isArray(ai?.items) ? ai.items : heuristic(cands);
  if (!ai) log("No AI available; using keyword rules");
  const relSeen = new Set(S.releases.map(r => lc(r.model)));
  for (const o of out) {
    const c = cands[o?.i]; if (!c || !o.keep) continue;
    const title = clip(o.title || c.title, 160);
    if (seenTitle.has(lc(title)) || seenUrl.has(c.url)) continue;
    const lab = o.lab ? String(o.lab).trim() : "";
    const item = { date: c.date, title, source: c.source, url: c.url, summary: clip(o.summary || c.desc, 320), tag: TAGS.includes(o.tag) ? o.tag : "Research", lab, impact: [1, 2, 3].includes(o.impact) ? o.impact : 1 };
    if (ai) { if (o.why && item.impact >= 2) item.why = clip(o.why, 220); if (o.status === "reported") { item.status = "reported"; if (item.impact > 2) item.impact = 2; } } else item.rough = true;
    S.news.push(item);
    seenUrl.add(c.url); seenTitle.add(lc(title)); changes.push("News: " + title);
    const r = o.release;
    if (r && r.model && !relSeen.has(lc(r.model)) && (c.title + " " + c.desc).toLowerCase().includes(lc(r.model).split(" ")[0])) {
      S.releases.push({ date: c.date, lab: lab || c.lab || guessLab(r.model), model: clip(r.model, 80), note: clip(r.note || o.summary, 240), url: c.url, open: r.open === true });
      relSeen.add(lc(r.model)); changes.push("New release: " + r.model);
    }
  }
}
for (const n of S.news) if (n.date > TODAY) n.date = TODAY;
S.news.sort((a, b) => b.date.localeCompare(a.date) || (b.impact || 1) - (a.impact || 1));
S.news = S.news.slice(0, 150);
S.releases.sort((a, b) => b.date.localeCompare(a.date));

// 3. Save
const changed = JSON.stringify({ ...S, lastRefresh: 0, asOf: 0, log: 0 }) !== before;
const status = { checkedAt: NOW.toISOString(), updatedAt: S.lastRefresh };
if (changed) {
  S.asOf = TODAY; S.lastRefresh = NOW.toISOString(); status.updatedAt = S.lastRefresh;
  S.log = [...S.log, { at: S.lastRefresh, summary: clip(`${changes.length} updates: ${changes.slice(0, 4).join("; ")}`, 300) }].slice(-20);
  await writeFile(STATE, JSON.stringify(S, null, 1) + "\n");
}
await writeFile(STATUS, JSON.stringify(status) + "\n");
log(changed ? `Saved ${changes.length} changes` : "Nothing new");
