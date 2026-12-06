// Google sign-in and the encrypted backup of your Appliqué data (service worker).
// Sign-in uses chrome.identity with the OAuth client in manifest.json "oauth2";
// the server (telemetry/accounts.mjs) checks the token with Google.
// Backed up: profile, resume, cover letter, remembered answers and saved jobs
// (without the posting text). Never backed up: settings, API keys, tokens.
import { TELEMETRY_URL } from "./config.js";

export const ACCOUNT_URL = TELEMETRY_URL.replace(/\/v1\/events$/, "/v1/account");
export const SYNC_KEYS = ["profile", "resume", "coverLetter", "learned", "jobs"];

/** True once the extension has an OAuth client id (see docs/PUBLISHING.md). */
export const loginReady = (manifest = chrome.runtime.getManifest()) => !!manifest.oauth2?.client_id && !/YOUR_CLIENT_ID/.test(manifest.oauth2.client_id);

/**
 * Beta rule: metrics accepted and, once sign-in is set up in this build,
 * signed in with Google. Returns {allowed, reason: "consent"|"signin"|null}.
 */
export function accessGate(metrics, account, ready) {
  if (!metrics.allowed) return { ...metrics, reason: "consent" };
  if (ready && !account) return { ...metrics, allowed: false, reason: "signin" };
  return { ...metrics, reason: null };
}

/** What goes to the server: saved jobs keep their summary and facts, not the full posting text. */
export function backupPayload(store) {
  const data = {};
  for (const k of SYNC_KEYS) if (store[k] !== undefined) data[k] = store[k];
  if (data.jobs) {
    data.jobs = Object.fromEntries(Object.entries(data.jobs).map(([id, j]) => {
      const { description, sections, ...posting } = j.posting || {};
      // Tailored PDFs stay in this browser (they're regenerated from the resume); the letter text is kept.
      const tailored = j.tailored ? { ...j.tailored, resume: null, coverLetterFile: null } : j.tailored;
      return [id, { ...j, posting, tailored }];
    }));
  }
  return data;
}

/** Restore only into an empty browser; otherwise this browser's data wins and is backed up. */
export const shouldRestore = (local, backup) => !!backup?.data?.profile && !(local.profile?.email || local.profile?.firstName);

let lastTokenError = "";
function getToken(interactive) {
  return new Promise((resolve) => {
    try {
      chrome.identity.getAuthToken({ interactive }, (t) => {
        lastTokenError = chrome.runtime.lastError?.message || "";
        resolve(typeof t === "string" ? t : t?.token || null);
      });
    } catch (e) { lastTokenError = String(e?.message || e); resolve(null); }
  });
}

async function call(method, body, { interactive = false, fetchImpl = fetch } = {}) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await getToken(interactive);
    if (!token) return { status: 0, error: "signed-out", detail: lastTokenError };
    const res = await fetchImpl(ACCOUNT_URL, {
      method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401 && attempt === 0) { await chrome.identity.removeCachedAuthToken({ token }); continue; } // stale token: get a fresh one
    const json = await res.json().catch(() => ({}));
    return { status: res.status, ...json };
  }
  return { status: 401, error: "sign in again" };
}

export async function getAccount() {
  return (await chrome.storage.local.get("account")).account || null;
}

/** Sign in (shows Google's account chooser), then restore or back up. */
export async function signIn() {
  if (!loginReady()) return { error: "Google sign-in isn't set up in this build yet." };
  const res = await call("GET", null, { interactive: true });
  if (res.error || res.status !== 200) {
    // Show Chrome's own reason: a cancelled chooser, a client Google doesn't know yet, a browser not signed in to Google.
    const why = res.detail ? `Google sign-in failed: ${res.detail}` : "Sign-in was cancelled.";
    return { error: res.error === "signed-out" ? why : res.error || `HTTP ${res.status}` };
  }
  const local = await chrome.storage.local.get(SYNC_KEYS);
  let restored = false;
  if (shouldRestore(local, res.backup)) {
    await chrome.storage.local.set(res.backup.data);
    restored = true;
  }
  const { settings = {} } = await chrome.storage.local.get("settings");
  // One consent covers both: the sign-in sheet explains metrics and the backup.
  await chrome.storage.local.set({ account: { email: res.email, signedInAt: new Date().toISOString(), syncedAt: res.backup?.updatedAt || null }, settings: { ...settings, telemetry: true } });
  if (!restored) await backup();
  return { email: res.email, restored };
}

let backingUp = null;
export async function backup() {
  if (!(await getAccount())) return { error: "signed-out" };
  if (backingUp) return backingUp;
  backingUp = (async () => {
    const data = backupPayload(await chrome.storage.local.get(SYNC_KEYS));
    const updatedAt = new Date().toISOString();
    const res = await call("PUT", { data, updatedAt });
    if (res.ok) {
      const account = await getAccount();
      if (account) await chrome.storage.local.set({ account: { ...account, syncedAt: updatedAt, syncError: null } });
      return { ok: true, updatedAt };
    }
    const account = await getAccount();
    if (account) await chrome.storage.local.set({ account: { ...account, syncError: res.error || `HTTP ${res.status}` } });
    return { error: res.error || `HTTP ${res.status}` };
  })().finally(() => (backingUp = null));
  return backingUp;
}

/** Replace this browser's data with the backup (the settings page asks first). */
export async function restore() {
  const res = await call("GET");
  if (!res.backup?.data) return { error: res.error || "No backup yet." };
  await chrome.storage.local.set(res.backup.data);
  return { ok: true, updatedAt: res.backup.updatedAt };
}

export async function signOut() {
  const token = await getToken(false);
  if (token) {
    await chrome.identity.removeCachedAuthToken({ token });
    fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: "POST" }).catch(() => {});
  }
  await chrome.storage.local.remove("account");
  return { ok: true };
}

/** Delete the server backup, then sign out. Data in this browser stays. */
export async function deleteAccount() {
  const res = await call("DELETE");
  if (!res.ok) return { error: res.error || `HTTP ${res.status}` };
  await signOut();
  return { ok: true };
}

// Back up a few seconds after any backed-up data changes.
let timer;
export function watchForChanges() {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !SYNC_KEYS.some((k) => k in changes)) return;
    clearTimeout(timer);
    timer = setTimeout(() => backup().catch(() => {}), 4000);
  });
}
