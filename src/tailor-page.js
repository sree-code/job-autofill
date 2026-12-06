// Tailor one job: pick the missing keywords you really have, review suggested
// line edits and a cover letter (each checked by the engine's gates), preview the
// tailored resume, then download or use them for this job's application.
import * as pdfjs from "../dist/pdf/pdf.min.mjs";
import { pdfLayout, applyPdfEdits, letterPdf, docxLines, applyDocxEdits } from "./tailor-files.js";

pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("dist/pdf/pdf.worker.min.mjs");
const $ = (s) => document.querySelector(s);
const send = (msg) => new Promise((r) => chrome.runtime.sendMessage(msg, (res) => { void chrome.runtime.lastError; r(res); }));
const h = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (v == null || v === false) continue; if (k === "class") n.className = v; else if (k.startsWith("on")) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? "" : v); }
  n.append(...kids.flat().filter((k) => k instanceof Node || typeof k === "string"));
  return n;
};
const toDataUrl = (blob) => new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(blob); });

const id = decodeURIComponent(location.hash.slice(1));
let job, resume, kind, bytes, layout, profile, resumeText;
let edits = [];
let tailoredBlob = null, letterBlob = null;

async function init() {
  const store = await chrome.storage.local.get(["jobs", "resume", "profile", "resumeText"]);
  job = store.jobs?.[id];
  resume = store.resume;
  profile = store.profile || {};
  resumeText = store.resumeText || "";
  if (!job) { document.querySelector("main").replaceChildren(h("p", { class: "empty" }, "This job isn't in your saved jobs.")); return; }
  const p = job.posting || {};
  $("#title").textContent = `Tailor for ${p.title || "this job"}`;
  $("#sub").textContent = [p.company, (p.locations || [])[0]].filter(Boolean).join(" · ");
  if (!resume) { $("#suggest").disabled = true; $("#editStatus").textContent = "Add your resume in Appliqué's settings first."; }
  else {
    bytes = new Uint8Array(await (await fetch(resume.dataUrl)).arrayBuffer());
    kind = bytes[0] === 0x25 ? "pdf" : "docx";
    layout = kind === "pdf" ? await pdfLayout(bytes) : { lines: await docxLines(bytes.buffer), mainFont: "" };
  }
  const missing = job.match?.missing || [];
  $("#keysSec").hidden = !missing.length;
  $("#keys").replaceChildren(...missing.map((k) => h("label", {}, h("input", { type: "checkbox", value: k, onchange: updateScores }), k)));
  if (job.tailored?.coverLetter) { $("#letter").value = job.tailored.coverLetter; $("#letterBox").hidden = false; checkLetter(); }
  updateScores();
}

const confirmed = () => [...document.querySelectorAll("#keys input:checked")].map((i) => i.value);
const accepted = () => edits.filter((e) => e.on);

async function updateScores() {
  const m = job.match;
  if (!m) { $("#scores").replaceChildren(h("div", { class: "score" }, h("b", {}, "–"), h("span", {}, "keyword match (add your resume in settings)"))); return; }
  const extra = accepted().map((e) => e.revised).join("\n");
  const after = extra ? await send({ type: "ENGINE", op: "keywordMatch", posting: job.posting?.description || "", resume: `${resumeText}\n${extra}`, keywords: job.summary?.keywords || [] }) : null;
  $("#scores").replaceChildren(
    h("div", { class: "score" }, h("b", {}, `${m.percent}%`), h("span", {}, "keyword match now")),
    ...(after?.percent == null ? [] : [h("div", { class: "score after" }, h("b", {}, `${after.percent}%`), h("span", {}, "with the changes you accepted"))]));
}

// ---------- resume edits ----------
$("#suggest").onclick = async () => {
  const lines = layout.lines.filter((l) => l.text.length >= 40 && !/\t/.test(l.text)).slice(0, 140).map((l) => ({ i: l.i, text: l.text }));
  $("#suggest").disabled = true;
  $("#editStatus").textContent = "Asking your AI provider…";
  const res = await send({ type: "TAILOR_EDITS", id, lines, confirmed: confirmed() });
  $("#suggest").disabled = false;
  $("#suggest").textContent = "Suggest again";
  if (!res || res.error) { $("#editStatus").textContent = res?.error || "No answer."; return; }
  edits = res.edits.map((e) => ({ ...e, on: e.check.ok }));
  const passed = edits.filter((e) => e.check.ok).length;
  $("#editStatus").textContent = edits.length ? `${edits.length} suggestions, ${passed} passed the fact check.` : "No changes needed: your lines already cover what they can.";
  renderEdits();
  invalidate();
  updateScores();
};

function renderEdits() {
  $("#edits").hidden = !edits.length;
  $("#edits").replaceChildren(...edits.map((e) => {
    const box = h("textarea", { "aria-label": "Suggested wording" });
    box.value = e.revised;
    const problems = h("div", { class: "problem" });
    const meta = h("div", { class: "meta" });
    const draw = () => {
      problems.textContent = e.check.ok ? "" : `Not used: it ${e.check.problems.join("; ")}.`;
      meta.replaceChildren(...(e.keywords || []).map((k) => h("span", { class: "chip" }, k)), e.check.ok ? h("span", { class: "passed" }, "Passed the fact check") : "");
    };
    const toggle = h("input", { type: "checkbox", "aria-label": "Use this change", onchange: (ev) => { e.on = ev.target.checked && e.check.ok; ev.target.checked = e.on; invalidate(); updateScores(); } });
    toggle.checked = e.on;
    let t;
    box.addEventListener("input", () => {
      clearTimeout(t);
      t = setTimeout(async () => {
        e.revised = box.value;
        e.check = await send({ type: "TAILOR_CHECK", kind: "line", original: e.original, revised: e.revised, confirmed: confirmed() });
        if (!e.check.ok) { e.on = false; toggle.checked = false; }
        draw(); invalidate(); updateScores();
      }, 500);
    });
    draw();
    return h("div", { class: "edit" }, toggle, h("div", { class: "was" }, e.original), h("span"), box, h("span"), meta, problems);
  }));
}

