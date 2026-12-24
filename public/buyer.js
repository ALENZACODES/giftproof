const token = location.pathname.split("/")[2];
const $ = (s) => document.querySelector(s);
function esc(s) { return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

async function refresh() {
  const res = await fetch("/api/buyer/" + token);
  if (!res.ok) { $("#status").textContent = "This gift page was not found."; return; }
  const g = await res.json();
  $("#mode").innerHTML = g.mode === "demo" ? '<span class="badge demo">Demo replay: saved results, no credits used</span>' : '<span class="badge live">Live try-on</span>';
  $("#status").textContent = g.statusText;
  $("#status").className = "notice" + (g.status === "short" || g.status === "failed" ? " warn" : "");
  const link = location.origin + g.recipientPath;
  $("#link").value = link;
  $("#open").href = link;
  $("#picks").innerHTML = g.picks.map((p) => '<div class="row"><img class="thumb" src="' + p.image + '" alt=""><div><strong>' + esc(p.name) + '</strong><br><span class="small muted">' + (p.note ? "Note: " + esc(p.note) : "No note") + '</span></div></div>').join("");
  $("#order").innerHTML = g.canOrder
    ? '<div class="notice" style="margin-top:18px"><strong>The gift is sealed.</strong> Place the sealed order to let them open it. You will not know which item was picked until they open the box.</div><button id="placeOrder">Place sealed order</button><p id="orderErr" class="small" style="color:#990000"></p>'
    : g.ordered ? '<p class="small muted" style="margin-top:14px">Sealed order placed.</p>' : "";
  const po = $("#placeOrder");
  if (po) po.addEventListener("click", async () => {
    po.disabled = true;
    const res = await fetch("/api/buyer/" + token + "/order", { method: "POST" });
    if (!res.ok) { const d = await res.json().catch(() => ({})); $("#orderErr").textContent = d.error || "Could not place the order."; po.disabled = false; return; }
    refresh();
  });
  $("#reveal").innerHTML = g.reveal ? '<h2 style="margin-top:24px">They opened it</h2><div class="row"><img class="thumb" src="' + g.reveal.productImage + '" alt=""><strong>It was the ' + esc(g.reveal.name) + '.</strong></div>' : "";
}
$("#copy").addEventListener("click", async () => { await navigator.clipboard.writeText($("#link").value); $("#copy").textContent = "Copied"; setTimeout(() => ($("#copy").textContent = "Copy"), 1500); });
refresh();
setInterval(refresh, 3000);
