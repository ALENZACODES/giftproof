const state = { products: [], picked: [], config: null };
const $ = (s) => document.querySelector(s);

function esc(s) { return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

async function load() {
  const [p, c] = await Promise.all([fetch("/api/products").then((r) => r.json()), fetch("/api/config").then((r) => r.json())]);
  state.products = p.products;
  state.config = c;
  if (!c.liveAvailable) { document.querySelector('input[value=live]').disabled = true; }
  if (!c.demoAvailable) { document.querySelector('input[value=demo]').disabled = true; }
  render();
}

function isDemo() { return document.querySelector('input[name=mode]:checked').value === "demo"; }

function render() {
  const demoOnly = isDemo();
  $("#grid").innerHTML = state.products.map((p) => {
    const sel = state.picked.includes(p.id);
    const inDemo = !demoOnly || state.config.demoItems.includes(p.id);
    return '<article class="card product ' + (sel ? "selected" : "") + '" data-id="' + p.id + '" style="" tabindex="0" role="button" aria-pressed="' + sel + '">' +
      '<span class="tick" aria-hidden="true">&#10003;</span>' +
      '<img class="pic" src="' + p.image + '" alt="' + esc(p.name) + '">' +
      (inDemo ? "" : '<span class="live-only">Live only</span>') +
      (!demoOnly && !state.config.demoItems.includes(p.id) ? '<span class="live-only untried">Not yet tried live</span>' : "") +
      '<div class="body"><h3>' + esc(p.name) + '</h3><div class="price">' + esc(p.kind) + ' &middot; $' + p.price + ' CAD</div></div>' +
    '</article>';
  }).join("");
  $("#grid").querySelectorAll(".product").forEach((el) => {
    el.addEventListener("click", () => toggle(el.dataset.id));
    el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(el.dataset.id); } });
  });
  const notes = {};
  document.querySelectorAll("#picked textarea").forEach((t) => (notes[t.dataset.id] = t.value));
  $("#picked").innerHTML = state.picked.map((id) => {
    const p = state.products.find((x) => x.id === id);
    return '<div class="row"><img class="thumb" src="' + p.image + '" alt=""><div style="flex:1"><strong>' + esc(p.name) + '</strong>' +
      '<textarea data-id="' + id + '" maxlength="200" placeholder="A short note for this one">' + esc(notes[id] || "") + '</textarea></div></div>';
  }).join("");
  $("#count").textContent = state.picked.length + " of 3 picked";
  $("#create").disabled = state.picked.length !== 3;
  $("#modeNote").textContent = demoOnly ? "In demo replay the three saved items are preselected." : "The three items already tried live are preselected. You can change them.";
}

function toggle(id) {
  if (isDemo() && !state.config.demoItems.includes(id)) return;
  const i = state.picked.indexOf(id);
  if (i >= 0) state.picked.splice(i, 1);
  else if (state.picked.length < 3) state.picked.push(id);
  render();
}

document.querySelectorAll('input[name=mode]').forEach((r) => r.addEventListener("change", () => {
  if (isDemo() || state.picked.length === 0) state.picked = [...state.config.demoItems];
  render();
}));

$("#create").addEventListener("click", async () => {
  $("#err").textContent = "";
  const notes = {};
  document.querySelectorAll("#picked textarea").forEach((t) => (notes[t.dataset.id] = t.value.trim()));
  const body = {
    picks: state.picked.map((id) => ({ productId: id, note: notes[id] || "" })),
    mode: document.querySelector('input[name=mode]:checked').value,
    buyerName: $("#buyerName").value.trim(),
    recipientName: $("#recipientName").value.trim(),
  };
  if (body.mode === "live") body.passcode = $("#passcode").value;
  const res = await fetch("/api/gifts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) { $("#err").textContent = data.error || "Could not create the gift."; return; }
  location.href = data.buyerPath;
});

load().then(() => {
  if (state.config.demoAvailable) state.picked = [...state.config.demoItems];
  render();
});
