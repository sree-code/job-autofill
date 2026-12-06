// Your jobs: every posting Appliqué read and every application it filled,
// with search, stage filters and a detail pane. Reads chrome.storage.local
// directly and redraws when anything changes; writes go through the background
// (one at a time, so a tab filling a form can't overwrite your edit).

const STAGES = [
  ["saved", "Saved"], ["filled", "Filled"], ["applied", "Applied"], ["interview", "Interview"],
  ["offer", "Offer"], ["rejected", "Rejected"], ["archived", "Archived"],
];
const LABEL = Object.fromEntries(STAGES);
const $ = (s) => document.querySelector(s);
const h = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v; else if (k.startsWith("on")) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? "" : v);
  }
  n.append(...kids.flat().filter((k) => k != null && k !== false));
  return n;
};
const send = (msg) => new Promise((r) => chrome.runtime.sendMessage(msg, (res) => { void chrome.runtime.lastError; r(res); }));

let jobs = [];
let stage = "all";
let query = "";
let sort = "updated";
let selected = decodeURIComponent(location.hash.slice(1)) || null;

// ---------- formatting ----------
function money(s) {
  if (!s || (!s.min && !s.max)) return "";
  const fmt = (v) => {
    try { return new Intl.NumberFormat(undefined, { style: "currency", currency: s.currency || "USD", notation: v >= 10000 ? "compact" : "standard", maximumFractionDigits: v >= 10000 ? 1 : 0 }).format(v); }
    catch { return String(v); }
  };
  const r = s.min && s.max && s.min !== s.max ? `${fmt(s.min)}–${fmt(s.max)}` : fmt(s.min || s.max);
  return r + ({ year: "/yr", hour: "/hr", month: "/mo", week: "/wk", day: "/day" }[s.unit] || "");
}
const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
function ago(iso) {
  const t = Date.parse(iso);
  if (!t) return "";
  const m = Math.round((t - Date.now()) / 60000);
  if (Math.abs(m) < 60) return rtf.format(m, "minute");
  const hrs = Math.round(m / 60);
  if (Math.abs(hrs) < 24) return rtf.format(hrs, "hour");
  const d = Math.round(hrs / 24);
  if (Math.abs(d) < 14) return rtf.format(d, "day");
  return new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric", year: new Date(t).getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
}
const dateOnly = (iso) => (Date.parse(iso) ? new Date(Date.parse(iso)).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "");
const titleOf = (j) => j.posting?.title || "Untitled job";
const companyOf = (j) => j.posting?.company || j.fill?.host || "";
const placeOf = (j) => (j.posting?.locations || [])[0] || "";
const stageOf = (j) => j.status || "saved";
const WORKPLACE = { remote: "Remote", hybrid: "Hybrid", onsite: "On-site" };
const DEGREE = { bachelor: "Bachelor's", master: "Master's", phd: "PhD" };

// ---------- data ----------
async function load() {
  const { jobs: store = {} } = await chrome.storage.local.get("jobs");
  jobs = Object.values(store);
  render();
}
chrome.storage.onChanged.addListener((c, area) => { if (area === "local" && c.jobs) load(); });

