// Orchestrator: notice job postings and applications, fill known fields from
// the local profile, ask the AI session for the rest, report.
(() => {
  const NS = globalThis.JobAutofill;
  if (!NS || NS.loaded) return;
  NS.loaded = true;
  const { matcher, filler, adapters } = NS;
  const panel = () => NS.panel;

  // Tick boxes that sign you up for something or make a legal statement are
  // never ticked by Appliqué, by profile or AI. They're listed for the user.
  const LEAVE_FOR_USER = /talent (community|network|pool)|newsletter|marketing|promotional|subscribe|send me|keep me (informed|updated|posted)|job alerts?|i (agree|accept|consent|certify|confirm|acknowledge|understand|attest)|terms (of|and)|privacy (policy|notice|statement)|consent|acknowledg|certif|attest|signature|e-?sign/i;

  // Short, human label for the checklist.
  function shortLabel(el) {
    const first = matcher.describe(el).split(" | ").map((t) => t.replace(/\*/g, "").replace(/\s+/g, " ").trim()).find((t) => t && !/^(yes|no|true|false|on)$/i.test(t));
    return (first || el.name || el.id || "Untitled field").slice(0, 90);
  }
  const isRequired = (el) => el.required || el.getAttribute("aria-required") === "true" || /\*/.test(matcher.describe(el).split(" | ")[0] || "");

  // ---------- main-world bridge client ----------
  let reqSeq = 0;
  const pending = new Map();
  document.addEventListener("jaf:res", (e) => {
    try {
      const { id, result } = JSON.parse(e.detail);
      pending.get(id)?.(result);
      pending.delete(id);
    } catch {}
  });
  function bridge(op, ...args) {
    if (!document.documentElement.hasAttribute("data-jaf-bridge")) return Promise.resolve(null);
    const id = `r${++reqSeq}`;
    return new Promise((resolve) => {
      pending.set(id, resolve);
      document.dispatchEvent(new CustomEvent("jaf:req", { detail: JSON.stringify({ id, op, args }) }));
      setTimeout(() => pending.has(id) && (pending.delete(id), resolve(null)), 1500);
    });
  }

  const getData = () => new Promise((r) => chrome.storage.local.get(["profile", "resume", "coverLetter", "settings", "learned"], r));
  const message = (msg) =>
    new Promise((r) => {
      try { chrome.runtime.sendMessage(msg, (res) => { void chrome.runtime.lastError; r(res); }); }
      catch (e) { r({ error: String(e?.message || e) }); }
    });
  // LinkedIn's help center doesn't allow extensions that automate activity on
  // the site: nothing runs there on its own. Every action waits for a click.
  const LINKEDIN = /(^|\.)linkedin\.com$/i.test(location.hostname);
  const hostKey = location.hostname.replace(/^www\./, "");
  const askAI = (questions) =>
    new Promise((r) => {
      try {
        chrome.runtime.sendMessage({ type: "AI_ANSWER", questions, page: { url: location.href, title: document.title } }, (res) => {
          void chrome.runtime.lastError;
          r(res || { answers: [], error: "no-response" });
        });
      } catch (e) { r({ answers: [], error: String(e) }); }
    });

  function valueFor(key, p, files) {
    if (key === "fullName") return p.fullName || [p.firstName, p.lastName].filter(Boolean).join(" ");
    if (key === "resume") return files.resume;
    if (key === "coverLetter") return files.coverLetter;
    if (key === "location") return p.location || [p.city, p.state].filter(Boolean).join(", ");
    if (key === "phoneDeviceType") return p.phoneDeviceType || "Mobile";
    return p[key];
  }

  // ---------- learning from you ----------
  // What Appliqué wrote into each field, so an edit can be told apart from our fill.
  const filledFrom = new Map(); // jaf-id -> {key, value}
  const norm = (s) => String(s || "").toLowerCase().replace(/\*|\brequired\b/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  const identOf = (el) => el.name || el.id || el.getAttribute("data-automation-id") || "";
  const sigOf = (el) => `${norm(shortLabel(el))}|${norm(identOf(el))}`;

  // An answer you gave before: same question and same field name, or the same
  // long question anywhere ("Have you ever worked for X…" is specific enough;
  // "Job title" is not).
  function rememberedFor(el, learned = {}) {
    const answers = learned.answers || {};
    const exact = answers[sigOf(el)];
    if (exact) return exact;
    const q = norm(shortLabel(el));
    if (q.length < 25) return null;
    return Object.values(answers).find((a) => norm(a.label) === q) || null;
  }

  function currentValue(el, kind) {
    if (kind === "select") return el.selectedIndex > 0 ? el.options[el.selectedIndex].textContent.trim() : "";
    if (kind === "choice") {
      const group = filler.groupOf(el);
      const on = group.find((g) => g.checked);
      if (!on) return "";
      return el.type === "checkbox" && group.length === 1 ? "Yes" : (on.labels?.[0]?.textContent || on.value || "").replace(/\s+/g, " ").trim();
    }
    return String(el.isContentEditable ? el.textContent : el.value ?? "").trim();
  }

  const PRETTY = { yearsExperience: "years of experience", howHeard: "how you heard", startDate: "start date", currentTitle: "current title", currentCompany: "current company" };

  // You changed a field (a real change event from you, not our fill):
  // - a field Appliqué filled from your profile → your profile takes the new value;
  // - a field your profile had no value for → saved to your profile when it's a
  //   profile question, and always remembered for the next application;
  // - every edit is logged with the page address.
  async function learnFrom(el) {
    if (!(el instanceof Element) || !el.matches("input, select, textarea") || el.closest("#applique-panel-host")) return;
    if (["password", "hidden", "file", "search"].includes(el.type) || matcher.isSiteSearch(el)) return;
    const kind = kindOf(el);
    if (kind === "file" || kind === "combobox") return; // shortcut: custom dropdowns aren't learned yet; their typed text isn't the chosen value
    const label = matcher.describe(el);
    if (el.type === "checkbox" && LEAVE_FOR_USER.test(label)) return; // consent boxes are never remembered
    const value = currentValue(el, kind);
    if (!value || value.length > 3000) return;
    const id = jafId(el);
    const was = filledFrom.get(id);
    if (was && was.value === value) return;
    const { profile = {} } = await getData();
    const now = new Date().toISOString();
    const url = location.href.split("#")[0];
    const short = shortLabel(el);
    let profileKey = null;
    if (was && /^[a-zA-Z]+$/.test(was.key) && !["fullName", "learned", "ai"].includes(was.key)) profileKey = was.key;
    else if (!was) {
      const k = matcher.classify(el);
      const repeated = NS.sections?.sectionOf(el) || /\[[1-9]\d*\]/.test(identOf(el));
      if (k && !profile[k] && !repeated && !["resume", "coverLetter", "fullName"].includes(k)) profileKey = k;
    }
    // Saved by the background script one at a time (src/learn.js), so other tabs can't overwrite it.
    const res = await message({ type: "LEARN", sig: sigOf(el), answer: { label: short, value, url, at: now },
      edit: was ? { url, label: short, key: was.key, from: was.value, to: value, at: now } : null, profileKey, onlyIfEmpty: !was });
    if (res?.saved !== profileKey) profileKey = null;
    filledFrom.set(id, { key: was?.key || profileKey || "learned", value });
    const note = profileKey ? `Saved to your profile: ${PRETTY[profileKey] || profileKey.replace(/([A-Z])/g, " $1").toLowerCase()}.` : `Remembered “${short.slice(0, 40)}” for next time.`;
    if (panel()?.isMounted()) panel().update({ learnedNote: note });
  }
  document.addEventListener("change", (e) => { if (e.isTrusted) learnFrom(e.composedPath()[0]).catch(() => {}); }, true);

  let jafSeq = 0;
  const jafId = (el) => el.getAttribute("data-jaf-id") || (el.setAttribute("data-jaf-id", `d-${++jafSeq}`), el.getAttribute("data-jaf-id"));

  const kindOf = (el) =>
    el.type === "file" ? "file"
    : el.tagName === "SELECT" ? "select"
    : el.type === "radio" || el.type === "checkbox" ? "choice"
    : el.getAttribute("role") === "combobox" || el.getAttribute("aria-haspopup") === "listbox" ? "combobox"
    : "text";

  async function writeDom(el, kind, val, fw) {
    let ok = false;
    if (kind === "file") ok = filler.fillFile(el, val);
    else if (kind === "select") ok = filler.fillSelect(el, val);
    else if (kind === "choice") ok = filler.fillChoice(el, val);
    else if (kind === "combobox") ok = await filler.fillCombobox(el, val);
    else ok = filler.fillText(el, val);
    // AngularJS: also push through ngModelController (covers custom directives).
    // (Text only: select/radio already go through ng-model's change handler with the proper option value.)
    if (ok && fw?.angularjs && kind === "text") await bridge("ngjsSync", jafId(el), el.value);
    return ok;
  }

  function optionsOf(el, kind) {
    if (kind === "select") return [...el.options].map((o) => o.textContent.trim()).filter((t) => t && !/^select|choose|--/i.test(t));
    if (kind === "choice") return filler.groupOf(el).map((g) => (g.labels?.[0]?.textContent || g.value).trim());
    return undefined;
  }

  // Highlight what was filled; for radio groups, the option actually chosen.
  function markFilled(el, kind, ...extra) {
    const target = kind === "choice" ? filler.groupOf(el).find((g) => g.checked) || el : el;
    target.classList.add("jaf-filled", ...extra);
  }

  let running = false;
  const sendTelemetry = (event, props) => {
    try { chrome.runtime.sendMessage({ type: "TELEMETRY", event, props }, () => void chrome.runtime.lastError); } catch {}
  };

  // Beta: filling is locked until usage metrics are accepted on the options page.
  const gate = () => new Promise((r) => {
    try { chrome.runtime.sendMessage({ type: "GATE" }, (res) => { void chrome.runtime.lastError; r(res || {}); }); }
    catch { r({}); }
  });
  let gateNoticeShown = false;

  async function autofill({ useAI = true, trigger = "button" } = {}) {
    if (running) return { filled: [], skipped: [], busy: true };
    if ((await gate()).allowed === false) {
      if (trigger !== "auto" || !gateNoticeShown) {
        gateNoticeShown = true;
        if (panel()?.isMounted()) panel().update({ phase: "consent" });
        else toast("Finish setting up Appliqué", "Open Appliqué's settings to sign in and accept the beta terms.");
        if (trigger !== "auto") try { chrome.runtime.sendMessage({ type: "OPEN_OPTIONS" }); } catch {}
      }
      return { filled: [], skipped: [], needsConsent: true };
    }
    running = true;
    const t0 = performance.now();
    try {
      const report = await runFill(useAI, t0);
      if (report.fields) {
        sendTelemetry("autofill_run", {
          host: location.hostname, trigger, framework: report.framework, versions: report.versions, adapter: report.adapter,
          fields: report.fields, filled: report.filled.length, filledKeys: report.filled.map((k) => (k.startsWith("ai:") ? "ai" : k)),
          skipped: report.skipped.length, skippedLabels: report.skipped, failures: report.failures, ms: report.ms,
          ai: report.ai && { ...report.ai, provider: report.ai.session?.provider, model: report.ai.session?.model,
            contextTokens: report.ai.session?.contextTokens, rollovers: report.ai.session?.rollovers },
        });
      }
      return report;
    } catch (e) {
      sendTelemetry("error", { where: "autofill", message: String(e?.message || e), host: location.hostname });
      throw e;
    } finally {
      running = false;
    }
  }

  // More jobs or schools in the profile than blocks on the form: press the form's own
  // "Add" / "Add Another" in that section (Workday starts with one or none). Stops as
  // soon as a press doesn't add a block, so it can never run away.
  function addButtonFor(section) {
    const words = { experience: /experience|employment|work history|job/i, education: /education|school|degree/i, websites: /website|link|url/i }[section];
    return [...document.querySelectorAll("button, [role=button], a[href='#'], a:not([href])")].find((b) => {
      if (b.closest("#applique-panel-host") || !b.getClientRects().length || b.disabled) return false;
      const t = (b.getAttribute("aria-label") || b.textContent || "").replace(/\s+/g, " ").trim();
      if (t.length > 40 || !/^(\+\s*)?add(\s+another)?\b/i.test(t)) return false;
      return words.test(t) || NS.sections.sectionOf(b) === section;
    });
  }
  async function addMissingBlocks(profile) {
    if (!NS.sections) return;
    const count = (section) => new Set([...NS.sections.plan(matcher.collectControls(), matcher.describe).values()]
      .filter((p) => p.section === section && ["title", "company", "school", "url"].includes(p.sub)).map((p) => p.index)).size;
    for (const section of ["experience", "education", "websites"]) {
      const want = Math.min(10, NS.sections.listFor(profile, section)?.length || 0);
      let have = count(section);
      for (let guard = 0; guard < 10 && have < want; guard++) {
        const btn = addButtonFor(section);
        if (!btn) break;
        btn.click();
        await filler.sleep(700);
        const now = count(section);
        if (now <= have) break;
        have = now;
      }
    }
  }

  async function runFill(useAI, t0) {
    {
      const { profile = {}, resume, coverLetter, settings = {}, learned = {} } = await getData();
      // Tailored files approved for this company's job win over the defaults.
      const info = jobInfo();
      const tailored = await message({ type: "GET_TAILORED", company: info.company, host: location.hostname, title: info.title });
      const files = { resume: tailored?.resume || resume, coverLetter: tailored?.coverLetterFile || coverLetter, coverLetterText: tailored?.coverLetter || "" };
      const fw = (await bridge("detect")) || { primary: "unknown" };
      const adapter = adapters.adapterFor();
      const report = { framework: fw.primary, versions: fw.versions, adapter: adapter?.name || null, fields: 0, filled: [], skipped: [], failures: [], ai: null, items: [] };
      const item = (id, label, status, required = false) => { const it = { id, label, status, required }; report.items.push(it); return it; };
      const pendingItems = new Map(); // jaf-id -> item awaiting the AI
      const unknown = []; // questions for the AI: {id, label, type, options, write()}

      // 1) Ext JS: drive components, not DOM.
      const extHandled = new Set();
      if (fw.ext) {
        const fields = (await bridge("extFields")) || [];
        for (const f of fields) {
          report.fields++;
          const dom = document.querySelector(`[data-jaf-id="${CSS.escape(f.id)}"]`);
          if (dom) extHandled.add(dom);
          const extLabel = (f.label.split(" | ")[0] || f.name || "Field").slice(0, 90);
          if (f.hasValue) { item(f.id, extLabel, "existing"); continue; }
          const key = matcher.classifyText(f.label);
          const val = key ? valueFor(key, profile, files) : null;
          if (key && val != null && val !== "" && key !== "resume") {
            const r = await bridge("extSet", f.id, String(val));
            if (r?.ok) { report.filled.push(key); dom?.classList.add("jaf-filled"); item(f.id, extLabel, "profile"); continue; }
            report.failures.push({ key, kind: f.xtype || "ext" });
          }
          unknown.push({ id: f.id, label: f.label, type: f.isCheckbox ? "checkbox" : f.options ? "select" : "text", options: f.options,
            write: async (v) => (await bridge("extSet", f.id, v))?.ok });
          pendingItems.set(f.id, item(f.id, extLabel, "empty"));
        }
      }

      // 2) DOM controls (React / Angular / Vue / vanilla all accept native-setter + events).
      const seenGroups = new Set();
      await addMissingBlocks(profile);
      const controls = matcher.collectControls();
      // Work experience / education blocks: job 2's fields get job 2 from the profile.
      const sectionPlan = NS.sections ? NS.sections.plan(controls, matcher.describe) : new Map();
      const hasList = (section) => (NS.sections.listFor(profile, section) || []).length > 0 || (section !== "websites" && Array.isArray(NS.sections.listFor(profile, section)));
      let step = 0;
      panel()?.update({ phase: "filling", done: 0, total: controls.length });
      for (const el of controls) {
        if (++step % 3 === 0) panel()?.update({ done: step });
        if (extHandled.has(el) || el.closest(".x-field, .x-form-item") && fw.ext) continue;
        const kind = kindOf(el);
        if (kind === "choice") {
          const g = filler.groupKey(el);
          if (seenGroups.has(g)) continue;
          seenGroups.add(g);
        }
        report.fields++;
        const id = jafId(el), short = shortLabel(el), required = isRequired(el);
        const label = matcher.describe(el);
        if (kind === "choice" && el.type === "checkbox" && LEAVE_FOR_USER.test(label)) {
          item(id, short, filler.hasValue(el, kind) ? "existing" : "yours", required);
          continue;
        }
        const sp = sectionPlan.get(el);
        if (sp && hasList(sp.section)) {
          const sval = NS.sections.valueFor(el, sp, profile);
          const skey = `${sp.section}[${sp.index}].${sp.sub}`;
          let ok = false;
          if (sval != null && sval !== "") {
            if (sp.sub === "current" && el.type === "checkbox") ok = el.checked || (el.click(), true);
            else try { ok = await writeDom(el, kind, sval, fw); } catch (e) { console.warn("[job-autofill]", skey, e); }
            // "Master of Science" against a dropdown that says "M.S." or "Master's Degree".
            if (!ok && sp.sub === "degree" && !filler.hasValue(el, kind)) {
              for (const alias of NS.sections.degreeAliases(sval)) { try { if ((ok = await writeDom(el, kind, alias, fw))) break; } catch {} }
            }
          }
          if (ok) { report.filled.push(sp.section); markFilled(el, kind); item(id, short, "profile", required); filledFrom.set(id, { key: skey, value: String(sval) }); continue; }
          if (filler.hasValue(el, kind)) { item(id, short, "existing", required); continue; }
          // No such job or school in the profile (or this one is current, so no end date): left for you, not the AI.
          if (!(sp.sub === "end" || sp.sub === "current")) item(id, short, "empty", required);
          continue;
        }
        const key = adapters.keyFromAdapter(adapter, el) || matcher.classify(el);
        let val = key ? valueFor(key, profile, files) : null;
        if ((key === "coverLetter" || key === "resume") && kind !== "file") val = key === "coverLetter" ? files.coverLetterText || null : null; // a text box wants text, not a file
        if (key && val != null && val !== "") {
          let ok = false;
          try { ok = await writeDom(el, kind, val, fw); } catch (e) { console.warn("[job-autofill]", key, e); }
          if (ok) { report.filled.push(key); markFilled(el, kind); item(id, short, "profile", required); filledFrom.set(id, { key, value: String(val) }); continue; }
          if (!filler.hasValue(el, kind)) report.failures.push({ key, kind });
        }
        if (filler.hasValue(el, kind)) { item(id, short, "existing", required); continue; }
        if (kind === "file") { item(id, short, "empty", required); continue; }
        const mem = rememberedFor(el, learned);
        if (mem) {
          let ok = false;
          try { ok = await writeDom(el, kind, mem.value, fw); } catch {}
          if (ok) { report.filled.push("learned"); markFilled(el, kind); item(id, short, "learned", required); filledFrom.set(id, { key: "learned", value: mem.value }); continue; }
        }
        pendingItems.set(id, item(id, short, "empty", required));
        unknown.push({ id, label, type: kind, options: optionsOf(el, kind), required: el.required || el.getAttribute("aria-required") === "true",
          write: (v) => writeDom(el, kind, v, fw) });
      }

      // 3) AI for everything left (one batched call; session keeps memory across forms).
      if (useAI && settings.aiEnabled !== false && unknown.length) {
        const ta = performance.now();
        panel()?.update({ phase: "ai" });
        const res = await askAI(unknown.map(({ write, ...q }) => q));
        report.ai = { asked: unknown.length, answered: 0, error: res.error || null, session: res.session || null,
          latencyMs: res.latencyMs ?? Math.round(performance.now() - ta), reasoning: res.reasoning };
        const byId = new Map(unknown.map((q) => [q.id, q]));
        for (const a of res.answers || []) {
          const q = byId.get(a.id);
          if (!q || !a.answer || a.confidence === "low") continue;
          if (await q.write(a.answer)) {
            report.filled.push(`ai:${q.label.slice(0, 40)}`);
            report.ai.answered++;
            const qel = document.querySelector(`[data-jaf-id="${CSS.escape(q.id)}"]`);
            if (qel) markFilled(qel, qel.type === "radio" || qel.type === "checkbox" ? "choice" : "text", "jaf-ai");
            if (pendingItems.has(q.id)) pendingItems.get(q.id).status = "ai";
            filledFrom.set(q.id, { key: "ai", value: String(a.answer) });
            byId.delete(a.id);
          }
        }
        report.skipped.push(...[...byId.values()].map((q) => q.label));
      } else {
        report.skipped.push(...unknown.map((q) => q.label));
      }

      if (tailored && (report.filled.includes("resume") || report.filled.includes("coverLetter"))) {
        report.tailoredNote = `Used your tailored ${[tailored.resume && "resume", (tailored.coverLetterFile || tailored.coverLetter) && "cover letter"].filter(Boolean).join(" and ")} for ${tailored.title || "this job"}.`;
      }
      report.ms = Math.round(performance.now() - t0);
      // Required questions first in each group.
      report.items.sort((a, b) => (b.required ? 1 : 0) - (a.required ? 1 : 0));
      if (panel()?.isMounted()) {
        panel().update({ phase: "done", items: report.items, nextLabel: nextButton()?.label, error: report.ai?.error ? "AI answers were unavailable." : null, ...(report.tailoredNote ? { learnedNote: report.tailoredNote } : {}) });
      } else {
        const n = report.filled.length, left = report.items.filter((i) => i.status === "empty").length;
        toast(n ? `Filled ${n} field${n === 1 ? "" : "s"}` : "Nothing to fill on this page",
          left ? `${left} question${left === 1 ? "" : "s"} still need${left === 1 ? "s" : ""} your answer` : "Review before you submit");
      }
      if (report.fields) {
        const counts = report.items.reduce((a, i) => ((a[i.status] = (a[i.status] || 0) + 1), a), {});
        const info = jobInfo();
        message({ type: "JOB_FILLED", url: location.href.split("#")[0], host: location.hostname, title: info.title, company: info.company,
          postingId: panel()?.isMounted() ? panel().state().posting?.entry?.id : null,
          filled: (counts.profile || 0) + (counts.ai || 0) + (counts.learned || 0), need: counts.empty || 0, total: report.items.length - (counts.yours || 0) });
      }
      console.info("[job-autofill] report", report);
      NS.lastReport = report;
      return report;
    }
  }

  function toast(msg, detail = "") {
    if (window.top !== window) return;
    document.querySelector(".jaf-toast")?.remove();
    const t = Object.assign(document.createElement("div"), { className: "jaf-toast" });
    t.setAttribute("role", "status");
    t.append(Object.assign(document.createElement("b"), { textContent: msg }));
    if (detail) t.append(Object.assign(document.createElement("span"), { textContent: detail }));
    document.body.appendChild(t);
    setTimeout(() => { t.classList.add("jaf-out"); setTimeout(() => t.remove(), 250); }, 4000);
  }

  // A page "looks like an application" if it asks for identity + a resume or many profile fields.
  function looksLikeApplication() {
    const keys = new Set(matcher.collectControls().map((el) => matcher.classify(el)).filter(Boolean));
    const ext = document.querySelector(".x-form-field, .x-field");
    return (keys.has("email") && (keys.has("resume") || keys.has("firstName") || keys.has("fullName"))) || keys.size >= 4 || !!ext;
  }

  // ---------- panel ----------
  // The page's own "Next"/"Continue" button. Anything that could send the
  // application (Submit, Apply, Send, Finish…) is never a candidate.
  const NEXT = /^(next|continue|save (and|&) continue|save (and|&) next|next step|proceed|go to next( step| page)?)\b/i;
  const FINAL = /submit|apply|send|finish|complete|done|review (and|&) submit|sign/i;
  function nextButton() {
    const cands = [...document.querySelectorAll("button, [role=button], input[type=submit], input[type=button], a[role=button]")]
      .filter((b) => !b.closest("#applique-panel-host") && b.getClientRects().length && !b.disabled && b.getAttribute("aria-disabled") !== "true");
    const textOf = (b) => (b.value || b.getAttribute("aria-label") || b.textContent || "").replace(/\s+/g, " ").trim();
    const auto = cands.find((b) => b.getAttribute("data-automation-id") === "bottom-navigation-next-button" || b.getAttribute("data-automation-id") === "pageFooterNextButton");
    const el = auto || cands.find((b) => { const t = textOf(b); return t.length < 40 && NEXT.test(t) && !FINAL.test(t); });
    if (!el || FINAL.test(textOf(el))) return null;
    return { el, label: textOf(el).replace(/[›»>▶→]+$/, "").trim() || "Next" };
  }

  function jobInfo() {
    const meta = (p) => document.querySelector(`meta[property="${p}"], meta[name="${p}"]`)?.content?.trim();
    const host = location.hostname.replace(/^www\./, "");
    const parts = host.split(".");
    const ats = /myworkdayjobs|greenhouse|lever|ashbyhq|icims|smartrecruiters|workable|jobvite|taleo|successfactors|oraclecloud/;
    const guess = ats.test(host) ? parts[0] : parts.length > 2 && /^(careers?|jobs|apply|join|work)$/.test(parts[0]) ? parts[1] : parts[parts.length - 2];
    const company = meta("og:site_name") || (guess && !/^[\d.:]+$/.test(host) ? guess.charAt(0).toUpperCase() + guess.slice(1) : "");
    const applyingFor = document.body.innerText.match(/applying (?:for|to)\s*[-:–]?\s*([^\n]{3,80})/i)?.[1];
    const heading = document.querySelector("h1, [data-automation-id=jobPostingHeader], .posting-headline h2, h2")?.textContent?.trim();
    const title = (applyingFor || meta("og:title") || heading || document.title.split(/[|–-]/)[0] || "").replace(/\s+/g, " ").trim().slice(0, 90);
    return { title, company, host };
  }

  function focusField(id) {
    const el = document.querySelector(`[data-jaf-id="${CSS.escape(id)}"]`);
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    el.classList.add("jaf-flash");
    setTimeout(() => el.classList.remove("jaf-flash"), 1600);
    try { el.focus({ preventScroll: true }); } catch {}
  }

  const handlers = {
    fill: () => autofill({ trigger: "button" }),
    next: () => {
      const n = nextButton();
      if (!n) return;
      n.el.click();
      // Steps often swap in place; look again as the next one renders.
      for (const ms of [500, 1200, 2500]) setTimeout(scan, ms);
    },
    focus: focusField,
    openOptions: () => { try { chrome.runtime.sendMessage({ type: "OPEN_OPTIONS" }); } catch {} },
    summarize: () => {
      const ps = NS.panel.state().posting;
      if (ps?.phase === "manual" || ps?.phase === "error") readPosting(NS.detect.run(), { manual: true });
      else if (ps?.entry) summarizePosting(ps.entry.id);
    },
    quiet: () => quietHere(),
    jobs: () => message({ type: "OPEN_JOBS", id: NS.panel.state().posting?.entry?.id }),
    tailor: () => message({ type: "OPEN_TAILOR", id: NS.panel.state().posting?.entry?.id }),
  };

  function maybeShowPanel() {
    if (window.top !== window || !NS.panel) return false;
    const st = NS.panel.isMounted() ? NS.panel.state() : null;
    if (st?.hasForm) return true;
    if (!looksLikeApplication()) return false;
    NS.panel.mount(handlers);
    NS.panel.update({ hasForm: true, view: "form", phase: "idle", job: jobInfo(), nextLabel: nextButton()?.label });
    if (st) NS.panel.setCollapsed(false, false); // was a posting pill: the application is what matters now
    badge("application");
    return true;
  }

  // ---------- job postings ----------
  // Detection runs here, locally. Reading happens in the background with the
  // Rust engine; the AI summary uses the user's own key and provider.
  let jobUrl = null, jobTries = 0, jobTimer = null, lastHref = location.href.split("#")[0];
  const badge = (kind) => message({ type: "JOB_PAGE", kind: kind || null });

  async function checkJobPage() {
    if (window.top !== window || !NS.detect || !NS.jd || !NS.panel) return;
    const href = location.href.split("#")[0];
    if (href === jobUrl) return;
    const { settings = {} } = await getData();
    if (settings.detectJobs === false || (settings.quietHosts || []).includes(hostKey)) return;
    const d = NS.detect.run();
    if (!d.isPosting) return;
    jobUrl = href;
    const app = !!NS.panel.isMounted() && !!NS.panel.state().hasForm;
    if (!app) badge("posting");
    if (!NS.panel.isMounted()) NS.panel.mount(handlers, { view: "posting", collapsed: true });
    NS.panel.update({ posting: null });
    NS.panel.update({ posting: { phase: LINKEDIN ? "manual" : "reading" }, ...(app ? {} : { view: "posting" }) });
    if (!LINKEDIN) readPosting(d, { app });
  }

  // SPA pages render late: look a few times after each page change.
  function scheduleJobChecks() {
    clearTimeout(jobTimer);
    jobTries = 0;
    const tick = () => {
      checkJobPage();
      if (++jobTries < 4 && jobUrl !== location.href.split("#")[0]) jobTimer = setTimeout(tick, [800, 2000, 4500][jobTries - 1]);
    };
    tick();
  }

  function onNavigate() {
    const href = location.href.split("#")[0];
    if (href === lastHref) return;
    lastHref = href;
    const st = NS.panel?.isMounted() ? NS.panel.state() : null;
    if (st?.posting && !st.hasForm) NS.panel.unmount(); // a different page now
    else if (st?.posting) NS.panel.update({ posting: null });
    jobUrl = null;
    badge(null);
    scheduleJobChecks();
  }

  async function readPosting(d, { manual = false, app = false } = {}) {
    const P = NS.panel;
    const t0 = performance.now();
    if ((await gate()).allowed === false) { P.update({ posting: { phase: "consent" } }); return; }
    P.update({ posting: { phase: "reading", error: null } });
    const input = NS.jd.collect(d.blocks);
    const res = await message({ type: "JD_ANALYZE", input });
    const tel = { host: location.hostname, kind: app ? "application" : "posting", trigger: manual ? "click" : "auto", score: d.score, signals: d.signals };
    if (!res || res.error || !res.entry) {
      P.update({ posting: { phase: "error", error: res?.error === "consent" ? null : "Something went wrong reading it." } });
      sendTelemetry("job_page", { ...tel, error: res?.error || "no-response", ms: Math.round(performance.now() - t0) });
      return;
    }
    if (!P.isMounted()) return;
    const { entry, ai = {} } = res;
    const p = entry.posting;
    const canSummarize = !entry.summary && !!ai.hasKey;
    const auto = canSummarize && ai.auto !== false && (!LINKEDIN || manual);
    P.update({
      job: { title: p.title, company: p.company, host: location.hostname },
      posting: { phase: entry.summary ? "done" : auto ? "summarizing" : "read", entry, canSummarize,
        aiNote: ai.hasKey ? "" : "Add an API key in Appliqué's settings for an AI summary." },
    });
    let aiRes = null;
    if (auto) aiRes = await summarizePosting(entry.id);
    sendTelemetry("job_page", { ...tel, source: p.source, words: p.words, sections: p.sections?.length || 0, extractMs: res.ms, ms: Math.round(performance.now() - t0),
      careerOps: entry.careerOps ? (entry.careerOps.ok ? "ok" : "error") : null,
      ai: aiRes && { latencyMs: aiRes.latencyMs, provider: aiRes.provider, model: aiRes.model, error: aiRes.error || null, cached: !!aiRes.cached } });
  }

  async function summarizePosting(id) {
    const P = NS.panel;
    P.update({ posting: { phase: "summarizing" } });
    const s = await message({ type: "JD_SUMMARIZE", id });
    if (s?.entry) P.update({ posting: { phase: "done", entry: s.entry, canSummarize: false } });
    else P.update({ posting: { phase: "read", aiNote: s?.error === "no-api-key" ? "Add an API key in Appliqué's settings for an AI summary." : `The AI summary didn't work this time (${s?.error || "no response"}).` } });
    return s || { error: "no-response" };
  }

  async function quietHere() {
    const { settings = {} } = await getData();
    const quietHosts = [...new Set([...(settings.quietHosts || []), hostKey])];
    await new Promise((r) => chrome.storage.local.set({ settings: { ...settings, quietHosts } }, r));
    if (!NS.panel.state().hasForm) NS.panel.unmount();
    else NS.panel.update({ posting: null, view: "form" });
    badge(null);
    toast(`Appliqué won't show on ${hostKey}`, "Turn it back on in Appliqué's settings.");
  }

  chrome.runtime.onMessage.addListener((msg, _s, send) => {
    // "Fill all open applications": only frames that hold an application answer.
    if (msg?.type === "PING_APP") { if (!LINKEDIN && looksLikeApplication()) send({ app: true, title: jobInfo().title }); return; }
    if (msg?.type === "AUTOFILL" && msg.trigger === "fill-all") {
      if (LINKEDIN || !looksLikeApplication()) return;
      maybeShowPanel();
      autofill({ trigger: "fill-all" }).then(send);
      return true;
    }
    if (msg?.type === "FILL_ALL_DONE") {
      if (window.top !== window) return;
      const r = msg.results || [];
      const need = r.reduce((a, x) => a + (x.need || 0), 0);
      toast(r.length ? `Filled ${r.length} application${r.length === 1 ? "" : "s"}` : "No open applications found",
        r.length ? (need ? `${need} question${need === 1 ? "" : "s"} still need you across the tabs. Nothing was submitted.` : "Review each tab, then submit it yourself.") : "Open the application forms in tabs, then try again.");
      return;
    }
    if (msg?.type === "AUTOFILL") { autofill({ trigger: msg.trigger || "popup" }).then(send); return true; }
  });

  // Auto-fill as soon as an application form appears (and again when multi-step
  // forms render the next step). Debounced; never submits.
  let lastSig = "", timer;
  // The site's "thank you for applying" page after a fill: the job moves to Applied.
  const CONFIRMED = /thank you for (applying|your application|submitting)|application (has been |was )?(successfully )?(submitted|received|completed?)\b|we('|’)ve received your application|successfully (submitted|applied)|your application is (complete|in)/i;
  let confirmedHref = "";
  function checkConfirmation() {
    const href = location.href.split("#")[0];
    if (confirmedHref === href || window.top !== window) return;
    const text = (document.querySelector("main, [role=main]") || document.body)?.innerText?.slice(0, 6000) || "";
    if (!CONFIRMED.test(text)) return;
    confirmedHref = href;
    message({ type: "JOB_CONFIRMED" }).then((r) => { if (r?.applied) toast("Marked as applied", "It's in your jobs dashboard."); });
  }

  async function scan() {
    checkConfirmation();
    if (!maybeShowPanel()) return;
    if (running) return;
    const sig = matcher.collectControls().map((el) => el.name || el.id || el.getAttribute("data-automation-id") || "").join("|");
    const changed = sig !== lastSig;
    lastSig = sig;
    // A new step of a multi-page form: the old checklist no longer applies.
    panel()?.update(changed ? { phase: "idle", items: [], job: jobInfo(), nextLabel: nextButton()?.label } : { nextLabel: nextButton()?.label });
    if (!changed) return;
    const { settings = {} } = await getData();
    if (settings.autoFill === false || LINKEDIN) return;
    autofill({ trigger: "auto" });
  }
  scan();
  scheduleJobChecks();
  document.addEventListener("jaf:nav", () => setTimeout(onNavigate, 50)); // history.pushState/popstate, from the MAIN-world bridge
  addEventListener("popstate", () => setTimeout(onNavigate, 50));
  new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(() => { onNavigate(); scan(); }, 300);
  }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "style", "aria-hidden"] });

  NS.autofill = autofill;
  NS.bridge = bridge;
})();
