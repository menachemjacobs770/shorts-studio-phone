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
  return r.status === 204 ? {} : (accept && accept !== "application/vnd.github+json" ? r : r.json());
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
async function writeJSON(path, data, message, sha) {
  if (sha === undefined) { const cur = await gh(`${repoPath()}/contents/${path}`); sha = cur && !Array.isArray(cur) ? cur.sha : null; }
  const who = identity();
  return gh(`${repoPath()}/contents/${path}`, { method: "PUT",
    body: { message, content: b64encode(JSON.stringify(data, null, 1) + "\n"), committer: who, author: who, ...(sha ? { sha } : {}) } });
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
    <div class="row" style="margin-bottom:14px"><a class="btn primary" href="#/new">＋ New Short</a><a class="btn" href="#/trends">Viral trends</a></div>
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
    <label>Length</label><select id="n-len">${[15, 20, 30, 45, 60].map((s) => `<option value="${s}" ${s === 30 ? "selected" : ""}>${s} seconds</option>`).join("")}</select>
    ${cs.length ? `<label>Cast from your library (optional)</label><div>${cs.map((c) => `<label class="chip"><input type="checkbox" class="n-cast" value="${h(c.id)}" style="width:auto"> ${h(c.name)}</label>`).join("")}</div>` : ""}
    <label>Tone</label><div>${["silly", "dry & witty", "sweet", "chaotic", "spooky-fun", "educational"].map((t, i) => `<label class="chip"><input type="radio" name="n-tone" value="${h(t)}" ${i ? "" : "checked"} style="width:auto"> ${h(t)}</label>`).join("")}</div>
    <label>Ending</label><div>${["surprise twist", "wholesome", "it backfires", "callback to the start", "aha recap"].map((t, i) => `<label class="chip"><input type="radio" name="n-end" value="${h(t)}" ${i ? "" : "checked"} style="width:auto"> ${h(t)}</label>`).join("")}</div>
    <label>Notes for the AI (optional)</label><input id="n-notes">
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
      if (ai) await askAI(p, lib, { mode: "new" });
      location.hash = `#/p/${id}`;
    } catch (e) { toast(e.message, "bad"); $("#n-go").disabled = $("#n-ai").disabled = false; }
  };
}

// ------------------------------------------------------------------ AI assistant (own model on GitHub Actions)
const PRESETS = { funnier: "Funnier", faster: "Faster", ending: "New ending", clearer: "Clearer without sound" };
async function askAI(p, lib, extra) {
  const rid = `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 6)}`;
  const req = { request_id: rid, mode: "new", idea: p.trend, target_seconds: p.target_seconds, notes: p.notes || "",
    wanted_cast: p.wanted_cast || [], chat: (p.chat || []).slice(-8), project: { story: p.story, shots: p.shots },
    library: lib, apply: "repo", preview: true, requested_at: Date.now() / 1000, ...extra };
  await writeJSON(`ai_results/${p.id}.json`, { project: p.id, state: "queued", request_id: rid, mode: req.mode,
    message: req.message || "", updated_at: Date.now() / 1000 }, `ai queued ${p.id}`);
  await writeJSON(`ai/${p.id}.json`, req, `ai ${req.mode} ${p.id}`);
  return rid;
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
let AISTATE = null;

function aiProgressHTML(r) {
  const now = Date.now() / 1000;
  const since = r.requested_at || r.started_at || r.updated_at || now;
  const steps = r.steps || [];
  const total = r.steps_total || steps.length, done = r.steps_done || 0;
  const head = r.state === "queued" ? "Waiting for a cloud machine" : (r.stage || "Working");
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
    el.innerHTML = r.just_finished ? `<div class="notice ok"><b>✓ Your Short is ready.</b> ${r.render_failed ? "The story and shots are saved, but the preview video failed: tap “Quick preview” to try again." : "The preview is in “Render in the cloud” below: tap “▶ Play”."}${r.seconds ? ` Writing took ${fmtDur(r.seconds)}.` : ""}</div>` : "";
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
      if (d.state === "done") { notify(true, "Your Short is ready"); await pgProject(id, { just_finished: true }); }
      else notify(false, "The assistant couldn't finish");
    }
  };
  AITIMER = setInterval(poll, 15000);
}