function visible() {
  const q = query.trim().toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  return jobs
    .filter((j) => (stage === "all" ? stageOf(j) !== "archived" : stageOf(j) === stage))
    .filter((j) => {
      if (!words.length) return true;
      const hay = [titleOf(j), companyOf(j), placeOf(j), j.notes, j.posting?.workplace, ...(j.summary?.keywords || [])].join(" ").toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    .sort((a, b) =>
      sort === "company" ? companyOf(a).localeCompare(companyOf(b)) || titleOf(a).localeCompare(titleOf(b))
      : sort === "posted" ? String(b.posting?.datePosted || "").localeCompare(String(a.posting?.datePosted || ""))
      : String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

// ---------- render ----------
function render() {
  const live = jobs.filter((j) => stageOf(j) !== "archived");
  $("#count").textContent = jobs.length ? String(live.length) : "";
  const counts = Object.fromEntries(STAGES.map(([k]) => [k, jobs.filter((j) => stageOf(j) === k).length]));
  $("#stages").replaceChildren(
    ...[["all", "All", live.length], ...STAGES.map(([k, l]) => [k, l, counts[k]])]
      .filter(([k, , n]) => k === "all" || n || k === stage)
      .map(([k, l, n]) => h("button", { type: "button", "aria-pressed": String(stage === k), onclick: () => { stage = k; render(); } }, l, h("b", {}, String(n)))),
  );

  const list = visible();
  if (selected && !jobs.some((j) => j.id === selected)) selected = null;
  if (!selected && list.length && matchMedia("(min-width: 821px)").matches) selected = list[0].id;

  const listEl = $("#list");
  if (!jobs.length) {
    listEl.replaceChildren(emptyState("No jobs yet", "Open a job posting and Appliqué saves it here. Applications it fills show up too, and move to Applied when the site says thanks."));
  } else if (!list.length) {
    listEl.replaceChildren(emptyState("Nothing matches", query ? `No jobs match “${query}”${stage !== "all" ? ` in ${LABEL[stage]}` : ""}.` : `No jobs in ${LABEL[stage] || "this stage"} yet.`));
  } else {
    listEl.replaceChildren(...list.map((j) => h("button", {
      class: "row", type: "button", role: "option", "aria-selected": String(j.id === selected), "data-id": j.id,
      onclick: () => select(j.id),
    },
      h("span", { class: `mark ${stageOf(j)}`, title: LABEL[stageOf(j)] }),
      h("span", { class: "t" }, titleOf(j)),
      h("span", { class: "when" }, ago(j.updatedAt)),
      h("span", { class: "s" }, [companyOf(j), placeOf(j)].filter(Boolean).join(" · ")),
      h("span", { class: "pay" }, [j.match ? `${j.match.percent}% match` : "", money(j.posting?.salary)].filter(Boolean).join(" · ")),
    )));
  }
  renderDetail(jobs.find((j) => j.id === selected));
}

function emptyState(title, text) {
  return h("div", { class: "empty" }, h("div", {}, h("img", { src: "../icons/icon128.png", alt: "" }), h("h2", {}, title), h("p", {}, text)));
}

function select(id) {
  selected = id;
  history.replaceState(null, "", `#${encodeURIComponent(id)}`);
  document.body.classList.add("reading");
  render();
  $("#detail").scrollTop = 0;
}

let shownId = null;
function renderDetail(j) {
  const el = $("#detail");
  // Don't redraw under your cursor: a save (yours, or a tab filling a form) would wipe what you're typing.
  if (j && j.id === shownId && el.contains(document.activeElement) && document.activeElement !== el) return;
  shownId = j?.id || null;
  if (!j) {
    el.replaceChildren(jobs.length ? emptyState("Pick a job", "Its summary, what was filled and your notes show here.") : "");
    return;
  }
  const p = j.posting || {};
  const f = p.facts || {};
  const s = j.summary;
  const fact = (k, v) => (v ? h("div", {}, h("dt", {}, k), h("dd", {}, v)) : null);
  const list = (items) => h("ul", {}, items.map((t) => h("li", {}, t)));
  const reqs = (kind, n) => (p.sections || []).filter((x) => x.kind === kind).flatMap((x) => x.lines).slice(0, n);
  const must = s?.must_haves?.length ? s.must_haves : reqs("requirements", 8);
  const nice = s?.nice_to_haves?.length ? s.nice_to_haves : reqs("preferred", 6);
  const appUrl = j.fill?.url && j.fill.url !== j.url ? j.fill.url : null;

  const notes = h("textarea", { class: "notes", "aria-label": "Notes", placeholder: "Recruiter, referral, interview dates, anything to remember" });
  notes.value = j.notes || "";
  const savedNote = h("p", { class: "saved-note", role: "status" });
  let t;
  notes.addEventListener("input", () => {
    savedNote.textContent = "";
    clearTimeout(t);
    t = setTimeout(async () => { await send({ type: "JOB_UPDATE", id: j.id, patch: { notes: notes.value } }); savedNote.textContent = "Saved"; }, 600);
  });

  const stageSel = h("select", { "aria-label": "Stage", onchange: (e) => send({ type: "JOB_UPDATE", id: j.id, patch: { status: e.target.value } }) },
    STAGES.map(([k, l]) => h("option", { value: k, selected: stageOf(j) === k }, l)));

  const parts = [
    h("button", { class: "linkish back", type: "button", onclick: () => { document.body.classList.remove("reading"); } }, "‹ All jobs"),
    h("header", { class: "d-head" },
      h("h2", {}, titleOf(j)),
      h("p", {}, [companyOf(j), (p.locations || []).slice(0, 2).join("; ")].filter(Boolean).join(" · "))),
    h("div", { class: "actions" },
      stageSel,
      j.url && h("a", { class: "btn", href: j.url, target: "_blank", rel: "noopener" }, j.kind === "application" ? "Open application" : "Open posting"),
      j.kind !== "application" && h("a", { class: "btn", href: `tailor.html#${encodeURIComponent(j.id)}`, target: "_blank" }, j.tailored ? "Tailored · review" : "Tailor resume & letter"),
      appUrl && h("a", { class: "btn", href: appUrl, target: "_blank", rel: "noopener" }, "Open application"),
      h("span", { class: "quiet" },
        stageOf(j) !== "archived" && h("button", { class: "linkish", type: "button", onclick: () => send({ type: "JOB_UPDATE", id: j.id, patch: { status: "archived" } }) }, "Archive"),
        h("button", { class: "linkish danger", type: "button", onclick: async () => {
          if (!confirm(`Delete “${titleOf(j)}” and its notes? This can't be undone.`)) return;
          selected = null;
          await send({ type: "JOB_REMOVE", id: j.id });
        } }, "Delete"))),

    j.fill && h("section", { class: "sec" }, h("h3", {}, "Application"),
      h("div", { class: "card" },
        h("div", { class: "fillbar" },
          h("div", {}, h("b", {}, `${j.fill.filled} of ${j.fill.total || j.fill.filled}`), h("span", {}, "fields filled")),
          h("div", {}, h("b", {}, String(j.fill.need)), h("span", {}, j.fill.need === 1 ? "question needed you" : "questions needed you")),
          h("div", {}, h("b", {}, ago(j.fill.at)), h("span", {}, "last filled")),
          j.appliedAt && h("div", {}, h("b", {}, dateOnly(j.appliedAt)), h("span", {}, "applied"))),
        h("div", { class: "seam", style: `--p:${Math.round(100 * (j.fill.total ? j.fill.filled / j.fill.total : 1))}%` }, h("i")))),

    h("section", { class: "sec" }, h("h3", {}, "At a glance"),
      h("div", { class: "card" }, h("dl", { class: "facts" },
        fact("Pay", s?.compensation || money(p.salary)),
        fact("Workplace", WORKPLACE[p.workplace]),
        fact("Type", (p.employmentType || []).join(", ")),
        fact("Location", s?.location_rules || (p.locations || []).slice(0, 3).join("; ")),
        fact("Level", ((l) => (l ? l[0].toUpperCase() + l.slice(1) : ""))(s?.seniority || f.seniority)),
        fact("Experience", f.yearsMin ? `${f.yearsMin}+ years` : ""),
        fact("Degree", DEGREE[f.degree]),
        fact("Sponsorship", s?.visa || (f.sponsorship === "offered" ? "Offered" : f.sponsorship === "not-offered" ? "Not offered" : "")),
        fact("Posted", dateOnly(p.datePosted)),
        fact("Apply by", dateOnly(p.validThrough)),
        fact("Saved", dateOnly(j.savedAt)),
      ))),

    (s?.summary || must.length) && h("section", { class: "sec" }, h("h3", {}, s ? "Summary" : "From the posting"),
      h("div", { class: "card" },
        s?.summary && h("p", { style: must.length ? "margin-bottom:14px" : "" }, s.summary),
        (must.length || nice.length) && h("div", { class: "two" },
          must.length && h("div", {}, h("p", { class: "muted", style: "font-size:12px;margin-bottom:4px" }, "Must-haves"), list(must)),
          nice.length && h("div", {}, h("p", { class: "muted", style: "font-size:12px;margin-bottom:4px" }, "Nice to have"), list(nice))))),

    j.match && h("section", { class: "sec" }, h("h3", {}, `Keyword match · ${j.match.percent}%`),
      h("div", { class: "card" },
        j.match.missing.length > 0 && h("div", { style: "margin-bottom:10px" }, h("p", { class: "muted", style: "font-size:12px;margin-bottom:6px" }, "Missing from your resume"),
          h("div", { class: "chips" }, j.match.missing.map((k) => h("span", { class: "chip miss" }, k)))),
        j.match.matched.length > 0 && h("div", {}, h("p", { class: "muted", style: "font-size:12px;margin-bottom:6px" }, "In your resume"),
          h("div", { class: "chips" }, j.match.matched.map((k) => h("span", { class: "chip" }, k)))))),
    !j.match && s?.keywords?.length && h("section", { class: "sec" }, h("h3", {}, "Keywords"),
      h("div", { class: "chips" }, s.keywords.slice(0, 24).map((k) => h("span", { class: "chip" }, k)))),

    s?.red_flags?.length && h("section", { class: "sec" }, h("h3", {}, "Watch out"), h("div", { class: "card" }, list(s.red_flags))),

    h("section", { class: "sec" }, h("h3", {}, "Notes"), notes, savedNote),
  ];
  el.replaceChildren(...parts.filter((x) => x instanceof Node));
}

// ---------- controls ----------
$("#q").addEventListener("input", (e) => { query = e.target.value; render(); });
$("#sort").addEventListener("change", (e) => { sort = e.target.value; render(); });
document.addEventListener("keydown", (e) => {
  const typing = e.target.matches("input, textarea, select");
  if (e.key === "/" && !typing) { e.preventDefault(); $("#q").focus(); return; }
  if (e.key === "Escape" && e.target === $("#q")) { $("#q").value = ""; query = ""; render(); return; }
  if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !typing) {
    const list = visible();
    if (!list.length) return;
    e.preventDefault();
    const i = Math.max(0, list.findIndex((j) => j.id === selected));
    const next = list[Math.min(list.length - 1, Math.max(0, i + (e.key === "ArrowDown" ? 1 : -1)))];
    select(next.id);
    document.querySelector(`.row[data-id="${CSS.escape(next.id)}"]`)?.scrollIntoView({ block: "nearest" });
  }
});
window.addEventListener("hashchange", () => { const id = decodeURIComponent(location.hash.slice(1)); if (id && id !== selected) select(id); });

load();
