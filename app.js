"use strict";
/* Animation Studio: phone app.
 * Data lives in your PRIVATE GitHub repo (characters/, projects/, jobs/, status/, trends.json);
 * renders run there with GitHub Actions. Your access key is kept only in this browser's storage
 * on this phone and is sent only to api.github.com. */

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const h = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const page = () => $("#page");
const KEY = "animstudio.cfg";
let KIT = null, TIMER = null, AITIMER = null, AITICK = null;

function toast(msg, kind = "") {
  const el = document.createElement("div");
  el.className = `toast ${kind}`; el.textContent = msg; $("#toasts").appendChild(el);
  setTimeout(() => el.remove(), kind === "bad" ? 7000 : 3500);
}
const ago = (ts) => { if (!ts) return ""; const d = Date.now() / 1000 - ts; if (d < 60) return "just now"; if (d < 3600) return `${Math.floor(d / 60)} min ago`; if (d < 86400) return `${Math.floor(d / 3600)} h ago`; return `${Math.floor(d / 86400)} d ago`; };

// ------------------------------------------------------------------ settings (this phone only)
function cfg() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } }
function saveCfg(c) { localStorage.setItem(KEY, JSON.stringify(c)); }

// ------------------------------------------------------------------ GitHub API
class GHError extends Error { constructor(msg, status) { super(msg); this.status = status; } }

async function gh(path, { method = "GET", body, accept } = {}) {
  const c = cfg();
  if (!c.token) throw new GHError("Add your GitHub access key in Settings first.", 0);
  const r = await fetch("https://api.github.com" + path, {
    method, cache: "no-store", referrerPolicy: "no-referrer",
    headers: { Authorization: `Bearer ${c.token}`, Accept: accept || "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28",
      ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 404) return null;
  if (!r.ok) {
    let msg = `GitHub said ${r.status}`;
    try { msg += ": " + (await r.json()).message; } catch { /* ignore */ }
    if (r.status === 401) msg = "GitHub rejected the access key (expired or wrong?). Update it in Settings.";
    if (r.status === 403) msg += " (check the key's permissions: Contents read & write, Actions read)";
    throw new GHError(msg, r.status);
  }
  if (accept && accept !== "application/vnd.github+json") return r;
  const text = r.status === 204 ? "" : await r.text();          // some answers (e.g. saving a secret) have no body
  return text ? JSON.parse(text) : {};
}
const repoPath = () => { const c = cfg(); return `/repos/${encodeURIComponent(c.owner)}/${encodeURIComponent(c.repo)}`; };

function b64encode(str) {
  const bytes = new TextEncoder().encode(str); let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
function b64decode(b64) { return new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, "")), (c) => c.charCodeAt(0))); }

async function readJSON(path) {
  const r = await gh(`${repoPath()}/contents/${path}`);
  if (!r || Array.isArray(r)) return null;
  return { data: JSON.parse(b64decode(r.content)), sha: r.sha };
}
// Commits name the owner's private GitHub "noreply" address, never the account's real e-mail
// (without this, GitHub stamps app commits with the account's primary e-mail address).
function identity() { const o = (cfg().owner || "").trim(); return { name: o || "Animation Studio", email: `${o || "animation-studio"}@users.noreply.github.com` }; }
// Every write needs the file's current version ("sha"). The cloud commits to the same branch (sometimes the same
// file) at any moment, and GitHub can briefly hand out a stale version right after a commit, so a write may be
// refused with 409 or 422. Writes therefore go one at a time (a double tap can't race itself), and a refused
// write reads the file again and retries with back-off. With an explicit sha (null = "must be a new file") a
// conflict is final: that caller asked not to overwrite.
let WRITES = Promise.resolve();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CONFLICT = [409, 422], TRANSIENT = [500, 502, 503, 504];
function writeJSON(path, data, message, sha) {
  const job = WRITES.then(() => writeNow(path, data, message, sha));
  WRITES = job.catch(() => {});
  return job;
}
async function writeNow(path, data, message, sha, tries = 6) {
  const who = identity(), content = b64encode(JSON.stringify(data, null, 1) + "\n"), blind = sha === undefined;
  for (let attempt = 1; ; attempt++) {
    try {
      if (blind) { const cur = await gh(`${repoPath()}/contents/${path}`); sha = cur && !Array.isArray(cur) ? cur.sha : null; }
      return await gh(`${repoPath()}/contents/${path}`, { method: "PUT", body: { message, content, committer: who, author: who, ...(sha ? { sha } : {}) } });
    } catch (e) {
      const again = e instanceof GHError ? (TRANSIENT.includes(e.status) || (blind && CONFLICT.includes(e.status))) : e instanceof TypeError;
      if (!again || attempt >= tries) {
        if (e instanceof GHError && CONFLICT.includes(e.status))
          throw new GHError(`GitHub was busy saving other changes to ${path} and refused this one ${attempt} times. Nothing was lost: try again in a minute.`, e.status);
        throw e;
      }
      await sleep(Math.min(8000, 600 * 2 ** (attempt - 1)) + Math.random() * 500);
    }
  }
}
async function listDir(path) { const r = await gh(`${repoPath()}/contents/${path}`); return Array.isArray(r) ? r.filter((f) => f.name.endsWith(".json")) : []; }

async function characters() {
  const files = await listDir("characters");
  const all = await Promise.all(files.map((f) => readJSON(f.path).then((x) => x && x.data).catch(() => null)));
  const out = {}; for (const c of all) if (c && c.id) out[c.id] = c; return out;
}

// ------------------------------------------------------------------ prompts (same text as the desktop app)
async function kit() { if (!KIT) { const r = await fetch("kit.json", { cache: "no-cache" }); KIT = await r.json(); } return KIT; }
const fmtNum = (n) => String(+(+n).toFixed(4));
function buildPrompt(system, task, schema) {
  const bar = "------------------------------------------------------------";
  return `${system}\n\n${bar}\nYOUR TASK\n${bar}\n${task}\n\n${bar}\nHOW TO REPLY (important)\n${bar}\n` +
    "Reply with ONLY one JSON object: no explanation before or after it, and no comments inside it.\n" +
    "It must match this JSON Schema exactly (every listed field is required; use only the allowed\n" +
    "values where a list of allowed values (\"enum\") is given):\n\n" + JSON.stringify(schema, null, 1) + "\n";
}
function fill(task, vars) {
  let t = task;
  const notes = (vars.NOTES || "").trim();
  t = notes ? t.replace("[[NOTES]]", notes) : t.replace(KIT.notes_header + "[[NOTES]]", "").replace("[[NOTES]]", "");
  for (const [k, v] of Object.entries(vars)) if (k !== "NOTES") t = t.split(`[[${k}]]`).join(v);
  return t;
}
function libraryText(lib) {
  const cs = Object.values(lib);
  return cs.length ? cs.map((c) => `- ${c.id}: ${c.name}, a ${c.design.size} ${c.species}. ${c.personality}`).join("\n") : KIT.empty_library;
}
function castText(cast) { return Object.values(cast).map((c) => `- ${c.id} (${c.name}, ${c.design.size} ${c.species}): ${c.personality}`).join("\n"); }

