// Server-side client for the Clothsy try-on API.
// The API key is read from the environment and only ever sent to Clothsy in the Authorization header.
import { randomUUID } from "node:crypto";

export const CLOTHSY_BASE = process.env.CLOTHSY_API_BASE || "https://api.clothsyai.fabricvton.com/api/v1";

export class ClothsyError extends Error {
  constructor(message, code, status) {
    super(message);
    this.code = code || "UNKNOWN";
    this.status = status || 0;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function createClothsy({ apiKey = process.env.CLOTHSY_API_KEY, base = CLOTHSY_BASE, fetchImpl = fetch, pollMs = 2500, timeoutMs = 180000 } = {}) {
  const configured = Boolean(apiKey);

  async function call(method, path, { body, headers = {}, idempotencyKey } = {}) {
    if (!configured) throw new ClothsyError("No try-on key is configured on the server.", "NO_KEY", 0);
    const h = { Authorization: `Bearer ${apiKey}`, ...headers };
    if (idempotencyKey) h["Idempotency-Key"] = idempotencyKey;
    let attempt = 0;
    for (;;) {
      let res;
      try {
        res = await fetchImpl(base + path, { method, headers: h, body });
      } catch (err) {
        if (attempt >= 3) throw new ClothsyError("Could not reach the try-on service.", "NETWORK", 0);
        await sleep(1000 * 2 ** attempt++);
        continue;
      }
      let json = null;
      try { json = await res.json(); } catch { json = null; }
      if (res.ok) return json || {};
      const retryable = [429, 500, 502, 503].includes(res.status);
      if (retryable && attempt < 3) {
        const ra = Number(res.headers.get("retry-after"));
        await sleep(Number.isFinite(ra) && ra > 0 ? Math.min(ra, 15) * 1000 : 1000 * 2 ** attempt);
        attempt++;
        continue;
      }
      throw new ClothsyError((json && json.error) || `Try-on service error ${res.status}`, json && json.code, res.status);
    }
  }

  return {
    configured,
    async account() {
      return call("GET", "/account");
    },
    async uploadImage(bytes, contentType = "image/jpeg", filename = "photo.jpg") {
      const form = new FormData();
      form.append("file", new Blob([bytes], { type: contentType }), filename);
      return call("POST", "/images", { body: form });
    },
    async createTryon({ personImageId, garmentImageId, title, idempotencyKey = randomUUID() }) {
      return call("POST", "/tryons", {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ personImageId, garmentImageId, title, consent: true }),
        idempotencyKey,
      });
    },
    async getTryon(id) {
      return call("GET", `/tryons/${encodeURIComponent(id)}`);
    },
    // Starts one try-on and polls it until it finishes. Returns timing measured on this server.
    async runTryon({ personImageId, garmentImageId, title, idempotencyKey }) {
      const t0 = Date.now();
      const created = await this.createTryon({ personImageId, garmentImageId, title, idempotencyKey });
      let polls = 0;
      for (;;) {
        await sleep(pollMs);
        const state = await this.getTryon(created.id);
        polls++;
        if (state.status === "success") {
          return { id: created.id, status: "success", resultUrl: state.resultUrl, latencyMs: Date.now() - t0, polls };
        }
        if (state.status === "failed") {
          return { id: created.id, status: "failed", message: state.message || "The try-on did not finish.", latencyMs: Date.now() - t0, polls };
        }
        if (Date.now() - t0 > timeoutMs) {
          return { id: created.id, status: "failed", message: "The try-on took too long.", latencyMs: Date.now() - t0, polls };
        }
      }
    },
    async download(url) {
      const res = await fetchImpl(url);
      if (!res.ok) throw new ClothsyError("Could not download the result image.", "DOWNLOAD_FAILED", res.status);
      return { bytes: Buffer.from(await res.arrayBuffer()), contentType: res.headers.get("content-type") || "image/jpeg" };
    },
  };
}
