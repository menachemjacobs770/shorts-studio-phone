// Animation Studio: connections, your channel, publishing, batches, the content calendar and the dashboard.
// Loaded before app.js; uses its helpers ($, gh, readJSON, writeJSON, askAI, toast...) when its pages run.
"use strict";

const SITE_URL = () => location.origin + location.pathname;               // the OAuth redirect address
// Read-only: "View your YouTube account" and "View YouTube Analytics reports". No upload or edit permission.
const YT_SCOPES = ["https://www.googleapis.com/auth/youtube.readonly", "https://www.googleapis.com/auth/yt-analytics.readonly"];
const UPLOADS_LOCKED = true;               // uploads are switched off: the connection is read-only
const OAUTH_MAX_MS = 15 * 60000;           // a sign-in must come back from Google within 15 minutes
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const FREE_MINUTES = 2000;                 // GitHub Free: Actions minutes a month for private repositories
const SECRETS = {
  GROQ_API_KEY: "Fast AI writer (Groq)", YOUTUBE_API_KEY: "YouTube research key",
  YOUTUBE_CLIENT_ID: "YouTube connection", YOUTUBE_CLIENT_SECRET: "YouTube connection", YOUTUBE_TOKEN_KEY: "YouTube connection",
  YOUTUBE_PKCE_VERIFIER: "YouTube sign-in (temporary)", YOUTUBE_AUTH_CODE: "YouTube sign-in (temporary)", YOUTUBE_REFRESH_TOKEN: "YouTube connection (older)",
  GEMINI_API_KEY: "Gemini (optional)", OPENROUTER_API_KEY: "OpenRouter (optional)", MISTRAL_API_KEY: "Mistral (optional)",
};

// ------------------------------------------------------------------ GitHub secrets, encrypted on this phone
async function secretList() {
  try { const r = await gh(`${repoPath()}/actions/secrets?per_page=100`); return { ok: true, names: new Set((r.secrets || []).map((s) => s.name)) }; }
  catch (e) { return { ok: false, status: e.status, error: e.message, names: new Set() }; }
}
async function setSecret(name, value) {
  const k = await gh(`${repoPath()}/actions/secrets/public-key`);
  await gh(`${repoPath()}/actions/secrets/${name}`, { method: "PUT", body: { encrypted_value: SEALBOX.encrypt(value, k.key), key_id: k.key_id } });
}
async function deleteSecret(name) { await gh(`${repoPath()}/actions/secrets/${name}`, { method: "DELETE" }); }
const SECRETS_HELP = `Your GitHub access key needs one more permission to save keys from here: on github.com open Settings →
  Developer settings → Personal access tokens → Fine-grained tokens → this app's token → Edit → Repository permissions →
  <b>Secrets: Read and write</b> → Update. (It stays limited to your shorts-studio-cloud repository.)`;

// ------------------------------------------------------------------ YouTube connection (OAuth, once)
// What this phone handles, and where it goes:
//  - the client ID and secret you paste, a random PKCE verifier and a random token key: encrypted here for GitHub's
//    secret store (only workflows can read them), sent to api.github.com, kept nowhere in this browser;
//  - Google's one-time sign-in code: the same;
//  - this browser keeps only a random "state" (to check that the answer belongs to this sign-in) for 15 minutes.
// The cloud swaps the code for the lasting refresh token (cloud/youtube_jobs.py): that token never comes here.
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function randomText(n) { const a = new Uint8Array(n); crypto.getRandomValues(a); return b64url(a); }
function randomKey() { const a = new Uint8Array(32); crypto.getRandomValues(a); return btoa(String.fromCharCode(...a)); }
async function startYouTubeConnect(clientId, clientSecret, sec) {
  const verifier = randomText(48), state = randomText(16);
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  await setSecret("YOUTUBE_CLIENT_ID", clientId);
  await setSecret("YOUTUBE_CLIENT_SECRET", clientSecret);
  await setSecret("YOUTUBE_PKCE_VERIFIER", verifier);
  if (!sec.names.has("YOUTUBE_TOKEN_KEY")) await setSecret("YOUTUBE_TOKEN_KEY", randomKey());
  sessionStorage.setItem("animstudio.oauth", JSON.stringify({ state, at: Date.now() }));   // nothing secret
  const q = new URLSearchParams({ client_id: clientId, redirect_uri: SITE_URL(), response_type: "code", scope: YT_SCOPES.join(" "),
    access_type: "offline", prompt: "consent", state, code_challenge: challenge, code_challenge_method: "S256" });
  location.href = "https://accounts.google.com/o/oauth2/v2/auth?" + q;
}
async function STUDIO_BOOT() {             // runs before the first page: finishes a YouTube sign-in that just came back
  const q = new URLSearchParams(location.search);
  if (!q.get("state") || !(q.get("code") || q.get("error"))) return;
  history.replaceState(null, "", location.pathname + "#/connect");          // the code never stays in the address
  let msg;
  try { msg = await finishYouTubeConnect(q); } catch (e) { msg = { ok: false, text: e.message }; }
  sessionStorage.setItem("animstudio.flash", JSON.stringify(msg));
}
async function finishYouTubeConnect(q) {
  const saved = JSON.parse(sessionStorage.getItem("animstudio.oauth") || "null");
  sessionStorage.removeItem("animstudio.oauth");
  if (q.get("error")) return { ok: false, text: `Google said: ${q.get("error")}. Nothing was connected.` };
  if (!saved || saved.state !== q.get("state")) return { ok: false, text: "This sign-in didn't start here. Tap Connect YouTube again." };
  if (Date.now() - saved.at > OAUTH_MAX_MS) return { ok: false, text: "The sign-in took longer than 15 minutes. Tap Connect YouTube again." };
  if (!cfg().token) return { ok: false, text: "Add your GitHub access key in Settings in this browser first, then connect again." };
  await setSecret("YOUTUBE_AUTH_CODE", q.get("code"));
  const rid = randomText(9);
  await writeJSON("youtube/request.json", { action: "connect", request_id: rid, redirect_uri: SITE_URL(), requested_at: Date.now() / 1000 },
    "youtube: connect");
  sessionStorage.setItem("animstudio.ytwait", JSON.stringify({ rid, at: Date.now() }));
  return { ok: true, text: "Signed in with Google. The cloud is finishing the connection (about a minute); this page updates by itself." };
}
const inStandaloneApp = () => window.navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;

