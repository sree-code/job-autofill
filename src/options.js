import { metricsGate } from "./telemetry.js";
import { accessGate, loginReady } from "./account.js";
import { readResume, resumeText } from "./resume.js";
const SECTIONS = {
  Personal: ["firstName", "middleName", "lastName", "preferredName", "pronouns", "email", "phone", "phoneDeviceType"],
  Address: ["address1", "address2", "city", "state", "postalCode", "country", "location"],
  Links: ["linkedin", "github", "portfolio"],
  Work: ["currentCompany", "currentTitle", "yearsExperience", "salary", "startDate", "howHeard"],
  Education: ["school", "degree", "major", "gradYear", "gpa"],
  Eligibility: ["workAuthorized", "needsSponsorship", "willingToRelocate", "previouslyEmployed"],
  "About you": ["summary", "skills", "workHistory"],
  "Voluntary self-identification": ["gender", "race", "hispanic", "veteran", "disability"],
};
const FOOTS = {
  Eligibility: "Answer the way the forms ask, for example Yes or No.",
  "About you": "Used to draft answers to open questions when AI answers are on.",
  "Voluntary self-identification": "Optional. Leave blank and these questions stay unanswered.",
};
const LABELS = { address1: "Address line 1", address2: "Address line 2", linkedin: "LinkedIn", github: "GitHub", gradYear: "Graduation year",
  phoneDeviceType: "Phone type", gpa: "GPA", howHeard: "How you heard about the job", workAuthorized: "Authorized to work", needsSponsorship: "Needs visa sponsorship",
  willingToRelocate: "Willing to relocate", previouslyEmployed: "Worked here before", hispanic: "Hispanic or Latino", workHistory: "Work history", yearsExperience: "Years of experience" };
const LONG = new Set(["summary", "skills", "workHistory"]); // multi-line: textarea keeps newlines
const pretty = (k) => LABELS[k] || k.replace(/([A-Z])/g, " $1").toLowerCase().replace(/^./, (c) => c.toUpperCase());

const form = document.getElementById("f");
for (const [title, keys] of Object.entries(SECTIONS)) {
  const sec = document.createElement("div"); sec.className = "section";
  const h = document.createElement("h2"); h.textContent = title; sec.appendChild(h);
  const g = document.createElement("div"); g.className = "group";
  for (const k of keys) {
    const l = document.createElement("label"); l.className = LONG.has(k) ? "row stack" : "row";
    const t = document.createElement("span"); t.textContent = pretty(k); l.appendChild(t);
    const i = document.createElement(LONG.has(k) ? "textarea" : "input"); i.name = k;
    if (!LONG.has(k)) i.placeholder = "Not set";
    l.appendChild(i); g.appendChild(l);
  }
  sec.appendChild(g);
  if (FOOTS[title]) { const f = document.createElement("p"); f.className = "foot"; f.textContent = FOOTS[title]; sec.appendChild(f); }
  form.appendChild(sec);
}

// Trust the bytes, not the extension: a .docx saved as "resume.pdf" would be
// rejected or unreadable once uploaded to an ATS.
const SNIFF = [
  { magic: [0x25, 0x50, 0x44, 0x46], ext: "pdf", mime: "application/pdf" },                    // %PDF
  { magic: [0x50, 0x4b, 0x03, 0x04], ext: "docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }, // PK zip
  { magic: [0xd0, 0xcf, 0x11, 0xe0], ext: "doc", mime: "application/msword" },                  // OLE
];
async function readFile(file) {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  const kind = SNIFF.find((k) => k.magic.every((b, i) => head[i] === b));
  let name = file.name, mime = file.type || "application/octet-stream", fixed = false;
  if (kind) {
    mime = kind.mime;
    if (!name.toLowerCase().endsWith("." + kind.ext)) { name = name.replace(/\.[^.]*$/, "") + "." + kind.ext; fixed = true; }
  }
  const b64 = await new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(",")[1]);
    r.onerror = rej;
    r.readAsDataURL(file);
  });
  return { name, dataUrl: `data:${mime};base64,${b64}`, fixedFrom: fixed ? file.name : undefined };
}

