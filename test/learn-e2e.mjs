// Work-experience blocks, the site's own search boxes, and learning from your
// edits, in real Chrome on test/experience.html (content scripts + stub chrome).
//   node test/learn-e2e.mjs
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import puppeteer from "puppeteer-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const srv = http.createServer(async (req, res) => {
  try { const p = path.join(root, decodeURIComponent(new URL(req.url, "http://x").pathname)); const body = await readFile(p); res.writeHead(200, { "content-type": TYPES[path.extname(p)] || "text/plain" }); res.end(body); }
  catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => srv.listen(0, r));
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const val = (page, id) => page.$eval(`#${id}`, (e) => (e.type === "checkbox" ? e.checked : e.tagName === "SELECT" ? e.options[e.selectedIndex].text : e.value));
try {
  const page = await browser.newPage();
  await page.goto(`http://localhost:${srv.address().port}/test/experience.html?auto=0&ai=0`, { waitUntil: "networkidle0" });
  await page.evaluate(() => {
    Object.assign(window.__jafStore.profile, {
      currentTitle: "Lead Full Stack Developer", currentCompany: "Verizon", location: "Aubrey, TX", howHeard: undefined,
      experience: [
        { title: "Lead Full Stack Developer", company: "Verizon", location: "Irving, TX", start: "2022-12", end: "", current: true, description: "Wireline billing." },
        { title: "Full Stack Developer", company: "Performance Food Group", location: "Aurora, IL", start: "2022-05", end: "2022-12", current: false, description: "E-commerce ordering." },
      ],
      education: [{ school: "University of Central Missouri", degree: "Master of Science", gpa: "3.7", start: "2021-06", end: "2022-05" }],
    });
  });
  await page.evaluate(() => window.JobAutofill.autofill({ useAI: false, trigger: "button" }));

  // The site's search boxes stay empty.
  assert.equal(await val(page, "hq"), "", "job search box untouched");
  assert.equal(await val(page, "hl"), "", "location search box untouched");
  // Job 1 and job 2 each get their own entry.
  assert.deepEqual(await Promise.all(["t0", "c0", "l0", "f0", "o0", "cur0"].map((i) => val(page, i))), ["Lead Full Stack Developer", "Verizon", "Irving, TX", "12/2022", "", true]);
  assert.deepEqual(await Promise.all(["t1", "c1", "l1", "f1", "o1", "cur1"].map((i) => val(page, i))), ["Full Stack Developer", "Performance Food Group", "Aurora, IL", "05/2022", "12/2022", false]);
  assert.equal(await val(page, "d1"), "E-commerce ordering.");
  assert.deepEqual(await Promise.all(["s0", "dg0", "g0", "e0"].map((i) => val(page, i))), ["University of Central Missouri", "Master of Science", "3.7", "05/2022"]);

  // You answer two questions Appliqué didn't know, and correct one it filled.
  // Real keystrokes: Appliqué only learns from trusted (user) events, and page.select() isn't one.
  await page.focus("#hh"); await page.keyboard.type("R");
  await page.focus("#wf"); await page.keyboard.type("N");
  await page.focus("#ph"); await page.$eval("#ph", (e) => e.select());
  await page.type("#ph", "555-0199");
  await page.click("#em"); // blur → change
  await new Promise((r) => setTimeout(r, 300));
  const store = await page.evaluate(() => window.__jafStore);
  assert.equal(store.profile.howHeard, "Referral", "a profile gap you filled is saved to the profile");
  assert.equal(store.profile.phone, "555-0199", "a profile value you corrected updates the profile");
  const edit = store.learned.edits[0];
  assert.deepEqual([edit.key, edit.from, edit.to], ["phone", "555-0100", "555-0199"]);
  assert.match(edit.url, /experience\.html/, "edit keeps the page address");
  assert.ok(Object.values(store.learned.answers).some((a) => /worked for Example/.test(a.label) && a.value === "No"));

  // Next application: the remembered answer is used.
  await page.evaluate(() => { document.querySelector("form").reset(); document.querySelectorAll(".jaf-filled").forEach((e) => e.classList.remove("jaf-filled")); });
  await page.evaluate(() => window.JobAutofill.autofill({ useAI: false, trigger: "button" }));
  assert.equal(await val(page, "wf"), "No", "remembered answer filled");
  assert.equal(await val(page, "hh"), "Referral", "learned profile value filled");
  assert.equal(await val(page, "ph"), "555-0199");
  const groups = await page.evaluate(() => [...document.getElementById("applique-panel-host").shadowRoot.querySelectorAll(".group h3")].map((h) => h.firstChild.textContent));
  assert.ok(groups.includes("Your earlier answers"), groups.join(","));
  console.log("learn e2e: ok");
} finally { await browser.close(); srv.close(); }
