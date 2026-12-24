const token = location.pathname.split("/")[2];
const $ = (s) => document.querySelector(s);
const app = $("#app");
let view = null;
let poll = null;
let renderStart = null;
const draft = {};

function esc(s) { return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
const secs = (ms) => (ms == null ? "" : (ms / 1000).toFixed(1) + " s");

async function api(path, opts) {
  const res = await fetch("/api/fit/" + token + path, opts);
  let data = null;
  try { data = await res.json(); } catch { data = {}; }
  return { ok: res.ok, status: res.status, data };
}

function setSteps(status) {
  const order = { invited: "consent", consented: "photo", failed: "photo", rendering: "rendering", review: "review", short: "review", sealed: "reveal", revealed: "reveal" };
  const keys = ["consent", "photo", "rendering", "review", "reveal"];
  const cur = keys.indexOf(order[status] || "consent");
  document.querySelectorAll("#steps li").forEach((li, i) => li.classList.toggle("on", i <= cur));
}

function modeBadge(v) {
  $("#mode").innerHTML = v.mode === "demo"
    ? '<p><span class="badge demo">Demo replay</span> <span class="small muted">The previews below are saved results from an earlier live run with the sample photo. No credits are used.</span></p>'
    : '<p><span class="badge live">Live try-on</span></p>';
}

async function load() {
  const r = await api("");
  if (!r.ok) { app.innerHTML = '<div class="notice warn">This link is not valid.</div>'; return; }
  view = r.data;
  modeBadge(view);
  draw();
}

function draw() {
  setSteps(view.status);
  clearInterval(poll); poll = null;
  if (view.status === "invited") return drawConsent();
  if (view.status === "consented" || view.status === "failed") return drawPhoto();
  if (view.status === "rendering") return drawRendering();
  if (view.status === "review" || view.status === "short") return drawReview();
  if (view.status === "sealed") return drawSealed();
  if (view.status === "revealed") return drawReveal();
}

function drawConsent() {
  app.innerHTML = '<section class="card"><div class="body">' +
    '<h2>Before we start</h2>' +
    '<p>You will upload one photo of yourself. It is sent to a virtual try-on service to make three previews of you wearing the gifts. The person who sent the gift never sees your photo or the previews.</p>' +
    '<p class="small muted">Your photo and the previews are deleted from this app within 24 hours. Photos sent to the try-on service are deleted by that service within 35 days.</p>' +
    '<label class="check"><input type="checkbox" id="adult"> <span>I am 18 or older.</span></label>' +
    '<label class="check"><input type="checkbox" id="consent"> <span>I agree to my photo being used to make these try-on previews.</span></label>' +
    '<button id="agree" disabled>Continue</button> <p id="err" class="small" style="color:#990000"></p>' +
    '</div></section>';
  const upd = () => ($("#agree").disabled = !($("#adult").checked && $("#consent").checked));
  $("#adult").addEventListener("change", upd);
  $("#consent").addEventListener("change", upd);
  $("#agree").addEventListener("click", async () => {
    const r = await api("/consent", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ adult: true, consent: true }) });
    if (!r.ok) { $("#err").textContent = r.data.error; return; }
    view = r.data; draw();
  });
}

function drawPhoto() {
  const failed = view.status === "failed";
  app.innerHTML = (failed ? '<div class="notice warn">The fitting room could not finish' + (view.runError ? ": " + esc(view.runError) : "") + ' Try again with your photo.</div>' : "") +
    '<section class="card"><div class="body">' +
    '<h2>Add one photo</h2>' +
    '<p>Use a portrait photo of just you, facing the camera, with your head and at least your knees in the frame. Good light helps.</p>' +
    '<p><input type="file" id="file" accept="image/jpeg,image/png"> <button class="secondary" id="sample">Use the sample photo</button></p>' +
    '<p class="small muted">The sample photo is a free stock photo of an adult model, used here so you can try the flow without your own picture.</p>' +
    '<div id="preview"></div><div id="check"></div>' +
    '</div></section>';
  $("#file").addEventListener("change", (e) => { if (e.target.files[0]) handlePhoto(e.target.files[0]); });
  $("#sample").addEventListener("click", async () => {
    const b = await fetch("/samples/recipient.jpg").then((r) => r.blob());
    handlePhoto(b);
  });
}

