// Put the Chrome Web Store public key and the Google OAuth client id into
// manifest.json (docs/PUBLISHING.md, steps 3 and 5).
//   node scripts/set-oauth.mjs --key "MIIBIjANBg…"            (from Package → View public key)
//   node scripts/set-oauth.mjs --client-id "123-abc.apps.googleusercontent.com"
// Prints the extension ID the key gives, to compare with the dashboard's Item ID.
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";

const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const key = arg("--key")?.replace(/-----(BEGIN|END) PUBLIC KEY-----|\s+/g, "");
const clientId = arg("--client-id")?.trim();
if (!key && !clientId) { console.error("Give --key and/or --client-id"); process.exit(1); }
if (clientId && !/^[\w-]+\.apps\.googleusercontent\.com$/.test(clientId)) { console.error("That doesn't look like an OAuth client id (…apps.googleusercontent.com)"); process.exit(1); }

/** Chrome's extension ID: first 32 hex digits of sha256(public key DER), written with a–p. */
export const extensionId = (b64) => [...createHash("sha256").update(Buffer.from(b64, "base64")).digest("hex").slice(0, 32)].map((h) => String.fromCharCode(97 + parseInt(h, 16))).join("");

const path = new URL("../manifest.json", import.meta.url);
const m = JSON.parse(readFileSync(path, "utf8"));
if (key) { m.key = key; console.log(`key set; extension ID will be ${extensionId(key)}`); }
if (clientId) { m.oauth2 = { client_id: clientId, scopes: ["https://www.googleapis.com/auth/userinfo.email", "https://www.googleapis.com/auth/userinfo.profile"] }; console.log("oauth2 client id set"); }
writeFileSync(path, JSON.stringify(m, null, 2) + "\n");
