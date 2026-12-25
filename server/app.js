// Giftproof server. Node 20+ with no runtime dependencies.
import http from "node:http";
import { randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PRODUCTS, SIZES, SIZE_CHART, productById } from "./products.js";
import { createClothsy, ClothsyError } from "./clothsy.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = path.join(ROOT, "public");
const DEMO = path.join(ROOT, "demo-cache");
const MAX_BODY = 6 * 1024 * 1024;
const LIVE_CREDIT_FLOOR = Number(process.env.LIVE_CREDIT_FLOOR ?? 3);
const MAX_RUN_RETRIES = Number(process.env.MAX_RUN_RETRIES ?? 1);
const IMAGE_TTL_MS = 24 * 60 * 60 * 1000;

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml", ".json": "application/json" };

const token = () => randomBytes(18).toString("base64url");

function readCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
const claimCookieName = (g) => "gp_claim_" + g.id.replace(/-/g, "");
function sameSecret(a, b) {
  if (!a || !b) return false;
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

function runPhotoCheck(file) {
  return new Promise((resolve) => {
    const p = spawn("python3", [path.join(ROOT, "scripts", "photo_check.py"), file]);
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.on("close", () => {
      try { resolve(JSON.parse(out)); } catch { resolve({ ok: false, problems: ["The photo could not be checked."] }); }
    });
    p.on("error", () => resolve({ ok: false, problems: ["The photo check is not available on this server."] }));
  });
}

function sniffImage(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  return null;
}

// Re-encodes an upload to JPEG so camera metadata such as location is dropped before it leaves this server.
function normalizePhoto(input, output) {
  return new Promise((resolve, reject) => {
    const code = [
      "import sys",
      "from PIL import Image, ImageOps",
      "im = ImageOps.exif_transpose(Image.open(sys.argv[1])).convert('RGB')",
      "if max(im.size) > 1600:",
      "    s = 1600 / max(im.size)",
      "    im = im.resize((round(im.width * s), round(im.height * s)))",
      "im.save(sys.argv[2], 'JPEG', quality=90)",
    ].join("\n");
    const p = spawn("python3", ["-c", code, input, output]);
    p.on("close", (c) => (c === 0 ? resolve() : reject(new Error("normalize failed"))));
    p.on("error", reject);
  });
}

function median(nums) {
  if (!nums.length) return null;
  const s = [...nums].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

export function createApp(options = {}) {
  const dataDir = options.dataDir || process.env.DATA_DIR || path.join(ROOT, "data");
  const clothsy = options.clothsy || createClothsy();
  const livePasscode = options.livePasscode ?? process.env.LIVE_PASSCODE ?? "";
  const passcodeMaxFailures = Number(options.passcodeMaxFailures ?? 5);
  const passcodeWindowMs = Number(options.passcodeWindowMs ?? 15 * 60 * 1000);
  const passcodeFailures = new Map();
  // X-Forwarded-For is only trusted when the server runs behind a proxy that sets it (TRUST_PROXY=1).
  const trustProxy = options.trustProxy ?? /^(1|true|yes)$/i.test(String(process.env.TRUST_PROXY || ""));
  function clientAddress(req) {
    const fwd = trustProxy ? String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() : "";
    return fwd || req.socket.remoteAddress || "unknown";
  }
  function recentFailures(addr) {
    const now = Date.now();
    const list = (passcodeFailures.get(addr) || []).filter((t) => now - t < passcodeWindowMs);
    if (list.length) passcodeFailures.set(addr, list); else passcodeFailures.delete(addr);
    return list;
  }
  const demoTimeScale = () => Number(options.demoTimeScale ?? process.env.DEMO_TIME_SCALE ?? 1);
  const storeFile = path.join(dataDir, "store.json");
  const resultsDir = path.join(dataDir, "results");
  const uploadsDir = path.join(dataDir, "uploads");
  fs.mkdirSync(resultsDir, { recursive: true });
  fs.mkdirSync(uploadsDir, { recursive: true });

  let store = { gifts: {}, runs: [] };
  try { store = JSON.parse(fs.readFileSync(storeFile, "utf8")); } catch { /* fresh start */ }
  try {
    const recorded = JSON.parse(fs.readFileSync(path.join(DEMO, "recorded-runs.json"), "utf8"));
    for (const r of recorded) if (!store.runs.some((x) => x.id === r.id)) store.runs.push(r);
  } catch { /* no recorded runs */ }
  let saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      fs.writeFileSync(storeFile + ".tmp", JSON.stringify(store, null, 2));
      fs.renameSync(storeFile + ".tmp", storeFile);
    }, 50);
  }

  // At most MAX_RUN_RETRIES automatic retries per run, so one bad run cannot use more than 3 + MAX_RUN_RETRIES credits.
  function takeRetry(run) {
    if ((run.retries || 0) >= MAX_RUN_RETRIES) return false;
    run.retries = (run.retries || 0) + 1;
    return true;
  }

  const demoManifest = () => {
    try { return JSON.parse(fs.readFileSync(path.join(DEMO, "manifest.json"), "utf8")); } catch { return null; }
  };

  function findByRecipient(t) {
    return Object.values(store.gifts).find((g) => g.recipientToken === t) || null;
  }
  function findByBuyer(t) {
    return Object.values(store.gifts).find((g) => g.buyerToken === t) || null;
  }

  // The recipient link belongs to the first browser that consents. Other browsers get "already claimed".
  function isClaimHolder(req, g) {
    if (!g.claimSecret) return true;
    return sameSecret(readCookies(req)[claimCookieName(g)], g.claimSecret);
  }
  function claimedResponse(res) {
    return send(res, 403, { error: "This fitting room was already claimed by another browser.", claimed: true });
  }

  function logEvent(g, text) {
    g.events.push({ at: new Date().toISOString(), text });
  }

  // Starts a run of three try-ons in parallel (live) or replays the saved results (demo).
  async function startRun(g, photoPath) {
    const run = {
      id: randomUUID(),
      giftId: g.id,
      mode: g.mode,
      startedAt: new Date().toISOString(),
      items: g.picks.map((p) => ({ productId: p.productId, status: "pending", latencyMs: null, flagged: false })),
      creditsBefore: null,
      creditsAfter: null,
      creditsUsed: null,
      totalMs: null,
      error: null,
    };
    store.runs.push(run);
    g.runId = run.id;
    g.status = "rendering";
    save();
    const t0 = Date.now();

    if (g.mode === "demo") {
      const manifest = demoManifest();
      if (!manifest) {
        run.error = "No saved demo results are available.";
        g.status = "failed";
        save();
        return;
      }
      run.replayOf = manifest.runId || null;
      run.recordedAt = manifest.recordedAt || null;
      await Promise.all(run.items.map(async (item, i) => {
        const saved = manifest.items.find((m) => m.productId === item.productId);
        if (!saved) { item.status = "failed"; item.message = "No saved result for this item."; return; }
        const wait = Math.min(saved.latencyMs || 1000, 60000) * demoTimeScale();
        await new Promise((r) => setTimeout(r, wait));
        if (saved.needsFreshLiveRun) {
          // The store item changed after this preview was saved, so the replay shows the product photo until a fresh live run is saved.
          item.status = "success";
          item.productPhoto = true;
          item.needsFreshLiveRun = true;
          item.file = null;
          item.latencyMs = null;
          item.finishedAt = new Date().toISOString();
          save();
          return;
        }
        const ext = path.extname(saved.file) || ".jpg";
        const dest = path.join(resultsDir, `${g.id}-${item.productId}${ext}`);
        fs.copyFileSync(path.join(DEMO, saved.file), dest);
        item.status = "success";
        item.latencyMs = saved.latencyMs;
        item.file = path.basename(dest);
        item.contentType = MIME[ext] || "image/jpeg";
        item.finishedAt = new Date().toISOString();
        save();
      }));
      run.totalMs = Date.now() - t0;
      run.creditsUsed = 0;
      g.status = run.items.some((i) => i.status === "success") ? "review" : "failed";
      logEvent(g, "Demo replay finished. No credits were used.");
      save();
      return;
    }

    try {
      const acct = await clothsy.account();
      run.creditsBefore = acct.credits;
      if (acct.credits < 3 + LIVE_CREDIT_FLOOR) {
        throw new ClothsyError("Not enough free try-on credits are left for a live run. Use the demo replay instead.", "CREDIT_FLOOR", 402);
      }
      const photoBytes = await fsp.readFile(photoPath);
      const up = await clothsy.uploadImage(photoBytes, "image/jpeg", "recipient.jpg");
      const garmentIds = {};
      for (const p of g.picks) {
        const bytes = await fsp.readFile(path.join(PUBLIC, "garments", `${p.productId}.jpg`));
        const gu = await clothsy.uploadImage(bytes, "image/jpeg", `${p.productId}.jpg`);
        garmentIds[p.productId] = gu.id;
      }
      run.uploadMs = Date.now() - t0;
      run.retries = 0;
      save();
      await Promise.all(run.items.map(async (item) => {
        const product = productById(item.productId);
        const itemT0 = Date.now();
        try {
          let r;
          // A start that fails is retried under the same idempotency key. A try-on that ended as failed is retried under a new key.
          let key = `${run.id}-${item.productId}`;
          for (let attempt = 0; ; attempt++) {
            const attemptT0 = Date.now();
            try {
              r = await clothsy.runTryon({ personImageId: up.id, garmentImageId: garmentIds[item.productId], title: product.title, idempotencyKey: key });
            } catch (err) {
              if (attempt < 1 && ["START_FAILED", "INTERNAL_ERROR", "UNAVAILABLE", "NETWORK"].includes(err.code) && takeRetry(run)) {
                item.retried = true;
                item.firstAttempt = { outcome: "start failed", message: err.message, code: err.code, elapsedMs: Date.now() - attemptT0 };
                continue;
              }
              throw err;
            }
            if (r.status === "failed" && attempt < 1 && takeRetry(run)) {
              item.retried = true;
              item.firstAttempt = { outcome: "failed", message: r.message, code: null, elapsedMs: Date.now() - attemptT0 };
              key = `${run.id}-${item.productId}-r1`;
              continue;
            }
            break;
          }
          item.latencyMs = r.latencyMs;
          item.waitMs = Date.now() - itemT0;
          item.clothsyId = r.id;
          if (r.status === "success") {
            const dl = await clothsy.download(r.resultUrl);
            const ext = dl.contentType.includes("png") ? ".png" : ".jpg";
            const dest = path.join(resultsDir, `${g.id}-${item.productId}${ext}`);
            await fsp.writeFile(dest, dl.bytes);
            item.status = "success";
            item.file = path.basename(dest);
            item.contentType = dl.contentType;
          } else {
            item.status = "failed";
            item.message = r.message;
          }
        } catch (err) {
          item.status = "failed";
          item.message = err instanceof ClothsyError ? err.message : "The try-on failed.";
          item.code = err.code;
          item.waitMs = Date.now() - itemT0;
        }
        item.finishedAt = new Date().toISOString();
        save();
      }));
      run.totalMs = Date.now() - t0;
      try {
        const after = await clothsy.account();
        run.creditsAfter = after.credits;
        run.creditsUsed = run.creditsBefore - after.credits;
      } catch { run.creditsUsed = run.items.filter((i) => i.status === "success").length; }
      g.status = run.items.some((i) => i.status === "success") ? "review" : "failed";
      logEvent(g, "Live try-ons finished.");
    } catch (err) {
      run.error = err.message;
      run.errorCode = err.code || null;
      run.totalMs = Date.now() - t0;
      run.creditsUsed = 0;
      g.status = "failed";
      logEvent(g, "The run could not start.");
    }
    save();
  }

  // Replaces one item and runs a single try-on for it. The other two results stay as they are.
  async function swapRun(g, replaceId, newId) {
    const run = store.runs.find((r) => r.id === g.runId);
    const item = run.items.find((i) => i.productId === replaceId);
    item.productId = newId;
    item.status = "pending";
    item.latencyMs = null;
    item.flagged = false;
    item.file = null;
    item.swapped = true;
    item.message = null;
    item.productPhoto = false;
    save();
    const manifest = g.mode === "demo" ? demoManifest() : null;
    const saved = manifest && manifest.items.find((mi) => mi.productId === newId);
    if (g.mode === "demo" && saved) {
      const wait = Math.min(saved.latencyMs || 1000, 60000) * demoTimeScale();
      await new Promise((r) => setTimeout(r, wait));
      const ext = path.extname(saved.file) || ".jpg";
      const dest = path.join(resultsDir, g.id + "-" + newId + ext);
      fs.copyFileSync(path.join(DEMO, saved.file), dest);
      item.status = "success";
      item.latencyMs = saved.latencyMs;
      item.file = path.basename(dest);
      item.contentType = MIME[ext] || "image/jpeg";
    } else if (g.mode === "demo") {
      // The replay only has saved try-ons for the three recorded items, so the new item is shown as its product photo.
      item.status = "success";
      item.productPhoto = true;
      item.file = null;
      item.latencyMs = null;
    } else {
      try {
        const acct = await clothsy.account();
        if (acct.credits < 1 + LIVE_CREDIT_FLOOR) throw new ClothsyError("Not enough free try-on credits are left for a live swap.", "CREDIT_FLOOR", 402);
        const photoBytes = await fsp.readFile(path.join(uploadsDir, g.id + ".jpg"));
        const up = await clothsy.uploadImage(photoBytes, "image/jpeg", "recipient.jpg");
        const product = productById(newId);
        const bytes = await fsp.readFile(path.join(PUBLIC, "garments", newId + ".jpg"));
        const gu = await clothsy.uploadImage(bytes, "image/jpeg", newId + ".jpg");
        const r = await clothsy.runTryon({ personImageId: up.id, garmentImageId: gu.id, title: product.title, idempotencyKey: run.id + "-swap-" + newId });
        item.latencyMs = r.latencyMs;
        if (r.status === "success") {
          const dl = await clothsy.download(r.resultUrl);
          const ext = dl.contentType.includes("png") ? ".png" : ".jpg";
          const dest = path.join(resultsDir, g.id + "-" + newId + ext);
          await fsp.writeFile(dest, dl.bytes);
          item.status = "success";
          item.file = path.basename(dest);
          item.contentType = dl.contentType;
          run.creditsUsed = (run.creditsUsed || 0) + 1;
        } else {
          item.status = "failed";
          item.message = r.message;
        }
      } catch (err) {
        item.status = "failed";
        item.message = err instanceof ClothsyError ? err.message : "The try-on failed.";
      }
    }
    item.finishedAt = new Date().toISOString();
    g.swapInProgress = false;
    g.status = "review";
    logEvent(g, "Swap finished. The recipient reviews the new item.");
    save();
  }

  function recipientView(g) {
    const run = store.runs.find((r) => r.id === g.runId) || null;
    const showItems = ["review", "short", "sealed", "ordered", "revealed"].includes(g.status);
    const view = {
      status: g.status,
      mode: g.mode,
      consented: g.consented,
      buyerName: g.buyerName,
      createdAt: g.createdAt,
      photoCheck: g.photoCheck || null,
      runError: run && run.error ? run.error : null,
    };
    if (g.status === "rendering" && run) {
      view.progress = run.items.map((i) => ({
        productId: i.productId,
        name: i.name || productById(i.productId).name,
        status: i.status,
        preview: i.status === "success" && (i.file || i.productPhoto) ? `/media/${g.recipientToken}/${i.productId}` : null,
        previewKind: i.productPhoto ? "product" : "tryon",
        needsFreshLiveRun: Boolean(i.needsFreshLiveRun),
        latencyMs: i.latencyMs,
      }));
      view.runStartedAt = run.startedAt;
      view.swapInProgress = Boolean(g.swapInProgress);
    }
    if (showItems) {
      view.items = g.picks.map((p) => {
        const product = productById(p.productId);
        const r = run ? run.items.find((i) => i.productId === p.productId) : null;
        return {
          productId: p.productId,
          name: product.name,
          kind: product.kind,
          productImage: product.image,
          preview: r && r.status === "success" && (r.file || r.productPhoto) ? `/media/${g.recipientToken}/${p.productId}` : null,
          previewKind: r && r.productPhoto ? "product" : "tryon",
          needsFreshLiveRun: Boolean(r && r.needsFreshLiveRun),
          swapped: Boolean(p.swapped),
          latencyMs: r ? r.latencyMs : null,
          message: r && r.status !== "success" ? r.message || "No preview" : null,
          verdict: g.verdicts?.[p.productId]?.verdict || null,
          size: g.verdicts?.[p.productId]?.size || null,
        };
      });
      view.sizes = SIZES;
    }
    if (g.status === "short") view.yesCount = g.yesCount;
    view.swapsUsed = g.swapsUsed || 0;
    view.ordered = Boolean(g.ordered);
    if (g.status === "short") {
      const current = new Set(g.picks.map((x) => x.productId));
      const manifest = g.mode === "demo" ? demoManifest() : null;
      view.swapChoices = PRODUCTS.filter((x) => !current.has(x.id)).map((x) => ({
        id: x.id, name: x.name, image: x.image,
        previewAvailable: g.mode === "live" || Boolean(manifest && manifest.items.some((mi) => mi.productId === x.id)),
      }));
      view.swappable = g.picks.filter((x) => g.verdicts?.[x.productId]?.verdict !== "wear").map((x) => x.productId);
    }
    if (showItems) view.sizeChart = SIZE_CHART;
    if (["sealed", "ordered", "revealed"].includes(g.status)) {
      view.yesCount = g.yesCount;
    }
    if (g.status === "revealed") {
      const p = productById(g.selected);
      view.reveal = { productId: p.id, name: p.name, productImage: p.image, note: g.picks.find((x) => x.productId === p.id).note, swapped: Boolean(g.picks.find((x) => x.productId === p.id).swapped), size: g.verdicts?.[p.id]?.size || null, preview: `/media/${g.recipientToken}/${p.id}` };
    }
    return view;
  }

  function buyerView(g) {
    const labels = {
      invited: "Waiting for the recipient to open the link",
      consented: "The recipient agreed and is adding a photo",
      rendering: "The private fitting room is working",
      review: "The recipient is trying things on",
      short: "Not ready: fewer than two yeses so far",
      failed: "The fitting room could not finish",
      sealed: "Ready: two or more yeses. The gift is sealed.",
      ordered: "Sealed order placed. Waiting for the recipient to open the gift.",
      revealed: "The gift has been opened",
    };
    const view = {
      status: g.status,
      statusText: labels[g.status] || g.status,
      mode: g.mode,
      buyerName: g.buyerName,
      recipientName: g.recipientName,
      picks: (g.originalPicks || g.picks).map((p) => ({ ...productById(p.productId), note: p.note })),
      recipientPath: `/r/${g.recipientToken}`,
      createdAt: g.createdAt,
    };
    view.ordered = Boolean(g.ordered);
    view.canOrder = g.status === "sealed";
    if (g.status === "revealed") {
      const p = productById(g.selected);
      view.reveal = { productId: p.id, name: p.name, productImage: p.image };
    }
    return view;
  }

  // Balance from GET /account, cached for 60 seconds. Reading the account does not use credits.
  let accountCache = { at: 0, credits: null };
  async function accountCredits() {
    if (!clothsy.configured) return null;
    if (Date.now() - accountCache.at < 60000) return accountCache.credits;
    try {
      const acct = await clothsy.account();
      accountCache = { at: Date.now(), credits: typeof acct.credits === "number" ? acct.credits : null };
    } catch {
      accountCache = { at: Date.now(), credits: null };
    }
    return accountCache.credits;
  }

  async function reportView() {
    const manifest = demoManifest();
    const creditsNow = await accountCredits();
    const runs = store.runs.filter((r) => r.totalMs != null).map((r) => ({
      runId: r.id.slice(0, 8),
      mode: r.mode,
      startedAt: r.startedAt,
      uploadMs: r.uploadMs ?? null,
      totalMs: r.totalMs,
      creditsBefore: r.creditsBefore,
      creditsAfter: r.creditsAfter,
      creditsUsed: r.creditsUsed,
      error: r.error,
      items: r.items.map((i) => ({
        productId: i.productId,
        name: i.name || productById(i.productId).name,
        status: i.status,
        latencyMs: i.latencyMs,
        flagged: Boolean(i.flagged),
        retried: Boolean(i.retried),
        firstAttempt: i.firstAttempt || null,
        waitMs: i.waitMs ?? null,
      })),
      recorded: Boolean(r.recorded),
      itemCount: r.items.length,
    }));
    const live = runs.filter((r) => r.mode === "live");
    const liveLat = live.flatMap((r) => r.items.filter((i) => i.status === "success" && i.latencyMs != null).map((i) => i.latencyMs));
    const liveItems = live.flatMap((r) => r.items);
    return {
      liveAvailable: clothsy.configured,
      liveCreditFloor: LIVE_CREDIT_FLOOR,
      creditsNow,
      demo: manifest ? { recordedAt: manifest.recordedAt, source: manifest.source || null } : null,
      retailer: {
        giftsSealed: Object.values(store.gifts).filter((g) => g.sealedAt).length,
        swapsUsed: Object.values(store.gifts).reduce((n, g) => n + (g.swapsUsed || 0), 0),
        previewsFlagged: liveItems.filter((i) => i.flagged).length,
      },
      summary: {
        liveRuns: live.length,
        demoReplays: runs.length - live.length,
        liveTryons: liveLat.length,
        medianLatencyMs: median(liveLat),
        slowestLatencyMs: liveLat.length ? Math.max(...liveLat) : null,
        fastestLatencyMs: liveLat.length ? Math.min(...liveLat) : null,
        flagged: liveItems.filter((i) => i.flagged).length,
        failed: liveItems.filter((i) => i.status === "failed").length,
        retried: liveItems.filter((i) => i.retried).length,
        medianRunTotalMs: median(live.filter((r) => r.items.length > 1 && r.totalMs != null).map((r) => r.totalMs)),
        creditsUsedLive: live.reduce((a, r) => a + (r.creditsUsed || 0), 0),
      },
      runs: live.reverse(),
      demoReplayList: runs.filter((r) => r.mode !== "live").map((r) => ({ runId: r.runId, startedAt: r.startedAt, totalMs: r.totalMs })).reverse(),
    };
  }

  async function readBody(req) {
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > MAX_BODY) throw Object.assign(new Error("Too large"), { status: 413 });
      chunks.push(c);
    }
    return Buffer.concat(chunks);
  }
  async function readJson(req) {
    const b = await readBody(req);
    if (!b.length) return {};
    try { return JSON.parse(b.toString("utf8")); } catch { throw Object.assign(new Error("Bad JSON"), { status: 400 }); }
  }
  function send(res, status, body, headers = {}) {
    const data = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers });
    res.end(data);
  }
  function fail(res, status, message) { send(res, status, { error: message }); }

  async function serveStatic(req, res, urlPath) {
    let rel = decodeURIComponent(urlPath);
    if (rel === "/" ) rel = "/index.html";
    if (/^\/(r|b)\/[A-Za-z0-9_-]+$/.test(rel)) rel = rel.startsWith("/r/") ? "/recipient.html" : "/buyer.html";
    if (rel === "/report") rel = "/report.html";
    const file = path.normalize(path.join(PUBLIC, rel));
    if (!file.startsWith(PUBLIC)) return fail(res, 403, "Forbidden");
    try {
      const st = await fsp.stat(file);
      if (!st.isFile()) throw new Error("not a file");
      const body = await fsp.readFile(file);
      res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream", "X-Content-Type-Options": "nosniff" });
      res.end(body);
    } catch {
      fail(res, 404, "Not found");
    }
  }

  async function handle(req, res) {
    const url = new URL(req.url, "http://localhost");
    const p = url.pathname;
    const m = req.method;

    if (p === "/api/products" && m === "GET") return send(res, 200, { products: PRODUCTS, sizes: SIZES, sizeChart: SIZE_CHART });
    if (p === "/api/config" && m === "GET") {
      const manifest = demoManifest();
      return send(res, 200, { liveAvailable: clothsy.configured, liveNeedsPasscode: true, demoAvailable: Boolean(manifest), demoItems: manifest ? manifest.items.map((i) => i.productId) : [] });
    }

    if (p === "/api/gifts" && m === "POST") {
      const body = await readJson(req);
      const picks = Array.isArray(body.picks) ? body.picks : [];
      if (picks.length !== 3) return fail(res, 400, "Pick exactly 3 items.");
      const ids = picks.map((x) => x && x.productId);
      if (new Set(ids).size !== 3 || ids.some((id) => !productById(id))) return fail(res, 400, "Pick 3 different items from the store.");
      const mode = body.mode === "live" ? "live" : "demo";
      if (mode === "live" && !clothsy.configured) return fail(res, 400, "Live try-on is not configured on this server.");
      if (mode === "live") {
        if (!livePasscode) return fail(res, 403, "Live try-on is switched off on this server. Use the demo replay.");
        const addr = clientAddress(req);
        if (recentFailures(addr).length >= passcodeMaxFailures) return fail(res, 429, "Too many wrong passcode attempts. Try again later, or use the demo replay.");
        if (!sameSecret(String(body.passcode || ""), livePasscode)) {
          passcodeFailures.set(addr, [...recentFailures(addr), Date.now()]);
          return fail(res, 403, "The live try-on passcode is missing or wrong.");
        }
        passcodeFailures.delete(addr);
      }
      if (mode === "demo") {
        const manifest = demoManifest();
        if (!manifest) return fail(res, 400, "No saved demo results are available.");
        const saved = manifest.items.map((i) => i.productId).sort().join(",");
        if ([...ids].sort().join(",") !== saved) return fail(res, 400, "The demo replay only covers the three saved items.");
      }
      const g = {
        id: randomUUID(),
        buyerToken: token(),
        recipientToken: token(),
        buyerName: String(body.buyerName || "").slice(0, 60),
        recipientName: String(body.recipientName || "").slice(0, 60),
        picks: picks.map((x) => ({ productId: x.productId, note: String(x.note || "").slice(0, 200) })),
        originalPicks: picks.map((x) => ({ productId: x.productId, note: String(x.note || "").slice(0, 200) })),
        mode,
        status: "invited",
        consented: false,
        verdicts: {},
        selected: null,
        createdAt: new Date().toISOString(),
        events: [],
      };
      logEvent(g, "Gift created.");
      store.gifts[g.id] = g;
      save();
      return send(res, 201, { buyerPath: `/b/${g.buyerToken}`, recipientPath: `/r/${g.recipientToken}`, mode });
    }

    let mm;
    if ((mm = p.match(/^\/api\/buyer\/([A-Za-z0-9_-]+)\/order$/)) && m === "POST") {
      const g = findByBuyer(mm[1]);
      if (!g) return fail(res, 404, "Gift not found.");
      if (g.ordered) return send(res, 200, buyerView(g));
      if (g.status !== "sealed") return fail(res, 409, "The gift is not ready for a sealed order yet.");
      g.ordered = true;
      g.orderedAt = new Date().toISOString();
      g.status = "ordered";
      logEvent(g, "Buyer placed the sealed order.");
      save();
      return send(res, 200, buyerView(g));
    }
    if ((mm = p.match(/^\/api\/buyer\/([A-Za-z0-9_-]+)$/)) && m === "GET") {
      const g = findByBuyer(mm[1]);
      if (!g) return fail(res, 404, "Gift not found.");
      return send(res, 200, buyerView(g));
    }

    if ((mm = p.match(/^\/api\/fit\/([A-Za-z0-9_-]+)$/)) && m === "GET") {
      const g = findByRecipient(mm[1]);
      if (!g) return fail(res, 404, "This link is not valid.");
      if (!isClaimHolder(req, g)) return claimedResponse(res);
      return send(res, 200, recipientView(g));
    }

    if ((mm = p.match(/^\/api\/fit\/([A-Za-z0-9_-]+)\/consent$/)) && m === "POST") {
      const g = findByRecipient(mm[1]);
      if (!g) return fail(res, 404, "This link is not valid.");
      const body = await readJson(req);
      if (body.adult !== true || body.consent !== true) return fail(res, 400, "Please confirm you are an adult and agree to the try-on.");
      if (!isClaimHolder(req, g)) return claimedResponse(res);
      const headers = {};
      if (!g.claimSecret) {
        g.claimSecret = token();
        headers["Set-Cookie"] = claimCookieName(g) + "=" + g.claimSecret + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400" + (req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "");
        logEvent(g, "Fitting room claimed by the first browser to consent.");
      }
      if (g.status === "invited") {
        g.consented = true;
        g.consentedAt = new Date().toISOString();
        g.status = "consented";
        logEvent(g, "Recipient confirmed adult and consented.");
      }
      save();
      return send(res, 200, recipientView(g), headers);
    }

    if ((mm = p.match(/^\/api\/fit\/([A-Za-z0-9_-]+)\/(check|photo)$/)) && m === "POST") {
      const g = findByRecipient(mm[1]);
      if (!g) return fail(res, 404, "This link is not valid.");
      if (!isClaimHolder(req, g)) return claimedResponse(res);
      if (!g.consented) return fail(res, 403, "Consent is needed before a photo is accepted.");
      if (!["consented", "failed"].includes(g.status)) return fail(res, 409, "A photo has already been used for this fitting room.");
      const buf = await readBody(req);
      const type = sniffImage(buf);
      if (!type) return fail(res, 415, "Use a JPEG or PNG photo.");
      if (buf.length > 4 * 1024 * 1024) return fail(res, 413, "The photo is larger than 4 MB.");
      const raw = path.join(uploadsDir, `${g.id}-raw`);
      await fsp.writeFile(raw, buf);
      const check = await runPhotoCheck(raw);
      g.photoCheck = { ...check, checkedAt: new Date().toISOString() };
      save();
      if (!check.ok) return send(res, 422, { error: "The photo did not pass the quality check.", check });
      if (mm[2] === "check") return send(res, 200, { check });
      if (g.mode === "demo") {
        const manifest = demoManifest();
        const sample = await fsp.readFile(path.join(PUBLIC, "samples", "recipient.jpg"));
        const same = manifest && Buffer.compare(sample, buf) === 0;
        if (!same) {
          return send(res, 422, { error: "Demo replay only works with the sample photo, because the saved results show that person. Use the sample photo, or start a live gift.", check });
        }
      }
      const photo = path.join(uploadsDir, `${g.id}.jpg`);
      await normalizePhoto(raw, photo);
      await fsp.rm(raw, { force: true });
      logEvent(g, "Photo passed the quality check.");
      startRun(g, photo).catch((err) => { g.status = "failed"; save(); });
      return send(res, 202, { status: "rendering", check });
    }

    if ((mm = p.match(/^\/api\/fit\/([A-Za-z0-9_-]+)\/swap$/)) && m === "POST") {
      const g = findByRecipient(mm[1]);
      if (!g) return fail(res, 404, "This link is not valid.");
      if (!isClaimHolder(req, g)) return claimedResponse(res);
      if (g.status !== "short") return fail(res, 409, "A swap is only offered when fewer than two items got a yes.");
      if ((g.swapsUsed || 0) >= 1) return fail(res, 409, "This fitting room already used its one swap.");
      const body = await readJson(req);
      const replaceId = String(body.replaceProductId || "");
      const newId = String(body.newProductId || "");
      const pick = g.picks.find((x) => x.productId === replaceId);
      if (!pick) return fail(res, 400, "Choose one of the current items to swap out.");
      if (g.verdicts?.[replaceId]?.verdict === "wear") return fail(res, 400, "Keep the item you said yes to. Swap one of the others.");
      if (!productById(newId) || g.picks.some((x) => x.productId === newId)) return fail(res, 400, "Choose a different item from the store.");
      g.swapsUsed = (g.swapsUsed || 0) + 1;
      g.swapHistory = [...(g.swapHistory || []), { replaced: replaceId, added: newId, at: new Date().toISOString() }];
      pick.productId = newId;
      pick.swapped = true;
      pick.note = "";
      g.swapInProgress = true;
      g.status = "rendering";
      logEvent(g, "Recipient swapped one item.");
      save();
      swapRun(g, replaceId, newId).catch(() => { g.status = "short"; g.swapInProgress = false; save(); });
      return send(res, 202, { status: "rendering" });
    }

    if ((mm = p.match(/^\/api\/fit\/([A-Za-z0-9_-]+)\/verdicts$/)) && m === "POST") {
      const g = findByRecipient(mm[1]);
      if (!g) return fail(res, 404, "This link is not valid.");
      if (!isClaimHolder(req, g)) return claimedResponse(res);
      if (!["review", "short"].includes(g.status)) return fail(res, 409, "The previews are not ready for a verdict.");
      const body = await readJson(req);
      const list = Array.isArray(body.items) ? body.items : [];
      const run = store.runs.find((r) => r.id === g.runId);
      const verdicts = {};
      for (const pick of g.picks) {
        const v = list.find((x) => x && x.productId === pick.productId);
        const r = run.items.find((i) => i.productId === pick.productId);
        if (!v && r.status !== "success") { verdicts[pick.productId] = { verdict: "no", size: null }; r.flagged = false; continue; }
        if (!v) return fail(res, 400, "Give a verdict for each item.");
        if (!["wear", "no", "inaccurate"].includes(v.verdict)) return fail(res, 400, "Unknown verdict.");
        if (r.status !== "success" && v.verdict === "wear") return fail(res, 400, "An item without a preview cannot get a yes.");
        if (v.verdict === "wear" && !SIZES.includes(v.size)) return fail(res, 400, "Pick a size for each item you would wear.");
        verdicts[pick.productId] = { verdict: v.verdict, size: SIZES.includes(v.size) ? v.size : null };
        r.flagged = v.verdict === "inaccurate";
      }
      g.verdicts = verdicts;
      const yes = Object.entries(verdicts).filter(([, v]) => v.verdict === "wear").map(([id]) => id);
      g.yesCount = yes.length;
      if (yes.length >= 2) {
        g.selected = yes[randomInt(yes.length)];
        g.status = "sealed";
        g.sealedAt = new Date().toISOString();
        logEvent(g, "Two-yes rule met. One approved item was sealed.");
      } else {
        g.status = "short";
        logEvent(g, "Fewer than two yeses.");
      }
      save();
      return send(res, 200, recipientView(g));
    }

    if ((mm = p.match(/^\/api\/fit\/([A-Za-z0-9_-]+)\/reveal$/)) && m === "POST") {
      const g = findByRecipient(mm[1]);
      if (!g) return fail(res, 404, "This link is not valid.");
      if (!isClaimHolder(req, g)) return claimedResponse(res);
      if (!g.ordered) return fail(res, 409, "The sender has not placed the sealed order yet.");
      if (!["ordered", "revealed"].includes(g.status)) return fail(res, 409, "There is no sealed gift to open yet.");
      if (g.status === "ordered") { g.status = "revealed"; g.revealedAt = new Date().toISOString(); logEvent(g, "Gift opened."); save(); }
      return send(res, 200, recipientView(g));
    }

    // Result images are only served to the holder of the recipient link.
    if ((mm = p.match(/^\/media\/([A-Za-z0-9_-]+)\/([a-z0-9-]+)$/)) && m === "GET") {
      const g = findByRecipient(mm[1]);
      if (!g) return fail(res, 404, "Not found");
      if (!isClaimHolder(req, g)) return fail(res, 403, "Not found");
      const run = store.runs.find((r) => r.id === g.runId);
      const item = run && run.items.find((i) => i.productId === mm[2]);
      if (item && item.productPhoto) {
        const body = await fsp.readFile(path.join(PUBLIC, "garments", item.productId + ".jpg"));
        res.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=300" });
        return res.end(body);
      }
      if (!item || !item.file) return fail(res, 404, "Not found");
      const body = await fsp.readFile(path.join(resultsDir, item.file));
      res.writeHead(200, { "Content-Type": item.contentType || "image/jpeg", "Cache-Control": "private, max-age=300" });
      return res.end(body);
    }

    if (p === "/api/report" && m === "GET") return send(res, 200, await reportView());

    if (p.startsWith("/api/")) return fail(res, 404, "Not found");
    if (m !== "GET") return fail(res, 405, "Method not allowed");
    return serveStatic(req, res, p);
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      if (!res.headersSent) fail(res, err.status || 500, err.status ? err.message : "Something went wrong.");
      else res.end();
    });
  });

  // Removes recipient photos and result images older than 24 hours.
  async function cleanup() {
    const cutoff = Date.now() - IMAGE_TTL_MS;
    for (const dir of [uploadsDir, resultsDir]) {
      for (const f of await fsp.readdir(dir).catch(() => [])) {
        const fp = path.join(dir, f);
        const st = await fsp.stat(fp).catch(() => null);
        if (st && st.mtimeMs < cutoff) await fsp.rm(fp, { force: true });
      }
    }
  }

  return { server, store: () => store, cleanup, dataDir };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.PORT || 3000);
  const app = createApp();
  app.server.listen(port, () => {
    console.log(`Giftproof running at http://localhost:${port}`);
    console.log(`Live try-on: ${process.env.CLOTHSY_API_KEY ? "key loaded" : "no key, demo replay only"}`);
  });
  setInterval(() => app.cleanup(), 60 * 60 * 1000).unref();
}