for (const id of ["resume", "coverLetter"]) document.getElementById(id).addEventListener("change", (e) => {
  const f = e.target.files[0]; if (f) document.getElementById(`${id}Name`).textContent = `${f.name} (save to keep)`;
  if (f && id === "resume") offerFromResume(f); // read the jobs and schools out of it right away
});

// Import: fill the form from pasted JSON (does not save until the user clicks Save).
const ALL_KEYS = new Set(Object.values(SECTIONS).flat());
document.getElementById("importBtn").onclick = () => {
  const out = document.getElementById("importStatus");
  let data;
  try { data = JSON.parse(document.getElementById("importJson").value); } catch (e) { out.textContent = `Not valid JSON: ${e.message}`; return; }
  if (!data || typeof data !== "object" || Array.isArray(data)) { out.textContent = "Expected a JSON object."; return; }
  const used = [], ignored = [];
  for (const [k, v] of Object.entries(data)) {
    if (k === "experience" || k === "education") {
      if (Array.isArray(v)) { renderEntries(k, v); used.push(k); } else ignored.push(k);
      continue;
    }
    if (!ALL_KEYS.has(k)) { ignored.push(k); continue; }
    if (v == null || v === "") continue;
    form.elements[k].value = Array.isArray(v) ? v.join(k === "workHistory" ? "\n" : ", ") : String(v);
    used.push(k);
  }
  out.textContent = `Filled ${used.length} field(s).` + (ignored.length ? ` Ignored unknown keys: ${ignored.join(", ")}.` : "") + " Review them, then save.";
};

const settingsEl = document.getElementById("settings");
const sField = (k) => settingsEl.querySelector(`[name="${k}"]`);

function showAI() {
  chrome.runtime.sendMessage({ type: "AI_STATUS" }, (s) => {
    const el = document.getElementById("aiStatus");
    el.textContent = !s || s.error ? "Add an API key to turn on AI answers." :
      `Using ${s.model} (${s.provider}). Session ${s.sessionNumber}: ${s.turns} questions, ${s.contextTokens.toLocaleString()} of ${s.contextLimit.toLocaleString()} tokens. When a session fills up it's summarized into memory (${s.rollovers} so far).`;
  });
}
document.getElementById("resetAI").onclick = () => chrome.runtime.sendMessage({ type: "AI_RESET", keepMemory: true }, showAI);
document.getElementById("wipeAI").onclick = () => chrome.runtime.sendMessage({ type: "AI_RESET", keepMemory: false }, showAI);

// Placeholders follow the chosen provider.
const HINTS = { deepseek: ["deepseek-flash", "https://api.deepseek.com"], anthropic: ["claude-sonnet-5-5", "https://api.anthropic.com"] };
const syncHints = () => { const [m, u] = HINTS[sField("provider").value] || HINTS.deepseek; sField("model").placeholder = m; sField("baseURL").placeholder = u; };
sField("provider").addEventListener("change", syncHints);

chrome.storage.local.get(["profile", "resume", "coverLetter", "settings"], ({ profile = {}, resume, coverLetter, settings = {} }) => {
  for (const [k, v] of Object.entries(settings)) {
    const el = sField(k);
    if (!el) continue;
    if (el.type === "checkbox") el.checked = v === true || v === "true"; else el.value = String(v);
  }
  syncHints();
  lockUntilAccepted(settings);
  showAI();
  showQuiet(settings.quietHosts || []);
  for (const [k, v] of Object.entries(profile)) if (form.elements[k]) form.elements[k].value = v;
  renderEntries("experience", profile.experience || []);
  renderEntries("education", profile.education || []);
  if (!form.elements.phoneDeviceType.value) form.elements.phoneDeviceType.value = "Mobile";
  if (resume) document.getElementById("resumeName").textContent = resume.name;
  if (coverLetter) document.getElementById("coverLetterName").textContent = coverLetter.name;
});

