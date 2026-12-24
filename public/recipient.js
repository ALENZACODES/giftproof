const token = location.pathname.split("/")[2];
const $ = (s) => document.querySelector(s);
const app = $("#app");
let view = null;
let poll = null;
let renderStart = null;
const draft = {};

function esc(s) { return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
const secs = (ms) => (ms == null ? "" : (Math.round(ms / 100) / 10).toFixed(1) + " s");

async function api(path, opts) {
  const res = await fetch("/api/fit/" + token + path, opts);
  let data = null;
  try { data = await res.json(); } catch { data = {}; }
  return { ok: res.ok, status: res.status, data };
}

function setSteps(status) {
  const order = { invited: "consent", consented: "photo", failed: "photo", rendering: "rendering", review: "review", short: "review", sealed: "reveal", ordered: "reveal", revealed: "reveal" };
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
  if (r.status === 403 && r.data.claimed) return drawClaimed();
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
  if (view.status === "sealed" || view.status === "ordered") return drawSealed();
  if (view.status === "revealed") return drawReveal();
}

function drawClaimed() {
  clearInterval(poll); poll = null;
  $("#steps").classList.add("hidden");
  $("#mode").innerHTML = "";
  app.innerHTML = '<div class="notice warn"><strong>This fitting room is already claimed.</strong> It was opened and agreed to in another browser, so it stays private to that browser.</div>';
}

function drawConsent() {
  app.innerHTML = '<section class="card"><div class="body">' +
    '<h2>Before we start</h2>' +
    '<p>You will upload one photo of yourself. It is sent to a virtual try-on service to make three previews of you wearing the gifts. The person who sent the gift never sees your photo or the previews.</p>' +
    '<p class="small muted">Your photo and the previews are deleted from this app within 24 hours. Photos sent to the try-on service are deleted by that service at the latest 35 days after upload (<a href="https://clothsyai.fabricvton.com/docs/api/images" target="_blank" rel="noopener">Clothsy image docs</a>).</p>' +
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
  app.innerHTML = '<h2>' + (view.swapInProgress ? "Trying on your swap" : "Making your three previews") + '</h2><p class="muted">Each preview appears as soon as it is ready. <span class="elapsed" id="elapsed"></span></p><div class="grid three" id="prog"></div>';
  const showElapsed = () => {
    const el = $("#elapsed");
    if (!el) return;
    const started = view.runStartedAt && !view.swapInProgress ? Date.parse(view.runStartedAt) : renderStart;
    el.textContent = "Elapsed " + Math.max(0, Math.floor((Date.now() - started) / 1000)) + " s";
  };
  const tick = async () => {
    const r = await api("");
    if (r.status === 403 && r.data.claimed) return drawClaimed();
    if (!r.ok) return;
    view = r.data;
    if (view.status !== "rendering") { clearInterval(clock); draw(); return; }
    const prog = view.progress || [];
    const el = $("#prog");
    if (!el) return;
    el.innerHTML = prog.map((p) => {
      if (p.preview) {
        return '<div class="card"><div class="preview-wrap"><img class="pic" src="' + p.preview + '" alt="Preview of the ' + esc(p.name) + '"><span class="caption">' + (p.previewKind === "product" ? (p.needsFreshLiveRun ? "Product photo, needs a fresh live run" : "Product photo") : "Ready" + (p.latencyMs != null ? " &middot; " + secs(p.latencyMs) : "")) + '</span></div><div class="body"><h3>' + esc(p.name) + '</h3></div></div>';
      }
      return '<div class="card"><div class="pic" style="display:flex;align-items:center;justify-content:center;background:#F4F5F7">' +
        (p.status === "pending" ? '<div class="spinner"></div>' : '<p style="font-size:28px;margin:20px 0;color:#011F5B">!</p>') +
        '</div><div class="body"><h3>' + esc(p.name) + '</h3><p class="small muted">' + (p.status === "pending" ? "Working" : "Did not finish") + '</p></div></div>';
    }).join("");
    showElapsed();
  };
  tick();
  poll = setInterval(tick, 1500);
  const clock = setInterval(() => { if (view.status !== "rendering" || !$("#elapsed")) { clearInterval(clock); return; } showElapsed(); }, 500);
}

function drawReview() {
  const short = view.status === "short";
  app.innerHTML = (short ? '<div class="notice warn"><strong>' + view.yesCount + ' of 3 got a yes.</strong> Two yeses are needed before a gift can be sealed. You can change your answers' + ((view.swapsUsed || 0) < 1 ? ", or swap one item you did not say yes to for another item from the store." : ". This fitting room has used its one swap.") + '</div>' : "") +
    '<h2>Would you wear these?</h2><p class="muted">Answer for each preview and pick a size for the ones you like. Two yeses are needed.</p>' +
    '<div class="grid three" id="cards"></div>' +
    '<p style="margin-top:18px"><button id="submit">Send my answers</button> <span id="yes" class="muted"></span></p><p id="err" class="small" style="color:#990000"></p>' +
    sizeChartHtml() + (short && (view.swapsUsed || 0) < 1 ? swapHtml() : "");
  bindSwap();
  $("#cards").innerHTML = view.items.map((it) => {
    const d = draft[it.productId] || (draft[it.productId] = { verdict: it.verdict, size: it.size });
    const img = it.preview && it.previewKind === "product"
      ? '<div class="preview-wrap"><img class="pic" src="' + it.preview + '" alt="Product photo of the ' + esc(it.name) + '"><span class="caption">' + (it.needsFreshLiveRun ? 'Product photo, needs a fresh live run' : 'Product photo, no saved try-on for this item in the replay') + '</span></div>'
      : it.preview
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

function sizeChartHtml() {
  const c = view.sizeChart;
  if (!c) return "";
  return '<details class="sizechart"><summary>Size chart (chest, cm)</summary><table><thead><tr><th>Size</th><th>Chest</th></tr></thead><tbody>' +
    c.rows.map((r) => "<tr><td>" + esc(r.size) + "</td><td>" + esc(r.chestCm) + "</td></tr>").join("") +
    '</tbody></table><p class="small muted">Body measurements from the <a href="' + esc(c.sourceUrl) + '" target="_blank" rel="noopener">' + esc(c.source) + '</a>. Sizes vary between brands.</p></details>';
}

let swapOut = null;
function swapHtml() {
  const outs = view.items.filter((it) => (view.swappable || []).includes(it.productId));
  return '<div class="swapbox"><h2>Swap one item</h2><p class="muted">Pick one item you did not say yes to, then pick a replacement from the store. Each fitting room gets one swap.</p>' +
    '<p class="small muted">Swap out</p><div class="verdicts" id="swapOut">' + outs.map((it) => '<button class="secondary" data-id="' + it.productId + '">' + esc(it.name) + '</button>').join("") + '</div>' +
    '<p class="small muted" style="margin-top:12px">Replace it with</p><div class="swapgrid" id="swapIn">' + (view.swapChoices || []).map((c) =>
      '<article class="card" data-id="' + c.id + '"><img src="' + c.image + '" alt="' + esc(c.name) + '"><div class="body"><h3>' + esc(c.name) + '</h3>' +
      (c.previewAvailable ? "" : '<p class="small muted">Shown as the product photo in the demo replay</p>') + '</div></article>').join("") + '</div>' +
    '<p id="swapErr" class="small" style="color:#990000"></p></div>';
}
function bindSwap() {
  const out = $("#swapOut");
  if (!out) return;
  out.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
    swapOut = b.dataset.id;
    out.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
  }));
  $("#swapIn").querySelectorAll(".card").forEach((c) => c.addEventListener("click", async () => {
    if (!swapOut) { $("#swapErr").textContent = "Choose which item to swap out first."; return; }
    const r = await api("/swap", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ replaceProductId: swapOut, newProductId: c.dataset.id }) });
    if (!r.ok) { $("#swapErr").textContent = r.data.error; return; }
    swapOut = null;
    renderStart = Date.now();
    view.status = "rendering";
    view.swapInProgress = true;
    draw();
  }));
}