// ------------------------------------------------------------------ Connections page
async function pgConnect() {
  const flash = JSON.parse(sessionStorage.getItem("animstudio.flash") || "null"); sessionStorage.removeItem("animstudio.flash");
  page().innerHTML = `<h1>Connections</h1>${flash ? `<div class="notice ${flash.ok ? "ok" : "bad"}">${h(flash.text)}</div>` : ""}
    <p class="small muted">Free services that make the studio faster and smarter. Keys are encrypted on this phone and stored as
      secrets of your private repository; nobody (not even this app) can read them back.</p><div id="cn-body"><p class="muted">Checking…</p></div>`;
  const [sec, ytStatus, ytReq, research, analytics] = await Promise.all([secretList(), readJSON("youtube/status.json").catch(() => null),
    readJSON("youtube/request.json").catch(() => null), readJSON("research/latest.json").catch(() => null), readJSON("analytics/latest.json").catch(() => null)]);
  const has = (n) => sec.names.has(n), yst = (ytStatus && ytStatus.data) || {}, req = (ytReq && ytReq.data) || {};
  const tick = (ok, yes, no) => `<span class="chip ${ok ? "ok" : ""}">${ok ? "✓ " + yes : no}</span>`;
  const ytOn = yst.state === "connected" || (yst.state !== "disconnected" && has("YOUTUBE_REFRESH_TOKEN")), aState = analytics && analytics.data.state;
  // a connection the cloud hasn't finished yet (seen from the repository, so every tab and device agrees)
  const waiting = req.action === "connect" && req.request_id !== yst.request_id && Date.now() / 1000 - (req.requested_at || 0) < 5 * 60;
  const wait = JSON.parse(sessionStorage.getItem("animstudio.ytwait") || "null");
  if (wait && !waiting) {                    // the cloud answered (or gave up)
    sessionStorage.removeItem("animstudio.ytwait");
    if (yst.request_id !== wait.rid) sessionStorage.setItem("animstudio.flash", JSON.stringify({ ok: false,
      text: "The cloud didn't finish the connection in 5 minutes. Check GitHub → Actions → YouTube, then tap Connect YouTube again." }));
    else if (yst.state === "failed") sessionStorage.setItem("animstudio.flash", JSON.stringify({ ok: false, text: yst.error || "The connection failed." }));
  }
  // the one-time sign-in secrets are useless once the cloud has used them: delete them (never while it still needs them)
  if (!waiting && sec.ok) for (const n of ["YOUTUBE_AUTH_CODE", "YOUTUBE_PKCE_VERIFIER"]) if (has(n)) deleteSecret(n).catch(() => {});
  $("#cn-body").innerHTML = `${sec.ok ? "" : `<div class="notice warn small">${sec.status === 403 ? SECRETS_HELP : h(sec.error)}</div>`}
  <div class="card"><h2>⚡ Fast AI writer <span class="small muted">(Groq, free)</span></h2>${tick(has("GROQ_API_KEY"), "connected", "not set up: the slow backup model writes (about 15 min a Short)")}
    <details class="small"><summary>How to get the key (2 minutes)</summary><ol class="steps">
      <li>Open <a href="https://console.groq.com" target="_blank" rel="noopener">console.groq.com</a> and sign up (Google, GitHub or e-mail). The free plan needs no card.</li>
      <li>API Keys → Create API Key → copy it (it's shown once).</li><li>Paste it below and tap Save.</li></ol>
      <p><b>Eligibility:</b> a Groq account (free plan); you must accept Groq's terms, which set the age and country rules; check them at sign-up.
      Free limits change: see console.groq.com → Settings → Limits. Never needs a payment method unless you choose to upgrade.</p></details>
    ${keyForm("GROQ_API_KEY", "gsk_…")}
    <details class="small" style="margin-top:10px"><summary>Backup writer: Gemini (optional) ${has("GEMINI_API_KEY") ? "✓" : ""}</summary>
      <p>Used when Groq is busy or over its free limit.</p><ol class="steps">
      <li>Open <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a> with your Google account.</li>
      <li>Create API key → copy it → paste it below and tap Save.</li></ol>
      <p><b>Eligibility:</b> 18 or older, in a country where the Gemini API is offered. The free tier needs no billing account; on the free
      tier Google may use what you send to improve its products, so don't put private information in your ideas.</p>
      ${keyForm("GEMINI_API_KEY", "AIza…")}</details></div>
  <div class="card"><h2>🔎 Viral research <span class="small muted">(YouTube Data API, free)</span></h2>
    ${tick(has("YOUTUBE_API_KEY") || ytOn, has("YOUTUBE_API_KEY") ? "key set" : "using your YouTube connection", "not set up")}
    ${research && research.data.state === "done" ? `<span class="chip">last run ${ago(research.data.updated_at)}</span>` : ""}
    <details class="small"><summary>How to get the key (5 minutes)</summary><ol class="steps">
      <li>Open <a href="https://console.cloud.google.com/" target="_blank" rel="noopener">console.cloud.google.com</a> (your Google account) → create a project, e.g. "Animation Studio".</li>
      <li>APIs &amp; Services → Library → <b>YouTube Data API v3</b> → Enable.</li>
      <li>APIs &amp; Services → Credentials → Create credentials → API key → copy it. Optional: restrict it to the YouTube Data API v3.</li>
      <li>Paste it below and tap Save. (Or skip this: connecting your channel below also lets research run.)</li></ol>
      <p><b>Eligibility:</b> any Google account; Google Cloud is free for this API (no billing account needed). Daily quota 10,000 units; one research run uses about 2,000.</p></details>
    ${keyForm("YOUTUBE_API_KEY", "AIza…")}</div>
  <div class="card"><h2>📺 Your YouTube channel <span class="small muted">(read-only analytics)</span></h2>
    ${waiting ? `<div class="notice small">⏳ Finishing the connection in the cloud (about a minute)…</div>` : ""}
    ${yst.state === "failed" && !waiting ? `<div class="notice bad small">Last connection attempt: ${h(yst.error || "failed")}</div>` : ""}
    ${tick(ytOn, "connected · read-only", "not connected")} ${aState === "needs_reconnect" ? `<span class="chip bad">connection ended: connect again</span>` : ""}
    ${aState === "done" ? `<a class="chip" href="#/channel">numbers from ${ago(analytics.data.updated_at)}</a>` : ""}
    <details class="small" ${ytOn ? "" : "open"}><summary>One-time setup (about 15 minutes)</summary><ol class="steps">
      <li>In the same Google Cloud project: APIs &amp; Services → Library → enable <b>YouTube Data API v3</b> and <b>YouTube Analytics API</b>.</li>
      <li>Google Auth Platform (or "OAuth consent screen") → Get started: app name "Animation Studio", your e-mail, audience <b>External</b>.</li>
      <li>Audience → Test users → add the Google account that owns your channel. (Test connections end after 7 days; to avoid that, tap
        <b>Publish app</b>: you'll see an "unverified app" warning when connecting, which is expected for a personal app.)</li>
      <li>Clients → Create client → <b>Web application</b>. Authorized JavaScript origins: <code>${h(location.origin)}</code>.
        Authorized redirect URIs: <code>${h(SITE_URL())}</code>. Create, then copy the Client ID and Client secret.</li>
      <li>Paste both below and tap Connect YouTube, then choose your channel's account and allow access.</li></ol>
      <p><b>What the app asks Google for:</b> two read-only permissions, "View your YouTube account" and "View YouTube Analytics
      reports". It can't upload, edit or delete anything on your channel.</p>
      <p><b>Where your secrets go:</b> the client secret and Google's one-time code are encrypted on this phone and stored as secrets
      of your private repository. The cloud swaps the code for the lasting connection, which never comes to this phone or website;
      it is kept encrypted in your private repository. Nothing secret stays in this browser.</p>
      <p><b>Eligibility:</b> you need a Google account that owns (or manages) the channel. Personal use is free; Google's app verification is
      only needed if other people would use your app.</p></details>
    ${inStandaloneApp() ? `<div class="notice warn small">Do this step in Safari (not the Home Screen app): Google's sign-in can't return to a Home Screen app. Open <code>${h(SITE_URL())}</code> in Safari, add your GitHub key in Settings there once, then come back to Connections.</div>` : ""}
    <label>Client ID</label><input id="yt-cid" placeholder="…apps.googleusercontent.com" autocomplete="off">
    <label>Client secret</label><input id="yt-cs" type="password" placeholder="GOCSPX-…" autocomplete="off">
    <div class="row" style="margin-top:8px;flex-wrap:wrap"><button class="btn primary" id="yt-go">Connect YouTube</button>
      ${ytOn ? `<button class="btn" id="yt-refresh">Refresh numbers</button><button class="btn" id="yt-off">Disconnect</button>` : ""}</div></div>
  <div class="card"><h2>⬆️ Uploads <span class="small muted">(off)</span></h2>
    <p class="small">Uploads are switched off: your YouTube connection is read-only, so this app can't post, edit or delete videos.
      Post from the YouTube app: each project's Publish card gives you the video and the text, ready to paste.</p></div>`;
  for (const b of $$("[data-save-key]")) b.onclick = async () => {
    const name = b.dataset.saveKey, val = $(`#k-${name}`).value.trim();
    if (!val) { toast("Paste the key first", "bad"); return; }
    b.disabled = true;
    try { await setSecret(name, val); $(`#k-${name}`).value = ""; toast("Saved, encrypted", "ok"); pgConnect(); }
    catch (e) { toast(e.status === 403 ? "Your GitHub key needs the Secrets permission (see the note at the top)" : e.message, "bad"); b.disabled = false; }
  };
  $("#yt-go").onclick = async () => {
    const cid = $("#yt-cid").value.trim(), cs = $("#yt-cs").value.trim();
    if (!/\.apps\.googleusercontent\.com$/.test(cid) || !cs) { toast("Paste the Client ID (…apps.googleusercontent.com) and the Client secret", "bad"); return; }
    if (!sec.ok) { toast("Your GitHub key needs the Secrets permission first (see the note at the top)", "bad"); return; }
    $("#yt-go").disabled = true;
    try { await startYouTubeConnect(cid, cs, sec); }
    catch (e) { toast(e.message, "bad"); $("#yt-go").disabled = false; }
  };
  if ($("#yt-refresh")) $("#yt-refresh").onclick = async () => {
    await writeJSON("youtube/request.json", { action: "analytics", requested_at: Date.now() / 1000 }, "youtube: refresh analytics");
    toast("Asked the cloud for fresh numbers (about a minute)", "ok");
  };
  if ($("#yt-off")) $("#yt-off").onclick = async () => {
    if (!confirm("Disconnect YouTube? The cloud cancels the connection at Google and deletes it; the client ID and secret are removed too.")) return;
    await writeJSON("youtube/request.json", { action: "disconnect", request_id: randomText(9), requested_at: Date.now() / 1000 }, "youtube: disconnect");
    for (const n of ["YOUTUBE_REFRESH_TOKEN", "YOUTUBE_CLIENT_SECRET", "YOUTUBE_CLIENT_ID"]) await deleteSecret(n).catch(() => {});
    toast("Disconnecting: the cloud cancels it at Google in about a minute", "ok"); pgConnect();
  };
  if (waiting) setTimeout(() => { if (location.hash === "#/connect") pgConnect(); }, 8000);   // until the cloud answers
}
function keyForm(name, ph) {
  return `<div class="row" style="margin-top:8px"><input id="k-${name}" type="password" placeholder="${h(ph)}" autocomplete="off" style="flex:1">
    <button class="btn" data-save-key="${name}">Save</button></div>`;
}