document.getElementById("save").onclick = async () => {
  const profile = Object.fromEntries([...new FormData(form)].filter(([, v]) => v !== ""));
  profile.experience = readEntries("experience");
  profile.education = readEntries("education");
  const settings = {};
  settingsEl.querySelectorAll("[name]").forEach((el) => {
    if (el.type === "checkbox") { settings[el.name] = el.checked; return; }
    if (el.value === "") return;
    settings[el.name] = el.value === "true" ? true : el.value === "false" ? false : el.value;
  });
  const { settings: prev = {} } = await chrome.storage.local.get("settings");
  for (const k of ["telemetry", "telemetryURL", "quietHosts"]) if (k in prev) settings[k] = prev[k]; // not edited by these fields
  const data = { profile, settings };
  for (const id of ["resume", "coverLetter"]) {
    const f = document.getElementById(id).files[0];
    if (f) {
      data[id] = await readFile(f);
      const note = document.getElementById(`${id}Name`);
      note.textContent = data[id].fixedFrom
        ? `Saved as ${data[id].name} (the file "${data[id].fixedFrom}" is really a ${data[id].name.split(".").pop().toUpperCase()}).`
        : data[id].name;
    }
  }
  // The resume's text, for the keyword match on job pages (kept in this browser).
  const newResume = document.getElementById("resume").files[0];
  if (newResume) data.resumeText = await resumeText(newResume).catch(() => "");
  await chrome.storage.local.set(data);
  const s = document.getElementById("status");
  s.textContent = "Saved"; setTimeout(() => (s.textContent = ""), 2000);
  showAI();
};

// Beta gate: the page (and the extension) stays locked until metrics are
// accepted and, once Google sign-in is set up in this build, you've signed in.
const READY = loginReady();
const ask = (op) => new Promise((r) => chrome.runtime.sendMessage({ type: "ACCOUNT", op }, (res) => { void chrome.runtime.lastError; r(res || { error: "no response" }); }));
async function lockUntilAccepted(settings) {
  const { account = null } = await chrome.storage.local.get("account");
  const { allowed } = accessGate(metricsGate(settings), account, READY);
  document.getElementById("consent").hidden = allowed;
  document.getElementById("app").inert = !allowed;
  if (READY) {
    document.getElementById("consentTitle").textContent = "Sign in to use the beta";
    document.getElementById("consentAccount").hidden = false;
    document.getElementById("consentYes").textContent = "Continue with Google";
  }
  showAccount(account);
}
document.getElementById("consentYes").onclick = async () => {
  const status = document.getElementById("consentStatus");
  if (READY) {
    status.textContent = "Waiting for Google…";
    const r = await ask("signIn");
    status.textContent = r.error || (r.restored ? "Signed in. Your backup was restored." : "Signed in.");
    if (r.error) return;
    if (r.restored) setTimeout(() => location.reload(), 800);
  } else {
    const { settings = {} } = await chrome.storage.local.get("settings");
    await chrome.storage.local.set({ settings: { ...settings, telemetry: true } });
  }
  const { settings = {} } = await chrome.storage.local.get("settings");
  lockUntilAccepted(settings);
  chrome.runtime.sendMessage({ type: "TELEMETRY", event: "consent", props: {} }, () => void chrome.runtime.lastError);
};

