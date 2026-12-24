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
  $("#reveal").innerHTML = g.reveal ? '<h2 style="margin-top:24px">They opened it</h2><div class="row"><img class="thumb" src="' + g.reveal.productImage + '" alt=""><strong>It was the ' + esc(g.reveal.name) + '.</strong></div>' : "";
}
$("#copy").addEventListener("click", async () => { await navigator.clipboard.writeText($("#link").value); $("#copy").textContent = "Copied"; setTimeout(() => ($("#copy").textContent = "Copy"), 1500); });
refresh();
setInterval(refresh, 3000);
