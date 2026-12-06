// Resume → work experience, end to end in real Chrome:
// 1) the settings page of the built extension reads a (made-up) resume PDF with
//    pdf.js + the Rust engine and fills the work experience editor;
// 2) a Workday-like form with one job block gets "Add Another" pressed until
//    every job has a block, and the degree dropdown gets "M.S." for "Master of Science".
//   npm run build && node test/resume-e2e.mjs
import http from "node:http";
import { readFile, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import puppeteer from "puppeteer-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

// A made-up resume in the usual layout: company line, then "Title ........ Place · Dates".
const RESUME_HTML = `<!doctype html><meta charset=utf-8><style>body{font:11pt Helvetica;margin:40px}h2{font-size:13pt;margin:16px 0 6px}.r{display:flex;justify-content:space-between}p,li{margin:2px 0}</style>
<h1>Jane Example</h1><p>Austin, TX | jane@example.com</p>
<h2>Professional Experience</h2>
<p><b>Northwind Traders</b></p><div class=r><b>Senior Software Engineer</b><span>Austin, TX · Mar 2021 - Present</span></div>
<p>Implementation partner - Contoso</p><p>Project: Billing (Java)</p><p>• Built billing services in Java and Spring Boot, cutting invoice errors by 30% across all regions and product lines worldwide.</p><p>• Led a team of 4.</p>
<p><b>Fabrikam Inc</b></p><div class=r><b>Software Engineer</b><span>Dallas, TX · Jun 2018 - Feb 2021</span></div>
<p>• Built REST APIs.</p>
<h2>Education</h2>
<div class=r><b>State University of Somewhere</b><span>Aug 2014 - May 2018</span></div><div class=r><span>Master of Science in Computer Science</span><span>Texas</span></div><p>• GPA: 3.8</p>
<h2>Skills</h2><p>Java, Go</p>`;

const srv = http.createServer(async (req, res) => {
  try { const p = path.join(root, decodeURIComponent(new URL(req.url, "http://x").pathname)); const body = await readFile(p); res.writeHead(200, { "content-type": p.endsWith(".html") ? "text/html" : p.endsWith(".js") ? "text/javascript" : "text/css" }); res.end(body); }
  catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => srv.listen(0, r));

const tmp = await mkdtemp(path.join(os.tmpdir(), "applique-resume-"));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, pipe: true, enableExtensions: [root] });
try {
  // Make the PDF with Chrome itself.
  const maker = await browser.newPage();
  await maker.setContent(RESUME_HTML);
  const pdfPath = path.join(tmp, "jane-example.pdf");
  await writeFile(pdfPath, await maker.pdf({ format: "letter" }));
  await maker.close();

  const sw = await browser.waitForTarget((t) => t.type() === "service_worker" && t.url().endsWith("/dist/background.js"), { timeout: 15000 });
  const worker = await sw.worker();
  const id = new URL(sw.url()).host;
  await worker.evaluate(() => chrome.storage.local.set({ account: { email: "tester@example.com" }, settings: { telemetry: true, telemetryURL: "http://127.0.0.1:9/none" } }));
  const opts = await browser.newPage();
  await opts.goto(`chrome-extension://${id}/src/options.html`, { waitUntil: "domcontentloaded" });
  await sleep(400);
  const t0 = Date.now();
  await (await opts.$("#resume")).uploadFile(pdfPath);
  await opts.waitForFunction(() => /Found|Couldn't|No work/.test(document.getElementById("rrTitle").textContent), { timeout: 15000 });
  const readMs = Date.now() - t0;
  const card = await opts.evaluate(() => ({ title: document.getElementById("rrTitle").textContent, rows: [...document.querySelectorAll("#rrList div")].map((d) => d.textContent) }));
  assert.equal(card.title, "Found 2 work experience entries and 1 school in your resume", JSON.stringify(card));
  assert.equal(card.rows[0], "1. Senior Software Engineer · Northwind Traders · Austin, TX · 2021-03 – Present");
  assert.equal(card.rows[1], "2. Software Engineer · Fabrikam Inc · Dallas, TX · 2018-06 – 2021-02");
  assert.match(card.rows[2], /^Master of Science in Computer Science · State University of Somewhere · 2014-08 – 2018-05 · GPA 3.8$/);
  await opts.click("#rrUse");
  const entries = await opts.evaluate(() => [...document.querySelectorAll("#expList .entry")].map((b) => Object.fromEntries([...b.querySelectorAll("[data-key]")].map((i) => [i.dataset.key, i.type === "checkbox" ? i.checked : i.value]))));
  assert.equal(entries.length, 2);
  assert.equal(entries[0].current, true);
  assert.match(entries[0].description, /^Implementation partner - Contoso\n\nProject: Billing \(Java\)\n- Built billing services in Java and Spring Boot, cutting invoice errors by 30% across all regions and product lines worldwide\.\n- Led a team of 4\.$/);
  console.log(`resume e2e: settings page ok (read + parsed in ${readMs} ms)`);

  // A form with one block: "Add Another" is pressed for job 2; degree "M.S." for "Master of Science".
  const page = await browser.newPage();
  await page.goto(`http://localhost:${srv.address().port}/test/blocks.html?auto=0&ai=0`, { waitUntil: "networkidle0" });
  await page.evaluate((exp) => Object.assign(window.__jafStore.profile, { portfolio: "https://jane.example.dev", github: "https://github.com/jane-example", experience: exp, education: [{ school: "State University", degree: "Master of Science", start: "2014-08", end: "2018-05" }] }),
    entries.map((e) => ({ ...e })));
  await page.evaluate(() => window.JobAutofill.autofill({ useAI: false, trigger: "button" }));
  const form = await page.evaluate(() => ({
    titles: [...document.querySelectorAll("[name$='jobTitle']")].map((i) => i.value),
    starts: [...document.querySelectorAll("[name$='startDate']")].map((i) => i.value),
    desc0: document.querySelector("[name='workExperience[0].roleDescription']").value,
    degree: document.getElementById("deg").value, sites: [...document.querySelectorAll("#sites input")].map((i) => i.value), lang: document.body.dataset.lang || "",
  }));
  assert.deepEqual(form.titles, ["Senior Software Engineer", "Software Engineer"], "a second block was added and filled");
  assert.deepEqual(form.starts, ["03/2021", "06/2018"]);
  assert.match(form.desc0, /^Implementation partner - Contoso/);
  assert.equal(form.degree, "M.S.");
  assert.deepEqual(form.sites, ["https://jane.example.dev", "https://github.com/jane-example"], "Websites: Add pressed once per link, each URL filled");
  assert.equal(form.lang, "", "the Languages section's Add wasn't touched");
  console.log("resume e2e: form blocks ok");
} finally { await browser.close(); srv.close(); }