// ---------- account ----------
function showAccount(account) {
  document.getElementById("accountBox").hidden = !account;
  if (!account) return;
  document.getElementById("accEmail").textContent = account.email;
  document.getElementById("accSynced").textContent = account.syncError ? `Failed: ${account.syncError}` : account.syncedAt ? new Date(account.syncedAt).toLocaleString() : "Not yet";
}
chrome.storage.onChanged.addListener((c) => { if (c.account) showAccount(c.account.newValue); });
const note = (t) => (document.getElementById("accNote").textContent = t);
document.getElementById("accBackup").onclick = async () => { note("Backing up…"); const r = await ask("backup"); note(r.error ? `Backup failed: ${r.error}` : "Backed up."); };
document.getElementById("accRestore").onclick = async () => {
  if (!confirm("Replace the profile, files, remembered answers and saved jobs in this browser with your backup?")) return;
  const r = await ask("restore");
  if (r.error) return note(`Restore failed: ${r.error}`);
  location.reload();
};
document.getElementById("accSignOut").onclick = async () => { await ask("signOut"); location.reload(); };
document.getElementById("accDelete").onclick = async () => {
  if (!confirm("Delete your Appliqué account and the backup on the server? This can't be undone. Data in this browser stays until you uninstall.")) return;
  const r = await ask("deleteAccount");
  if (r.error) return note(`Couldn't delete: ${r.error}`);
  location.reload();
};

// Sites where the user said "Don't show on this site".
function showQuiet(hosts) {
  const box = document.getElementById("quietBox"), list = document.getElementById("quietList");
  box.hidden = !hosts.length;
  list.replaceChildren(...hosts.map((host) => {
    const row = document.createElement("div"); row.className = "row";
    const name = document.createElement("span"); name.textContent = host;
    const btn = document.createElement("button"); btn.type = "button"; btn.className = "link"; btn.textContent = "Show again";
    btn.onclick = async () => {
      const { settings = {} } = await chrome.storage.local.get("settings");
      const next = (settings.quietHosts || []).filter((h) => h !== host);
      await chrome.storage.local.set({ settings: { ...settings, quietHosts: next } });
      showQuiet(next);
    };
    row.append(name, btn);
    return row;
  }));
}

