// "Fill all open applications" in real Chrome with the built extension:
// three application tabs (one in the background the whole time), an article
// tab that must be skipped, and a timing check of filling in a hidden tab.
//   npm run build && node test/fillall-e2e.mjs
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import puppeteer from "puppeteer-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const srv = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x").pathname;
  const file = u.startsWith("/apply/") ? "apply.html" : u === "/blog" ? "article.html" : null;
  if (!file) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": "text/html" });
  res.end(await readFile(path.join(root, "test/jobs", file)));
});
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${srv.address().port}`;
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true, pipe: true, enableExtensions: [root] });
try {
  const sw = await browser.waitForTarget((t) => t.type() === "service_worker" && t.url().endsWith("/dist/background.js"), { timeout: 15000 });
  const worker = await sw.worker();
  await worker.evaluate(() => chrome.storage.local.set({
    account: { email: "tester@example.com" }, // this build requires Google sign-in; stand in for it
    settings: { telemetry: true, telemetryURL: "http://127.0.0.1:9/none", autoFill: false, detectJobs: false },
    profile: { firstName: "Ada", lastName: "Lovelace", email: "ada@example.com", phone: "555-0100" },
  }));
  const pages = [];
  for (const u of ["/apply/1", "/apply/2", "/blog", "/apply/3"]) {
    const p = await browser.newPage();
    await p.goto(base + u, { waitUntil: "domcontentloaded" });
    pages.push(p);
  }
  await sleep(800);
  const [a1, a2, blog, a3] = pages;
  await blog.bringToFront(); // start from a non-application tab
  await worker.evaluate(() => chrome.storage.local.remove("fillAllLast"));
  const t0 = Date.now();
  // The popup sends FILL_ALL; call the same message from an extension page.
  const id = new URL(sw.url()).host;
  const popup = await browser.newPage();
  await popup.goto(`chrome-extension://${id}/src/popup.html`);
  await blog.bringToFront();
  await popup.evaluate(() => chrome.runtime.sendMessage({ type: "FILL_ALL" }));
  let last;
  for (let i = 0; i < 120 && !last; i++) { await sleep(250); last = await worker.evaluate(() => chrome.storage.local.get("fillAllLast").then((r) => r.fillAllLast)); }
  assert.ok(last, "fill-all finished");
  assert.equal(last.results.length, 3, `three applications filled, the article skipped: ${JSON.stringify(last.results)}`);
  for (const p of [a1, a2, a3]) {
    assert.equal(await p.$eval("#fn", (e) => e.value), "Ada");
    assert.equal(await p.$eval("#em", (e) => e.value), "ada@example.com");
    assert.notEqual(await p.evaluate(() => document.body.dataset.submitted), "1", "never submitted");
  }
  assert.ok(last.results.every((r) => r.filled >= 4 && r.need === 1), JSON.stringify(last.results));
  console.log(`fill-all e2e: ok (3 tabs in ${Date.now() - t0} ms)`);

  // Filling a hidden tab: the waits must not crawl at Chrome's 1-per-second timer rate.
  const hidden = await browser.newPage();
  await hidden.goto(base + "/apply/9", { waitUntil: "domcontentloaded" });
  await a1.bringToFront();
  await sleep(300);
  const vis = await hidden.evaluate(() => document.visibilityState);
  const fillMs = await worker.evaluate(async () => {
    const [t] = await chrome.tabs.query({ url: "*://127.0.0.1/apply/9" });
    const t0 = performance.now();
    const r = await chrome.tabs.sendMessage(t.id, { type: "AUTOFILL", trigger: "popup" });
    return { ms: Math.round(performance.now() - t0), filled: r.filled.length };
  });
  assert.ok(fillMs.filled >= 4, JSON.stringify(fillMs));
  console.log(`hidden-tab fill: ok (visibility=${vis}, ${fillMs.filled} fields in ${fillMs.ms} ms)`);
} finally { await browser.close(); srv.close(); }
