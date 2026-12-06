// Accounts: token check, encrypted backup, and what the extension backs up.
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { verifyGoogle, encrypt, decrypt, makeAccountHandler } from "../telemetry/accounts.mjs";
import { backupPayload, shouldRestore, accessGate } from "../src/account.js";

const KEY = randomBytes(32).toString("base64");
const CLIENT = "123-abc.apps.googleusercontent.com";

test("encryption round-trips and rejects a wrong key", () => {
  const buf = encrypt({ data: { profile: { email: "a@b.c" } } }, KEY);
  assert.ok(!buf.toString("utf8").includes("a@b.c"), "stored bytes are not readable");
  assert.deepEqual(decrypt(buf, KEY), { data: { profile: { email: "a@b.c" } } });
  assert.throws(() => decrypt(buf, randomBytes(32).toString("base64")));
});

test("only tokens issued to our client, with a verified email, are accepted", async () => {
  const google = (info) => async () => ({ ok: true, json: async () => info });
  const ok = { aud: CLIENT, sub: "42", email: "x@gmail.com", email_verified: "true", exp: String(Math.floor(Date.now() / 1000) + 600) };
  assert.deepEqual(await verifyGoogle("t1", { clientId: CLIENT, fetchImpl: google(ok) }), { sub: "42", email: "x@gmail.com" });
  assert.equal(await verifyGoogle("t2", { clientId: CLIENT, fetchImpl: google({ ...ok, aud: "someone-else", azp: "someone-else" }) }), null);
  assert.equal(await verifyGoogle("t3", { clientId: CLIENT, fetchImpl: google({ ...ok, email_verified: "false" }) }), null);
  assert.equal(await verifyGoogle("t4", { clientId: CLIENT, fetchImpl: google({ ...ok, exp: "1" }) }), null);
  assert.equal(await verifyGoogle("t5", { clientId: CLIENT, fetchImpl: async () => ({ ok: false }) }), null);
});

function fakeBlob() {
  const files = new Map();
  return {
    files,
    put: async (p, body) => void files.set(p, Buffer.from(body)),
    get: async (p) => (files.has(p) ? { statusCode: 200, stream: new Blob([files.get(p)]).stream() } : null),
    del: async (p) => void files.delete(p),
  };
}
function call(handler, method, { token = "good", body } = {}) {
  return new Promise((resolve) => {
    const req = { method, headers: { authorization: `Bearer ${token}`, "content-length": body ? String(JSON.stringify(body).length) : "0" }, body };
    const res = { code: 0, writeHead(c) { this.code = c; }, end(b) { resolve({ code: this.code, json: b ? JSON.parse(b) : null }); } };
    handler(req, res);
  });
}

test("account API: back up, read back, delete; strangers get nothing", async () => {
  const blob = fakeBlob();
  const verify = async (t) => (t === "good" ? { sub: "42", email: "x@gmail.com" } : t === "other" ? { sub: "7", email: "o@gmail.com" } : null);
  const h = makeAccountHandler(blob, { clientId: CLIENT, key: KEY, verify });
  assert.equal((await call(h, "GET", { token: "bad" })).code, 401);
  assert.deepEqual((await call(h, "GET")).json, { email: "x@gmail.com", backup: null });
  assert.equal((await call(h, "PUT", { body: { data: { profile: { firstName: "Ada" } }, updatedAt: "2026-12-05T00:00:00Z" } })).code, 200);
  const [stored] = [...blob.files.values()];
  assert.ok(!stored.includes("Ada"), "encrypted at rest");
  assert.equal((await call(h, "GET")).json.backup.data.profile.firstName, "Ada");
  assert.equal((await call(h, "GET", { token: "other" })).json.backup, null, "another account can't see it");
  assert.equal((await call(h, "DELETE")).code, 200);
  assert.equal((await call(h, "GET")).json.backup, null);
  assert.equal((await call(makeAccountHandler(blob, { clientId: "", key: KEY, verify }), "GET")).code, 503, "not configured yet");
});

test("backup leaves out posting text; restore only into an empty browser; sign-in gate", () => {
  const p = backupPayload({ profile: { email: "a" }, settings: { apiKey: "sk-secret" }, jobs: { j1: { id: "j1", posting: { title: "T", description: "long", sections: [1] }, summary: { summary: "s" } } } });
  assert.equal(p.settings, undefined, "settings and API keys are never backed up");
  assert.deepEqual(p.jobs.j1.posting, { title: "T" });
  assert.equal(p.jobs.j1.summary.summary, "s");
  assert.equal(shouldRestore({}, { data: { profile: { email: "a" } } }), true);
  assert.equal(shouldRestore({ profile: { email: "mine" } }, { data: { profile: { email: "a" } } }), false);
  assert.equal(accessGate({ allowed: true }, null, true).reason, "signin");
  assert.equal(accessGate({ allowed: true }, null, false).allowed, true, "builds without an OAuth client aren't locked");
  assert.equal(accessGate({ allowed: false }, { email: "a" }, true).reason, "consent");
});
