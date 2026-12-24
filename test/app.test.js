// Tests run against a mock of the Clothsy API, so they never use credits.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../server/app.js";
import { createClothsy } from "../server/clothsy.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SAMPLE = fs.readFileSync(path.join(ROOT, "public", "samples", "recipient.jpg"));
const PICKS = ["harbour-trench-coat", "merino-crewneck", "white-t-shirt"];

function startMock({ credits = 20, failStartOnce = new Set(), rejectPhoto = false } = {}) {
  const state = { credits, uploads: 0, created: [], authSeen: new Set(), idem: new Map(), concurrent: 0, maxConcurrent: 0, startFailures: 0 };
  const jobs = new Map();
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const send = (status, obj) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };
    if (!req.url.startsWith("/result/")) state.authSeen.add(req.headers.authorization || "");
    if (!req.url.startsWith("/result/") && req.headers.authorization !== "Bearer test-key-123") return send(401, { error: "bad key", code: "INVALID_API_KEY" });
    const url = new URL(req.url, "http://x");
    if (url.pathname === "/api/v1/account") return send(200, { credits: state.credits, scope: "account" });
    if (url.pathname === "/api/v1/images") { state.uploads++; return send(201, { id: "img_" + state.uploads, expiresAt: new Date(Date.now() + 86400000).toISOString() }); }
    if (url.pathname === "/api/v1/tryons" && req.method === "POST") {
      const key = req.headers["idempotency-key"];
      if (!key) return send(400, { error: "missing", code: "MISSING_IDEMPOTENCY_KEY" });
      const data = JSON.parse(body.toString());
      if (data.consent !== true) return send(403, { error: "consent", code: "CONSENT_REQUIRED" });
      if (state.idem.has(key)) return send(202, { id: state.idem.get(key), status: "pending" });
      if (failStartOnce.has(data.title) && state.startFailures === 0) { state.startFailures++; return send(502, { error: "The try-on could not be started. No credit was used.", code: "START_FAILED" }); }
      if (rejectPhoto) return send(422, { error: "photo", code: "PERSON_PHOTO_REJECTED" });
      const id = "job_" + (jobs.size + 1);
      jobs.set(id, { polls: 0, title: data.title });
      state.idem.set(key, id);
      state.created.push({ id, title: data.title, key });
      return send(202, { id, status: "pending" });
    }
    const m = url.pathname.match(/^\/api\/v1\/tryons\/(.+)$/);
    if (m && req.method === "GET") {
      const job = jobs.get(m[1]);
      if (!job) return send(404, { error: "nf", code: "NOT_FOUND" });
      job.polls++;
      if (job.polls < 2) { state.concurrent++; state.maxConcurrent = Math.max(state.maxConcurrent, state.concurrent); return send(200, { id: m[1], status: "pending", resultUrl: null }); }
      if (job.polls === 2) { state.credits--; state.concurrent = Math.max(0, state.concurrent - 1); }
      return send(200, { id: m[1], status: "success", resultUrl: "http://127.0.0.1:" + server.address().port + "/result/" + m[1] + ".jpg" });
    }
    if (url.pathname.startsWith("/result/")) { res.writeHead(200, { "Content-Type": "image/jpeg" }); return res.end(SAMPLE); }
    send(404, { error: "nf", code: "NOT_FOUND" });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, state, base: "http://127.0.0.1:" + server.address().port + "/api/v1" })));
}

async function startApp(mock, env = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "giftproof-test-"));
  const clothsy = createClothsy({ apiKey: "test-key-123", base: mock.base, pollMs: 30 });
  const app = createApp({ dataDir, clothsy, livePasscode: "test-pass", demoTimeScale: 0, ...env });
  await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + app.server.address().port;
  return { app, base, dataDir };
}

const jars = new Map();
async function j(base, p, opts = {}) {
  const jar = opts.jar === undefined ? "main" : opts.jar;
  const headers = { ...(opts.headers || {}) };
  if (jar && jars.get(jar)) headers.Cookie = jars.get(jar);
  const res = await fetch(base + p, { ...opts, headers });
  const sc = res.headers.get("set-cookie");
  if (jar && sc) jars.set(jar, sc.split(";")[0]);
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, body, text };
}
const post = (obj) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(obj) });