// ------------------------------------------------------------------ Your channel (analytics from the cloud)
async function pgChannel() {
  const a = await readJSON("analytics/latest.json").catch(() => null), d = a && a.data;
  if (!d || d.state !== "done") {
    page().innerHTML = `<h1>Your channel</h1><div class="notice">${!d || d.state === "not_connected" ? "Connect your channel first: Connections → Your YouTube channel."
      : d.state === "needs_reconnect" ? h(d.error) : `The last update failed: ${h(d.error || d.state)}`}</div><p><a class="btn" href="#/connect">Connections</a></p>`;
    return;
  }
  const t = d.last_28_days || {}, n = (x) => (x == null ? "–" : Number(x).toLocaleString());
  const daily = d.daily || [], maxV = Math.max(1, ...daily.map((r) => +r.views || 0));
  const bars = daily.map((r, i) => `<rect x="${i * (300 / Math.max(1, daily.length))}" y="${60 - 58 * (+r.views || 0) / maxV}" width="${Math.max(1, 300 / Math.max(1, daily.length) - 1)}" height="${58 * (+r.views || 0) / maxV}" fill="#6ec6ff"/>`).join("");
  const wk = d.views_by_weekday || {}, best = Object.entries(wk).sort((x, y) => y[1] - x[1]).slice(0, 3).map((x) => x[0]);
  const shorts = (d.videos || []).filter((v) => v.seconds > 0 && v.seconds <= 180);
  const curve = (pts) => { if (!pts || !pts.length) return ""; const path = pts.map((p, i) => `${i ? "L" : "M"}${(p[0] * 300).toFixed(1)},${(60 - 58 * Math.min(1.2, p[1]) / 1.2).toFixed(1)}`).join(" ");
    return `<svg viewBox="0 0 300 62" class="spark"><path d="${path}" fill="none" stroke="#ffd23f" stroke-width="2"/></svg>`; };
  page().innerHTML = `<h1>${h(d.channel.title)}</h1><p class="small muted">From YouTube's own numbers, updated ${ago(d.updated_at)} · ${h(d.window.from)} to ${h(d.window.to)}</p>
    <div class="card"><h2>Last 28 days</h2><div class="stats">
      ${[["Views", t.views], ["Watch time (min)", t.estimatedMinutesWatched], ["Avg. view", t.averageViewDuration != null ? t.averageViewDuration + " s" : null],
        ["Avg. % viewed", t.averageViewPercentage != null ? (+t.averageViewPercentage).toFixed(0) + "%" : null], ["Subscribers +", t.subscribersGained],
        ["Subscribers −", t.subscribersLost], ["Likes", t.likes], ["Shares", t.shares]].map(([k, v]) => `<div><b>${typeof v === "string" ? h(v) : n(v)}</b><span>${k}</span></div>`).join("")}
      <div><b>${n(d.channel.subscribers)}</b><span>Subscribers now</span></div></div>
      <svg viewBox="0 0 300 62" class="spark">${bars}</svg><p class="small muted">Daily views, last 90 days.</p>
      ${best.length ? `<p class="small">Your viewers watch most on <b>${best.join(", ")}</b> (average daily views); the calendar uses this.</p>` : ""}</div>
    <div class="card"><h2>Your Shorts</h2>${shorts.length ? shorts.map((v) => `<div class="li"><b>${h(v.title)}</b>
      <div class="small muted">${new Date(v.published_at).toLocaleDateString()} · ${v.seconds} s · ${n(v.views)} views${v.avg_viewed_percent != null ? ` · ${(+v.avg_viewed_percent).toFixed(0)}% viewed on average` : ""}${v.subs_gained ? ` · +${v.subs_gained} subscribers` : ""}</div>
      ${d.retention && d.retention[v.id] ? `${curve(d.retention[v.id])}<div class="small muted">How many viewers are still watching, start → end (1.0 = everyone).</div>` : ""}</div>`).join("") : `<p class="muted">No Shorts on this channel yet.</p>`}</div>
    <p class="small muted">YouTube's API doesn't report "viewed vs. swiped away" for Shorts; Studio shows that one. Retention curves need enough views.</p>
    <p class="row"><button class="btn" id="ch-refresh">Refresh numbers</button><a class="btn" href="#/calendar">Plan the next Shorts</a></p>`;
  $("#ch-refresh").onclick = async () => { await writeJSON("youtube/request.json", { action: "analytics", requested_at: Date.now() / 1000 }, "youtube: refresh analytics");
    toast("Asked the cloud for fresh numbers (about a minute)", "ok"); };
}

