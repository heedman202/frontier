// Updates data/state.json with new scores, releases and news.
// Run: node scripts/update.mjs
// Optional env: GEMINI_API_KEY, GEMINI_MODEL, GROQ_API_KEY, GROQ_MODEL.
// Without keys it still runs, using simple keyword rules instead of AI.
import { readFile, writeFile } from "node:fs/promises";

const root = new URL("..", import.meta.url);
const STATE = new URL("data/state.json", root);
const STATUS = new URL("data/status.json", root);
const FEEDS = new URL("scripts/feeds.json", root);
const EPOCH_CSV = "https://epoch.ai/data/eci_scores.csv";
const UA = "Mozilla/5.0 (compatible; FrontierTracker/1.0)";
const NOW = new Date();
const TODAY = NOW.toISOString().slice(0, 10);
const TAGS = ["Models", "Products", "Open models", "Science", "Robotics", "Research", "Tools"];
const log = (...a) => console.log("[update]", ...a);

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
const daysAgo = n => new Date(NOW - n * 864e5).toISOString().slice(0, 10);

function parseFeed(xml) {
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  return blocks.map(b => {
    let link = text(tag(b, "link"));
    if (!link) { const m = b.match(/<link[^>]*href="([^"]+)"[^>]*\/?>/i); link = m ? decode(m[1]) : ""; }
    const date = isoDate(text(tag(b, "pubDate")) || text(tag(b, "published")) || text(tag(b, "updated")) || text(tag(b, "dc:date")));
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
async function askGemini(prompt) {
  const key = process.env.GEMINI_API_KEY; if (!key) return null;
  const models = [...new Set([process.env.GEMINI_MODEL || "gemini-flash-latest", "gemini-flash-lite-latest"])];
  let last;
  for (const model of models) for (const wait of [0, 8000, 20000]) {
    if (wait) await new Promise(r => setTimeout(r, wait));
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json", temperature: 0.2 } })
    });
    if (r.ok) { const j = await r.json(); log("Gemini model:", model); return j.candidates?.[0]?.content?.parts?.map(p => p.text).join("") || ""; }
    last = "Gemini HTTP " + r.status + " (" + model + ") " + (await r.text()).replace(/\s+/g, " ").slice(0, 160);
    log(last);
    if (![429, 500, 503].includes(r.status)) break;
  }
  throw new Error(last);
}
async function askGroq(prompt) {
  const key = process.env.GROQ_API_KEY; if (!key) return null;
  const model = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";
  const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + key },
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
    const c = cat.get(lc(name));
    if (!c) { const e = { date, lab, model: name, eci }; if (open) e.open = true; S.catalog.push(e); cat.set(lc(name), e); added++; changes.push(`New score: ${name} ${eci}`); }
    else if (typeof c.eci === "number" && Math.abs(c.eci - eci) >= 0.1) { c.eci = eci; updated++; }
    const m = mods.get(lc(name));
    if (m && Math.abs((m.eci ?? 0) - eci) >= 0.1) { m.eci = eci; updated++; }
    else if (!m && date >= daysAgo(120) && eci >= (labTop[lab] || 0) - 3) { const e = { name, lab, date, eci }; if (open) e.open = true; S.models.push(e); mods.set(lc(name), e); }
  }
  S.catalog.sort((a, b) => a.date.localeCompare(b.date));
  log(`Epoch: ${rows.length} rows, ${added} new, ${updated} updated`);
} catch (e) { log("Epoch failed:", e.message); }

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

Return ONLY JSON: {"items":[{"i":0,"keep":true,"title":"short neutral headline in your own words","summary":"one or two plain sentences, only facts from the article","tag":"one of ${TAGS.join("|")}","lab":"company name if the story is about one company, else empty","impact":1,"release":null}]}
"impact": 3 = a major story most people following AI would hear about, 2 = notable, 1 = niche.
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
    if (!ai) item.rough = true;
    S.news.push(item);
    seenUrl.add(c.url); seenTitle.add(lc(title)); changes.push("News: " + title);
    const r = o.release;
    if (r && r.model && !relSeen.has(lc(r.model)) && (c.title + " " + c.desc).toLowerCase().includes(lc(r.model).split(" ")[0])) {
      S.releases.push({ date: c.date, lab: lab || c.lab || guessLab(r.model), model: clip(r.model, 80), note: clip(r.note || o.summary, 240), url: c.url, open: r.open === true });
      relSeen.add(lc(r.model)); changes.push("New release: " + r.model);
    }
  }
}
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