// ------------------------------------------------------------------ reply checking (mirrors the desktop checker)
function parseReply(text) {
  text = (text || "").trim().replace(/^﻿/, "");
  if (!text) throw new Error("The pasted reply is empty.");
  const cands = [text];
  for (const m of text.matchAll(/```(?:json|JSON)?\s*([\s\S]*?)```/g)) cands.push(m[1].trim());
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a !== -1 && b > a) cands.push(text.slice(a, b + 1));
  for (const c of [...cands]) cands.push(c.replace(/[“”]/g, '"'));
  for (const c of cands) { try { const o = JSON.parse(c); if (o && typeof o === "object" && !Array.isArray(o)) return o; } catch { /* next */ } }
  throw new Error("Couldn't find a valid JSON object in the reply. Copy the AI's whole answer, or ask it to reply with only the JSON.");
}
function validate(obj, schema, path = "reply", problems = []) {
  const bad = (m) => { if (problems.length < 15) problems.push(`${path}: ${m}`); };
  const t = schema.type;
  const typeOk = { object: (v) => v && typeof v === "object" && !Array.isArray(v), array: Array.isArray, string: (v) => typeof v === "string",
    boolean: (v) => typeof v === "boolean", number: (v) => typeof v === "number" && isFinite(v), integer: (v) => Number.isInteger(v) };
  if (t && typeOk[t] && !typeOk[t](obj)) { bad(`expected ${t}`); return null; }
  if (schema.enum) {
    const m = typeof obj === "string" ? schema.enum.find((e) => e.toLowerCase() === obj.trim().toLowerCase()) : undefined;
    if (m !== undefined) return m;
    bad(`${JSON.stringify(obj)} is not one of the allowed values ${JSON.stringify(schema.enum)}`); return null;
  }
  if (t === "object") {
    const out = {};
    for (const k of schema.required || []) if (!(k in obj)) bad(`missing required field '${k}'`);
    for (const [k, sub] of Object.entries(schema.properties || {})) if (k in obj) out[k] = validate(obj[k], sub, `${path}.${k}`, problems);
    return out;
  }
  if (t === "array") return obj.map((x, i) => validate(x, schema.items || {}, `${path}[${i}]`, problems));
  return obj;
}
function checkReply(text, schema) {
  const problems = []; const clean = validate(parseReply(text), schema, "reply", problems);
  if (problems.length) throw new Error("The reply doesn't match the required format, so nothing was saved. Paste these problems back to the AI:\n• " + problems.join("\n• "));
  return clean;
}
const slug = (s, fb = "character") => { let x = String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, ""); if (!x || !/^[a-z]/.test(x)) x = `${fb}_${x}`.replace(/_+$/, ""); return x.slice(0, 32).replace(/_+$/, "") || fb; };
const words = (t) => (String(t || "").match(/[A-Za-z0-9']+/g) || []).length;

function checkStory(story, lib) {
  const L = KIT.limits, errs = [];
  for (const c of story.new_characters || []) {
    if (!/^[a-z][a-z0-9_]{1,31}$/.test(c.id)) errs.push(`new character id '${c.id}' is not valid`);
    for (const k of ["skin_color", "primary_color", "secondary_color", "accent_color", "hair_color"]) {
      const v = String(c.design[k] || "").trim(); if (!/^#[0-9a-fA-F]{6}$/.test(v)) errs.push(`${c.id}.${k}: '${v}' is not a #RRGGBB colour`); else c.design[k] = v.toLowerCase();
    }
    for (const [k, lo, hi] of [["pitch", -6, 6], ["speed", 0.7, 1.5]]) c.voice[k] = Math.min(hi, Math.max(lo, +c.voice[k] || 0));
  }
  const known = new Set([...Object.keys(lib), ...(story.new_characters || []).map((c) => c.id)]);
  if (!story.cast.length) errs.push("the cast is empty");
  if (story.cast.length > L.MAX_CAST) errs.push(`at most ${L.MAX_CAST} characters in the cast`);
  for (const c of story.cast) if (!known.has(c)) errs.push(`cast: '${c}' is not in the library or new_characters`);
  const ok = new Set([...story.cast, L.NARRATOR]);
  story.lines.forEach((l, i) => { if (!ok.has(l.speaker)) errs.push(`lines[${i}]: speaker '${l.speaker}' is not in the cast`); if (!String(l.text).trim()) errs.push(`lines[${i}] is empty`); });
  if (!story.lines.length) errs.push("the story has no dialogue");
  if (!String(story.title).trim()) errs.push("the title is empty");
  return errs;
}
function checkShots(shots, story) {
  const L = KIT.limits, errs = [], cast = new Set(story.cast), speakers = new Set([...story.cast, L.NARRATOR]);
  const items = shots.shots || [];
  if (items.length < 3) errs.push("at least 3 shots are needed");
  if (items.length > L.MAX_SHOTS) errs.push(`at most ${L.MAX_SHOTS} shots`);
  let total = 0;
  items.forEach((s, i) => {
    const d = +s.duration;
    if (!(d >= L.MIN_SHOT && d <= L.MAX_SHOT)) errs.push(`shot ${i + 1}: duration must be ${L.MIN_SHOT}-${L.MAX_SHOT} s`); else total += d;
    if (s.characters.length > L.MAX_CAST_IN_SHOT) errs.push(`shot ${i + 1}: at most ${L.MAX_CAST_IN_SHOT} characters`);
    const pos = new Set();
    for (const p of s.characters) { if (!cast.has(p.id)) errs.push(`shot ${i + 1}: '${p.id}' is not in the cast`); if (pos.has(p.position)) errs.push(`shot ${i + 1}: two characters share '${p.position}'`); pos.add(p.position); }
    let w = 0; for (const l of s.dialogue) { if (!speakers.has(l.speaker)) errs.push(`shot ${i + 1}: speaker '${l.speaker}' is not in the cast`); w += words(l.text); }
    if (d && w / d > L.WORDS_PER_SECOND_MAX) errs.push(`shot ${i + 1}: ${w} words can't be spoken in ${d} s`);
    for (const fx of s.sfx) if (d && (fx.at < 0 || fx.at > d)) errs.push(`shot ${i + 1}: a sound effect is outside the shot`);
  });
  if (!errs.length && (total < L.MIN_SECONDS || total > L.MAX_SECONDS)) errs.push(`total length ${total.toFixed(1)} s must be ${L.MIN_SECONDS}-${L.MAX_SECONDS} s`);
  return errs;
}

// ------------------------------------------------------------------ shared UI: copy & paste AI step
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch { /* fallback */ }
  const ta = document.createElement("textarea"); ta.value = t; document.body.appendChild(ta); ta.select();
  let ok = false; try { ok = document.execCommand("copy"); } catch { /* ignore */ } ta.remove(); return ok;
}
function aiStep(el, { id, prompt, onImport, label }) {
  el.insertAdjacentHTML("beforeend", `<div class="notice small">Free, no key: <b>1</b> copy the prompt, <b>2</b> paste it into a new chat on Claude.ai, ChatGPT or similar, <b>3</b> copy the AI's whole reply back here.</div>
    <div class="row"><button class="btn primary" id="${id}-copy">1 · Copy prompt</button></div>
    <label>2 · Paste the AI's reply</label><textarea id="${id}-reply" class="mono" rows="6" placeholder='{ ... }'></textarea>
    <div id="${id}-err"></div><div class="row" style="margin-top:10px"><button class="btn" id="${id}-imp">3 · ${h(label || "Check & save")}</button></div>`);
  $(`#${id}-copy`, el).onclick = async () => { const p = await prompt(); toast((await copyText(p)) ? "Prompt copied: paste it into the AI chat" : "Couldn't copy; long-press to select instead", "ok"); };
  $(`#${id}-imp`, el).onclick = async () => {
    const err = $(`#${id}-err`, el); err.innerHTML = ""; const btn = $(`#${id}-imp`, el); btn.disabled = true;
    try { await onImport($(`#${id}-reply`, el).value); }
    catch (e) { err.innerHTML = `<div class="notice bad" style="white-space:pre-wrap">${h(e.message)}</div>`; }
    finally { btn.disabled = false; }
  };
}

// ------------------------------------------------------------------ pages
async function pgSettings() {
  const c = cfg();
  page().innerHTML = `<h1>Settings</h1>
  <div class="card"><h2>Your private GitHub repo</h2>
    <label>GitHub username</label><input id="s-owner" autocapitalize="off" autocorrect="off" value="${h(c.owner || "")}">
    <label>Repository</label><input id="s-repo" autocapitalize="off" autocorrect="off" value="${h(c.repo || "shorts-studio-cloud")}">
    <label>Access key (fine-grained personal access token)</label><input id="s-token" type="password" autocomplete="off" placeholder="${c.token ? "saved on this phone (leave blank to keep)" : "github_pat_…"}">
    <div class="row" style="margin-top:12px"><button class="btn primary" id="s-save">Save &amp; test</button>${c.token ? `<button class="btn" id="s-forget">Forget key</button>` : ""}</div>
    <div id="s-out"></div></div>
  <div class="card"><h2>How to make the access key</h2><ol class="steps small">
    <li>On github.com: your photo → <b>Settings</b> → <b>Developer settings</b> → <b>Personal access tokens</b> → <b>Fine-grained tokens</b> → <b>Generate new token</b>.</li>
    <li>Name it "Animation Studio phone". Expiration: 90 days.</li>
    <li>Repository access: <b>Only select repositories</b> → <b>shorts-studio-cloud</b> only.</li>
    <li>Permissions → Repository: <b>Contents: Read and write</b>, <b>Actions: Read-only</b>. Leave everything else as "No access".</li>
    <li>Generate, copy it, paste it above, Save. It stays only in this phone's browser.</li></ol>
    <p class="small muted">The key is only ever sent to api.github.com. If the phone is lost, delete the key on github.com (same page) and nothing else is exposed.</p></div>`;
  $("#s-save").onclick = async () => {
    const n = { owner: $("#s-owner").value.trim(), repo: $("#s-repo").value.trim(), token: $("#s-token").value.trim() || c.token };
    const out = $("#s-out");
    if (!n.owner || !n.repo || !n.token) { out.innerHTML = `<div class="notice bad">Fill in all three.</div>`; return; }
    const prev = cfg(); saveCfg(n);
    try {
      const r = await gh(repoPath());
      if (!r) throw new GHError("Repository not found, or the key can't see it (check 'Only select repositories').", 404);
      if (!r.private) { saveCfg(prev); out.innerHTML = `<div class="notice bad"><b>This repository is public.</b> Make it private on github.com (Settings → General → Danger Zone) before using it; nothing was saved.</div>`; return; }
      if (!r.permissions || !r.permissions.push) throw new GHError("The key can read but not write. Give it Contents: Read and write.", 403);
      saveCfg({ ...n, branch: r.default_branch });
      out.innerHTML = `<div class="notice ok">Connected to <b>${h(r.full_name)}</b> (private) ✓</div>`;
    } catch (e) { saveCfg(prev.token ? prev : { owner: n.owner, repo: n.repo }); out.innerHTML = `<div class="notice bad">${h(e.message)}</div>`; }
  };
  if ($("#s-forget")) $("#s-forget").onclick = () => { const x = cfg(); delete x.token; saveCfg(x); toast("Key removed from this phone", "ok"); route(); };
}

async function pgHome() {
  if (!cfg().token) { location.hash = "#/settings"; return; }
  page().innerHTML = `<h1>Your animated Shorts</h1>
    <div class="tiles">
      <a class="tile primary" href="#/new"><span>＋</span>New Short</a><a class="tile" href="#/batch"><span>📦</span>Several at once</a>
      <a class="tile" href="#/calendar"><span>🗓</span>Calendar</a><a class="tile" href="#/trends"><span>📈</span>Viral trends</a>
      <a class="tile" href="#/channel"><span>📺</span>Your channel</a><a class="tile" href="#/dash"><span>📊</span>Dashboard</a>
      <a class="tile" href="#/connect"><span>🔌</span>Connections</a><a class="tile" href="#/characters"><span>👥</span>Characters</a></div>
    <div class="card"><h2>Projects</h2><div id="h-list" class="list"><p class="muted">Loading…</p></div></div>
    <div class="card"><h2>Characters</h2><div id="h-chars" class="muted small">Loading…</div></div>`;
  const [files, lib] = await Promise.all([listDir("projects"), characters()]);
  const projs = (await Promise.all(files.map((f) => readJSON(f.path).then((x) => x && x.data).catch(() => null)))).filter(Boolean)
    .sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0));
  if (!$("#h-list")) return;          // left the home page while it was loading
  $("#h-list").innerHTML = projs.length ? projs.map((p) => `<a class="li" href="#/p/${h(p.id)}"><b>${h((p.story && p.story.title) || p.trend.slice(0, 70))}</b><div class="small muted">${h(p.status)} · ${ago(p.updated_at)}</div></a>`).join("")
    : `<p class="muted">No projects yet. Tap “New Short”.</p>`;
  const cs = Object.values(lib);
  $("#h-chars").innerHTML = cs.length ? cs.map((c) => `<span class="chip">${h(c.name)} · ${h(c.species)}</span>`).join("") : "None yet: the AI designs them in your first story.";
}

async function pgNew(params) {
  const lib = await characters();
  const cs = Object.values(lib);
  page().innerHTML = `<h1>New animated Short</h1><div class="card">
    <label>Trend or story idea</label><textarea id="n-trend" rows="4" placeholder="e.g. 'POV: you said one more episode' or: a pet who thinks it's a chef">${h(params.get("trend") || "")}</textarea>
    <label>Length</label><select id="n-len">${[15, 20, 30, 45, 60].map((s) => `<option value="${s}" ${s === [15, 20, 30, 45, 60].reduce((a, b) => (Math.abs(b - (+params.get("len") || 30)) < Math.abs(a - (+params.get("len") || 30)) ? b : a)) ? "selected" : ""}>${s} seconds</option>`).join("")}</select>
    ${cs.length ? `<label>Cast from your library (optional)</label><div>${cs.map((c) => `<label class="chip"><input type="checkbox" class="n-cast" value="${h(c.id)}" style="width:auto"> ${h(c.name)}</label>`).join("")}</div>` : ""}
    <label>Tone</label><div>${["silly", "dry & witty", "sweet", "chaotic", "spooky-fun", "educational"].map((t, i) => `<label class="chip"><input type="radio" name="n-tone" value="${h(t)}" ${(params.get("tone") ? t === params.get("tone") : !i) ? "checked" : ""} style="width:auto"> ${h(t)}</label>`).join("")}</div>
    <label>Ending</label><div>${["surprise twist", "wholesome", "it backfires", "callback to the start", "aha recap"].map((t, i) => `<label class="chip"><input type="radio" name="n-end" value="${h(t)}" ${i ? "" : "checked"} style="width:auto"> ${h(t)}</label>`).join("")}</div>
    <label>Notes for the AI (optional)</label><input id="n-notes">
    <label class="chip" style="margin-top:10px"><input type="checkbox" id="n-review" style="width:auto" ${localStorage.getItem("animstudio.review") === "1" ? "checked" : ""}> Let me review the script before animating</label>
    <div class="row" style="margin-top:14px"><button class="btn primary" id="n-ai">✨ Write it for me</button><button class="btn" id="n-go">Create (copy &amp; paste AI)</button></div>
    <p class="small muted">“Write it for me” runs your own AI model on GitHub: story, characters, shots and a preview video, usually in 10-30 minutes. You can close the app meanwhile. “Educational” teaches one true fact, shown with on-screen text.</p></div>`;
  const toneNotes = () => `Tone: ${($("input[name=n-tone]:checked") || {}).value || "silly"}. Ending: ${($("input[name=n-end]:checked") || {}).value || "surprise twist"}.`;
  $("#n-ai").onclick = () => create(true);
  $("#n-go").onclick = () => create(false);
  const create = async (ai) => {
    const trend = $("#n-trend").value.trim(); if (!trend) { toast("Describe the trend or idea first", "bad"); return; }
    const d = new Date(), pad = (n) => String(n).padStart(2, "0");
    const id = `p${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}_${Math.random().toString(16).slice(2, 6)}`;
    const now = Date.now() / 1000;
    const p = { id, format: 1, created_at: now, updated_at: now, trend, target_seconds: +$("#n-len").value, wanted_cast: $$(".n-cast:checked").map((x) => x.value),
      notes: [toneNotes(), $("#n-notes").value.trim()].filter(Boolean).join(" "), status: "draft", story: null, shots: null,
      warnings: { story: [], shots: [] }, chat: [] };
    $("#n-go").disabled = $("#n-ai").disabled = true;
    try {
      await writeJSON(`projects/${id}.json`, p, `new project ${id}`, null);
      const review = !!($("#n-review") || {}).checked;
      localStorage.setItem("animstudio.review", review ? "1" : "0");
      if (ai) await askAI(p, lib, review ? { mode: "new", stop_after: "story", preview: false } : { mode: "new" });
      location.hash = `#/p/${id}`;
    } catch (e) { toast(e.message, "bad"); $("#n-go").disabled = $("#n-ai").disabled = false; }
  };
}

// ------------------------------------------------------------------ AI assistant (own model on GitHub Actions)
const PRESETS = { funnier: "Funnier", faster: "Faster", ending: "New ending", clearer: "Clearer without sound" };
// The phone writes one file per request, ai/<project>.json; the cloud owns ai_results/<project>.json (an
// earlier version also wrote a "queued" note there, racing the cloud's own progress commits: GitHub 409).
// A newer request replaces the one being written (the cloud stops that one within seconds). The same request
// twice (a double tap, tapping again after reopening the app) is sent once: it has the same fingerprint.
const FRESH = 6 * 3600;
const SENT_KEY = (id) => `animstudio.sent.${id}`, REPLY_KEY = (id) => `animstudio.reply.${id}`;
function fingerprint(x) {
  const s = JSON.stringify([x.mode, x.idea || "", x.message || "", x.shot ?? "", x.redo || "", x.stop_after || "", x.reply || null]);
  let a = 0x811c9dc5, b = 0x9747b28c;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = Math.imul(b ^ c, 2246822519); }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}