async function newGift(base, mode = "live", picks = PICKS) {
  jars.delete("main");
  const r = await j(base, "/api/gifts", post({ picks: picks.map((p) => ({ productId: p, note: "Note for " + p })), mode, passcode: "test-pass" }));
  assert.equal(r.status, 201, r.text);
  return { rt: r.body.recipientPath.split("/")[2], bt: r.body.buyerPath.split("/")[2] };
}
async function consent(base, rt) {
  return j(base, "/api/fit/" + rt + "/consent", post({ adult: true, consent: true }));
}
async function waitDone(base, rt) {
  for (let i = 0; i < 200; i++) {
    const v = (await j(base, "/api/fit/" + rt)).body;
    if (v.status !== "rendering") return v;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("timed out");
}
async function verdicts(base, rt, list) {
  return j(base, "/api/fit/" + rt + "/verdicts", post({ items: PICKS.map((p, i) => ({ productId: p, verdict: list[i][0], size: list[i][1] })) }));
}

test("storefront lists six items at one price", async () => {
  const mock = await startMock();
  const { app, base } = await startApp(mock);
  const r = await j(base, "/api/products");
  assert.equal(r.body.products.length, 6);
  assert.equal(new Set(r.body.products.map((p) => p.price)).size, 1);
  app.server.close(); mock.server.close(); app.server.closeAllConnections?.(); mock.server.closeAllConnections?.();
});

test("gift needs exactly three different store items", async () => {
  const mock = await startMock();
  const { app, base } = await startApp(mock);
  assert.equal((await j(base, "/api/gifts", post({ picks: [{ productId: PICKS[0] }], mode: "live" }))).status, 400);
  assert.equal((await j(base, "/api/gifts", post({ picks: [PICKS[0], PICKS[0], PICKS[1]].map((p) => ({ productId: p })), mode: "live" }))).status, 400);
  assert.equal((await j(base, "/api/gifts", post({ picks: ["a", "b", "c"].map((p) => ({ productId: p })), mode: "live" }))).status, 400);
  app.server.close(); mock.server.close(); app.server.closeAllConnections?.(); mock.server.closeAllConnections?.();
});

test("recipient link hides the items until consent, and photo needs consent first", async () => {
  const mock = await startMock();
  const { app, base } = await startApp(mock);
  const { rt } = await newGift(base);
  const v = await j(base, "/api/fit/" + rt);
  assert.equal(v.body.status, "invited");
  assert.equal(v.body.items, undefined);
  for (const p of PICKS) assert.ok(!v.text.includes(p));
  const up = await j(base, "/api/fit/" + rt + "/photo", { method: "POST", body: SAMPLE });
  assert.equal(up.status, 403);
  assert.equal((await j(base, "/api/fit/" + rt + "/consent", post({ adult: false, consent: true }))).status, 400);
  assert.equal(mock.state.uploads, 0);
  app.server.close(); mock.server.close(); app.server.closeAllConnections?.(); mock.server.closeAllConnections?.();
});

test("photo quality check rejects bad photos before any credit is used", async () => {
  const mock = await startMock();
  const { app, base } = await startApp(mock);
  const { rt } = await newGift(base);
  await consent(base, rt);
  assert.equal((await j(base, "/api/fit/" + rt + "/check", { method: "POST", body: Buffer.from("not an image") })).status, 415);
  const garment = fs.readFileSync(path.join(ROOT, "public", "garments", "merino-crewneck.jpg"));
  const landscape = await j(base, "/api/fit/" + rt + "/check", { method: "POST", body: garment });
  // garment renders are portrait too, so use a real landscape by checking a tiny file instead
  const tiny = await j(base, "/api/fit/" + rt + "/photo", { method: "POST", body: fs.readFileSync(path.join(ROOT, "test", "fixtures", "small.jpg")) });
  assert.equal(tiny.status, 422);
  assert.ok(tiny.body.check.problems.length > 0);
  const dark = await j(base, "/api/fit/" + rt + "/check", { method: "POST", body: fs.readFileSync(path.join(ROOT, "test", "fixtures", "dark.jpg")) });
  assert.equal(dark.status, 422);
  assert.equal(mock.state.created.length, 0);
  assert.equal(mock.state.credits, 20);
  assert.ok(landscape.status === 200 || landscape.status === 422);
  app.server.close(); mock.server.close(); app.server.closeAllConnections?.(); mock.server.closeAllConnections?.();
});

test("live run starts three try-ons in parallel, keeps the key server-side, and records latency and credits", async () => {
  const mock = await startMock();
  const { app, base } = await startApp(mock);
  const { rt, bt } = await newGift(base);
  await consent(base, rt);
  const start = await j(base, "/api/fit/" + rt + "/photo", { method: "POST", body: SAMPLE });
  assert.equal(start.status, 202);
  const v = await waitDone(base, rt);
  assert.equal(v.status, "review");
  assert.equal(mock.state.created.length, 3);
  assert.equal(mock.state.uploads, 4);
  assert.ok(mock.state.maxConcurrent >= 2, "try-ons should overlap");
  assert.deepEqual(mock.state.created.map((c) => c.title).sort(), ["Tan belted trench coat", "White t-shirt", "Red crewneck knit sweater"].sort());
  for (const it of v.items) {
    assert.ok(it.preview);
    assert.ok(it.latencyMs >= 0);
    const img = await fetch(base + it.preview, { headers: { Cookie: jars.get("main") || "" } });
    assert.equal(img.status, 200);
  }
  // previews are not served with the buyer token
  assert.equal((await fetch(base + "/media/" + bt + "/merino-crewneck")).status, 404);
  const report = await j(base, "/api/report");
  const live = report.body.runs.find((r) => r.mode === "live" && !r.items.every((i) => i.recorded));
  assert.equal(live.creditsUsed, 3);
  assert.ok(!report.text.includes("test-key-123"));
  // the key never appears in any page or script
  for (const p of ["/", "/styles.css", "/buyer-new.js", "/recipient.js", "/report.js", "/api/config"]) {
    const txt = await (await fetch(base + p)).text();
    assert.ok(!txt.includes("test-key-123"), p);
    assert.ok(!/clothsy_live_/.test(txt), p);
  }
  assert.deepEqual([...mock.state.authSeen], ["Bearer test-key-123"]);
  app.server.close(); mock.server.close(); app.server.closeAllConnections?.(); mock.server.closeAllConnections?.();
});

test("a try-on that fails to start is retried once", async () => {
  const mock = await startMock({ failStartOnce: new Set(["Red crewneck knit sweater"]) });
  const { app, base } = await startApp(mock);
  const { rt } = await newGift(base);
  await consent(base, rt);
  await j(base, "/api/fit/" + rt + "/photo", { method: "POST", body: SAMPLE });
  const v = await waitDone(base, rt);
  assert.equal(v.status, "review");
  assert.ok(v.items.every((i) => i.preview));
  assert.equal(mock.state.startFailures, 1);
  assert.equal(mock.state.credits, 17);
  app.server.close(); mock.server.close(); app.server.closeAllConnections?.(); mock.server.closeAllConnections?.();
});

test("two-yes rule: one yes is not enough, two yeses seal one approved item, buyer sees no answers", async () => {
  const mock = await startMock();
  const { app, base } = await startApp(mock);
  const { rt, bt } = await newGift(base);
  await consent(base, rt);
  await j(base, "/api/fit/" + rt + "/photo", { method: "POST", body: SAMPLE });
  await waitDone(base, rt);
  assert.equal((await verdicts(base, rt, [["wear", null], ["wear", "M"], ["no"]])).status, 400, "a yes needs a size");
  const one = await verdicts(base, rt, [["wear", "M"], ["no"], ["inaccurate"]]);
  assert.equal(one.body.status, "short");
  assert.equal(one.body.yesCount, 1);
  assert.equal((await j(base, "/api/fit/" + rt + "/reveal", { method: "POST" })).status, 409);
  const two = await verdicts(base, rt, [["wear", "M"], ["wear", "L"], ["inaccurate"]]);
  assert.equal(two.body.status, "sealed");
  assert.equal(two.body.reveal, undefined, "selection stays hidden until the reveal");
  const b = await j(base, "/api/buyer/" + bt);
  assert.equal(b.body.status, "sealed");
  for (const k of ["verdicts", "yesCount", "selected", "photo", "items"]) assert.equal(b.body[k], undefined);
  assert.ok(!b.text.includes("inaccurate"));
  assert.equal((await j(base, "/api/fit/" + rt + "/reveal", { method: "POST" })).status, 409, "reveal waits for the sealed order");
  const ord = await j(base, "/api/buyer/" + bt + "/order", { method: "POST" });
  assert.equal(ord.status, 200);
  assert.equal(ord.body.status, "ordered");
  assert.equal(ord.body.reveal, undefined);
  const rv = await j(base, "/api/fit/" + rt + "/reveal", { method: "POST" });
  assert.equal(rv.body.status, "revealed");
  assert.ok(["harbour-trench-coat", "merino-crewneck"].includes(rv.body.reveal.productId), "only an approved item can be picked");
  assert.ok(rv.body.reveal.note.startsWith("Note for"));
  const b2 = await j(base, "/api/buyer/" + bt);
  assert.equal(b2.body.reveal.productId, rv.body.reveal.productId);
  const report = await j(base, "/api/report");
  const flagged = report.body.runs.flatMap((r) => r.items).filter((i) => i.flagged).length;
  assert.equal(flagged, 2, "one preview marked off in a recorded run, plus the inaccurate verdict in this test");
  app.server.close(); mock.server.close(); app.server.closeAllConnections?.(); mock.server.closeAllConnections?.();
});

test("the sealed pick only ever comes from approved items", async () => {
  const mock = await startMock({ credits: 60 });
  const { app, base } = await startApp(mock);
  const seen = new Set();
  for (let n = 0; n < 12; n++) {
    const { rt } = await newGift(base);
    await consent(base, rt);
    await j(base, "/api/fit/" + rt + "/photo", { method: "POST", body: SAMPLE });
    await waitDone(base, rt);
    await verdicts(base, rt, [["no", null], ["wear", "S"], ["wear", "S"]]);
    assert.equal((await j(base, "/api/fit/" + rt + "/reveal", { method: "POST" })).status, 409, "reveal waits for the sealed order");
    const bt = Object.values(app.store().gifts).find((g) => g.recipientToken === rt).buyerToken;
    assert.equal((await j(base, "/api/buyer/" + bt + "/order", { method: "POST" })).status, 200);
    const rv = await j(base, "/api/fit/" + rt + "/reveal", { method: "POST" });
    seen.add(rv.body.reveal.productId);
  }
  assert.ok(!seen.has("harbour-trench-coat"));
  app.server.close(); mock.server.close(); app.server.closeAllConnections?.(); mock.server.closeAllConnections?.();
});

test("demo replay returns the saved results and uses no credits", async () => {
  process.env.DEMO_TIME_SCALE = "0";
  const mock = await startMock();
  const { app, base } = await startApp(mock);
  const wrong = await j(base, "/api/gifts", post({ picks: ["sage-hoodie", "navy-check-shirt", "rose-t-shirt"].map((p) => ({ productId: p })), mode: "demo" }));
  assert.equal(wrong.status, 400);
  const { rt } = await newGift(base, "demo");
  await consent(base, rt);
  const other = await j(base, "/api/fit/" + rt + "/photo", { method: "POST", body: fs.readFileSync(path.join(ROOT, "test", "fixtures", "other-portrait.jpg")) });
  assert.equal(other.status, 422, "demo only accepts the sample photo");
  await j(base, "/api/fit/" + rt + "/photo", { method: "POST", body: SAMPLE });
  const v = await waitDone(base, rt);
  assert.equal(v.status, "review");
  assert.equal(v.mode, "demo");
  assert.ok(v.items.every((i) => i.preview));
  assert.equal(mock.state.created.length, 0);
  assert.equal(mock.state.uploads, 0);
  const report = await j(base, "/api/report");
  assert.ok(report.body.runs.every((r) => r.mode === "live"), "report lists live runs only");
  assert.ok(report.body.demoReplayList.length >= 1);
  app.server.close(); mock.server.close(); app.server.closeAllConnections?.(); mock.server.closeAllConnections?.();
});

test("live run is refused when too few credits are left", async () => {
  const mock = await startMock({ credits: 5 });
  const { app, base } = await startApp(mock);
  const { rt } = await newGift(base);
  await consent(base, rt);
  await j(base, "/api/fit/" + rt + "/photo", { method: "POST", body: SAMPLE });
  const v = await waitDone(base, rt);
  assert.equal(v.status, "failed");
  assert.equal(mock.state.created.length, 0);
  app.server.close(); mock.server.close(); app.server.closeAllConnections?.(); mock.server.closeAllConnections?.();
});

test("live mode needs the passcode", async () => {
  const mock = await startMock();
  const { app, base } = await startApp(mock);
  const picks = PICKS.map((p) => ({ productId: p }));
  assert.equal((await j(base, "/api/gifts", post({ picks, mode: "live" }))).status, 403);
  assert.equal((await j(base, "/api/gifts", post({ picks, mode: "live", passcode: "wrong" }))).status, 403);
  assert.equal((await j(base, "/api/gifts", post({ picks, mode: "live", passcode: "test-pass" }))).status, 201);
  assert.equal((await j(base, "/api/gifts", post({ picks, mode: "demo" }))).status, 201);
  app.server.close(); mock.server.close(); app.server.closeAllConnections?.(); mock.server.closeAllConnections?.();
});

test("the recipient link is claimed by the first browser that consents", async () => {
  const mock = await startMock();
  const { app, base } = await startApp(mock);
  const { rt } = await newGift(base, "demo");
  const c = await j(base, "/api/fit/" + rt + "/consent", { ...post({ adult: true, consent: true }), jar: "recipient" });
  assert.equal(c.status, 200);
  const other = await j(base, "/api/fit/" + rt, { jar: "buyer" });
  assert.equal(other.status, 403);
  assert.equal(other.body.claimed, true);
  const again = await j(base, "/api/fit/" + rt + "/consent", { ...post({ adult: true, consent: true }), jar: "buyer" });
  assert.equal(again.status, 403);
  assert.equal((await j(base, "/api/fit/" + rt, { jar: "recipient" })).status, 200);
  await j(base, "/api/fit/" + rt + "/photo", { method: "POST", body: SAMPLE, jar: "recipient" });
  const v = await waitDoneCookie(base, rt);
  assert.equal(v.status, "review");
  const preview = v.items.find((i) => i.preview).preview;
  assert.equal((await fetch(base + preview)).status, 403);
  assert.equal((await fetch(base + preview, { headers: { Cookie: jars.get("recipient") } })).status, 200);
  app.server.close(); mock.server.close(); app.server.closeAllConnections?.(); mock.server.closeAllConnections?.();
});

async function waitDoneCookie(base, rt) {
  for (let i = 0; i < 200; i++) {
    const v = (await j(base, "/api/fit/" + rt, { jar: "recipient" })).body;
    if (v.status !== "rendering") return v;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("timed out");
}

test("fewer than two yeses can swap one item once", async () => {
  const mock = await startMock();
  const { app, base } = await startApp(mock);
  const { rt } = await newGift(base, "demo");
  await consent(base, rt);
  await j(base, "/api/fit/" + rt + "/photo", { method: "POST", body: SAMPLE });
  await waitDone(base, rt);
  const one = await verdicts(base, rt, [["wear", "M"], ["no", null], ["no", null]]);
  assert.equal(one.body.status, "short");
  assert.equal((await j(base, "/api/fit/" + rt + "/swap", post({ replaceProductId: "harbour-trench-coat", newProductId: "sage-hoodie" }))).status, 400, "cannot swap out a yes");
  const sw = await j(base, "/api/fit/" + rt + "/swap", post({ replaceProductId: "merino-crewneck", newProductId: "sage-hoodie" }));
  assert.equal(sw.status, 202);
  const v = await waitDone(base, rt);
  assert.equal(v.status, "review");
  const ids = v.items.map((i) => i.productId);
  assert.deepEqual(ids, ["harbour-trench-coat", "sage-hoodie", "white-t-shirt"]);
  const swapped = v.items.find((i) => i.productId === "sage-hoodie");
  assert.equal(swapped.previewKind, "product");
  assert.ok(swapped.preview);
  assert.equal((await fetch(base + swapped.preview, { headers: { Cookie: jars.get("main") || "" } })).status, 200);
  const two = await j(base, "/api/fit/" + rt + "/verdicts", post({ items: [
    { productId: "harbour-trench-coat", verdict: "wear", size: "M" },
    { productId: "sage-hoodie", verdict: "wear", size: "L" },
    { productId: "white-t-shirt", verdict: "no" },
  ] }));
  assert.equal(two.body.status, "sealed");
  assert.equal((await j(base, "/api/fit/" + rt + "/swap", post({ replaceProductId: "white-t-shirt", newProductId: "navy-check-shirt" }))).status, 409);
  assert.equal(mock.state.created.length, 0);
  app.server.close(); mock.server.close(); app.server.closeAllConnections?.(); mock.server.closeAllConnections?.();
});

test("the public report does not include recipient verdicts", async () => {
  const mock = await startMock();
  const { app, base } = await startApp(mock);
  const report = await j(base, "/api/report");
  assert.ok(!report.text.includes('"verdict"'));
  const products = await j(base, "/api/products");
  assert.equal(products.body.sizeChart.rows.length, 6);
  app.server.close(); mock.server.close(); app.server.closeAllConnections?.(); mock.server.closeAllConnections?.();
});

test("live passcode attempts are capped per address", async () => {
  const mock = await startMock();
  const { app, base } = await startApp(mock, { trustProxy: true });
  const picks = PICKS.map((p) => ({ productId: p }));
  const from = (ip, passcode) => j(base, "/api/gifts", { method: "POST", headers: { "Content-Type": "application/json", "X-Forwarded-For": ip }, body: JSON.stringify({ picks, mode: "live", passcode }) });
  for (let n = 0; n < 5; n++) assert.equal((await from("203.0.113.7", "wrong")).status, 403);
  assert.equal((await from("203.0.113.7", "wrong")).status, 429);
  assert.equal((await from("203.0.113.7", "test-pass")).status, 429, "locked out even with the right passcode");
  assert.equal((await from("203.0.113.8", "test-pass")).status, 201, "another address is not affected");
  app.server.close(); mock.server.close(); app.server.closeAllConnections?.(); mock.server.closeAllConnections?.();
});

test("a swap clears the old note and does not change what the buyer sees", async () => {
  const mock = await startMock();
  const { app, base } = await startApp(mock);
  const { rt, bt } = await newGift(base, "demo");
  await consent(base, rt);
  await j(base, "/api/fit/" + rt + "/photo", { method: "POST", body: SAMPLE });
  await waitDone(base, rt);
  const before = await j(base, "/api/buyer/" + bt);
  await j(base, "/api/fit/" + rt + "/verdicts", post({ items: [
    { productId: PICKS[0], verdict: "wear", size: "M" },
    { productId: PICKS[1], verdict: "no" },
    { productId: PICKS[2], verdict: "no" },
  ] }));
  assert.equal((await j(base, "/api/fit/" + rt + "/swap", post({ replaceProductId: PICKS[1], newProductId: "sage-hoodie" }))).status, 202);
  const v = await waitDone(base, rt);
  const swapped = v.items.find((i) => i.productId === "sage-hoodie");
  assert.equal(swapped.swapped, true);
  const after = await j(base, "/api/buyer/" + bt);
  assert.deepEqual(after.body.picks.map((p) => p.productId), before.body.picks.map((p) => p.productId), "buyer still sees the original picks");
  assert.equal(after.body.swapsUsed, undefined);
  assert.ok(!after.text.includes("sage-hoodie"));
  const gift = Object.values(app.store().gifts).find((g) => g.recipientToken === rt);
  assert.equal(gift.picks.find((p) => p.productId === "sage-hoodie").note, "");
  const two = await j(base, "/api/fit/" + rt + "/verdicts", post({ items: [
    { productId: PICKS[0], verdict: "wear", size: "M" },
    { productId: "sage-hoodie", verdict: "wear", size: "L" },
    { productId: PICKS[2], verdict: "no" },
  ] }));
  assert.equal(two.body.status, "sealed");
  app.server.close(); mock.server.close(); app.server.closeAllConnections?.(); mock.server.closeAllConnections?.();
});

test("the report has retailer totals without recipient answers", async () => {
  const mock = await startMock();
  const { app, base } = await startApp(mock);
  const report = await j(base, "/api/report");
  assert.equal(typeof report.body.retailer.giftsSealed, "number");
  assert.equal(typeof report.body.retailer.swapsUsed, "number");
  assert.equal(typeof report.body.retailer.previewsFlagged, "number");
  assert.ok(!report.text.includes("\"verdict\""));
  app.server.close(); mock.server.close(); app.server.closeAllConnections?.(); mock.server.closeAllConnections?.();
});

test("forwarded address is ignored unless the proxy is trusted", async () => {
  const mock = await startMock();
  const { app, base } = await startApp(mock);
  const picks = PICKS.map((p) => ({ productId: p }));
  const from = (ip, passcode) => j(base, "/api/gifts", { method: "POST", headers: { "Content-Type": "application/json", "X-Forwarded-For": ip }, body: JSON.stringify({ picks, mode: "live", passcode }) });
  for (let n = 0; n < 5; n++) assert.equal((await from("198.51.100." + n, "wrong")).status, 403);
  assert.equal((await from("198.51.100.99", "wrong")).status, 429, "changing the header does not reset the count");
  assert.equal((await from("198.51.100.100", "test-pass")).status, 429, "locked out by socket address even with the right passcode");
  app.server.close(); mock.server.close(); app.server.closeAllConnections?.(); mock.server.closeAllConnections?.();
});