let currentBlob = null;

async function handlePhoto(blob) {
  currentBlob = blob;
  $("#preview").innerHTML = '<img src="' + URL.createObjectURL(blob) + '" alt="Your photo" style="max-height:320px;border-radius:10px;border:1px solid #E2E5EA">';
  $("#check").innerHTML = '<p class="muted">Checking the photo...</p>';
  const r = await api("/check", { method: "POST", headers: { "Content-Type": blob.type || "application/octet-stream" }, body: blob });
  const c = r.data.check || {};
  const metrics = c.width ? '<p class="small muted">' + c.width + ' x ' + c.height + ' px, brightness ' + c.brightness + ', sharpness ' + c.sharpness + '</p>' : "";
  if (!r.ok) {
    const probs = (c.problems || [r.data.error || "The photo could not be used."]).map((p) => "<li>" + esc(p) + "</li>").join("");
    $("#check").innerHTML = '<div class="notice warn"><strong>Please use another photo.</strong><ul>' + probs + '</ul></div>' + metrics;
    return;
  }
  $("#check").innerHTML = '<div class="notice"><strong>Photo check passed.</strong> No credits are used until you continue.</div>' + metrics +
    '<button id="go">Start the try-on</button>';
  $("#go").addEventListener("click", async () => {
    $("#go").disabled = true;
    const s = await api("/photo", { method: "POST", headers: { "Content-Type": currentBlob.type || "application/octet-stream" }, body: currentBlob });
    if (!s.ok) { $("#check").innerHTML += '<div class="notice warn">' + esc(s.data.error) + '</div>'; return; }
    renderStart = Date.now();
    view.status = "rendering";
    draw();
  });
}

function drawRendering() {
  if (!renderStart) renderStart = Date.now();
  app.innerHTML = '<h2>Making your three previews</h2><p class="muted">All three run at the same time.</p><div class="grid three" id="prog"></div>';
  const tick = async () => {
    const r = await api("");
    if (!r.ok) return;
    view = r.data;
    if (view.status !== "rendering") { draw(); return; }
    const prog = view.progress || [];
    const el = $("#prog");
    if (!el) return;
    el.innerHTML = prog.map((p) => '<div class="card"><div class="body" style="text-align:center">' +
      (p.status === "pending" ? '<div class="spinner"></div>' : '<p style="font-size:28px;margin:20px 0;color:#011F5B">' + (p.status === "success" ? "&#10003;" : "!") + '</p>') +
      '<h3>' + esc(p.name) + '</h3><p class="small muted">' + (p.status === "pending" ? "Working" : p.status === "success" ? "Ready" : "Did not finish") + '</p></div></div>').join("");
  };
  tick();
  poll = setInterval(tick, 1500);
  const t = setInterval(() => { if (view.status !== "rendering") clearInterval(t); }, 1000);
}