function sentBefore(id) { try { return JSON.parse(localStorage.getItem(SENT_KEY(id)) || "null"); } catch { return null; } }
async function askAI(p, lib, extra) {
  const what = { mode: "new", idea: p.trend, ...extra }, fp = fingerprint(what), now = Date.now() / 1000;
  const [cur, res] = await Promise.all([readJSON(`ai/${p.id}.json`).catch(() => null), readJSON(`ai_results/${p.id}.json`).catch(() => null)]);
  const prev = cur && cur.data, out = res && res.data, mine = sentBefore(p.id);
  const busyOther = (rid) => !!(out && BUSY.includes(out.state) && out.request_id !== rid && now - (out.updated_at || 0) < 100 * 60);
  const same = (prev && prev.fingerprint === fp && now - (prev.requested_at || 0) < FRESH && prev.request_id)
    || (mine && mine.fp === fp && now - mine.at < FRESH && mine.rid);
  if (same) {
    const answer = out && out.request_id === same ? out : null;
    const stillWaiting = answer ? BUSY.includes(answer.state) : now - ((prev && prev.request_id === same && prev.requested_at) || (mine && mine.at) || 0) < 15 * 60;
    if (stillWaiting) return { rid: same, at: (prev && prev.requested_at) || (mine && mine.at) || now, again: true, replaced: busyOther(same) };
  }
  const rid = `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 6)}`;
  const req = { request_id: rid, mode: "new", idea: p.trend, target_seconds: p.target_seconds, notes: p.notes || "",
    wanted_cast: p.wanted_cast || [], chat: (p.chat || []).slice(-8), project: { story: p.story, shots: p.shots },
    library: lib, apply: "repo", preview: true, requested_at: now, fingerprint: fp, ...extra };
  await writeJSON(`ai/${p.id}.json`, req, `ai ${req.mode} ${p.id}`);
  try { localStorage.setItem(SENT_KEY(p.id), JSON.stringify({ rid, fp, at: now, mode: req.mode })); } catch { /* private mode */ }
  return { rid, at: now, replaced: busyOther(rid) };
}
// What the cloud is doing for this project: its own answer, or the request it hasn't started yet.
function aiNow(reqFile, resFile) {
  const req = reqFile && reqFile.data, res = resFile && resFile.data, now = Date.now() / 1000;
  if (req && req.request_id && (!res || res.request_id !== req.request_id) && !(res && res.state === "queued")
      && now - (req.requested_at || 0) < FRESH)
    return { state: "queued", request_id: req.request_id, mode: req.mode, requested_at: req.requested_at, updated_at: req.requested_at,
      after_previous: !!(res && BUSY.includes(res.state)) };
  return res || null;
}
function keepReplyUntilDone(id, d) {     // the pasted chatbot reply stays on this phone until the cloud imported it
  const mine = sentBefore(id);
  if (d && d.state === "done" && d.mode === "import" && mine && mine.rid === d.request_id) localStorage.removeItem(REPLY_KEY(id));
}

function aiCard(p) {
  const chat = (p.chat || []).slice(-10);
  return `<div class="card" id="c-ai"><h2>✨ AI Assistant</h2>
    ${chat.length ? chat.map((m) => `<div class="line small"><b>${m.role === "user" ? "You" : "Assistant"}:</b> ${h(m.text)}</div>`).join("") : `<p class="small muted">Tell it what you want; it writes the story, characters and shots, then renders a preview.</p>`}
    <div id="ai-status"></div>
    <div id="ai-form">${p.story ? `<div class="row" style="flex-wrap:wrap">${Object.entries(PRESETS).map(([k, v]) => `<button class="btn" data-preset="${k}">${h(v)}</button>`).join("")}</div>` : ""}
      <label>${p.story ? "Or describe a change" : "Your idea"}</label><textarea id="ai-msg" rows="2" placeholder="${p.story ? "e.g. make the dog the one who messes up" : "e.g. a cat who thinks it's a chef"}"></textarea>
      ${p.shots ? `<label>Apply to</label><select id="ai-scope"><option value="">The whole Short</option>${p.shots.shots.map((s, i) => `<option value="${i}">Only shot ${i + 1}: ${h((s.description || "").slice(0, 40))}</option>`).join("")}</select>` : ""}
      <div class="row" style="margin-top:10px"><button class="btn primary" id="ai-send">${p.story ? "Send" : "✨ Write it for me"}</button></div></div></div>`;
}

// ------------------------------------------------------------------ live AI progress
// Everything shown comes from what the cloud reports: finished steps (not invented percentages),
// real elapsed time, and a time estimate only when the cloud has enough past runs to make one.
const BUSY = ["queued", "thinking", "rendering"];
const fmtDur = (s) => { s = Math.max(0, Math.round(s)); const m = Math.floor(s / 60), x = s % 60;
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : m ? `${m} min ${String(x).padStart(2, "0")} s` : `${x} s`; };
let AISTATE = null, AISENDING = false;

function aiProgressHTML(r) {
  const now = Date.now() / 1000;
  const since = r.requested_at || r.started_at || r.updated_at || now;
  const steps = r.steps || [];
  const total = r.steps_total || steps.length, done = r.steps_done || 0;
  const head = r.state === "queued" ? (r.after_previous ? "Sent · the cloud is stopping the earlier request first" : "Sent · waiting for a cloud machine") : (r.stage || "Working");
  const stepRows = steps.map((st) => {
    const mark = st.state === "done" ? "✓" : st.state === "active" ? "●" : "○";
    const t = st.state === "done" && st.started_at && st.ended_at ? fmtDur(st.ended_at - st.started_at)
      : st.state === "active" && st.started_at ? `<span data-since="${st.started_at}">${fmtDur(now - st.started_at)}</span>` : "";
    return `<div class="pstep ${st.state}"><span class="pmark">${mark}</span><span class="grow">${h(st.label)}${st.skipped ? " (kept)" : ""}</span><span class="small muted">${t}</span></div>`;
  }).join("");
  const eta = r.eta_seconds != null && r.state !== "queued"
    ? `about ${fmtDur(r.eta_seconds)} left <span class="muted">(typical times from your recent runs)</span>`
    : `<span class="muted">${r.state === "queued" ? "starts when a free GitHub machine picks it up (usually under a minute, longer if another job is running)" : "a time estimate appears after a few completed runs"}</span>`;
  const retry = r.attempt > 1 ? `<div class="notice warn small"><b>Retry ${r.attempt} of ${r.max_attempts || 3}.</b> The previous attempt had problems it's now fixing: ${h(r.retry_reason || "details in the log below")}</div>` : "";
  const log = (r.log || []).slice(-5);
  return `<div class="progress-card">
    <div class="row" style="justify-content:space-between"><b>${h(head)}</b><span class="chip run">live</span></div>
    ${total ? `<div class="pbar" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${done}"><div style="width:${(100 * done / total).toFixed(0)}%"></div></div>
      <div class="small muted">${done} of ${total} steps finished</div>` : ""}
    ${stepRows ? `<div class="psteps">${stepRows}</div>` : ""}
    <div class="small" style="margin-top:6px">Elapsed: <b data-since="${since}">${fmtDur(now - since)}</b> · ${eta}</div>
    ${retry}
    ${log.length ? `<details class="small" open><summary>Live updates</summary>${log.map((x) => `<div class="mono">${h(x)}</div>`).join("")}</details>` : ""}
    <div class="small muted">Checked <span data-since="${now}">0 s</span> ago · refreshes by itself · you can close the app${r.run_url ? ` · <a href="${h(r.run_url)}" target="_blank" rel="noopener">see the run</a>` : ""}</div>
  </div>`;
}

function showAI(r) {
  const el = $("#ai-status"); if (!el) return false;
  // a run that stopped without reporting (very rare now) shouldn't look busy forever
  if (r && BUSY.includes(r.state) && r.updated_at && Date.now() / 1000 - r.updated_at > 100 * 60)
    r = { ...r, state: "failed", error: "The cloud run stopped without finishing (no news for over 100 minutes)" };
  AISTATE = r;
  const busy = r && BUSY.includes(r.state);
  if ($("#ai-form")) $("#ai-form").style.display = busy ? "none" : "";
  if (!r) { el.innerHTML = ""; return false; }
  if (busy) { el.innerHTML = aiProgressHTML(r); return true; }
  if (r.state === "done") {
    el.innerHTML = r.just_finished && r.shots === null ? `<div class="notice ok"><b>✓ Your script is ready.</b> Read it in “Script” below, edit anything, then tap “▶ Animate this script”.${r.seconds ? ` Writing took ${fmtDur(r.seconds)}.` : ""}</div>`
      : r.just_finished ? `<div class="notice ok"><b>✓ Your Short is ready.</b> ${r.render_failed ? "The story and shots are saved, but the preview video failed: tap “Quick preview” to try again." : "The preview is in “Render in the cloud” below: tap “▶ Play”."}${r.seconds ? ` Writing took ${fmtDur(r.seconds)}.` : ""}</div>` : "";
    return false;
  }
  el.innerHTML = `<div class="notice bad"><b>✗ The assistant couldn't finish.</b> ${h(r.error || "unknown error")}<br><span class="small">Your project is unchanged. Tap a button below to try again, or use the copy &amp; paste steps.</span></div>`;
  return false;
}

function stopAIWatch() { clearInterval(AITIMER); clearInterval(AITICK); AITIMER = AITICK = null; }

function notify(ok, text) {
  toast(text, ok ? "ok" : "bad");
  document.title = `${ok ? "✓" : "✗"} Animation Studio`;
  try { if (navigator.setAppBadge && document.hidden) navigator.setAppBadge(1); } catch { /* not supported here */ }
}

