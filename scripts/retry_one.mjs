// Retries a single try-on for one garment through the Clothsy API and records the measured latency.
// Usage: node --env-file=.env scripts/retry_one.mjs <photo.jpg> <productId> <out.jpg>
import fs from "node:fs";
import { createClothsy } from "../server/clothsy.js";
import { productById } from "../server/products.js";

const [photo, productId, out] = process.argv.slice(2);
const c = createClothsy({ pollMs: 2500 });
const before = (await c.account()).credits;
const product = productById(productId);
const t0 = Date.now();
const up = await c.uploadImage(fs.readFileSync(photo), "image/jpeg", "recipient.jpg");
const gu = await c.uploadImage(fs.readFileSync("public/garments/" + productId + ".jpg"), "image/jpeg", productId + ".jpg");
const r = await c.runTryon({ personImageId: up.id, garmentImageId: gu.id, title: product.title });
const total = Date.now() - t0;
if (r.status === "success") {
  const dl = await c.download(r.resultUrl);
  fs.writeFileSync(out, dl.bytes);
}
const after = (await c.account()).credits;
const rec = { productId, status: r.status, latencyMs: r.latencyMs, totalWithUploadsMs: total, polls: r.polls, message: r.message || null, creditsBefore: before, creditsAfter: after, finishedAt: new Date().toISOString() };
console.log(JSON.stringify(rec));
