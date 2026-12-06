// Tailoring end to end in real Chrome with the built extension and a mock AI:
// the tailor page suggests edits (the engine's gate blocks an invented skill),
// writes a cover letter, builds the tailored PDF in place (only the accepted line
// changes; every other line stays), saves both for the job, and the company's
// application then gets the tailored PDF and the letter.   npm run build && node test/tailor-e2e.mjs
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import puppeteer from "puppeteer-core";
import * as pdfjs from "../node_modules/pdfjs-dist/legacy/build/pdf.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RESUME_HTML = `<!doctype html><meta charset=utf-8><style>body{font:11pt Helvetica;margin:48px}h2{font-size:12pt;margin:14px 0 6px}p{margin:3px 0}.r{display:flex;justify-content:space-between}</style>
<h1>Ada Lovelace</h1><p>Austin, TX | ada@example.com</p><h2>Experience</h2><p><b>Analytical Engines</b></p><div class=r><b>Senior Engineer</b><span>Austin, TX · Mar 2021 - Present</span></div>
<p>• Built REST APIs in Java for the billing platform, cutting latency by 35% for every region.</p>
<p>• Ran event pipelines on Kafka and Kubernetes for payments across three data centers worldwide.</p>
<p>• Mentored four engineers and led code reviews for the platform team every single week.</p>
<h2>Education</h2><p>State University · BS Computer Science · 2018</p>`;
const LETTER = "Dear Hiring Team,\n\n" + "I build Java services on Kafka and Kubernetes for payments, and I cut API latency by 35% on our billing platform. ".repeat(4) + "\n\nI mentored four engineers and led code reviews every week, which is the kind of team work your posting describes. ".repeat(2) + "\n\nSincerely,\nAda Lovelace";

const aiCalls = [];
const srv = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  let body = ""; for await (const c of req) body += c;
  if (url.pathname === "/chat/completions") {
    const j = JSON.parse(body); aiCalls.push(j);
    const sys = j.messages[0].content, user = j.messages.at(-1).content;
    let out;
    if (/tailor a resume/i.test(sys)) {
      const line = (re) => Number(user.split("\n").find((l) => re.test(l)).split(":")[0]);
      out = { edits: [
        { i: line(/Built REST APIs/), revised: "Built RESTful APIs in Java for the billing platform on Kafka, cutting latency by 35% for every region.", keywords: ["RESTful APIs", "Kafka"] },
        { i: line(/Mentored four/), revised: "Mentored four engineers and automated infrastructure with Terraform for the platform team.", keywords: ["Terraform"] },
      ] };
    } else out = { letter: LETTER };
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) }, finish_reason: "stop" }], usage: { total_tokens: 500 } }));
  }
  const file = { "/apply/northwind": "apply-northwind.html" }[url.pathname];
  if (!file) { res.writeHead(404); return res.end(); }
  const page = await readFile(path.join(root, "test/jobs", file));
  res.writeHead(200, { "content-type": "text/html" }); res.end(page);
});
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${srv.address().port}`;
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true, pipe: true, enableExtensions: [root] });
const pdfText = async (bytes) => { const d = await pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false }).promise; let t = ""; for (let n = 1; n <= d.numPages; n++) t += (await (await d.getPage(n)).getTextContent()).items.map((i) => i.str).join(" ") + "\n"; return t.replace(/\s+/g, " "); };
try {
  const maker = await browser.newPage();
  await maker.setContent(RESUME_HTML);
  const pdf = await maker.pdf({ format: "letter" });
  await maker.close();
  const sw = await browser.waitForTarget((t) => t.type() === "service_worker" && t.url().endsWith("/dist/background.js"), { timeout: 15000 });
  const worker = await sw.worker();
  const id = new URL(sw.url()).host;
  const resumeText = await pdfText(pdf);
  await worker.evaluate((b64, base, resumeText) => chrome.storage.local.set({
    account: { email: "tester@example.com" },
    settings: { telemetry: true, telemetryURL: "http://127.0.0.1:9/none", apiKey: "test", provider: "deepseek", baseURL: base, autoFill: false },
    profile: { firstName: "Ada", lastName: "Lovelace", email: "ada@example.com", phone: "555-0100", city: "Austin", state: "Texas" },
    resume: { name: "ada.pdf", dataUrl: `data:application/pdf;base64,${b64}` }, resumeText,
    jobs: { job1: { id: "job1", url: "https://jobs.example.com/1", status: "saved", savedAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      posting: { title: "Senior Backend Engineer", company: "Northwind Labs", description: "We need RESTful APIs, Java, Kafka, Kubernetes and Terraform." },
      match: { percent: 60, matched: ["Java", "Kafka", "Kubernetes"], missing: ["RESTful APIs", "Terraform"], source: "engine" } } },
  }), Buffer.from(pdf).toString("base64"), base, resumeText);

  const page = await browser.newPage();
  await page.setViewport({ width: 1100, height: 900 });
  page.on("pageerror", (e) => console.log("pageerror:", e.message)); page.on("console", (m) => m.type() === "error" && console.log("console:", m.text()));
  const state = () => page.evaluate(() => ({ keys: document.querySelectorAll("#keys input").length, edit: document.getElementById("editStatus")?.textContent, scores: document.getElementById("scores")?.textContent, letter: document.getElementById("letterStatus")?.textContent, preview: document.getElementById("previewStatus")?.textContent, save: document.getElementById("saveStatus")?.textContent }));
  const wait = (label, fn, timeout = 15000) => page.waitForFunction(fn, { timeout }).catch(async (e) => { throw new Error(`${label}: ${e.message} ${JSON.stringify(await state())}`); });
  const click = async (sel) => { await page.$eval(sel, (e) => e.scrollIntoView({ block: "center" })); await page.click(sel); };
  await page.goto(`chrome-extension://${id}/src/tailor.html#job1`, { waitUntil: "domcontentloaded" });
  await wait("keys", () => document.querySelectorAll("#keys input").length === 2);
  await click("#suggest");
  await wait("edits", () => !/^(|Asking your AI provider…)$/.test(document.getElementById("editStatus").textContent), 20000);
  const editStatus = await page.$eval("#editStatus", (e) => e.textContent);
  assert.match(editStatus, /suggestions/, `edit step said: ${editStatus}`);
  const cards = await page.$$eval(".edit", (els) => els.map((e) => ({ on: e.querySelector("input").checked, problem: e.querySelector(".problem").textContent })));
  assert.equal(cards.length, 2);
  assert.deepEqual([cards[0].on, cards[0].problem], [true, ""], "the faithful edit passes and is on");
  assert.equal(cards[1].on, false, "the edit that invents Terraform is off");
  assert.match(cards[1].problem, /adds Terraform, which isn't in your resume/);
  await wait("scores", () => document.querySelectorAll(".score").length === 2);
  assert.match(await page.$eval(".score.after b", (e) => e.textContent), /^\d+%$/);

  await click("#write");
  await wait("letter", () => !document.getElementById("letterBox").hidden, 15000);
  assert.match(await page.$eval("#letterProblems", (e) => e.textContent), /Passed the fact check/);

  await click("#previewBtn");
  await wait("preview", () => document.querySelectorAll("#preview canvas").length >= 1, 15000);
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, "tailor.png"), fullPage: true });
  await page.click("#use");
  await wait("save", () => /^Saved/.test(document.getElementById("saveStatus").textContent), 15000);

  const job = await worker.evaluate(() => chrome.storage.local.get("jobs").then((r) => r.jobs.job1));
  assert.equal(job.tailored.resume.name, "Ada Lovelace - Resume - Northwind Labs.pdf");
  const tailoredPdf = Buffer.from(job.tailored.resume.dataUrl.split(",")[1], "base64");
  const after = await pdfText(new Uint8Array(tailoredPdf));
  assert.match(after, /• Built RESTful APIs in Java for the billing platform on Kafka, cutting latency by 35%/, "accepted line written, bullet kept");
  assert.match(after, /Ran event pipelines on Kafka and Kubernetes/, "untouched line kept");
  assert.match(after, /Mentored four engineers and led code reviews/, "the blocked edit wasn't applied");
  assert.match(after, /Austin, TX · Mar 2021 - Present/, "title/date line kept");
  const letterText = await pdfText(new Uint8Array(Buffer.from(job.tailored.coverLetterFile.dataUrl.split(",")[1], "base64")));
  assert.match(letterText, /Ada Lovelace .*Dear Hiring Team/);

  // The application at the same company gets the tailored files.
  const app = await browser.newPage();
  await app.goto(base + "/apply/northwind", { waitUntil: "domcontentloaded" });
  await sleep(500);
  await worker.evaluate(async () => { const [t] = await chrome.tabs.query({ url: "*://127.0.0.1/apply/northwind" }); return chrome.tabs.sendMessage(t.id, { type: "AUTOFILL", trigger: "popup" }); });
  const filled = await app.evaluate(() => ({ cv: document.getElementById("cv").files[0]?.name, cl: document.getElementById("cl").value }));
  assert.equal(filled.cv, "Ada Lovelace - Resume - Northwind Labs.pdf");
  assert.match(filled.cl, /^Dear Hiring Team,/);
  assert.equal(aiCalls.length, 2);
  console.log("tailor e2e: ok");
} finally { await browser.close(); srv.close(); }