// ------------------------------------------------------------------ Publish (on the project page)
function publishCardHTML(p, st) {
  const vids = (st && st.videos) || {};
  return `<div class="card" id="c-publish"><h2>4 · Publish</h2>${vids.final || vids.preview ? `<div id="pub-body"><p class="muted small">Loading…</p></div>`
    : `<p class="muted">After a video is rendered.</p>`}</div>`;
}
async function wirePublish(p, st) {
  const box = $("#pub-body"); if (!box) return;
  const [cfgY, res, sec, calf] = await Promise.all([readJSON("youtube/config.json").catch(() => null), readJSON(`publish_results/${p.id}.json`).catch(() => null),
    secretList(), loadCalendar()]);
  const up = !UPLOADS_LOCKED && !!(cfgY && cfgY.data.uploads_enabled), connected = sec.names.has("YOUTUBE_REFRESH_TOKEN"), r = res && res.data;
  const vids = (st && st.videos) || {}, kind = vids.final ? "final" : "preview", s = p.story || {};
  const tags = (s.hashtags || []).map((x) => String(x).replace(/^#/, ""));
  const posted = p.published;
  const slot = (calf.cal.slots || []).find((x) => x.project === p.id && x.date && new Date(`${x.date}T${x.time || "16:00"}`) > new Date());
  const [hh, mm] = ((calf.cal.settings || {}).time || "16:00").split(":").map(Number);
  let inTwo = slot ? new Date(`${slot.date}T${slot.time || "16:00"}`) : new Date(Date.now() + 86400000);
  if (!slot) inTwo.setHours(hh || 16, mm || 0, 0, 0);
  const local = (dt) => new Date(dt.getTime() - dt.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  box.innerHTML = `${r ? `<div class="notice ${r.state === "uploaded" ? "ok" : r.state === "uploading" ? "" : "bad"} small">${r.state === "uploaded"
      ? `Uploaded${r.publish_at ? `: goes public ${new Date(r.publish_at).toLocaleString()}` : ""} · <a href="${h(r.url)}" target="_blank" rel="noopener">open on YouTube</a>`
      : r.state === "uploading" ? "Uploading in the cloud…" : h(r.error || r.state)}</div>` : ""}
    ${posted ? `<div class="notice ok small">Marked as posted ${posted.at ? new Date(posted.at * 1000).toLocaleDateString() : ""}${posted.url ? ` · <a href="${h(posted.url)}" target="_blank" rel="noopener">link</a>` : ""}</div>` : ""}
    ${kind === "preview" ? `<p class="small warn">Only the draft preview exists: render the Final video for YouTube (1080×1920).</p>` : ""}
    <label>Title</label><input id="pb-title" maxlength="100" value="${h(s.title || "")}">
    <label>Description</label><textarea id="pb-desc" rows="3">${h(`${s.description || ""}\n\n${(s.hashtags || []).join(" ")}`.trim())}</textarea>
    <label>Made for kids? (YouTube requires an answer)</label><div><label class="chip"><input type="radio" name="pb-kids" value="yes" style="width:auto"> Yes</label>
      <label class="chip"><input type="radio" name="pb-kids" value="no" style="width:auto"> No</label></div>
    ${up && connected ? `<label>When</label><select id="pb-when"><option value="now">Public now</option><option value="at" selected>Schedule</option><option value="private">Private (only you)</option><option value="unlisted">Unlisted</option></select>
      <input id="pb-at" type="datetime-local" value="${local(inTwo)}">
      <label class="chip"><input type="checkbox" id="pb-ai" style="width:auto"> Contains realistic AI-made people or events (YouTube's disclosure; cartoons usually don't)</label>
      <div class="row" style="margin-top:10px"><button class="btn primary" id="pb-go">Approve &amp; upload</button></div>
      <p class="small muted">Nothing is uploaded until you tap Approve; each approval uploads once.</p>`
    : `<p class="small">${UPLOADS_LOCKED ? "Uploads from this app are switched off (your YouTube connection is read-only)." : !connected ? "To upload from here: Connections → Your YouTube channel." : "Uploads are off until your Google project passes YouTube's API audit (see Connections)."}
      For now: save the video (▶ Play → Save to Photos), copy the text, and post it in the YouTube app.</p>
      <div class="row" style="flex-wrap:wrap"><button class="btn" id="pb-copy">Copy title &amp; description</button>
      <a class="btn" href="https://www.youtube.com/upload" target="_blank" rel="noopener">Open YouTube</a></div>
      <label>After posting, paste the link (optional)</label><div class="row"><input id="pb-url" placeholder="https://youtube.com/shorts/…" style="flex:1"><button class="btn" id="pb-posted">Mark as posted</button></div>`}`;
  const kids = () => { const x = $("input[name=pb-kids]:checked"); return x ? x.value === "yes" : null; };
  if ($("#pb-copy")) $("#pb-copy").onclick = async () => toast((await copyText(`${$("#pb-title").value}\n\n${$("#pb-desc").value}`)) ? "Copied" : "Couldn't copy", "ok");
  if ($("#pb-posted")) $("#pb-posted").onclick = async () => {
    p.published = { at: Date.now() / 1000, url: $("#pb-url").value.trim(), kind };
    await writeJSON(`projects/${p.id}.json`, p, `posted ${p.id}`); await markCalendarPosted(p.id); toast("Marked as posted", "ok"); pgProject(p.id);
  };
  if ($("#pb-when")) $("#pb-when").onchange = () => { $("#pb-at").style.display = $("#pb-when").value === "at" ? "" : "none"; };
  if ($("#pb-go")) $("#pb-go").onclick = async () => {
    if (kids() === null) { toast("Answer \"Made for kids?\" first", "bad"); return; }
    const when = $("#pb-when").value, at = when === "at" ? new Date($("#pb-at").value) : null;
    if (at && (isNaN(at) || at.getTime() < Date.now() + 15 * 60000)) { toast("Pick a time at least 15 minutes from now", "bad"); return; }
    const req = { request_id: randomText(9), project: p.id, kind, title: $("#pb-title").value.trim(), description: $("#pb-desc").value.trim(),
      tags, privacy: when === "now" ? "public" : when === "unlisted" ? "unlisted" : "private", publish_at: at ? at.toISOString() : null,
      made_for_kids: kids(), synthetic_media: $("#pb-ai").checked, approved: true, approved_at: Date.now() / 1000 };
    const what = when === "at" ? `scheduled for ${at.toLocaleString()}` : when === "now" ? "public right away" : when;
    if (!confirm(`Upload "${req.title}" (${kind} video) to YouTube, ${what}?`)) return;
    $("#pb-go").disabled = true;
    try { await writeJSON(`publish/${p.id}.json`, req, `publish ${p.id} (approved)`); if (at) await markCalendarScheduled(p.id, at, req.title);
      toast("Approved: the cloud uploads it in about a minute", "ok"); }
    catch (e) { toast(e.message, "bad"); $("#pb-go").disabled = false; }
  };
}

// ------------------------------------------------------------------ making Shorts: one, or many at once
async function newProject(trend, opts = {}) {
  const d = new Date(), pad = (n) => String(n).padStart(2, "0");
  const id = `p${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}_${Math.random().toString(16).slice(2, 6)}`;
  const now = Date.now() / 1000;
  const p = { id, format: 1, created_at: now, updated_at: now, trend, target_seconds: opts.seconds || 30, wanted_cast: opts.cast || [],
    notes: opts.notes || "", status: "draft", story: null, shots: null, warnings: { story: [], shots: [] }, chat: [], batch: opts.batch || undefined };
  await writeJSON(`projects/${id}.json`, p, `new project ${id}`, null);
  return p;
}
function batchPrompt(ideas, lib, opts) {
  const task = fill(KIT.tasks.full, { TREND: "(the Short's own idea from the list above)", TARGET: fmtNum(opts.seconds), LIBRARY: libraryText(lib),
    CAST: KIT.any_cast, NOTES: opts.notes });
  const intro = KIT.tasks.batch_intro.replaceAll("[[N]]", String(ideas.length)).replace("[[IDEAS]]", ideas.map((x, i) => `${i + 1}. ${x}`).join("\n"));
  return buildPrompt(KIT.system, intro + "\n" + task, KIT.schemas.batch);
}
async function pgBatch(params) {
  const lib = await characters();
  const pre = (params.get("ideas") || "").split("\n").map((x) => x.trim()).filter(Boolean);
  const sec = await secretList(), fast = sec.names.has("GROQ_API_KEY");
  page().innerHTML = `<h1>Make several Shorts</h1>
    <div class="card"><label>Ideas, one per line (up to 5)</label><textarea id="bt-ideas" rows="6" placeholder="a cat who thinks the vacuum is a dragon\nwhy bananas are berries">${h(pre.join("\n"))}</textarea>
      <div class="row" style="margin-top:6px;flex-wrap:wrap"><a class="btn" href="#/trends">Pick from Viral trends</a><a class="btn" href="#/calendar">From the calendar</a></div>
      <label>Length</label><select id="bt-len">${[20, 30, 45, 60].map((s) => `<option ${s === 30 ? "selected" : ""}>${s}</option>`).join("")}</select>
      <label>Tone</label><div>${["silly", "educational", "sweet", "chaotic"].map((t, i) => `<label class="chip"><input type="radio" name="bt-tone" value="${t}" ${i ? "" : "checked"} style="width:auto"> ${t}</label>`).join("")}</div>
      <label class="chip" style="margin-top:8px"><input type="checkbox" id="bt-final" style="width:auto" checked> Make the final video too when the quality check is clean</label></div>
    <div class="card"><h2>A · ChatGPT or Claude writes them <span class="small muted">(fastest, free)</span></h2>
      <ol class="steps small"><li>Tap Copy prompt, paste it into ChatGPT or Claude, send.</li><li>Copy the whole reply, paste it here, tap Import all.</li></ol>
      <div class="row"><button class="btn primary" id="bt-copy">📋 Copy prompt</button></div>
      <label>Paste the reply</label><textarea id="bt-reply" class="mono" rows="4" placeholder='{ "shorts": [ … ] }'></textarea>
      <div class="row"><button class="btn primary" id="bt-import">Import all &amp; animate</button></div></div>
    <div class="card"><h2>B · The cloud AI writes them</h2><p class="small muted">${fast ? "Using Groq: about a minute of writing each." :
      "Using the free backup model: about 15 minutes each, 3 at a time (this uses your GitHub minutes; a free Groq key in Connections makes it much faster)."}</p>
      <div class="row"><button class="btn" id="bt-cloud">✨ Write them all</button></div></div><div id="bt-out"></div>`;
  const read = () => {
    const ideas = $("#bt-ideas").value.split("\n").map((x) => x.trim()).filter(Boolean).slice(0, 5);
    const tone = ($("input[name=bt-tone]:checked") || {}).value || "silly";
    return { ideas, seconds: +$("#bt-len").value, notes: `Tone: ${tone}.`, final: $("#bt-final").checked };
  };
  const report = (lines) => { $("#bt-out").innerHTML = `<div class="card"><h2>Started</h2>${lines.map((l) => `<div class="li">${l}</div>`).join("")}</div>`; };
  $("#bt-copy").onclick = async () => {
    const o = read(); if (!o.ideas.length) { toast("Add at least one idea", "bad"); return; }
    toast((await copyText(batchPrompt(o.ideas, lib, o))) ? `Prompt for ${o.ideas.length} Shorts copied` : "Couldn't copy", "ok");
  };
  $("#bt-import").onclick = async () => {
    const o = read(); let obj;
    try { obj = looseJSON($("#bt-reply").value); } catch (e) { toast(e.message, "bad"); return; }
    const items = Array.isArray(obj) ? obj : obj.shorts || [];
    if (!items.length || !items.every((x) => x && x.story)) { toast("The reply has no \"shorts\" list with stories. Copy the whole reply.", "bad"); return; }
    $("#bt-import").disabled = true; const done = [];
    try {
      for (let i = 0; i < items.length; i++) {
        const p = await newProject(o.ideas[i] || (items[i].story && items[i].story.title) || "Imported Short", { ...o, batch: Date.now() });
        await askAI(p, lib, { mode: "import", reply: items[i], auto_final: o.final });
        done.push(`<a href="#/p/${h(p.id)}">${h((items[i].story && items[i].story.title) || p.trend)}</a> <span class="small muted">· importing</span>`);
        report(done);
      }
      toast(`${items.length} Shorts sent to the cloud`, "ok");
    } catch (e) { toast(e.message, "bad"); } finally { $("#bt-import").disabled = false; }
  };
  $("#bt-cloud").onclick = async () => {
    const o = read(); if (!o.ideas.length) { toast("Add at least one idea", "bad"); return; }
    if (!confirm(`Start ${o.ideas.length} Shorts in the cloud?${fast ? "" : " With the backup model this takes about " + 15 * o.ideas.length + " minutes of GitHub time."}`)) return;
    $("#bt-cloud").disabled = true; const done = [];
    try {
      for (const idea of o.ideas) {
        const p = await newProject(idea, { ...o, batch: Date.now() });
        await askAI(p, lib, { mode: "new", idea, auto_final: o.final });
        done.push(`<a href="#/p/${h(p.id)}">${h(idea)}</a> <span class="small muted">· queued</span>`); report(done);
      }
      toast(`${o.ideas.length} Shorts queued`, "ok");
    } catch (e) { toast(e.message, "bad"); } finally { $("#bt-cloud").disabled = false; }
  };
}

// ------------------------------------------------------------------ content calendar
async function loadCalendar() {
  const r = await readJSON("calendar.json").catch(() => null);
  return { sha: r ? r.sha : undefined, cal: (r && r.data) || { settings: { per_week: 3, time: "16:00", weeks: 2 }, slots: [] } };
}
async function saveCalendar(cal, msg) { cal.updated_at = Date.now() / 1000; await writeJSON("calendar.json", cal, msg); }
function planDays(settings, weekdayViews) {
  // the days your viewers watch most (from your channel), else spread across the week
  const ranked = weekdayViews && Object.values(weekdayViews).some((v) => v > 0)
    ? Object.entries(weekdayViews).sort((a, b) => b[1] - a[1]).map((x) => x[0]) : ["Mon", "Wed", "Fri", "Sun", "Tue", "Thu", "Sat"];
  return { days: ranked.slice(0, Math.max(1, Math.min(7, settings.per_week))) };
}
function makePlan(cal, ideas, projects, weekdayViews, today = new Date(), finals = null) {
  const s = cal.settings, { days } = planDays(s, weekdayViews);
  const keep = (cal.slots || []).filter((x) => x.project || x.status !== "planned" || new Date(x.date) >= today);   // past plans go
  const used = new Set(keep.map((x) => (x.idea || "").toLowerCase()));
  // Shorts that are finished (a final video) but not posted go first
  const ready = projects.filter((p) => !p.published && p.story && (!finals || finals.has(p.id)) && !keep.some((x) => x.project === p.id));
  const pool = [...ready.map((p) => ({ idea: p.story.title, project: p.id, source: "project" })),
    ...ideas.filter((i) => !used.has((i.title || "").toLowerCase())).map((i) => ({ idea: i.title, hook: i.hook, category: i.category, source: "trends" }))];
  const slots = [...keep];
  const start = new Date(today); start.setHours(0, 0, 0, 0);
  for (let k = 1; k <= 7 * (s.weeks || 2); k++) {
    const d = new Date(start); d.setDate(start.getDate() + k);                 // local dates (no UTC shift)
    const wd = WEEKDAYS[(d.getDay() + 6) % 7], iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    if (!days.includes(wd) || slots.some((x) => x.date === iso)) continue;
    const next = pool.shift() || { idea: "", source: "open" };
    slots.push({ date: iso, time: s.time, status: next.project ? "made" : "planned", ...next });
  }
  return { ...cal, slots: slots.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)) };
}
async function markCalendarScheduled(pid, at, title = "") {
  const { cal } = await loadCalendar(); let hit = cal.slots.find((x) => x.project === pid);
  if (!hit) { hit = { project: pid, source: "project" }; cal.slots.push(hit); }
  const local = new Date(at.getTime() - at.getTimezoneOffset() * 60000).toISOString();
  Object.assign(hit, { date: local.slice(0, 10), time: local.slice(11, 16), status: "scheduled", idea: hit.idea || title });
  await saveCalendar(cal, `calendar: scheduled ${pid}`);
}
async function markCalendarPosted(pid) {
  const { cal } = await loadCalendar(); const hit = cal.slots.find((x) => x.project === pid);
  if (hit) { hit.status = "posted"; await saveCalendar(cal, `calendar: posted ${pid}`); }
}
function icsFor(slots, title = "Animation Studio") {
  const esc = (s) => String(s || "").replace(/[\\;,]/g, (c) => "\\" + c).replace(/\n/g, "\\n");
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  const ev = slots.filter((x) => x.date).map((x, i) => {
    const t = (x.time || "16:00").replace(":", "") + "00", d = x.date.replace(/-/g, "");
    return ["BEGIN:VEVENT", `UID:${d}-${i}-${x.project || "plan"}@animation-studio`, `DTSTAMP:${stamp}`, `DTSTART:${d}T${t}`, "DURATION:PT30M",
      `SUMMARY:${esc("Post a Short: " + (x.idea || "open slot"))}`, `DESCRIPTION:${esc(x.hook ? "Hook: " + x.hook : "Planned in " + title)}`,
      "BEGIN:VALARM", "TRIGGER:-PT1H", "ACTION:DISPLAY", "DESCRIPTION:Post your Short", "END:VALARM", "END:VEVENT"].join("\r\n");
  });
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Animation Studio//Calendar//EN", "CALSCALE:GREGORIAN", ...ev, "END:VCALENDAR"].join("\r\n") + "\r\n";
}
async function pgCalendar() {
  const [{ cal }, research, analytics, files, stFiles] = await Promise.all([loadCalendar(), readJSON("research/latest.json").catch(() => null),
    readJSON("analytics/latest.json").catch(() => null), listDir("projects"), listDir("status")]);
  const [projects, statuses] = await Promise.all([files, stFiles].map((fs_) => Promise.all(fs_.map((f) => readJSON(f.path).then((x) => x && x.data).catch(() => null)))
    .then((xs) => xs.filter(Boolean))));
  const finals = new Set(statuses.filter((x) => x.videos && x.videos.final).map((x) => x.job));
  const ideas = (research && research.data.ideas) || [], wk = analytics && analytics.data.state === "done" ? analytics.data.views_by_weekday : null;
  const s = cal.settings, plan = planDays(s, wk), byId = Object.fromEntries(projects.map((p) => [p.id, p]));
  const upcoming = (cal.slots || []).filter((x) => new Date(x.date + "T23:59") >= new Date());
  page().innerHTML = `<h1>Content calendar</h1>
    <div class="card"><div class="row" style="flex-wrap:wrap"><div style="flex:1"><label>Shorts a week</label><select id="cl-n">${[1, 2, 3, 4, 5, 7].map((n) => `<option ${n === s.per_week ? "selected" : ""}>${n}</option>`).join("")}</select></div>
      <div style="flex:1"><label>Posting time</label><input id="cl-time" type="time" value="${h(s.time)}"></div>
      <div style="flex:1"><label>Plan ahead</label><select id="cl-w">${[1, 2, 4].map((n) => `<option value="${n}" ${n === s.weeks ? "selected" : ""}>${n} week${n > 1 ? "s" : ""}</option>`).join("")}</select></div></div>
      <p class="small muted">${wk ? `Days: your viewers watch most on ${plan.days.join(", ")} (your channel's daily views).` : `Days: ${plan.days.join(", ")}, spread across the week (connect your channel to use your own viewers' best days).`}
      Time: your choice; YouTube's API doesn't report hours. Topics: ${ideas.length ? "this week's Viral research ideas" : "add ideas yourself (Viral research fills them in once it runs)"}, finished Shorts first.</p>
      <div class="row" style="flex-wrap:wrap"><button class="btn primary" id="cl-plan">Plan it</button><button class="btn" id="cl-week">Make this week's Shorts</button><button class="btn" id="cl-ics">Add to iPhone Calendar</button></div></div>
    <div class="card"><h2>Coming up</h2>${upcoming.length ? upcoming.map((x, i) => `<div class="li"><div class="row" style="justify-content:space-between"><b>${new Date(x.date + "T12:00").toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })} · ${h(x.time || "")}</b>
        <span class="chip ${x.status === "posted" || x.status === "scheduled" ? "ok" : ""}">${h(x.status)}</span></div>
      <input data-slot="${i}" value="${h(x.idea || "")}" placeholder="idea for this day">
      <div class="small muted">${x.project ? `<a href="#/p/${h(x.project)}">${h((byId[x.project] && byId[x.project].story && byId[x.project].story.title) || "open the project")}</a>` : x.hook ? "Hook: " + h(x.hook) : ""}</div></div>`).join("")
      : `<p class="muted">Nothing planned yet: tap Plan it.</p>`}</div>`;
  const settings = () => ({ per_week: +$("#cl-n").value, time: $("#cl-time").value || "16:00", weeks: +$("#cl-w").value });
  const edits = () => { $$("[data-slot]").forEach((el) => { const x = upcoming[+el.dataset.slot]; if (x) x.idea = el.value.trim(); }); };
  $("#cl-plan").onclick = async () => { edits(); const next = makePlan({ ...cal, settings: settings() }, ideas, projects, wk, new Date(), finals);
    await saveCalendar(next, "calendar: plan"); toast("Planned", "ok"); pgCalendar(); };
  $("#cl-week").onclick = async () => {
    edits(); await saveCalendar(cal, "calendar: edit");
    const week = upcoming.filter((x) => !x.project && x.idea && new Date(x.date) < new Date(Date.now() + 7 * 86400000));
    if (!week.length) { toast("No planned ideas without a Short this week", "bad"); return; }
    location.hash = `#/batch?ideas=${encodeURIComponent(week.map((x) => x.idea).join("\n"))}`;
  };
  $("#cl-ics").onclick = () => {
    edits(); const blob = new Blob([icsFor(upcoming)], { type: "text/calendar" }), a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = "shorts-plan.ics"; document.body.appendChild(a); a.click(); a.remove();
    toast("Opening the plan for your Calendar app", "ok");
  };
}

