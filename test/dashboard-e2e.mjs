// The jobs dashboard end to end in real Chrome with the built extension:
// a posting is read (Saved), its application is filled (Filled), the site's
// thank-you page moves it to Applied, and the dashboard shows, searches and
// edits it.   npm run build && node test/dashboard-e2e.mjs   (SHOTS=dir)
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import puppeteer from "puppeteer-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ROUTES = { "/jobs/4012345": "posting-jsonld.html", "/apply/1": "apply.html", "/thanks": "thanks.html", "/careers/123-data-engineer": "posting-plain.html" };
const srv = http.createServer(async (req, res) => {
  const f = ROUTES[new URL(req.url, "http://x").pathname];
  if (!f) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": "text/html" });
  res.end(await readFile(path.join(root, "test/jobs", f)));
});
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${srv.address().port}`;
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true, pipe: true, enableExtensions: [root] });
const shot = (p, n) => process.env.SHOTS && p.screenshot({ path: path.join(process.env.SHOTS, n) });
try {
  const sw = await browser.waitForTarget((t) => t.type() === "service_worker" && t.url().endsWith("/dist/background.js"), { timeout: 15000 });
  const worker = await sw.worker();
  const id = new URL(sw.url()).host;
  await worker.evaluate(() => chrome.storage.local.set({
    account: { email: "tester@example.com" }, // this build requires Google sign-in; stand in for it
    settings: { telemetry: true, telemetryURL: "http://127.0.0.1:9/none", autoFill: false, aiEnabled: false },
    profile: { firstName: "Ada", lastName: "Lovelace", email: "ada@example.com", phone: "555-0100" },
  }));
  const jobsNow = () => worker.evaluate(() => chrome.storage.local.get("jobs").then((r) => Object.values(r.jobs || {})));

  // Two postings read → Saved.
  const tab = await browser.newPage();
  await tab.setViewport({ width: 1280, height: 800 });
  for (const u of ["/careers/123-data-engineer", "/jobs/4012345"]) {
    await tab.goto(base + u, { waitUntil: "domcontentloaded" });
    for (let i = 0; i < 40 && !(await jobsNow()).some((j) => j.url.endsWith(u)); i++) await sleep(150);
  }
  assert.equal((await jobsNow()).length, 2);
  assert.ok((await jobsNow()).every((j) => j.status === "saved"));

  // Fill the application in the same tab → Filled; the thank-you page → Applied.
  await tab.goto(base + "/apply/1", { waitUntil: "domcontentloaded" });
  await sleep(500);
  await worker.evaluate(async () => { const [t] = await chrome.tabs.query({ url: "*://127.0.0.1/apply/1" }); return chrome.tabs.sendMessage(t.id, { type: "AUTOFILL", trigger: "popup" }); });
  await sleep(400);
  let app = (await jobsNow()).find((j) => j.kind === "application");
  assert.ok(app, "filled application recorded");
  assert.equal(app.status, "filled");
  assert.deepEqual([app.fill.filled, app.fill.need], [4, 1]);
  await tab.goto(base + "/thanks", { waitUntil: "domcontentloaded" });
  for (let i = 0; i < 30 && app.status !== "applied"; i++) { await sleep(150); app = (await jobsNow()).find((j) => j.kind === "application"); }
  assert.equal(app.status, "applied", "thank-you page after a fill marks it applied");
  assert.ok(app.appliedAt);

  // The dashboard.
  const dash = await browser.newPage();
  await dash.setViewport({ width: 1280, height: 800 });
  await dash.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await dash.goto(`chrome-extension://${id}/src/jobs.html`, { waitUntil: "domcontentloaded" });
  await sleep(500);
  const rows = () => dash.$$eval(".row .t", (els) => els.map((e) => e.textContent));
  assert.equal((await rows()).length, 3);
  const stages = await dash.$$eval("#stages button", (els) => els.map((e) => e.textContent));
  assert.deepEqual(stages, ["All3", "Saved2", "Applied1"]);
  await shot(dash, "dash-light.png");
  await dash.type("#q", "northwind");
  assert.deepEqual(await rows(), ["Senior Backend Engineer, Payments"]);
  await dash.click(".row");
  await sleep(200);
  assert.equal(await dash.$eval(".d-head h2", (e) => e.textContent), "Senior Backend Engineer, Payments");
  await dash.select(".actions select", "interview");
  await sleep(500); // let that save land before typing
  await dash.type("textarea.notes", "Recruiter: Sam. Onsite Dec 12.");
  await sleep(1200);
  const nw = (await jobsNow()).find((j) => j.posting.title.startsWith("Senior Backend"));
  assert.equal(nw.status, "interview");
  assert.equal(nw.notes, "Recruiter: Sam. Onsite Dec 12.");
  await dash.$eval("#q", (e) => { e.value = ""; e.dispatchEvent(new Event("input")); });
  await sleep(200);
  await shot(dash, "dash-detail.png");
  await dash.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await sleep(100);
  await shot(dash, "dash-dark.png");
  await dash.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await dash.setViewport({ width: 390, height: 800 });
  await sleep(150);
  await shot(dash, "dash-phone-list.png");
  console.log("dashboard e2e: ok");
} finally { await browser.close(); srv.close(); }