// ---------- cover letter ----------
$("#write").onclick = async () => {
  $("#write").disabled = true;
  $("#letterStatus").textContent = "Writing…";
  const res = await send({ type: "TAILOR_LETTER", id, confirmed: confirmed() });
  $("#write").disabled = false;
  $("#write").textContent = "Write again";
  if (!res || res.error) { $("#letterStatus").textContent = res?.error || "No answer."; return; }
  $("#letter").value = res.letter;
  $("#letterBox").hidden = false;
  $("#letterStatus").textContent = "";
  showLetterCheck(res.check);
  invalidate();
};
let lt;
$("#letter").addEventListener("input", () => { clearTimeout(lt); lt = setTimeout(checkLetter, 600); invalidate(); });
async function checkLetter() { showLetterCheck(await send({ type: "TAILOR_CHECK", kind: "letter", letter: $("#letter").value, confirmed: confirmed() })); }
function showLetterCheck(c) {
  $("#letterProblems").replaceChildren(c?.ok ? h("p", { class: "passed" }, "Passed the fact check.") : h("p", { class: "problem" }, `Check before you use it: it ${(c?.problems || []).join("; ")}.`));
}

// ---------- files ----------
function invalidate() {
  tailoredBlob = letterBlob = null;
  $("#dlResume").disabled = !resume;
  $("#dlLetter").disabled = !$("#letter").value.trim();
  $("#use").disabled = !resume && !$("#letter").value.trim();
}
const who = () => [profile.firstName, profile.lastName].filter(Boolean).join(" ") || profile.fullName || "Resume";
const fileBase = (what) => `${who()} - ${what} - ${(job.posting?.company || "Company").replace(/[\\/:*?"<>|]/g, "")}`;

async function buildResume() {
  if (tailoredBlob) return tailoredBlob;
  const chosen = accepted().map((e) => ({ i: e.i, revised: e.revised }));
  if (kind === "pdf") {
    const r = await applyPdfEdits(bytes, layout, chosen);
    if (r.refused.length) $("#saveStatus").textContent = `${r.refused.length} change${r.refused.length === 1 ? "" : "s"} didn't fit and ${r.refused.length === 1 ? "was" : "were"} left out.`;
    tailoredBlob = new Blob([r.bytes], { type: "application/pdf" });
  } else {
    tailoredBlob = (await applyDocxEdits(bytes.buffer, chosen)).blob;
  }
  return tailoredBlob;
}
async function buildLetter() {
  if (letterBlob) return letterBlob;
  const contact = [profile.email, profile.phone, profile.location || [profile.city, profile.state].filter(Boolean).join(", "), profile.linkedin].filter(Boolean).join("  |  ");
  letterBlob = new Blob([await letterPdf({ name: who(), contact, body: $("#letter").value.trim(), fontName: layout?.mainFont || "" })], { type: "application/pdf" });
  return letterBlob;
}
const download = (blob, name) => { const a = h("a", { href: URL.createObjectURL(blob), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
$("#dlResume").onclick = async () => download(await buildResume(), `${fileBase("Resume")}.${kind === "pdf" ? "pdf" : "docx"}`);
$("#dlLetter").onclick = async () => download(await buildLetter(), `${fileBase("Cover Letter")}.pdf`);

$("#previewBtn").onclick = async () => {
  if (!resume) return;
  $("#previewStatus").textContent = "Rendering…";
  const blob = kind === "pdf" ? await buildResume() : null;
  if (!blob) { $("#previewStatus").textContent = "Preview is for PDF resumes; download the .docx to see it in Word."; return; }
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false }).promise;
  const canvases = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const vp = page.getViewport({ scale: 1.6 });
    const c = h("canvas", { width: vp.width, height: vp.height, "aria-label": `Page ${n} of the tailored resume` });
    await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
    canvases.push(c);
  }
  $("#preview").replaceChildren(...canvases);
  $("#previewStatus").textContent = `${accepted().length} change${accepted().length === 1 ? "" : "s"} applied. Check every page before you use it.`;
};

$("#use").onclick = async () => {
  $("#use").disabled = true;
  const tailored = { coverLetter: $("#letter").value.trim() || null, edits: accepted().map((e) => ({ original: e.original, revised: e.revised })) };
  if (resume && accepted().length) tailored.resume = { name: `${fileBase("Resume")}.${kind === "pdf" ? "pdf" : "docx"}`, dataUrl: await toDataUrl(await buildResume()) };
  if (tailored.coverLetter) tailored.coverLetterFile = { name: `${fileBase("Cover Letter")}.pdf`, dataUrl: await toDataUrl(await buildLetter()) };
  const res = await send({ type: "TAILOR_SAVE", id, tailored });
  $("#use").disabled = false;
  $("#saveStatus").textContent = res?.error ? `Couldn't save: ${res.error}` : `Saved. Applications at ${job.posting?.company || "this company"} in the next 14 days get ${[tailored.resume && "this resume", tailored.coverLetter && "this cover letter"].filter(Boolean).join(" and ")}.`;
};

init().catch((e) => { $("#editStatus").textContent = String(e?.message || e); });