// ------------------------------------------------------------------ dashboard
async function actionsMinutesThisMonth() {
  const start = new Date(); start.setDate(1); start.setHours(0, 0, 0, 0);
  const since = start.toISOString().slice(0, 10), cache = JSON.parse(localStorage.getItem("animstudio.timing") || "{}");
  let runs = [], page_ = 1;
  while (page_ <= 5) {
    const r = await gh(`${repoPath()}/actions/runs?per_page=100&page=${page_}&created=>=${since}&status=completed`);
    runs = runs.concat(r.workflow_runs || []); if (!r.workflow_runs || r.workflow_runs.length < 100) break; page_++;
  }
  let ms = 0, byName = {};
  for (const run of runs) {
    let t = cache[run.id];
    if (t == null) { const tm = await gh(`${repoPath()}/actions/runs/${run.id}/timing`).catch(() => null);
      t = tm ? Object.values(tm.billable || {}).reduce((a, b) => a + (b.total_ms || 0), 0) : 0; cache[run.id] = t; }
    ms += t; byName[run.name] = (byName[run.name] || 0) + t;
  }
  localStorage.setItem("animstudio.timing", JSON.stringify(cache));
  return { minutes: Math.round(ms / 60000), runs: runs.length, byName: Object.fromEntries(Object.entries(byName).map(([k, v]) => [k, Math.round(v / 60000)])) };
}
async function pgDash() {
  page().innerHTML = `<h1>Dashboard</h1><div id="db-body"><p class="muted">Gathering…</p></div>`;
  const [stats, research, analytics, repo, cacheUse, aiFiles, stFiles] = await Promise.all([
    readJSON("ai_stats.json").catch(() => null), readJSON("research/latest.json").catch(() => null), readJSON("analytics/latest.json").catch(() => null),
    gh(repoPath()).catch(() => null), gh(`${repoPath()}/actions/cache/usage`).catch(() => null), listDir("ai_results"), listDir("status")]);
  const recentAI = (await Promise.all(aiFiles.map((f) => readJSON(f.path).then((x) => x && x.data).catch(() => null)))).filter(Boolean)
    .sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0)).slice(0, 8);
  const recentR = (await Promise.all(stFiles.map((f) => readJSON(f.path).then((x) => x && x.data).catch(() => null)))).filter((x) => x && x.state === "done")
    .sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0)).slice(0, 8);
  const med = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
  const st = (stats && stats.data) || {}, lbl = { story: "Writing the story", shots: "Planning the shots", import: "Checking a pasted script", save: "Saving", render: "Rendering the preview", final: "Rendering the final" };
  const writers = {}; for (const r of recentAI) for (const w of r.writer_models || []) writers[w] = (writers[w] || 0) + 1;
  const reuse = recentR.map((r) => (r.log || []).find((l) => /^Reused|^Drew all/.test(l))).filter(Boolean);
  const rd = research && research.data, ad = analytics && analytics.data;
  $("#db-body").innerHTML = `<div class="card"><h2>⏱ Generation times</h2>${Object.keys(lbl).filter((k) => (st[k] || []).length).map((k) => `<div class="row" style="justify-content:space-between"><span>${lbl[k]}</span><b>${fmtDur(med(st[k]))}</b></div>`).join("")
      || `<p class="muted small">No timings yet.</p>`}<p class="small muted">Typical (median) times from your recent cloud runs.</p>
      ${recentAI.length ? `<details class="small"><summary>Last AI requests</summary>${recentAI.map((r) => `<div>${h(r.project)} · ${h(r.mode || "")} · ${h(r.state)} · ${r.seconds != null ? fmtDur(r.seconds) : ""} ${(r.writer_models || []).length ? "· " + h(r.writer_models.join(", ")) : ""}</div>`).join("")}</details>` : ""}
      ${recentR.length ? `<details class="small"><summary>Last renders</summary>${recentR.map((r, i) => `<div>${h(r.job)} · ${r.preview ? "preview" : "final"} · ${r.seconds_to_render != null ? fmtDur(r.seconds_to_render) : ""}${reuse[i] ? " · " + h(reuse[i]) : ""}</div>`).join("")}</details>` : ""}</div>
    <div class="card"><h2>🤖 AI writers used</h2>${Object.keys(writers).length ? Object.entries(writers).map(([w, n]) => `<div class="row" style="justify-content:space-between"><span>${h(w)}</span><b>${n}</b></div>`).join("") : `<p class="muted small">No AI writing yet.</p>`}
      <p class="small muted">In your last ${recentAI.length} requests. "local Qwen3-4B" is the slow free backup.</p></div>
    <div class="card"><h2>📺 YouTube</h2><div class="row" style="justify-content:space-between"><span>Research</span><b>${rd ? (rd.state === "done" ? `ran ${ago(rd.updated_at)}` : h(rd.state.replace("_", " "))) : "never ran"}</b></div>
      ${rd && rd.quota_units ? `<div class="row" style="justify-content:space-between"><span>Quota used by the last run</span><b>${rd.quota_units.toLocaleString()} of ${(rd.quota_daily || 10000).toLocaleString()} a day</b></div>` : ""}
      <div class="row" style="justify-content:space-between"><span>Channel numbers</span><b>${ad ? (ad.state === "done" ? `updated ${ago(ad.updated_at)}` : h(ad.state.replace("_", " "))) : "not connected"}</b></div></div>
    <div class="card"><h2>☁️ Cloud resources</h2><div id="db-min" class="small muted">Adding up this month's GitHub Actions minutes…</div>
      ${cacheUse ? `<div class="row" style="justify-content:space-between"><span>Saved files between runs (cache)</span><b>${(cacheUse.active_caches_size_in_bytes / 1e6).toFixed(0)} MB of 10,000 MB</b></div>` : ""}
      ${repo ? `<div class="row" style="justify-content:space-between"><span>Repository size</span><b>${(repo.size / 1024).toFixed(0)} MB</b></div>` : ""}
      <p class="small muted">Exact figures (all your repositories): github.com → Settings → Billing and plans.</p></div>`;
  actionsMinutesThisMonth().then((m) => {
    if (!$("#db-min")) return;
    $("#db-min").outerHTML = `<div class="row" style="justify-content:space-between"><span>Actions minutes this month (this repository)</span><b>${m.minutes} of ${FREE_MINUTES}</b></div>
      <div class="pbar"><div style="width:${Math.min(100, 100 * m.minutes / FREE_MINUTES).toFixed(0)}%"></div></div>
      <div class="small muted">${m.runs} runs: ${Object.entries(m.byName).map(([k, v]) => `${h(k)} ${v} min`).join(" · ")}. GitHub Free includes ${FREE_MINUTES} minutes a month for private repositories (shared with your other private repositories).</div>`;
  }).catch((e) => { if ($("#db-min")) $("#db-min").textContent = `Couldn't read the Actions minutes: ${e.message}`; });
}