function watchAI(id, rid) {
  stopAIWatch();
  let lastState = AISTATE && AISTATE.state;
  // the clock ticks every second from the real start time; the cloud is checked every 15 s
  AITICK = setInterval(() => {
    if (!$("#ai-status")) return stopAIWatch();
    const now = Date.now() / 1000;
    for (const el of $$("[data-since]")) el.textContent = fmtDur(now - +el.dataset.since);
  }, 1000);
  const poll = async () => {
    if (!location.hash.startsWith(`#/p/${id}`)) return stopAIWatch();
    const r = await readJSON(`ai_results/${id}.json`).catch(() => null);
    const d = r && r.data;
    if (!d || (rid && d.request_id && d.request_id !== rid)) return;
    const was = lastState; lastState = d.state;
    if (d.state === "rendering" && was !== "rendering") {       // story and shots were just saved: show them
      return pgProject(id);
    }
    if (!showAI(d)) {
      stopAIWatch();
      keepReplyUntilDone(id, d);
      if (d.state === "done") { notify(true, "Your Short is ready"); await pgProject(id, { just_finished: true }); }
      else notify(false, "The assistant couldn't finish");
    }
  };
  AITIMER = setInterval(poll, 15000);
}

// Two watchers can refresh the page at the same moment (the AI card and the render card both see the cloud
// finish): only the newest refresh draws, and "just finished" is remembered for a minute so the ready note
// isn't lost to the other refresh.
let PGSEQ = 0;
const FINISHED = {};
async function pgProject(id, opts = {}) {
  const seq = ++PGSEQ;
  if (opts.just_finished) FINISHED[id] = Date.now();
  const justFinished = !!opts.just_finished || Date.now() - (FINISHED[id] || 0) < 60000;
  clearInterval(TIMER); stopAIWatch();
  if (!justFinished) document.title = "Animation Studio";   // keep the ✓/✗ from the notification
  try { if (navigator.clearAppBadge) navigator.clearAppBadge(); } catch { /* ignore */ }
  await kit();
  const [pr, lib, st, air, aiq] = await Promise.all([readJSON(`projects/${id}.json`), characters(), readJSON(`status/${id}.json`),
    readJSON(`ai_results/${id}.json`).catch(() => null), readJSON(`ai/${id}.json`).catch(() => null)]);
  if (seq !== PGSEQ) return;                   // a newer refresh is drawing the page
  if (!pr) { page().innerHTML = `<div class="notice bad">Project not found.</div>`; return; }
  const p = pr.data, story = p.story, shots = p.shots && p.shots.shots;
  const name = (c) => c === KIT.limits.NARRATOR ? "Narrator" : (lib[c] || {}).name || c;
  const save = async (msg) => { p.updated_at = Date.now() / 1000; const r = await writeJSON(`projects/${id}.json`, p, msg); pr.sha = r.content.sha; };
  page().innerHTML = `<p><a href="#/">← All projects</a></p><h1>${h(story ? story.title : "New Short")}</h1><p class="small muted">${h(p.trend)}</p>
    ${aiCard(p)}
    ${chatbotCardHTML(p)}
    ${story ? scriptCardHTML(p, name) : ""}
    ${shots ? storyboardHTML(p, name) : ""}
    <details class="card"><summary class="small">Copy &amp; paste AI steps (manual fallback)</summary>
    <div class="card" id="c-story"><h2>1 · Story &amp; characters</h2>${story ? `<p><b>${h(story.logline)}</b></p>${story.lines.map((l) => `<div class="line small"><b>${h(name(l.speaker))}:</b> ${h(l.text)}</div>`).join("")}<details style="margin-top:10px"><summary>Rewrite with AI</summary><div id="s-ai"></div></details>` : `<div id="s-ai"></div>`}</div>
    <div class="card" id="c-shots"><h2>2 · Shot list</h2>${!story ? `<p class="muted">After step 1.</p>` : shots ? `${shots.map((s, i) => `<div class="line small"><b>${i + 1}.</b> ${h(s.description)}${s.text ? ` <span class="chip">“${h(s.text)}”</span>` : ""} <span class="muted">(${h(s.set)}, ${h((s.camera || {}).size || "")}, ${s.duration}s)</span></div>`).join("")}<details style="margin-top:10px"><summary>Redo with AI</summary><div id="sh-ai"></div></details>` : `<div id="sh-ai"></div>`}</div>
    </details>
    <div class="card" id="c-render"><h2>3 · Render in the cloud</h2>${shots ? `<div class="row"><button class="btn" id="r-prev">Quick preview</button><button class="btn primary" id="r-final">Final video</button></div><div id="r-status"></div>` : `<p class="muted">After step 2.</p>`}</div>
    ${shots ? publishCardHTML(p, st && st.data) : ""}`;

  // one request at a time: every AI button is off while it's being sent, and askAI() won't send the same twice
  const aiButtons = (off) => $$("#ai-send, #cb-import, #sc-animate, [data-preset]").forEach((b) => { b.disabled = off; });
  const send = async (extra) => {
    if (AISENDING) return;
    AISENDING = true; aiButtons(true);
    try { const r = await askAI(p, lib, extra);
      toast(r.again ? "Already sent: the cloud has it, no need to send it again" : r.replaced ? "Sent: it replaces the request that was running" : "Sent to your AI assistant", "ok");
      showAI({ state: "queued", request_id: r.rid, mode: extra.mode, requested_at: r.at, updated_at: r.at, after_previous: !!r.replaced });
      watchAI(id, r.rid); }
    catch (e) { toast(e.message, "bad"); }
    finally { AISENDING = false; aiButtons(false); }
  };
  $$("[data-preset]").forEach((b) => { b.onclick = () => send({ mode: "revise", message: b.dataset.preset }); });
  if (story) wireScript(p, name, save, send);
  if (shots) wireStoryboard(p, name, save, send);
  if (shots) wirePublish(p, st && st.data).catch((e) => { if ($("#pub-body")) $("#pub-body").textContent = e.message; });
  wireChatbot(p, lib, send);
  $("#ai-send").onclick = () => {
    const msg = $("#ai-msg").value.trim(), scope = $("#ai-scope") ? $("#ai-scope").value : "";
    if (!p.story) { if (msg) p.trend = msg; return send({ mode: "new", idea: p.trend }); }
    if (!msg) { toast("Describe the change first", "bad"); return; }
    if (scope !== "") return send({ mode: "shot", shot: +scope, message: msg });
    send({ mode: "revise", message: msg });
  };
  const cur = aiNow(aiq, air);
  keepReplyUntilDone(id, cur);
  if (showAI(cur ? { ...cur, just_finished: justFinished } : null)) watchAI(id, cur.request_id);

  if ($("#s-ai")) aiStep($("#s-ai"), { id: "st", prompt: async () => {
    const want = (p.wanted_cast || []).length ? p.wanted_cast.join(", ") : KIT.any_cast;
    return buildPrompt(KIT.system, fill(KIT.tasks.story, { TREND: p.trend, TARGET: fmtNum(p.target_seconds), LIBRARY: libraryText(lib), CAST: want, NOTES: p.notes }), KIT.schemas.story);
  }, onImport: async (text) => {
    if (story && !confirm("Replace the story? The shot list is cleared (old versions stay in the repo's history).")) return;
    const s = checkReply(text, KIT.schemas.story);
    const remap = {};
    for (const c of s.new_characters) { const orig = c.id; let cid = slug(orig || c.name); if (lib[cid]) { let n = 2; while (lib[`${cid.slice(0, 29)}_${n}`]) n++; cid = `${cid.slice(0, 29)}_${n}`; } c.id = cid; if (cid !== orig) remap[orig] = cid; }
    s.cast = s.cast.map((x) => remap[x] || x); s.lines.forEach((l) => { l.speaker = remap[l.speaker] || l.speaker; });
    const errs = checkStory(s, lib); if (errs.length) throw new Error("This story can't be animated as written, so nothing was saved:\n• " + errs.join("\n• "));
    for (const c of s.new_characters) await writeJSON(`characters/${c.id}.json`, { ...c, format: 1, created_at: Date.now() / 1000 }, `new character ${c.id}`, null);
    p.story = s; p.shots = null; p.status = "story_ready"; await save("story"); toast("Story saved", "ok"); pgProject(id);
  } });
  if ($("#sh-ai")) aiStep($("#sh-ai"), { id: "sh", prompt: async () => {
    const cast = {}; for (const c of story.cast) if (lib[c]) cast[c] = lib[c];
    const sv = { title: story.title, logline: story.logline, beats: story.beats, lines: story.lines };
    return buildPrompt(KIT.system, fill(KIT.tasks.shots, { STORY: JSON.stringify(sv, null, 1), CAST: castText(cast), TARGET: fmtNum(p.target_seconds), NOTES: p.notes }), KIT.schemas.shots);
  }, onImport: async (text) => {
    if (shots && !confirm("Replace the shot list? (Old versions stay in the repo's history.)")) return;
    const s = checkReply(text, KIT.schemas.shots);
    const errs = checkShots(s, story); if (errs.length) throw new Error("This shot list can't be animated as written, so nothing was saved:\n• " + errs.join("\n• "));
    p.shots = s; p.status = "shots_ready"; await save("shot list"); toast("Shot list saved", "ok"); pgProject(id);
  } });

  if (shots) {
    const go = async (preview) => {
      const cast = {}; for (const c of story.cast) if (lib[c]) cast[c] = lib[c];
      const bundle = { id, format: 1, trend: p.trend, target_seconds: p.target_seconds, story, shots: p.shots, characters: cast,
        render: { preview, requested_at: Date.now() / 1000 } };
      $("#r-prev").disabled = $("#r-final").disabled = true;
      try {
        const keep = st && st.data && st.data.videos ? { videos: st.data.videos } : {};   // the videos already made stay playable
        await writeJSON(`status/${id}.json`, { job: id, state: "queued", preview, updated_at: Date.now() / 1000, ...keep }, `queue ${id}`);
        await writeJSON(`jobs/${id}.json`, bundle, `render ${id}${preview ? " (preview)" : ""}`);
        toast("Sent to the cloud: rendering starts in a moment", "ok"); watch(id);
      } catch (e) { toast(e.message, "bad"); $("#r-prev").disabled = $("#r-final").disabled = false; }
    };
    $("#r-prev").onclick = () => go(true); $("#r-final").onclick = () => go(false);
    showStatus(id, st && st.data);
    if (st && ["queued", "checking", "rendering"].includes(st.data.state)) watch(id);
  }
}

function showStatus(id, s) {
  const el = $("#r-status"); if (!el) return;
  if (!s) { el.innerHTML = `<p class="small muted">Start with a quick preview; it takes a few minutes in the cloud.</p>`; return; }
  if (!$("#r-state", el)) el.innerHTML = `<div id="r-state"></div><div id="r-videos"></div><div id="r-log"></div>`;
  const chip = { done: "ok", failed: "bad" }[s.state] || "run";
  $("#r-state", el).innerHTML = `<p><span class="chip ${chip}">${h(s.state)}</span> ${s.preview ? "preview" : "final"} · ${ago(s.updated_at)} ${s.run_url ? `· <a href="${h(s.run_url)}" target="_blank" rel="noopener">see the run</a>` : ""}</p>
    ${(s.errors || []).length ? `<div class="notice bad small">${s.errors.map(h).join("<br>")}</div>` : ""}`;
  // the players are only redrawn when a new video arrives, so a video keeps playing while another renders
  const vids = s.videos || {}, key = ["final", "preview"].map((k) => (vids[k] || {}).sha || "").join("|") + (s.release_url || "");
  const box = $("#r-videos", el);
  if (box.dataset.key !== key) { box.dataset.key = key; box.innerHTML = videosHTML(id, s); wirePlayers(id, vids); }
  $("#r-log", el).innerHTML = s.state === "done" ? `<details class="small"><summary>Edit log</summary>${(s.log || []).map((x) => `<div>• ${h(x)}</div>`).join("")}</details>` : "";
}

