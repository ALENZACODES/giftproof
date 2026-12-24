const $ = (s) => document.querySelector(s);
function esc(s) { return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
const secs = (ms) => (ms == null ? "n/a" : (Math.round(ms / 100) / 10).toFixed(1) + " s");

function runLabel(run) {
  if (run.recorded) return run.items.length === 1 ? "Retry: " + run.items[0].name : "Recorded live run";
  return "Live run";
}

async function load() {
  const r = await fetch("/api/report").then((x) => x.json());
  const s = r.summary;
  $("#stats").innerHTML = [
    ["Median latency, live", secs(s.medianLatencyMs)],
    ["Slowest live try-on", secs(s.slowestLatencyMs)],
    ["Median time to all three previews", secs(s.medianRunTotalMs)],
    ["Flagged as off, live", s.flagged + " of " + s.liveTryons],
    ["Credits used, live", String(s.creditsUsedLive)],
  ].map(([k, v]) => '<div class="stat"><div class="v">' + v + '</div><div class="k">' + k + '</div></div>').join("");

  const liveRuns = r.runs.filter((run) => run.mode === "live");
  const rows = [];
  for (const run of [...liveRuns].reverse()) for (const it of run.items) if (it.latencyMs != null) rows.push({ run, it });
  const max = Math.max(30000, ...rows.map((x) => x.it.latencyMs)) * 1.05;
  $("#bars").innerHTML = rows.length ? rows.map(({ run, it }) =>
    '<div class="bar"><span>' + esc(it.name) + ' <span class="small muted">' + esc(runLabel(run).toLowerCase()) + '</span></span>' +
    '<div class="track"><div class="fill" style="width:' + (100 * it.latencyMs / max).toFixed(1) + '%"></div>' +
    '<div style="position:absolute;top:0;bottom:0;left:' + (100 * 30000 / max).toFixed(1) + '%;width:2px;background:#990000"></div></div>' +
    '<span>' + secs(it.latencyMs) + '</span></div>').join("") : '<p class="muted">No live runs yet.</p>';

  const ledger = await fetch("/credit-ledger.json").then((x) => (x.ok ? x.json() : null)).catch(() => null);
  let html = "";
  if (ledger) {
    const dev = ledger.developmentCreditsUsed, demo = ledger.demoAndJudgingCreditsUsed ?? 0;
    html += '<div class="meter" title="20 free credits">' + Array.from({ length: 20 }, (_, i) => '<span class="' + (i < dev ? "dev" : i < dev + demo ? "used" : "") + '"></span>').join("") + '</div>';
    html += '<p class="small muted">Navy: used while building (' + dev + '). Red: used for recorded runs (' + demo + '). Light: still available (' + (20 - dev - demo) + ' of 20). From the saved credit ledger, checked ' + esc(ledger.checkedAt) + '.</p>';
  }
  html += '<p>' + s.liveRuns + ' live run' + (s.liveRuns === 1 ? "" : "s") + ' and ' + s.demoReplays + ' demo replay' + (s.demoReplays === 1 ? "" : "s") + ' on this server. Live runs used ' + s.creditsUsedLive + ' credits in total. Demo replays are left out of the chart and the tables because they repeat saved timings.</p>';
  $("#credits").innerHTML = html;

  const rt = r.retailer || { giftsSealed: 0, swapsUsed: 0, previewsFlagged: 0 };
  $("#retailer").innerHTML = [
    ["Gifts sealed", rt.giftsSealed],
    ["Swaps used", rt.swapsUsed],
    ["Previews flagged as off, live", rt.previewsFlagged],
  ].map(([k, v]) => '<div class="stat"><div class="v">' + v + '</div><div class="k">' + k + '</div></div>').join("");

  $("#runs").innerHTML = liveRuns.length ? liveRuns.map((run) =>
    '<div class="card" style="margin-bottom:14px"><div class="body"><p><strong>' + esc(runLabel(run)) + (run.recorded && run.items.length === 1 ? '' : ' ' + esc(run.runId)) + '</strong> ' +
    '<span class="badge live">Live</span>' +
    ' <span class="small muted">' + esc(new Date(run.startedAt).toLocaleString()) + '</span></p>' +
    '<p class="small muted">Whole run ' + secs(run.totalMs) + (run.uploadMs != null ? ', uploads took ' + secs(run.uploadMs) : "") +
    '. Credits: ' + (run.creditsUsed ?? "n/a") + (run.creditsBefore != null ? ' (balance ' + run.creditsBefore + ' before, ' + run.creditsAfter + ' after)' : "") + '</p>' +
    (run.error ? '<div class="notice warn">' + esc(run.error) + '</div>' : "") +
    '<table><thead><tr><th>Item</th><th>Status</th><th>Latency</th><th>Accuracy flag</th></tr></thead><tbody>' +
    run.items.map((it) => '<tr><td>' + esc(it.name) + '</td><td>' + esc(it.status) + (it.retried ? ' <span class="small muted">(retried' + (it.firstAttempt ? ' after: ' + esc(it.firstAttempt.message || it.firstAttempt.outcome) + ', ' + secs(it.firstAttempt.elapsedMs) : '') + ')</span>' : '') + '</td><td>' + secs(it.latencyMs) + (it.waitMs != null && it.retried ? ' <span class="small muted">wait ' + secs(it.waitMs) + '</span>' : '') + '</td><td>' + (it.flagged ? "Flagged" : "None") + '</td></tr>').join("") +
    '</tbody></table></div></div>').join("") : '<p class="muted">No live runs yet.</p>';
}
load();