function drawSealed() {
  const waiting = view.status === "sealed";
  app.innerHTML = '<div class="notice" id="sealedNote"><strong>' + view.yesCount + ' of 3 got a yes.</strong> One of them has been picked and sealed. Neither you nor the sender knows which until you open the box.' +
    (waiting ? " The box opens once the sender places the sealed order." : "") + '</div>' +
    '<div class="stage"><div class="box" id="box"><div class="base"></div><img class="gift" id="gift" alt=""><div class="lid"></div></div>' +
    '<p style="margin-top:24px">' + (waiting ? '<span class="muted">Waiting for the sealed order...</span>' : '<button id="open">Open the gift</button>') + '</p><div class="reveal-text" id="rt"></div></div>';
  if (waiting) {
    poll = setInterval(async () => {
      const r = await api("");
      if (!r.ok || r.data.status === view.status) return;
      view = r.data; draw();
    }, 2000);
    return;
  }
  $("#open").addEventListener("click", async () => {
    $("#open").disabled = true;
    const r = await api("/reveal", { method: "POST" });
    if (!r.ok) { $("#open").disabled = false; return; }
    view = r.data;
    playReveal();
  });
}

function playReveal() {
  setSteps("revealed");
  const note = $("#sealedNote");
  if (note) note.remove();
  const rv = view.reveal;
  if (!$("#box")) drawSealedShell();
  $("#gift").src = rv.preview || rv.productImage;
  $("#gift").alt = "Generated preview of the " + rv.name;
  requestAnimationFrame(() => $("#box").classList.add("open"));
  const rt = $("#rt");
  rt.innerHTML = '<h2>It is the ' + esc(rv.name) + '.</h2>' +
    (rv.size ? '<p class="muted">Size ' + esc(rv.size) + '</p>' : "") +
    (rv.note ? '<p class="note">' + esc(rv.note) + '</p>' : rv.swapped ? '<p class="note">You chose this one in a swap.</p>' : "") +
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