// ------------------------------------------------------------------ video player
// Videos play inside the app, from your private repository, with your own access key. (GitHub's Release
// download host doesn't let web pages read files, so the cloud also keeps each video on the private
// "videos" branch, which the API serves to the app. The Release stays as a backup.)
const VIDEO_CACHE = "animstudio-videos-v1", VIDEO_CACHE_MAX = 12;
const KINDS = { final: "Final video", preview: "Draft preview" };
const VIDS = new Map();                       // blob sha → { blob, url } (kept while the app is open)

async function keepVideo(cache, key, blob) {    // keep the last few videos on this phone for instant replays
  try {
    await cache.put(key, new Response(blob, { headers: { "Content-Type": "video/mp4" } }));
    const keys = await cache.keys();
    for (const old of keys.slice(0, Math.max(0, keys.length - VIDEO_CACHE_MAX))) await cache["delete"](old);
  } catch { /* storage full or private browsing: just don't keep it */ }
}

async function videoBlob(v, onProgress) {
  if (VIDS.has(v.sha)) return VIDS.get(v.sha);
  const key = `https://animstudio.invalid/video/${v.sha}`;
  let blob = null, cache = null;
  try { cache = await caches.open(VIDEO_CACHE); const hit = await cache.match(key); if (hit) blob = await hit.blob(); } catch { cache = null; }
  if (!blob) {
    const r = await gh(`${repoPath()}/git/blobs/${v.sha}`, { accept: "application/vnd.github.raw+json" });
    if (!r) throw new GHError("this video was replaced by a newer render; reload the page", 404);
    const total = +(r.headers.get("Content-Length") || 0) || v.size || 0;
    if (r.body && r.body.getReader && total) {
      const rd = r.body.getReader(), parts = []; let got = 0;
      for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; if (onProgress) onProgress(Math.min(1, got / total)); }
      blob = new Blob(parts, { type: "video/mp4" });
    } else blob = new Blob([await r.arrayBuffer()], { type: "video/mp4" });
    if (cache) await keepVideo(cache, key, blob);
  }
  if (blob.type !== "video/mp4") blob = new Blob([blob], { type: "video/mp4" });   // iOS needs the real type to play it
  const out = { blob, url: URL.createObjectURL(blob) };
  VIDS.set(v.sha, out);
  return out;
}

function videosHTML(id, s) {
  const vids = s.videos || {}, kinds = ["final", "preview"].filter((k) => vids[k] && vids[k].sha);
  const backup = (u) => u ? `<a href="${h(u)}" target="_blank" rel="noopener">GitHub</a>` : "";
  if (!kinds.length) return s.state === "done" && s.release_url
    ? `<p class="small muted">This video was made before the in-app player. A new render plays here; this one is on ${backup(s.release_url)}.</p>` : "";
  return kinds.map((k) => { const v = vids[k];
    return `<div class="vid"><div class="row" style="justify-content:space-between;align-items:center;flex-wrap:nowrap">
      <div><b>${KINDS[k]}</b><div class="small muted">${v.width && v.height ? `${v.width}×${v.height} · ` : ""}${v.duration ? `${Math.round(v.duration)} s · ` : ""}${((v.size || 0) / 1048576).toFixed(1)} MB${v.rendered_at ? ` · ${ago(v.rendered_at)}` : ""}</div></div>
      <button class="btn primary" data-play="${k}">▶ Play</button></div><div class="player" id="pl-${k}"></div>
      ${v.release_url ? `<p class="small muted" style="margin:6px 0 0">Backup copy on ${backup(v.release_url)}.</p>` : ""}</div>`; }).join("");
}

function wirePlayers(id, vids) {
  for (const b of $$("[data-play]")) b.onclick = () => playVideo(id, b.dataset.play, vids[b.dataset.play], b);
}

async function playVideo(id, kind, v, btn) {
  const box = $(`#pl-${kind}`); if (!box || !v) return;
  btn.disabled = true; btn.textContent = "Loading…";
  try {
    const { blob, url } = await videoBlob(v, (f) => { btn.textContent = `Loading ${Math.round(f * 100)}%`; });
    const fname = `${id}-${kind}.mp4`;
    const file = new File([blob], fname, { type: "video/mp4" });
    let canShare = false; try { canShare = !!(navigator.canShare && navigator.canShare({ files: [file] })); } catch { canShare = false; }
    box.innerHTML = `<video controls playsinline preload="auto" src="${url}"></video>
      <div class="row" style="flex-wrap:wrap">
        <button class="btn" data-a="back">↺ 5 s</button><button class="btn" data-a="full">⛶ Full screen</button>
        ${canShare ? `<button class="btn primary" data-a="share">Save to Photos…</button>` : ""}
        <a class="btn" data-a="dl" href="${url}" download="${h(fname)}">⬇ Download</a></div>
      <p class="small muted">${canShare ? "<b>Save to Photos…</b> opens the share sheet: choose <b>Save Video</b>. " : ""}<b>Download</b> saves it to Files → Downloads.</p>`;
    const vid = $("video", box);
    vid.addEventListener("error", () => {               // saving still works even if this browser can't play it
      const n = document.createElement("div"); n.className = "notice warn small";
      n.textContent = "This browser couldn't play the video here. Save to Photos / Download still work, and so does the GitHub backup.";
      box.insertBefore(n, vid.nextSibling);
    }, { once: true });
    $("[data-a=back]", box).onclick = () => { vid.currentTime = Math.max(0, vid.currentTime - 5); };
    $("[data-a=full]", box).onclick = () => {
      if (vid.webkitEnterFullscreen) vid.webkitEnterFullscreen();      // iPhone
      else if (vid.requestFullscreen) vid.requestFullscreen().catch(() => {});
    };
    const sb = $("[data-a=share]", box);
    if (sb) sb.onclick = async () => {                                   // the file is ready, so this runs straight from the tap
      try { await navigator.share({ files: [file], title: fname }); }
      catch (e) { if (e && e.name !== "AbortError") toast("Sharing didn't work here; use Download instead.", "bad"); }
    };
    btn.textContent = "▶ Loaded"; btn.disabled = true;
    vid.play().catch(() => { /* iPhone may ask for a tap on the video itself */ });
  } catch (e) {
    btn.disabled = false; btn.textContent = "▶ Play";
    box.innerHTML = `<div class="notice bad small">Couldn't load the video (${h(e.message)}). Check the internet connection and try again${v.release_url ? `, or open the <a href="${h(v.release_url)}" target="_blank" rel="noopener">backup on GitHub</a>` : ""}.</div>`;
  }
}

// ------------------------------------------------------------------ script: read, edit, animate
const ytText = (s) => `${s.title || ""}\n\n${s.description || ""}\n\n${(s.hashtags || []).join(" ")}`.trim();

// ------------------------------------------------------------------ write it with ChatGPT / Claude (free, best quality)
function looseJSON(text) {
  let t = String(text || "").replace(/```(?:json)?/g, "");
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a < 0 || b <= a) throw new Error("No JSON in it: copy the chatbot's whole reply (from { to }).");
  t = t.slice(a, b + 1);
  try { return JSON.parse(t); } catch { /* try the usual chatbot slips */ }
  try { return JSON.parse(t.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/,\s*([}\]])/g, "$1")); }
  catch (e) { throw new Error("The reply isn't valid JSON. Ask the chatbot: “Reply with the JSON object only.”"); }
}

function chatbotCardHTML(p) {
  const kept = localStorage.getItem(REPLY_KEY(p.id));
  return `<details class="card" id="c-chatbot" ${!p.story || kept ? "open" : ""}><summary><b>✍️ Write it with ChatGPT or Claude</b> <span class="small muted">free, best quality</span></summary>
    <ol class="steps small"><li>Tap <b>Copy prompt</b>, open ChatGPT or Claude, paste it and send.</li>
    <li>Copy the chatbot's whole reply and paste it below.</li><li>Tap <b>Import &amp; animate</b>: the cloud checks it, fixes small slips and renders a preview.</li></ol>
    <div class="row" style="flex-wrap:wrap"><button class="btn primary" id="cb-copy">📋 Copy prompt</button>
    <a class="btn" href="https://chatgpt.com/" target="_blank" rel="noopener">Open ChatGPT</a><a class="btn" href="https://claude.ai/new" target="_blank" rel="noopener">Open Claude</a></div>
    <label>Paste the reply</label><textarea id="cb-reply" class="mono" rows="5" placeholder='{ "story": …, "shots": … }'></textarea>
    <p class="small muted" id="cb-kept">${kept ? "Your pasted reply is kept on this phone until it's imported." : ""}</p>
    <div class="row"><button class="btn primary" id="cb-import">Import &amp; animate</button></div></details>`;
}

function wireChatbot(p, lib, send) {
  const ta = $("#cb-reply"), key = REPLY_KEY(p.id), kept = localStorage.getItem(key);
  if (kept && !ta.value) ta.value = kept;
  ta.oninput = () => { try { if (ta.value.trim()) localStorage.setItem(key, ta.value); else localStorage.removeItem(key); } catch { /* storage full or private mode */ } };
  $("#cb-copy").onclick = async () => {
    const want = (p.wanted_cast || []).length ? p.wanted_cast.join(", ") : KIT.any_cast;
    const text = buildPrompt(KIT.system, fill(KIT.tasks.full, { TREND: p.trend, TARGET: fmtNum(p.target_seconds), LIBRARY: libraryText(lib), CAST: want, NOTES: p.notes }), KIT.schemas.full);
    toast((await copyText(text)) ? "Prompt copied: paste it into ChatGPT or Claude" : "Couldn't copy", "ok");
  };
  $("#cb-import").onclick = () => {
    let obj;
    try { localStorage.setItem(key, ta.value); } catch { /* storage full or private mode */ }
    try { obj = looseJSON(ta.value); } catch (e) { toast(e.message, "bad"); return; }
    if (!obj.story || !Array.isArray(obj.story.lines)) { toast("That reply has no story lines. Copy the whole reply.", "bad"); return; }
    send({ mode: "import", reply: obj });
  };
}

// ------------------------------------------------------------------ shots: edit or redo one, re-render only that one
// The cloud keeps every shot's video from the last render; a render redraws only the shots that changed.
const SIZE_NAMES = { wide: "wide", medium: "medium", close_up: "close-up", extreme_close_up: "extreme close-up", two_shot: "two-shot", over_shoulder: "over the shoulder" };
function shotEnums() {
  const it = KIT.schemas.full.properties.shots.properties.shots.items.properties;
  return { size: it.camera.properties.size.enum, action: it.characters.items.properties.action.enum,
    expression: it.characters.items.properties.expression.enum, emotion: KIT.schemas.story.properties.lines.items.properties.emotion.enum || ["neutral"] };
}
function storyboardHTML(p, name) {
  const shots = p.shots.shots || [];
  return `<div class="card" id="c-board"><h2>🎬 Shots</h2>
    <p class="small muted">Change one shot (its lines, timing, actions, faces, camera) or let the AI redo it. The next render redraws only the shots you changed.</p>
    ${shots.map((sh, i) => `<div class="shot-row" id="shot-${i}">${shotRowHTML(sh, i, name)}</div>`).join("")}</div>`;
}
function shotRowHTML(sh, i, name) {
  const who = (sh.characters || []).map((c) => `${h(name(c.id))}: ${h(c.action || "idle")}, ${h(c.expression || "neutral")}`).join(" · ");
  return `<div class="row" style="justify-content:space-between;align-items:baseline"><b>Shot ${i + 1}</b><span class="small muted">${(+sh.duration || 0).toFixed(1)} s · ${h((sh.set || "").replace(/_/g, " "))} · ${h(SIZE_NAMES[(sh.camera || {}).size] || "")}</span></div>
    <div class="small">${h(sh.description || "")}</div>
    ${who ? `<div class="small muted">${who}</div>` : ""}
    ${(sh.dialogue || []).map((l) => `<div class="small line"><b>${h(name(l.speaker))}:</b> ${h(l.text)}</div>`).join("")}
    ${sh.text ? `<div><span class="chip">${h(sh.text)}</span></div>` : ""}
    <div class="row" style="margin-top:6px;flex-wrap:wrap"><button class="btn" data-edit-shot="${i}">✎ Edit</button><button class="btn" data-ai-shot="${i}">✨ Redo with AI</button></div>`;
}
function shotEditorHTML(sh, i, name) {
  const E = shotEnums(), opt = (list, v) => list.map((x) => `<option ${x === v ? "selected" : ""}>${h(x)}</option>`).join("");
  return `<b>Shot ${i + 1}</b>
    <label>What we see</label><input id="se-desc" value="${h(sh.description || "")}">
    <div class="row"><div style="flex:1"><label>Seconds</label><input id="se-dur" type="number" step="0.1" min="${KIT.limits.MIN_SHOT}" max="${KIT.limits.MAX_SHOT}" value="${+sh.duration || 2}"></div>
      <div style="flex:1"><label>Camera</label><select id="se-size">${opt(E.size, (sh.camera || {}).size)}</select></div></div>
    ${(sh.characters || []).map((c, j) => `<label>${h(name(c.id))}</label><div class="row"><select data-se-act="${j}">${opt(E.action, c.action || "idle")}</select><select data-se-expr="${j}">${opt(E.expression, c.expression || "neutral")}</select></div>`).join("")}
    ${(sh.dialogue || []).map((l, j) => `<label>${h(name(l.speaker))} says</label><textarea rows="2" data-se-line="${j}">${h(l.text)}</textarea><select data-se-emo="${j}">${opt(E.emotion, l.emotion || "neutral")}</select>`).join("")}
    <label>On-screen text (optional)</label><input id="se-text" maxlength="40" value="${h(sh.text || "")}">
    <div class="row" style="margin-top:10px"><button class="btn primary" id="se-save">Save shot</button><button class="btn" id="se-cancel">Cancel</button></div>`;
}
function wireStoryboard(p, name, save, send) {
  const shots = p.shots.shots;
  const rewire = () => {
    $$("[data-edit-shot]").forEach((b) => { b.onclick = () => edit(+b.dataset.editShot); });
    $$("[data-ai-shot]").forEach((b) => { b.onclick = () => {
      const i = +b.dataset.aiShot, msg = (window.prompt(`What should change in shot ${i + 1}?`, "") || "").trim();
      if (msg) send({ mode: "shot", shot: i, message: msg });
    }; });
  };
  const edit = (i) => {
    const box = $(`#shot-${i}`), sh = shots[i];
    box.innerHTML = shotEditorHTML(sh, i, name);
    $("#se-cancel").onclick = () => { box.innerHTML = shotRowHTML(sh, i, name); rewire(); };
    $("#se-save").onclick = async () => {
      const before = JSON.stringify(sh);
      const dur = Math.min(KIT.limits.MAX_SHOT, Math.max(KIT.limits.MIN_SHOT, +$("#se-dur").value || sh.duration));
      sh.description = $("#se-desc").value.trim() || sh.description; sh.duration = Math.round(dur * 10) / 10;
      sh.camera = { ...(sh.camera || {}), size: $("#se-size").value };
      $$("[data-se-act]").forEach((el) => { sh.characters[+el.dataset.seAct].action = el.value; });
      $$("[data-se-expr]").forEach((el) => { sh.characters[+el.dataset.seExpr].expression = el.value; });
      $$("[data-se-line]").forEach((el) => {          // the script keeps the same words as the shot
        const l = sh.dialogue[+el.dataset.seLine], text = el.value.trim(), emo = $(`[data-se-emo="${el.dataset.seLine}"]`).value;
        if (!text) return;
        const st = (p.story.lines || []).find((x) => x.speaker === l.speaker && x.text === l.text);
        if (st) { st.text = text; st.emotion = emo; }
        l.text = text; l.emotion = emo;
      });
      const t = $("#se-text").value.trim();
      sh.text = t;
      if (JSON.stringify(sh) === before) { box.innerHTML = shotRowHTML(sh, i, name); rewire(); return; }
      $("#se-save").disabled = true;
      try { await save(`edit shot ${i + 1}`); toast(`Shot ${i + 1} saved: tap Quick preview, only changed shots are redrawn`, "ok"); pgProject(p.id); }
      catch (e) { toast(e.message, "bad"); $("#se-save").disabled = false; }
    };
  };
  rewire();
}