function drawReview() {
  const short = view.status === "short";
  app.innerHTML = (short ? '<div class="notice warn"><strong>' + view.yesCount + ' of 3 got a yes.</strong> Two yeses are needed before a gift can be sealed. You can change your answers, or ask for a different set or a gift card.</div>' : "") +
    '<h2>Would you wear these?</h2><p class="muted">Answer for each preview and pick a size for the ones you like. Two yeses are needed.</p>' +
    '<div class="grid three" id="cards"></div>' +
    '<p style="margin-top:18px"><button id="submit">Send my answers</button> <span id="yes" class="muted"></span></p><p id="err" class="small" style="color:#990000"></p>';
  $("#cards").innerHTML = view.items.map((it) => {
    const d = draft[it.productId] || (draft[it.productId] = { verdict: it.verdict, size: it.size });
    const img = it.preview
      ? '<div class="preview-wrap"><img class="pic" src="' + it.preview + '" alt="Generated preview of you wearing the ' + esc(it.name) + '"><span class="caption">Generated preview' + (it.latencyMs != null ? " &middot; " + secs(it.latencyMs) : "") + (view.mode === "demo" ? " &middot; replay" : "") + '</span></div>'
      : '<div class="pic" style="display:flex;align-items:center;justify-content:center;background:#F4F5F7"><span class="muted">No preview: ' + esc(it.message || "") + '</span></div>';
    return '<article class="card" data-id="' + it.productId + '">' + img + '<div class="body"><h3>' + esc(it.name) + '</h3>' +
      '<div class="verdicts">' +
      '<button data-v="wear"' + (it.preview ? "" : " disabled") + ' class="' + (d.verdict === "wear" ? "on" : "") + '">I would wear this</button>' +
      '<button data-v="no" class="' + (d.verdict === "no" ? "on" : "") + '">Not for me</button>' +
      '<button data-v="inaccurate" class="flag ' + (d.verdict === "inaccurate" ? "on" : "") + '">Preview looks off</button>' +
      '</div>' +
      '<div class="sizes' + (d.verdict === "wear" ? "" : " hidden") + '"><span class="small muted" style="align-self:center">Size</span>' + view.sizes.map((s) => '<button data-s="' + s + '" class="' + (d.size === s ? "on" : "") + '">' + s + '</button>').join("") + '</div>' +
      '</div></article>';
  }).join("");
  $("#cards").querySelectorAll(".card").forEach((card) => {
    const id = card.dataset.id;
    card.querySelectorAll(".verdicts button").forEach((b) => b.addEventListener("click", () => { draft[id].verdict = b.dataset.v; drawReview(); }));
    card.querySelectorAll(".sizes button").forEach((b) => b.addEventListener("click", () => { draft[id].size = b.dataset.s; drawReview(); }));
  });
  const yes = Object.values(draft).filter((d) => d.verdict === "wear").length;
  $("#yes").textContent = yes + " of 3 yes so far. Two yeses needed.";
  $("#submit").addEventListener("click", async () => {
    $("#err").textContent = "";
    const items = view.items.map((it) => ({ productId: it.productId, verdict: draft[it.productId].verdict, size: draft[it.productId].size }));
    if (items.some((i) => !i.verdict)) { $("#err").textContent = "Answer for all three first."; return; }
    const r = await api("/verdicts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items }) });
    if (!r.ok) { $("#err").textContent = r.data.error; return; }
    view = r.data; draw();
  });
}

function drawSealed() {
  app.innerHTML = '<div class="notice"><strong>' + view.yesCount + ' of 3 got a yes.</strong> One of them has been picked and sealed. Neither you nor the sender knows which until you open the box.</div>' +
    '<div class="stage"><div class="box" id="box"><div class="base"></div><img class="gift" id="gift" alt=""><div class="lid"></div></div>' +
    '<p style="margin-top:24px"><button id="open">Open the gift</button></p><div class="reveal-text" id="rt"></div></div>';
  $("#open").addEventListener("click", async () => {
    $("#open").disabled = true;
    const r = await api("/reveal", { method: "POST" });
    if (!r.ok) return;
    view = r.data;
    playReveal();
  });
}

function playReveal() {
  setSteps("revealed");
  const rv = view.reveal;
  if (!$("#box")) drawSealedShell();
  $("#gift").src = rv.preview || rv.productImage;
  $("#gift").alt = "Generated preview of the " + rv.name;
  requestAnimationFrame(() => $("#box").classList.add("open"));
  const rt = $("#rt");
  rt.innerHTML = '<h2>It is the ' + esc(rv.name) + '.</h2>' +
    (rv.size ? '<p class="muted">Size ' + esc(rv.size) + '</p>' : "") +
    (rv.note ? '<p class="note">' + esc(rv.note) + '</p>' : "") +
    '<p class="small muted">Generated preview. The real fit may differ.</p>';
  rt.classList.add("show");
  const b = $("#open"); if (b) b.classList.add("hidden");
}

function drawSealedShell() {
  app.innerHTML = '<div class="stage"><div class="box" id="box"><div class="base"></div><img class="gift" id="gift" alt=""><div class="lid"></div></div><div class="reveal-text" id="rt"></div></div>';
}

function drawReveal() {
  drawSealedShell();
  playReveal();
}

load();
