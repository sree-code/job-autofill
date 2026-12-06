// Service worker: keyboard shortcut, AI answering, job postings (Rust engine +
// optional AI summary + optional career-ops copy) for the content scripts.
import { AnswerSession } from "./ai/session.js";
import { extractPosting, saveJob, summarizeJob, sendToCareerOps, recordFill, markApplied, updateJob, removeJob, matchJob, saveTailored, tailoredFor } from "./jobs.js";
import { suggestEdits, writeLetter, recheck } from "./tailor.js";
import { saveLearned } from "./learn.js";
import { accessGate, loginReady, getAccount, signIn, signOut, backup, restore, deleteAccount, watchForChanges } from "./account.js";
import { createTelemetry, metricsGate } from "./telemetry.js";
import { handleEngine } from "./engine.js";

// Beta: usage metrics accepted, and signed in with Google once this build has an OAuth client.
async function gateFor() {
  const { settings = {}, account = null } = await chrome.storage.local.get(["settings", "account"]);
  return accessGate(metricsGate(settings), account, loginReady());
}
watchForChanges();

const telemetry = createTelemetry({ version: chrome.runtime.getManifest().version });
telemetry.flush().catch(() => {}); // send anything queued while offline

const chromeStorage = {
  get: (k) => chrome.storage.local.get(k).then((r) => r[k]),
  set: (k, v) => chrome.storage.local.set({ [k]: v }),
};

async function getSession() {
  const { settings = {} } = await chrome.storage.local.get("settings");
  if (!settings.apiKey) return null;
  return new AnswerSession({
    storage: chromeStorage,
    apiKey: settings.apiKey,
    provider: settings.provider, // "deepseek" (default) | "anthropic"
    model: settings.model,
    reasoning: settings.reasoning, // DeepSeek reasoning effort; default "low"
    contextLimit: Number(settings.contextLimit) || undefined,
    baseURL: settings.baseURL,
  });
}

// Serialize AI calls so concurrent frames don't interleave session turns.
let queue = Promise.resolve();
const enqueue = (fn) => (queue = queue.then(fn, fn));