// ------------------------------------------------------------------ quality check (animator/qc.py in the cloud)
const QC_AREAS = { logic: "🔗 Story logic", facts: "🔬 Facts", objects: "📦 Objects", actions: "🎭 Actions", pacing: "⏱ Pacing" };
// A chatbot's fact-check answer, the same way the cloud uses an AI service's (animator/qc.py add_fact_verdicts)
function factVerdicts(q, ans, by) {
  const claims = q.claims || [], list = (ans && ans.claims) || [];
  if (!list.length) throw new Error("No verdicts in that answer: paste the chatbot's whole JSON reply.");
  const keep = (q.findings || []).filter((f) => !(f.area === "facts" && /^Fact to verify/.test(f.message)));
  for (const c of list) {
    const claim = claims[(+c.n || 0) - 1]; if (!claim) continue;
    const v = String(c.verdict || "").toLowerCase(), fix = String(c.correction || "").trim();
    if (v === "false") keep.push({ area: "facts", level: "fix", message: `Not true: “${claim}”${fix ? ` Suggested: “${fix}”` : ""}`, shot: null, fixed: "" });
    else if (v === "misleading") keep.push({ area: "facts", level: "check", message: `Misleading: “${claim}”${fix ? ` Suggested: “${fix}”` : ""}`, shot: null, fixed: "" });
  }
  const fixes = keep.filter((f) => f.level === "fix" && !f.fixed).length, checks = keep.filter((f) => f.level === "check").length;
  const fixed = keep.filter((f) => f.fixed).length;
  const summary = [fixes && `${fixes} to fix`, checks && `${checks} to check`, fixed && `${fixed} fixed automatically`].filter(Boolean).join(", ") || "No problems found";
  return { ...q, findings: keep, summary, facts_checked_by: by, checked_at: Date.now() / 1000 };
}

function qcHTML(p) {
  const q = p.qc; if (!q || !q.summary) return "";
  const items = q.findings || [], todo = items.filter((f) => f.level === "fix" && !f.fixed);
  const stale = (p.updated_at || 0) - (q.checked_at || 0) > 180;
  const groups = Object.entries(QC_AREAS).map(([a, label]) => {
    const fs = items.filter((f) => f.area === a); if (!fs.length) return "";
    return `<div class="qc-area"><b>${label}</b>${fs.map((f) => `<div class="qc-item ${f.fixed ? "fixed" : f.level}">${f.fixed ? "✓" : f.level === "fix" ? "⚠️" : "•"} ${f.shot ? `<span class="muted">Shot ${f.shot}:</span> ` : ""}${h(f.message)}${f.fixed ? ` <span class="muted">(fixed: ${h(f.fixed)})</span>` : ""}</div>`).join("")}</div>`;
  }).join("");
  const facts = q.claims && q.claims.length ? (q.facts_checked_by ? `<p class="small muted">Facts checked by ${h(q.facts_checked_by)}.</p>`
    : `<div class="row" style="flex-wrap:wrap;align-items:center"><button class="btn" id="qc-facts">📋 Copy fact-check prompt</button><span class="small muted">paste it into ChatGPT or Claude${q.facts_note ? ` · ${h(q.facts_note)}` : ""}</span></div>
      <label class="small">Then paste the chatbot's answer here</label><textarea id="qc-answer" class="mono" rows="2" placeholder='{"claims": [ … ]}'></textarea>
      <div class="row"><button class="btn" id="qc-use">Use the answer</button></div>`) : "";
  return `<details class="qc ${todo.length ? "bad" : "ok"}" id="sc-qc" ${todo.length ? "open" : ""}><summary><b>${todo.length ? "⚠️" : "✓"} Quality check:</b> ${h(q.summary)}${stale ? ` <span class="muted">(from before your last edit)</span>` : ""}</summary>
    <p class="small muted">A director's read-through before rendering: story logic, facts, objects on screen, actions that match the words, pacing. Nothing here stops a render; you decide.</p>
    ${groups || `<p class="small">Nothing to report.</p>`}${facts}</details>`;
}

function scriptCardHTML(p, name) {
  const s = p.story, ready = p.shots && p.shots.shots, stale = !ready || p.shots_stale;
  return `<div class="card" id="c-script"><h2>Script</h2><div id="sc-body">
    ${s.logline ? `<p><b>${h(s.logline)}</b></p>` : ""}
    ${(s.lines || []).map((l) => `<div class="line small"><b>${h(name(l.speaker))}</b> <span class="muted">(${h(l.emotion || "neutral")})</span>: ${h(l.text)}</div>`).join("")}
    ${qcHTML(p)}
    <div class="row" style="margin-top:10px;flex-wrap:wrap"><button class="btn" id="sc-edit">✎ Edit script</button>${stale ? `<button class="btn primary" id="sc-animate">▶ Animate this script</button>` : ""}</div>
    ${p.shots_stale ? `<p class="small muted">You changed the script after the shots were planned: “Animate this script” plans them again.</p>` : ""}
    <details class="small" style="margin-top:8px"><summary>YouTube title, description &amp; hashtags</summary>
      <div class="mono small" style="white-space:pre-wrap;margin:8px 0">${h(ytText(s))}</div><button class="btn" id="sc-copy">Copy</button></details>
  </div></div>`;
}

function wireScript(p, name, save, send) {
  const anim = $("#sc-animate");
  if (anim) anim.onclick = () => send({ mode: "revise", redo: ["shots"], message: "" });
  $("#sc-copy").onclick = async () => toast((await copyText(ytText(p.story))) ? "Copied" : "Couldn't copy", "ok");
  $("#sc-edit").onclick = () => editScript(p, name, save);
  if ($("#qc-use")) $("#qc-use").onclick = async () => {
    let ans; try { ans = looseJSON($("#qc-answer").value); } catch (e) { toast(e.message, "bad"); return; }
    try { p.qc = factVerdicts(p.qc, ans, "ChatGPT/Claude (pasted)"); } catch (e) { toast(e.message, "bad"); return; }
    await save("fact check"); toast("Facts checked: see the Quality check", "ok"); pgProject(p.id);
  };
  if ($("#qc-facts")) $("#qc-facts").onclick = async () =>
    toast((await copyText(p.qc.fact_prompt || "")) ? "Fact-check prompt copied: paste it into ChatGPT or Claude" : "Couldn't copy", "ok");
}

