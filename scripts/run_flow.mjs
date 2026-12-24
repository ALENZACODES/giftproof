// Drives one full gift through the API. Usage: node scripts/run_flow.mjs <base> <mode> [verdicts]
const base = process.argv[2] || "http://localhost:3000";
const mode = process.argv[3] || "demo";
const verdicts = (process.argv[4] || "wear:M,wear:L,no").split(",");
const picks = ["harbour-wool-coat", "merino-crewneck", "linen-overshirt"];
const j = async (path, opts) => { const r = await fetch(base + path, opts); return { status: r.status, body: await r.json() }; };

const created = await j("/api/gifts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ picks: picks.map((p) => ({ productId: p, note: "Chosen with you in mind." })), mode, buyerName: "Sam", recipientName: "Alex" }) });
console.log("create", created.status, created.body.mode);
const rt = created.body.recipientPath.split("/")[2];
const bt = created.body.buyerPath.split("/")[2];
console.log("consent", (await j("/api/fit/" + rt + "/consent", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ adult: true, consent: true }) })).status);
const photo = Buffer.from(await (await fetch(base + "/samples/recipient.jpg")).arrayBuffer());
const chk = await j("/api/fit/" + rt + "/check", { method: "POST", body: photo });
console.log("check", chk.status, JSON.stringify(chk.body.check));
const t0 = Date.now();
const start = await j("/api/fit/" + rt + "/photo", { method: "POST", body: photo });
console.log("photo", start.status);
let v;
for (;;) {
  await new Promise((r) => setTimeout(r, 1000));
  v = (await j("/api/fit/" + rt)).body;
  if (v.status !== "rendering") break;
}
console.log("after run", v.status, "wall", ((Date.now() - t0) / 1000).toFixed(1) + " s", v.runError || "");
if (v.items) console.log(v.items.map((i) => i.productId + ":" + (i.preview ? "preview" : "none") + ":" + i.latencyMs).join(" "));
if (v.status === "review") {
  const items = picks.map((p, i) => { const [verdict, size] = verdicts[i].split(":"); return { productId: p, verdict, size }; });
  const vr = await j("/api/fit/" + rt + "/verdicts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items }) });
  console.log("verdicts", vr.status, vr.body.status, "yes", vr.body.yesCount);
  if (vr.body.status === "sealed") {
    const rv = await j("/api/fit/" + rt + "/reveal", { method: "POST" });
    console.log("reveal", rv.status, rv.body.reveal && rv.body.reveal.name, "| note:", rv.body.reveal && rv.body.reveal.note);
  }
}
const b = await j("/api/buyer/" + bt);
console.log("buyer sees", JSON.stringify(b.body.statusText), "keys:", Object.keys(b.body).join(","));
console.log("recipientPath", created.body.recipientPath, "buyerPath", created.body.buyerPath);
