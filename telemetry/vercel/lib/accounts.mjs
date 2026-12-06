// GENERATED from telemetry/accounts.mjs by scripts/build-telemetry-vercel.mjs. Do not edit.
// Accounts: Google sign-in + an encrypted backup of each person's Appliqué data.
//
// The extension signs in with chrome.identity (Google) and sends the access
// token. This server asks Google who the token belongs to and that it was
// issued to Appliqué's OAuth client, then reads or writes that person's backup.
// Backups are encrypted with AES-256-GCM (ACCOUNT_KEY) before they reach the
// private Blob store, and stored under a hash of the Google account id.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

export const MAX_BACKUP = 4 * 1024 * 1024; // Vercel functions accept ~4.5 MB bodies
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type, authorization",
  "access-control-allow-methods": "GET, PUT, DELETE, OPTIONS",
};
const send = (res, code, body) => { res.writeHead(code, { "content-type": "application/json", ...CORS }); res.end(JSON.stringify(body)); };

// ---------- Google token check ----------
const cache = new Map(); // token -> {user, until}
/**
 * Who a Google access token belongs to, if it was issued to our client.
 * Uses Google's tokeninfo endpoint: aud/azp must be our client id, the email verified, not expired.
 */
export async function verifyGoogle(token, { clientId, fetchImpl = fetch, now = Date.now() } = {}) {
  if (!token || !clientId) return null;
  const hit = cache.get(token);
  if (hit && hit.until > now) return hit.user;
  const r = await fetchImpl(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(token)}`);
  if (!r.ok) return null;
  const t = await r.json();
  const ours = t.aud === clientId || t.azp === clientId;
  const verified = t.email_verified === true || t.email_verified === "true";
  const exp = Number(t.exp) * 1000;
  if (!ours || !t.sub || !verified || !(exp > now)) return null;
  const user = { sub: String(t.sub), email: String(t.email || "") };
  cache.set(token, { user, until: Math.min(exp, now + 5 * 60_000) });
  if (cache.size > 5000) cache.clear();
  return user;
}

// ---------- encryption ----------
function keyFrom(b64) {
  const k = Buffer.from(String(b64 || ""), "base64");
  if (k.length !== 32) throw new Error("ACCOUNT_KEY must be 32 bytes, base64");
  return k;
}
export function encrypt(obj, b64Key) {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", keyFrom(b64Key), iv);
  const body = Buffer.concat([c.update(JSON.stringify(obj), "utf8"), c.final()]);
  return Buffer.concat([Buffer.from("AQ1"), iv, c.getAuthTag(), body]); // version, iv, tag, ciphertext
}
export function decrypt(buf, b64Key) {
  if (buf.subarray(0, 3).toString() !== "AQ1") throw new Error("unknown backup format");
  const iv = buf.subarray(3, 15), tag = buf.subarray(15, 31), body = buf.subarray(31);
  const d = createDecipheriv("aes-256-gcm", keyFrom(b64Key), iv);
  d.setAuthTag(tag);
  return JSON.parse(Buffer.concat([d.update(body), d.final()]).toString("utf8"));
}

const pathFor = (sub) => `accounts/${createHash("sha256").update(`appliqué:${sub}`).digest("hex")}.bin`;

async function readBody(req, max) {
  if (req.body !== undefined && typeof req.body === "object" && !Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === "string" || Buffer.isBuffer(req.body)) {
    if (Buffer.byteLength(req.body) > max) throw Object.assign(new Error("too large"), { code: 413 });
    return JSON.parse(String(req.body));
  }
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > max) throw Object.assign(new Error("too large"), { code: 413 }); chunks.push(c); }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

/**
 * GET    /v1/account → {email, backup: {data, updatedAt} | null}
 * PUT    /v1/account  {data, updatedAt} → {ok, updatedAt}
 * DELETE /v1/account → {ok}   (deletes the backup)
 */
export function makeAccountHandler(blob, { clientId = process.env.GOOGLE_CLIENT_ID, key = process.env.ACCOUNT_KEY, verify = verifyGoogle } = {}) {
  return async function account(req, res) {
    try {
      if (req.method === "OPTIONS") { res.writeHead(204, CORS); return res.end(); }
      if (!clientId || !key) return send(res, 503, { error: "accounts are not configured yet" });
      const token = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
      const user = await verify(token, { clientId });
      if (!user) return send(res, 401, { error: "sign in again" });
      const path = pathFor(user.sub);
      if (req.method === "GET") {
        const r = await blob.get(path, { access: "private", useCache: false }).catch(() => null);
        if (!r || r.statusCode !== 200 || !r.stream) return send(res, 200, { email: user.email, backup: null });
        const buf = Buffer.from(await new Response(r.stream).arrayBuffer());
        return send(res, 200, { email: user.email, backup: decrypt(buf, key) });
      }
      if (req.method === "PUT") {
        if (Number(req.headers["content-length"] || 0) > MAX_BACKUP) return send(res, 413, { error: "backup too large" });
        let body;
        try { body = await readBody(req, MAX_BACKUP); } catch (e) { return send(res, e.code === 413 ? 413 : 400, { error: e.code === 413 ? "backup too large" : "bad json" }); }
        if (!body || typeof body.data !== "object" || Array.isArray(body.data)) return send(res, 400, { error: "expected {data}" });
        const updatedAt = typeof body.updatedAt === "string" ? body.updatedAt.slice(0, 40) : new Date().toISOString();
        await blob.put(path, encrypt({ data: body.data, updatedAt, email: user.email }, key),
          { access: "private", addRandomSuffix: false, allowOverwrite: true, contentType: "application/octet-stream" });
        return send(res, 200, { ok: true, updatedAt });
      }
      if (req.method === "DELETE") {
        await blob.del(path).catch(() => {});
        return send(res, 200, { ok: true });
      }
      return send(res, 405, { error: "method not allowed" });
    } catch {
      return send(res, 500, { error: "account service failed" });
    }
  };
}