function editScript(p, name, save) {
  const s = p.story, schema = (KIT.schemas.story.properties.lines.items.properties.emotion || {});
  const emotions = schema.enum || ["neutral"], speakers = [...(s.cast || []), KIT.limits.NARRATOR];
  let lines = (s.lines || []).map((l) => ({ ...l }));
  const row = (l, i) => `<div class="sline card" data-i="${i}" style="padding:10px;margin:8px 0">
    <div class="row" style="flex-wrap:nowrap"><select data-f="speaker">${speakers.map((c) => `<option value="${h(c)}" ${c === l.speaker ? "selected" : ""}>${h(name(c))}</option>`).join("")}</select>
    <select data-f="emotion">${emotions.map((e) => `<option ${e === l.emotion ? "selected" : ""}>${h(e)}</option>`).join("")}</select></div>
    <textarea data-f="text" rows="2">${h(l.text)}</textarea>
    <div class="row"><button class="btn" data-mv="-1" aria-label="Move up">↑</button><button class="btn" data-mv="1" aria-label="Move down">↓</button><button class="btn" data-del aria-label="Delete line">✕</button></div></div>`;
  const read = () => { lines = $$(".sline").map((el) => ({ speaker: $("[data-f=speaker]", el).value, emotion: $("[data-f=emotion]", el).value, text: $("[data-f=text]", el).value.trim() })); };
  const draw = () => {
    $("#sc-body").innerHTML = `<label>Title</label><input id="sc-t" value="${h(s.title || "")}" maxlength="100">
      ${lines.map(row).join("")}<button class="btn" id="sc-add">＋ Add line</button>
      <label>YouTube description</label><textarea id="sc-d" rows="3">${h(s.description || "")}</textarea>
      <label>Hashtags</label><input id="sc-h" value="${h((s.hashtags || []).join(" "))}">
      <div class="row" style="margin-top:10px"><button class="btn primary" id="sc-save">Save script</button><button class="btn" id="sc-cancel">Cancel</button></div>`;
    $$(".sline").forEach((el) => {
      const i = +el.dataset.i;
      $$("[data-mv]", el).forEach((b) => { b.onclick = () => { read(); const j = i + +b.dataset.mv; if (j < 0 || j >= lines.length) return; [lines[i], lines[j]] = [lines[j], lines[i]]; draw(); }; });
      $("[data-del]", el).onclick = () => { read(); lines.splice(i, 1); draw(); };
    });
    $("#sc-add").onclick = () => { read(); lines.push({ speaker: speakers[0], emotion: "neutral", text: "" }); draw(); };
    $("#sc-cancel").onclick = () => pgProject(p.id);
    $("#sc-save").onclick = async () => {
      read();
      if (!lines.length || lines.some((l) => !l.text)) { toast("Every line needs words (or delete it)", "bad"); return; }
      s.lines = lines; s.title = $("#sc-t").value.trim() || s.title; s.description = $("#sc-d").value.trim();
      s.hashtags = $("#sc-h").value.split(/\s+/).filter(Boolean).map((t) => (t.startsWith("#") ? t : `#${t}`));
      if (p.shots) p.shots_stale = true;
      $("#sc-save").disabled = true;
      try { await save("edit script"); toast("Script saved", "ok"); pgProject(p.id); }
      catch (e) { toast(e.message, "bad"); $("#sc-save").disabled = false; }
    };
  };
  draw();
}

// ------------------------------------------------------------------ characters & voices
const VOICE_KIND = { af: "US female", am: "US male", bf: "UK female", bm: "UK male" };
const voiceLabel = (v) => { const n = String(v || "").replace(/^kokoro:/, ""), [k, nm] = n.split("_");
  return nm ? `${nm[0].toUpperCase()}${nm.slice(1)} (${VOICE_KIND[k] || k})` : (n || "default"); };

async function pgCharacters() {
  const lib = await characters();
  const voices = ((((KIT.schemas.character || {}).properties || {}).voice || {}).properties || {}).base;
  const list = (voices && voices.enum) || [];
  page().innerHTML = `<p><a href="#/">← Home</a></p><h1>Characters &amp; voices</h1>
    <p class="small muted">Tap ▶ to hear a voice. A new voice is used the next time a project with this character is rendered.</p>
    ${Object.values(lib).map((c) => { const cur = (c.voice || {}).base || "";
      return `<div class="card"><h2>${h(c.name)} <span class="small muted">${h(c.species)}</span></h2><div class="small muted">${h(c.personality || "")}</div>
      <label>Voice</label><div class="row" style="flex-wrap:nowrap"><select data-voice="${h(c.id)}">${list.includes(cur) ? "" : `<option value="${h(cur)}" selected>${h(voiceLabel(cur))} (current)</option>`}${list.map((v) => `<option value="${h(v)}" ${v === cur ? "selected" : ""}>${h(voiceLabel(v))}</option>`).join("")}</select>
      <button class="btn" data-hear="${h(c.id)}" aria-label="Hear this voice">▶</button><button class="btn primary" data-save="${h(c.id)}" disabled>Save</button></div></div>`; }).join("") || `<p class="muted">No characters yet: the AI designs them in your first story.</p>`}
    <audio id="v-audio" preload="none"></audio>`;
  const hear = (v) => { const a = $("#v-audio"); a.src = `voices/${String(v).replace(/^kokoro:/, "")}.m4a`; a.play().catch(() => toast("No preview for this voice", "bad")); };
  for (const sel of $$("[data-voice]")) {
    const id = sel.dataset.voice, btn = $(`[data-save="${id}"]`);
    sel.onchange = () => { btn.disabled = sel.value === ((lib[id].voice || {}).base || ""); hear(sel.value); };
    $(`[data-hear="${id}"]`).onclick = () => hear(sel.value);
    btn.onclick = async () => {
      btn.disabled = true;
      try { const c = { ...lib[id], voice: { ...(lib[id].voice || {}), base: sel.value } };
        await writeJSON(`characters/${id}.json`, c, `voice for ${id}: ${sel.value}`); lib[id] = c; toast(`${c.name} now uses ${voiceLabel(sel.value)}`, "ok"); }
      catch (e) { toast(e.message, "bad"); btn.disabled = false; }
    };
  }
}

function watch(id) {
  clearInterval(TIMER);
  TIMER = setInterval(async () => {
    if (!location.hash.startsWith(`#/p/${id}`)) { clearInterval(TIMER); return; }
    try {
      const st = await readJSON(`status/${id}.json`);
      if (st) showStatus(id, st.data);
      if (st && ["done", "failed"].includes(st.data.state)) { clearInterval(TIMER); toast(st.data.state === "done" ? "Your video is ready!" : "The render failed; see the reasons", st.data.state === "done" ? "ok" : "bad"); pgProject(id); }
    } catch { /* keep trying */ }
  }, 15000);
}

// ------------------------------------------------------------------ viral research (real YouTube data)
const CAT_LABEL = { animation: "Animation", educational: "Educational", comedy: "Comedy", storytelling: "Storytelling",
  facts: "Interesting facts", mystery: "Mystery" };
const TONE_FOR = { educational: "educational", facts: "educational", comedy: "silly", animation: "silly", storytelling: "sweet",
  mystery: "spooky-fun" };
const fmtN = (n) => (n == null ? "–" : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}K` : String(Math.round(n)));
const fmtAge = (hrs) => (hrs < 48 ? `${Math.round(hrs)} h old` : `${Math.round(hrs / 24)} days old`);

function exampleHTML(v) {
  return `<a class="li ex" href="${h(v.url)}" target="_blank" rel="noopener" style="display:flex;gap:10px;align-items:center">
    ${v.thumbnail ? `<img src="${h(v.thumbnail)}" alt="" loading="lazy" width="96" height="54" style="border-radius:8px;object-fit:cover;flex:none">` : ""}
    <div><div class="small"><b>${h(v.title)}</b></div><div class="small muted">${fmtN(v.views)} views · ${fmtAge(v.age_hours)} · ${fmtN(v.views_per_hour)}/hour${v.outlier ? ` · ${v.outlier}× its channel's usual` : ""}${v.seconds ? ` · ${v.seconds} s` : ""}</div></div></a>`;
}

function researchHead(r, pending) {
  if (pending) return `<p><span class="chip run">researching</span> Requested ${ago(pending)}. Fresh results appear here in a few minutes; you can leave this page.</p>`;
  if (!r) return `<p class="muted">No research yet. Tap “Research now”.</p>`;
  if (r.state === "needs_key") return `<div class="notice warn"><b>One-time setup: a free YouTube Data API key</b>
    <ol class="steps small"><li>On console.cloud.google.com: create a project → <b>APIs &amp; Services</b> → <b>Library</b> → <b>YouTube Data API v3</b> → <b>Enable</b>.</li>
    <li><b>Credentials</b> → <b>Create credentials</b> → <b>API key</b>. Restrict it: API restrictions → YouTube Data API v3.</li>
    <li>On github.com: <b>shorts-studio-cloud</b> → <b>Settings</b> → <b>Secrets and variables</b> → <b>Actions</b> → <b>New repository secret</b>. Name: <code>YOUTUBE_API_KEY</code>, paste the key, <b>Add secret</b>.</li>
    <li>Come back and tap <b>Research now</b>.</li></ol>
    <p class="small">Free: 10,000 quota units a day; one research run uses about 2,000. No billing account needed. The key stays a GitHub secret and never reaches this phone.</p></div>`;
  if (r.state === "failed") return `<div class="notice bad small"><b>The last research failed.</b> ${h(r.error || "")}</div>`;
  return `<p class="small muted">Updated ${ago(r.updated_at)} · ${r.videos_measured} Shorts measured from ${h(r.source || "YouTube")} (last 7 days)${(r.ideas_by || []).length ? ` · ideas by ${h(r.ideas_by.join(", "))}` : ""}</p>
    ${r.note ? `<div class="notice warn small">${h(r.note)}</div>` : ""}
    <p class="small muted">Potential ranks the ideas against each other from this week's numbers; it isn't a prediction of views.</p>`;
}

async function pgTrends(params) {
  await kit();
  const [res, req, cur, cfgFile] = await Promise.all([readJSON("research/latest.json").catch(() => null), readJSON("research/request.json").catch(() => null),
    readJSON("trends.json").catch(() => null), readJSON("research/config.json").catch(() => null)]);
  const r = res ? res.data : null, t = cur ? cur.data : { trends: [] };
  const pending = req && req.data.requested_at > ((r && r.updated_at) || 0) ? req.data.requested_at : 0;
  const cats = r && r.categories ? Object.keys(r.categories) : [];
  let cat = (params && params.get("cat")) || "";
  page().innerHTML = `<p><a href="#/">← Home</a></p><h1>Viral trends</h1>
    <div class="card"><div id="vr-head">${researchHead(r, pending)}</div><div class="row" style="margin-top:8px"><button class="btn primary" id="vr-refresh" ${pending ? "disabled" : ""}>↻ Research now</button></div></div>
    <div class="card" id="vr-mine"></div>
    <div id="vr-filter" class="row" style="flex-wrap:wrap;margin:6px 0"></div><div id="vr-ideas"></div><div id="vr-data"></div>
    <details class="card"><summary class="small">Manual research with any chatbot (Claude, ChatGPT…)</summary>
      <label>Focus (optional)</label><input id="t-focus" placeholder="e.g. pets, school, gaming"><div id="t-ai" style="margin-top:8px"></div>
      ${t.trends.length ? `<p class="small muted">${t.searched_the_web ? "web-searched" : "from AI knowledge"} · ${ago(t.updated_at)}</p>${t.trends.map((x, i) => `<div class="li" style="margin-bottom:8px"><b>${h(x.name)}</b> <span class="chip">${h(x.freshness)}</span><div class="small muted">${h(x.format)}</div><div class="small"><b>Idea:</b> ${h(x.story_idea)}</div><div class="row" style="margin-top:8px"><button class="btn" data-use="${i}">Use this</button></div></div>`).join("")}` : ""}
    </details>`;
  const draw = () => {
    $("#vr-filter").innerHTML = cats.length ? ["", ...cats].map((c) => `<button class="btn ${c === cat ? "primary" : ""}" data-cat="${h(c)}">${h(c ? CAT_LABEL[c] || c : "All")}</button>`).join("") : "";
    $$("[data-cat]").forEach((b) => { b.onclick = () => { cat = b.dataset.cat; draw(); }; });
    const ideas = ((r && r.ideas) || []).map((x, i) => ({ ...x, i })).filter((x) => !cat || x.category === cat);
    $("#vr-ideas").innerHTML = ideas.length ? ideas.map((x) => `<div class="card"><div class="row" style="justify-content:space-between"><span class="chip">${h(CAT_LABEL[x.category] || x.category)}</span><span class="chip ok">potential ${x.potential}/10</span></div>
      <h2 style="margin-top:8px">${h(x.title)}</h2><p><b>Hook:</b> “${h(x.hook)}”</p><p class="small">${h(x.premise)}</p>
      <p class="small"><b>Why it could work:</b> ${h(x.why)}</p>
      ${(x.unverified_numbers || []).length ? `<div class="notice warn small">The AI quoted numbers that aren't in the data (${h(x.unverified_numbers.join(", "))}); rely on the real numbers below.</div>` : ""}
      <details class="small"><summary>Script outline · ${h(x.style)} · ${x.target_seconds} s</summary><ol class="steps">${(x.outline || []).map((o) => `<li>${h(o)}</li>`).join("")}</ol></details>
      ${(x.examples || []).length ? `<div class="small muted" style="margin-top:6px">Format inspired by (real numbers):</div>${x.examples.map(exampleHTML).join("")}` : ""}
      <div class="row" style="margin-top:10px"><button class="btn primary" data-gen="${x.i}">✨ Generate animation</button></div></div>`).join("")
      : (r && r.state === "done" ? `<p class="muted">No ideas in this category.</p>` : "");
    $$("[data-gen]").forEach((b) => { b.onclick = () => { const x = r.ideas[+b.dataset.gen];
      const idea = `${x.title}\nHook: ${x.hook}\n${x.premise}\nOutline: ${(x.outline || []).join(" / ")}\nStyle: ${x.style}`;
      location.hash = `#/new?trend=${encodeURIComponent(idea)}&len=${x.target_seconds}&tone=${encodeURIComponent(TONE_FOR[x.category] || "silly")}`; }; });
    $("#vr-data").innerHTML = r && r.categories ? Object.entries(r.categories).filter(([c]) => !cat || c === cat).map(([c, d]) => `<details class="card"><summary><b>${h(CAT_LABEL[c] || c)}</b> <span class="small muted">· median ${fmtN(d.median_views_per_hour)} views/hour · ${d.patterns.videos} Shorts</span></summary>
      <p class="small">${d.patterns.question_titles_pct}% of titles ask a question · ${d.patterns.number_titles_pct}% use a number · ${d.patterns.emoji_titles_pct}% an emoji · median ${d.patterns.median_title_words} words · median ${d.patterns.median_seconds} s long</p>
      ${(d.rising_words || []).length ? `<p class="small"><b>Rising in the last 48 h:</b> ${d.rising_words.map((w) => `<span class="chip">${h(w.word)} ×${w.lift}</span>`).join(" ")}</p>` : ""}
      ${(d.emerging || []).length ? `<div class="small muted">Taking off now (last 48 h):</div>${d.emerging.map(exampleHTML).join("")}` : ""}
      <div class="small muted" style="margin-top:6px">Top this week:</div>${(d.top || []).map(exampleHTML).join("")}</details>`).join("") : "";
  };
  draw();
  drawMine(r, cfgFile);
  $("#vr-refresh").onclick = async () => {
    $("#vr-refresh").disabled = true;
    try { const now = Date.now() / 1000; await writeJSON("research/request.json", { requested_at: now }, "research request");
      $("#vr-head").innerHTML = researchHead(r, now); toast("Research started: a few minutes", "ok"); watchResearch(now); }
    catch (e) { toast(e.message, "bad"); $("#vr-refresh").disabled = false; }
  };
  if (pending) watchResearch(pending);
  aiStep($("#t-ai"), { id: "tr", label: "Check & save trends", prompt: async () => buildPrompt(KIT.system, fill(KIT.tasks.trends, { FOCUS: $("#t-focus").value.trim() || "anything that fits short, funny, relatable cartoons for a broad audience" }), KIT.schemas.trends),
    onImport: async (text) => {
      const d = checkReply(text, KIT.schemas.trends);
      const items = d.trends.filter((x) => String(x.name).trim()).map((x) => ({ ...x, animation_fit: Math.min(10, Math.max(1, +x.animation_fit || 5)) })).sort((a, b) => b.animation_fit - a.animation_fit).slice(0, 15);
      if (!items.length) throw new Error("The reply has no trends in it.");
      await writeJSON("trends.json", { trends: items, searched_the_web: !!d.searched_the_web, updated_at: Date.now() / 1000 }, "trend research", cur ? cur.sha : null);
      toast(`${items.length} trends saved${d.searched_the_web ? "" : " (the AI couldn't search the web)"}`, "ok"); pgTrends();
    } });
  $$("[data-use]").forEach((b) => b.onclick = () => { const x = t.trends[+b.dataset.use]; location.hash = `#/new?trend=${encodeURIComponent(`${x.name}: ${x.format}\nIdea: ${x.story_idea}\nHook: ${x.example_hook}`)}`; });
}