chrome.runtime.onMessage.addListener((msg, _sender, send) => {
  if (msg?.type === "AI_ANSWER") {
    enqueue(async () => {
      try {
        const session = await getSession();
        if (!session) return send({ answers: [], error: "no-api-key" });
        const { profile = {} } = await chrome.storage.local.get("profile");
        const t0 = performance.now();
        const res = await session.answer(msg.questions, profile, msg.page);
        send({ ...res, latencyMs: Math.round(performance.now() - t0), reasoning: session.provider === "deepseek" ? session.reasoning || "low" : undefined });
      } catch (e) {
        send({ answers: [], error: String(e?.message || e) });
      }
    });
    return true;
  }
  if (msg?.type === "GATE") {
    gateFor().then(send, () => send({ allowed: true }));
    return true;
  }
  if (msg?.type === "OPEN_OPTIONS") { chrome.runtime.openOptionsPage(); return; }
  if (msg?.type === "ACCOUNT") {
    const ops = { signIn, signOut, backup, restore, deleteAccount, status: async () => ({ ready: loginReady(), account: await getAccount() }) };
    (ops[msg.op] || (async () => ({ error: "unknown op" })))().then(send, (e) => send({ error: String(e?.message || e) }));
    return true;
  }
  // ---------- job tracking (the jobs dashboard) ----------
  if (msg?.type === "JOB_FILLED") {
    const tabId = _sender?.tab?.id;
    recordFill(msg).then(async (id) => {
      if (tabId != null) { const { tabJobs = {} } = await chrome.storage.session.get("tabJobs"); await chrome.storage.session.set({ tabJobs: { ...tabJobs, [tabId]: { id, at: Date.now() } } }); }
      send({ id });
    }, (e) => send({ error: String(e?.message || e) }));
    return true;
  }
  if (msg?.type === "JOB_CONFIRMED") {
    // A thank-you page in a tab Appliqué filled in the last 2 hours.
    (async () => {
      const tabId = _sender?.tab?.id;
      const { tabJobs = {} } = await chrome.storage.session.get("tabJobs");
      const t = tabJobs[tabId];
      if (!t || Date.now() - t.at > 2 * 3600_000) return send({ applied: false });
      send({ applied: !!(await markApplied(t.id)), id: t.id });
    })().catch(() => send({ applied: false }));
    return true;
  }
  // ---------- tailoring (src/tailor.html) ----------
  if (msg?.type === "TAILOR_EDITS" || msg?.type === "TAILOR_LETTER") {
    enqueue(async () => {
      try {
        const { settings = {} } = await chrome.storage.local.get("settings");
        if (!(await gateFor()).allowed) return send({ error: "Finish setting up Appliqué first." });
        send(msg.type === "TAILOR_EDITS" ? await suggestEdits(msg.id, { lines: msg.lines, confirmed: msg.confirmed, settings }) : await writeLetter(msg.id, { confirmed: msg.confirmed, settings }));
      } catch (e) { send({ error: String(e?.message || e).slice(0, 300) }); }
    });
    return true;
  }
  if (msg?.type === "TAILOR_CHECK") { recheck(msg).then(send, (e) => send({ error: String(e?.message || e) })); return true; }
  if (msg?.type === "TAILOR_SAVE") { saveTailored(msg.id, msg.tailored).then(send, (e) => send({ error: String(e?.message || e) })); return true; }
  if (msg?.type === "GET_TAILORED") { tailoredFor(msg).then(send, () => send(null)); return true; }
  if (msg?.type === "OPEN_TAILOR") { chrome.tabs.create({ url: chrome.runtime.getURL(`src/tailor.html#${encodeURIComponent(msg.id || "")}`) }); return; }
  if (msg?.type === "JOB_UPDATE") { updateJob(msg.id, msg.patch).then(send, (e) => send({ error: String(e?.message || e) })); return true; }
  if (msg?.type === "JOB_REMOVE") { removeJob(msg.id).then(send, (e) => send({ error: String(e?.message || e) })); return true; }
  if (msg?.type === "OPEN_JOBS") { chrome.tabs.create({ url: chrome.runtime.getURL(`src/jobs.html${msg.id ? `#${encodeURIComponent(msg.id)}` : ""}`) }); return; }
  if (msg?.type === "LEARN") {
    saveLearned(msg).then(send, (e) => send({ error: String(e?.message || e) }));
    return true;
  }
  if (msg?.type === "FILL_ALL") {
    fillAll().catch(() => {});
    send({ started: true });
    return;
  }
  if (msg?.type === "JOB_PAGE") {
    // A small gold dot on the toolbar icon while the tab shows a job.
    const tabId = _sender?.tab?.id;
    if (tabId != null && _sender.frameId === 0) {
      chrome.action.setBadgeText({ tabId, text: msg.kind ? "•" : "" }).catch(() => {});
      if (msg.kind) chrome.action.setBadgeBackgroundColor({ tabId, color: "#E9A93A" }).catch(() => {});
    }
    return;
  }
  if (msg?.type === "JD_ANALYZE") {
    (async () => {
      const { settings = {} } = await chrome.storage.local.get("settings");
      if (!(await gateFor()).allowed) return send({ error: "consent" });
      const { posting, ms } = await extractPosting(msg.input || {});
      let entry = await saveJob(posting);
      entry = (await matchJob(entry.id).catch(() => null)) || entry;
      if (settings.careerOps && !entry.careerOps?.ok) {
        await sendToCareerOps(entry.id, { settings });
        entry = (await chrome.storage.local.get("jobs")).jobs?.[entry.id] || entry;
      }
      send({ entry, ms, ai: { hasKey: !!settings.apiKey, auto: settings.analyzePostings !== false } });
    })().catch((e) => send({ error: String(e?.message || e) }));
    return true;
  }
  if (msg?.type === "JD_SUMMARIZE") {
    enqueue(async () => {
      try {
        const { settings = {} } = await chrome.storage.local.get("settings");
        if (!(await gateFor()).allowed) return send({ error: "consent" });
        send(await summarizeJob(msg.id, { settings }));
      } catch (e) {
        send({ error: String(e?.message || e).slice(0, 300) });
      }
    });
    return true;
  }
  if (msg?.type === "ENGINE") {
    handleEngine(msg).then(send, (e) => send({ error: String(e?.message || e) }));
    return true;
  }
  if (msg?.type === "TELEMETRY") {
    telemetry.track(msg.event, { ...msg.props, url: _sender?.url }).then((ok) => send({ ok }), () => send({ ok: false }));
    return true;
  }
  if (msg?.type === "AI_STATUS" || msg?.type === "AI_RESET") {
    (async () => {
      const session = await getSession();
      if (!session) return send({ error: "no-api-key" });
      if (msg.type === "AI_RESET") await session.reset({ keepMemory: msg.keepMemory !== false });
      send(await session.status());
    })();
    return true;
  }
});

chrome.commands.onCommand.addListener(async (cmd) => {
  if (cmd !== "autofill") return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) chrome.tabs.sendMessage(tab.id, { type: "AUTOFILL", trigger: "shortcut" }).catch(() => {});
});

chrome.runtime.onInstalled.addListener(({ reason, previousVersion }) => {
  if (reason === "install") chrome.runtime.openOptionsPage();
  if (reason === "install" || reason === "update") telemetry.track(reason, { previousVersion }).catch(() => {});
});

// "Fill all open applications": Chrome slows and pauses hidden tabs, so each
// application tab is brought to the front in turn, filled, and left for you to
// review. Nothing is submitted. Progress shows on the toolbar icon (3/10).
let fillingAll = false;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function fillAll() {
  if (fillingAll) return;
  fillingAll = true;
  const [start] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const results = [];
  try {
    const tabs = (await chrome.tabs.query({})).filter((t) => /^https?:/.test(t.url || ""));
    const apps = [];
    for (const t of tabs) {
      const r = await chrome.tabs.sendMessage(t.id, { type: "PING_APP" }).catch(() => null);
      if (r?.app) apps.push(t);
    }
    for (const [i, t] of apps.entries()) {
      chrome.action.setBadgeBackgroundColor({ color: "#2C4B83" }).catch(() => {});
      chrome.action.setBadgeText({ text: `${i + 1}/${apps.length}` }).catch(() => {});
      await chrome.windows.update(t.windowId, { focused: true }).catch(() => {});
      await chrome.tabs.update(t.id, { active: true }).catch(() => {});
      await pause(500); // let the tab become visible and render
      const r = await Promise.race([chrome.tabs.sendMessage(t.id, { type: "AUTOFILL", trigger: "fill-all" }), pause(180_000).then(() => ({ timeout: true }))])
        .catch((e) => ({ error: String(e?.message || e) }));
      results.push({ tabId: t.id, title: t.title, filled: r?.filled?.length || 0, need: (r?.items || []).filter((x) => x.status === "empty").length, error: r?.error || (r?.timeout ? "timeout" : null) });
    }
  } finally {
    fillingAll = false;
    chrome.action.setBadgeText({ text: "" }).catch(() => {});
    await chrome.storage.local.set({ fillAllLast: { at: new Date().toISOString(), results } });
    if (start?.id != null) {
      await chrome.windows.update(start.windowId, { focused: true }).catch(() => {});
      await chrome.tabs.update(start.id, { active: true }).catch(() => {});
      chrome.tabs.sendMessage(start.id, { type: "FILL_ALL_DONE", results }).catch(() => {});
    }
  }
}