async function pgProject(id, opts = {}) {
  clearInterval(TIMER); stopAIWatch();
  if (!opts.just_finished) document.title = "Animation Studio";   // keep the ✓/✗ from the notification
  try { if (navigator.clearAppBadge) navigator.clearAppBadge(); } catch { /* ignore */ }
  await kit();
  const [pr, lib, st, air] = await Promise.all([readJSON(`projects/${id}.json`), characters(), readJSON(`status/${id}.json`),
    readJSON(`ai_results/${id}.json`).catch(() => null)]);
  if (!pr) { page().innerHTML = `<div class="notice bad">Project not found.</div>`; return; }
  const p = pr.data, story = p.story, shots = p.shots && p.shots.shots;
  const name = (c) => c === KIT.limits.NARRATOR ? "Narrator" : (lib[c] || {}).name || c;
  const save = async (msg) => { p.updated_at = Date.now() / 1000; const r = await writeJSON(`projects/${id}.json`, p, msg); pr.sha = r.content.sha; };
  page().innerHTML = `<p><a href="#/">← All projects</a></p><h1>${h(story ? story.title : "New Short")}</h1><p class="small muted">${h(p.trend)}</p>
    ${aiCard(p)}
    <details class="card"><summary class="small">Copy &amp; paste AI steps (manual fallback)</summary>
    <div class="card" id="c-story"><h2>1 · Story &amp; characters</h2>${story ? `<p><b>${h(story.logline)}</b></p>${story.lines.map((l) => `<div class="line small"><b>${h(name(l.speaker))}:</b> ${h(l.text)}</div>`).join("")}<details style="margin-top:10px"><summary>Rewrite with AI</summary><div id="s-ai"></div></details>` : `<div id="s-ai"></div>`}</div>
    <div class="card" id="c-shots"><h2>2 · Shot list</h2>${!story ? `<p class="muted">After step 1.</p>` : shots ? `${shots.map((s, i) => `<div class="line small"><b>${i + 1}.</b> ${h(s.description)}${s.text ? ` <span class="chip">“${h(s.text)}”</span>` : ""} <span class="muted">(${h(s.set)}, ${h((s.camera || {}).size || "")}, ${s.duration}s)</span></div>`).join("")}<details style="margin-top:10px"><summary>Redo with AI</summary><div id="sh-ai"></div></details>` : `<div id="sh-ai"></div>`}</div>
    </details>
    <div class="card" id="c-render"><h2>3 · Render in the cloud</h2>${shots ? `<div class="row"><button class="btn" id="r-prev">Quick preview</button><button class="btn primary" id="r-final">Final video</button></div><div id="r-status"></div>` : `<p class="muted">After step 2.</p>`}</div>`;

  const send = async (extra) => {
    $("#ai-send").disabled = true;
    try { const rid = await askAI(p, lib, extra); toast("Sent to your AI assistant", "ok");
      showAI({ state: "queued" }); watchAI(id, rid); }
    catch (e) { toast(e.message, "bad"); $("#ai-send").disabled = false; }
  };
  $$("[data-preset]").forEach((b) => { b.onclick = () => send({ mode: "revise", message: b.dataset.preset }); });
  $("#ai-send").onclick = () => {
    const msg = $("#ai-msg").value.trim(), scope = $("#ai-scope") ? $("#ai-scope").value : "";
    if (!p.story) { if (msg) p.trend = msg; return send({ mode: "new", idea: p.trend }); }
    if (!msg) { toast("Describe the change first", "bad"); return; }
    if (scope !== "") return send({ mode: "shot", shot: +scope, message: msg });
    send({ mode: "revise", message: msg });
  };
  if (showAI(air && air.data ? { ...air.data, just_finished: !!opts.just_finished } : null)) watchAI(id, air.data.request_id);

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

async function pgTrends() {
  await kit();
  const cur = await readJSON("trends.json");
  const t = cur ? cur.data : { trends: [] };
  page().innerHTML = `<p><a href="#/">← Home</a></p><h1>Viral trends</h1>
    <div class="card"><h2>Research with AI</h2><label>Focus (optional)</label><input id="t-focus" placeholder="e.g. pets, school, gaming"><div id="t-ai" style="margin-top:8px"></div></div>
    <div class="card"><h2>Latest research</h2>${t.trends.length ? `<p class="small muted">${t.searched_the_web ? "web-searched" : "from AI knowledge"} · ${ago(t.updated_at)}</p>${t.trends.map((x, i) => `<div class="li" style="margin-bottom:8px"><b>${h(x.name)}</b> <span class="chip">${h(x.freshness)}</span> <span class="chip">fit ${Math.round(x.animation_fit)}/10</span><div class="small muted">${h(x.format)}</div><div class="small"><b>Idea:</b> ${h(x.story_idea)}</div><div class="row" style="margin-top:8px"><button class="btn" data-use="${i}">Use this</button></div></div>`).join("")}` : `<p class="muted">No research yet.</p>`}</div>`;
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

// ------------------------------------------------------------------ router
// ------------------------------------------------------------------ help (docs/IPHONE.md, rendered simply)
function md(text) {
  const inline = (t) => h(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/(https:\/\/[^\s<)]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
  let out = "", list = null, para = [];
  const flush = () => { if (para.length) out += `<p>${inline(para.join(" "))}</p>`; para = []; if (list) { out += `</${list}>`; list = null; } };
  for (const raw of text.split("\n")) {
    const line = raw.trimEnd(), m = line.match(/^\s*(?:(\d+)\.|[-*])\s+(.*)$/);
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
    if (name === "trends") return await pgTrends();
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
route();