function drawMine(r, cfgFile) {
  const box = $("#vr-mine"); if (!box) return;
  const handle = cfgFile ? cfgFile.data.channel || "" : "", m = r && r.channel;
  const row = (v) => exampleHTML({ ...v, age_hours: 0, views_per_hour: null, outlier: null }).replace(/ · 0 h old · –\/hour/, ` · ${fmtN(v.views_per_day)}/day`);
  box.innerHTML = `<h2>Your channel</h2>
    ${m ? `<p class="small muted">${h(m.title)} · ${m.subscribers != null ? `${fmtN(m.subscribers)} subscribers · ` : ""}${m.analysed} recent uploads analysed · median ${fmtN(m.median_views_per_day)} views/day</p>
      <p class="small">Your best quarter: median ${m.best_median_seconds} s long, ${(m.best_patterns || {}).question_titles_pct ?? "–"}% question titles · weakest quarter: median ${m.worst_median_seconds} s, ${(m.worst_patterns || {}).question_titles_pct ?? "–"}% question titles${m.shorts_vs_long ? ` · Shorts ${fmtN(m.shorts_vs_long.shorts)}/day vs long videos ${fmtN(m.shorts_vs_long.long)}/day (medians)` : ""}</p>
      <details class="small"><summary>Best and weakest uploads</summary><div class="small muted">Best:</div>${m.best.map(row).join("")}<div class="small muted" style="margin-top:6px">Weakest:</div>${m.worst.map(row).join("")}</details>
      <p class="small muted">${h(m.note)}</p>` : r && r.channel_error ? `<div class="notice bad small">${h(r.channel_error)}</div>` : `<p class="small muted">Add your channel so the ideas learn from what works for your audience (public numbers; uses the same YouTube key).</p>`}
    <div class="row"><input id="vr-handle" placeholder="@yourchannel" value="${h(handle)}" style="flex:1"><button class="btn" id="vr-save">Save</button></div>`;
  $("#vr-save").onclick = async () => {
    const v = $("#vr-handle").value.trim(); if (!v) { toast("Type your channel's @handle", "bad"); return; }
    try { await writeJSON("research/config.json", { channel: v, updated_at: Date.now() / 1000 }, "research: my channel");
      toast("Saved: included in the next research (tap Research now)", "ok"); } catch (e) { toast(e.message, "bad"); }
  };
}

function watchResearch(since) {
  clearInterval(TIMER);
  TIMER = setInterval(async () => {
    if (!location.hash.startsWith("#/trends")) { clearInterval(TIMER); return; }
    try { const r = await readJSON("research/latest.json");
      if (r && r.data.updated_at > since) { clearInterval(TIMER); toast(r.data.state === "done" ? "Fresh research is ready" : "Research finished", r.data.state === "done" ? "ok" : "bad"); pgTrends(); } }
    catch { /* keep waiting */ }
  }, 20000);
}

// ------------------------------------------------------------------ router
// ------------------------------------------------------------------ help (docs/IPHONE.md, rendered simply)
function md(text) {
  const inline = (t) => h(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/(https:\/\/[^\s<)]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
  let out = "", list = null, para = [], rows = null;
  const table = () => {                // a phone-width table: one small card per row, "Header: value" lines
    if (rows && rows.length > 1) out += rows.slice(1).map((r) => `<div class="tcard"><b>${inline(r[0] || "")}</b>${r.slice(1).map((c, i) =>
      `<div class="small"><span class="muted">${inline(rows[0][i + 1] || "")}:</span> ${inline(c)}</div>`).join("")}</div>`).join("");
    rows = null; };
  const flush = () => { table(); if (para.length) out += `<p>${inline(para.join(" "))}</p>`; para = []; if (list) { out += `</${list}>`; list = null; } };
  for (const raw of text.split("\n")) {
    const line = raw.trimEnd(), m = line.match(/^\s*(?:(\d+)\.|[-*])\s+(.*)$/);
    if (/^\|.*\|$/.test(line)) { if (!rows) { flush(); rows = []; }
      if (!/^\|[\s:|-]+\|$/.test(line)) rows.push(line.slice(1, -1).split("|").map((c) => c.trim())); continue; }
    table();
    if (!line.trim()) { flush(); continue; }
    if (/^#{1,3} /.test(line)) { flush(); const n = line.match(/^#+/)[0].length; out += `<h${n + 1}>${inline(line.replace(/^#+ /, ""))}</h${n + 1}>`; continue; }
    if (m) { if (para.length) { out += `<p>${inline(para.join(" "))}</p>`; para = []; } const kind = m[1] ? "ol" : "ul";
      if (list !== kind) { if (list) out += `</${list}>`; out += `<${kind} class="steps small">`; list = kind; } out += `<li>${inline(m[2])}</li>`; continue; }
    if (list && /^\s+\S/.test(raw)) { out = out.replace(/<\/li>$/, " " + inline(line.trim()) + "</li>"); continue; }
    para.push(line.trim());
  }
  flush();
  return out;
}

async function pgHelp() {
  const r = await fetch("help.md", { cache: "no-cache" });
  page().innerHTML = `<p><a href="#/">← Home</a></p><div class="card help">${md(await r.text())}</div>`;
}

let ROUTE_GEN = 0;
async function route() {
  const gen = ++ROUTE_GEN;            // a slower, older page load must not overwrite the page shown now
  clearInterval(TIMER); stopAIWatch();
  const [path, q] = (location.hash.replace(/^#\/?/, "") || "").split("?");
  const [name, id] = path.split("/");
  const params = new URLSearchParams(q || "");
  window.scrollTo(0, 0);
  try {
    if (name === "settings") return await pgSettings();
    if (name === "help") return await pgHelp();
    if (!cfg().token) return await pgSettings();
    await kit();
    if (name === "new") return await pgNew(params);
    if (name === "p" && id) return await pgProject(id);
    if (name === "trends") return await pgTrends(params);
    if (name === "characters") return await pgCharacters();
    if (name === "connect") return await pgConnect();
    if (name === "channel") return await pgChannel();
    if (name === "batch") return await pgBatch(params);
    if (name === "calendar") return await pgCalendar();
    if (name === "dash") return await pgDash();
    return await pgHome();
  } catch (e) {
    if (gen !== ROUTE_GEN) return;   // the person already moved on to another page
    const net = e instanceof TypeError && /load failed|failed to fetch|network/i.test(e.message);
    const msg = net ? "Couldn't reach GitHub or this site (no internet, or a blocked request). Check your connection and pull down to reload." : e.message;
    page().innerHTML = `<div class="notice bad">${h(msg)}</div><p class="row"><button class="btn" id="retry">Try again</button><a class="btn" href="#/settings">Settings</a></p>`;
    $("#retry").onclick = () => route();
    console.error(e);
  }
}
window.addEventListener("hashchange", route);
(typeof STUDIO_BOOT === "function" ? STUDIO_BOOT() : Promise.resolve()).catch(() => {}).then(route);