// The most recent saved jobs (read by Appliqué on job pages).
async function showJobs() {
  const { jobs = {} } = await chrome.storage.local.get("jobs");
  const list = Object.values(jobs).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  const el = document.getElementById("jobsList");
  document.getElementById("clearJobs").hidden = !list.length;
  if (!list.length) return;
  el.replaceChildren(...list.slice(0, 25).map((j) => {
    const a = document.createElement("a"); a.className = "job-row"; a.href = j.url; a.target = "_blank"; a.rel = "noopener";
    const text = document.createElement("div");
    const b = document.createElement("b"); b.textContent = j.posting?.title || j.url;
    const small = document.createElement("small");
    small.textContent = [j.posting?.company, j.posting?.locations?.[0], j.summary ? "AI summary" : ""].filter(Boolean).join(" · ");
    text.append(b, small);
    const when = document.createElement("span"); when.className = "when";
    when.textContent = new Date(j.updatedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    a.append(text, when);
    return a;
  }));
  if (list.length > 25) {
    const more = document.createElement("div"); more.className = "row";
    const t = document.createElement("span"); t.className = "value"; t.style.marginLeft = "0"; t.textContent = `and ${list.length - 25} more`;
    more.append(t); el.append(more);
  }
}
document.getElementById("clearJobs").onclick = async () => {
  if (!confirm("Delete all saved jobs and their summaries from this browser? This can't be undone.")) return;
  await chrome.storage.local.set({ jobs: {} });
  document.getElementById("jobsList").innerHTML = '<div class="row"><span class="value" style="margin-left:0">No jobs yet.</span></div>';
  document.getElementById("clearJobs").hidden = true;
};
showJobs();

// ---------- work experience and education (one block per entry) ----------
const ENTRY_FIELDS = {
  experience: [["title", "Job title"], ["company", "Company"], ["location", "Location"], ["start", "From", "month"], ["end", "To", "month"], ["current", "I work here now", "switch"], ["description", "Description", "long"]],
  education: [["school", "School"], ["degree", "Degree"], ["major", "Field of study"], ["location", "Location"], ["start", "From", "month"], ["end", "To (or expected)", "month"], ["gpa", "GPA"]],
};
const listEl = (kind) => document.getElementById(kind === "experience" ? "expList" : "eduList");

function entryBlock(kind, e = {}) {
  const box = document.createElement("div"); box.className = "group entry"; box.dataset.kind = kind;
  const head = document.createElement("div"); head.className = "row head";
  const t = document.createElement("b"); head.append(t);
  const rm = document.createElement("button"); rm.type = "button"; rm.className = "link"; rm.textContent = "Remove";
  rm.onclick = () => { box.remove(); numberEntries(kind); };
  head.append(rm); box.append(head);
  for (const [key, label, type] of ENTRY_FIELDS[kind]) {
    const row = document.createElement("label"); row.className = type === "long" ? "row stack" : "row";
    const span = document.createElement("span"); span.textContent = label; row.append(span);
    let input;
    if (type === "long") { input = document.createElement("textarea"); input.value = e[key] || ""; }
    else if (type === "switch") { input = document.createElement("input"); input.type = "checkbox"; input.className = "switch"; input.checked = !!e[key]; }
    else { input = document.createElement("input"); input.placeholder = type === "month" ? "YYYY-MM" : "Not set"; input.value = e[key] || ""; }
    input.dataset.key = key;
    row.append(input); box.append(row);
  }
  return box;
}
function numberEntries(kind) {
  [...listEl(kind).children].forEach((b, i) => (b.querySelector(".head b").textContent = `${kind === "experience" ? "Job" : "School"} ${i + 1}`));
}
function renderEntries(kind, list) {
  listEl(kind).replaceChildren(...list.map((e) => entryBlock(kind, e)));
  numberEntries(kind);
}
function readEntries(kind) {
  return [...listEl(kind).children].map((b) => Object.fromEntries([...b.querySelectorAll("[data-key]")].map((i) => [i.dataset.key, i.type === "checkbox" ? i.checked : i.value.trim()])))
    .filter((e) => Object.entries(e).some(([k, v]) => k !== "current" && v));
}
document.getElementById("addExp").onclick = () => { listEl("experience").append(entryBlock("experience")); numberEntries("experience"); };
document.getElementById("addEdu").onclick = () => { listEl("education").append(entryBlock("education")); numberEntries("education"); };

// ---------- remembered answers and recent changes ----------
async function showLearned() {
  const { learned = {} } = await chrome.storage.local.get("learned");
  const answers = Object.entries(learned.answers || {}).sort((a, b) => (a[1].at < b[1].at ? 1 : -1));
  const mem = document.getElementById("memList");
  if (answers.length) mem.replaceChildren(...answers.slice(0, 60).map(([sig, a]) => {
    const row = document.createElement("div"); row.className = "row";
    const text = document.createElement("span"); text.style.flex = "1"; text.style.minWidth = "0";
    const b = document.createElement("b"); b.style.fontWeight = "500"; b.textContent = a.label;
    const small = document.createElement("small"); small.style.display = "block"; small.style.color = "var(--label-2)";
    let host = ""; try { host = new URL(a.url).hostname; } catch {}
    small.textContent = `${a.value.slice(0, 120)}${host ? ` · ${host}` : ""}`;
    text.append(b, small);
    const rm = document.createElement("button"); rm.type = "button"; rm.className = "link"; rm.textContent = "Forget";
    rm.onclick = async () => {
      const { learned: cur = {} } = await chrome.storage.local.get("learned");
      delete cur.answers?.[sig];
      await chrome.storage.local.set({ learned: cur });
      showLearned();
    };
    row.append(text, rm); return row;
  }));
  const edits = (learned.edits || []).slice(0, 10);
  document.getElementById("editBox").hidden = !edits.length;
  document.getElementById("editList").replaceChildren(...edits.map((e) => {
    const row = document.createElement("div"); row.className = "row";
    let host = ""; try { host = new URL(e.url).hostname; } catch {}
    const span = document.createElement("span"); span.style.flex = "1";
    span.textContent = `${e.label}: “${String(e.from).slice(0, 40)}” → “${String(e.to).slice(0, 40)}”`;
    const when = document.createElement("span"); when.className = "value"; when.textContent = host;
    row.append(span, when); return row;
  }));
}
showLearned();

// ---------- reading work experience and education out of the resume ----------
// pdf.js / DOCX → text (src/resume.js) → the Rust engine (resume.rs). All on this computer.
let parsed = null;
const fmtDates = (e) => [e.start, e.current ? "Present" : e.end].filter(Boolean).join(" – ");
async function offerFromResume(source) {
  const box = document.getElementById("resumeRead"), title = document.getElementById("rrTitle"), list = document.getElementById("rrList"), use = document.getElementById("rrUse");
  box.hidden = false;
  use.hidden = true;
  title.textContent = "Reading your resume…";
  list.textContent = "";
  try {
    parsed = await readResume(source);
  } catch (e) {
    title.textContent = "Couldn't read that resume";
    list.textContent = String(e?.message || e);
    return;
  }
  const jobs = parsed.experience || [], schools = parsed.education || [];
  if (!jobs.length && !schools.length) {
    title.textContent = "No work experience found in this resume";
    list.textContent = "Add your jobs below. A resume that is a scanned image can't be read.";
    return;
  }
  title.textContent = `Found ${jobs.length} work experience ${jobs.length === 1 ? "entry" : "entries"} and ${schools.length} school${schools.length === 1 ? "" : "s"} in your resume`;
  list.replaceChildren(...[
    ...jobs.map((j, i) => `${i + 1}. ${j.title || "?"} · ${j.company || "?"}${j.location ? ` · ${j.location}` : ""} · ${fmtDates(j)}`),
    ...schools.map((s) => `${s.degree || "?"}${s.major ? ` in ${s.major}` : ""} · ${s.school || "?"} · ${fmtDates(s)}${s.gpa ? ` · GPA ${s.gpa}` : ""}`),
  ].map((t) => Object.assign(document.createElement("div"), { textContent: t })));
  use.hidden = false;
}
document.getElementById("rrUse").onclick = () => {
  if (!parsed) return;
  if (parsed.experience?.length) renderEntries("experience", parsed.experience);
  if (parsed.education?.length) renderEntries("education", parsed.education);
  // Single-value fields too, only where they're empty.
  const now = parsed.experience?.[0], edu = parsed.education?.[0];
  const fill = (k, v) => { if (v && form.elements[k] && !form.elements[k].value) form.elements[k].value = v; };
  if (now) { fill("currentTitle", now.title); fill("currentCompany", now.company); }
  if (edu) { fill("school", edu.school); fill("degree", edu.degree); fill("major", edu.major); fill("gradYear", (edu.end || "").slice(0, 4)); fill("gpa", edu.gpa); }
  document.getElementById("resumeRead").hidden = true;
  const s = document.getElementById("status"); s.textContent = "Filled from your resume. Check it, then Save."; setTimeout(() => (s.textContent = ""), 6000);
};
document.getElementById("rrSkip").onclick = () => { document.getElementById("resumeRead").hidden = true; };
document.getElementById("readResume").onclick = async () => {
  const f = document.getElementById("resume").files[0];
  const { resume } = await chrome.storage.local.get("resume");
  if (!f && !resume) { alert("Add your resume under Files first."); return; }
  offerFromResume(f || resume);
};

// A resume saved before keyword matching existed: read its text once, quietly.
chrome.storage.local.get(["resume", "resumeText"], async ({ resume, resumeText: t }) => {
  if (resume && !t) { try { await chrome.storage.local.set({ resumeText: await resumeText(resume) }); } catch {} }
});
