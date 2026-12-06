// Repeated sections: "Work experience", "Education" and "Websites" blocks where job 1,
// job 2… each have their own Job title / Company / From / To fields. Each field
// gets the matching entry from profile.experience[] or profile.education[], so
// job 2's title is never filled with the current title.
(() => {
  const NS = (globalThis.JobAutofill ??= {});
  if (NS.sections) return;

  const EXP = /experience|employment|work[\s_-]*history|jobhistory/i;
  const EDU = /education|academic/i;

  // Subfield from the field's label/name. Order matters.
  const SUB = {
    experience: [
      ["current", /current(ly)?[\s_-]*(work|employ|job|position|role)|i currently|still (work|here)|present|till date|currently working/i],
      ["description", /description|responsibilit|duties|summary|achievement|role[\s_-]*desc/i],
      ["start", /\bfrom\b|start|begin|joined/i],
      ["end", /\bto\b|\bend\b|until|left|leav/i],
      ["company", /company|employer|organi[sz]ation|firm/i],
      ["title", /title|position|role|designation|job/i],
      ["location", /location|city|place|country/i],
    ],
    websites: [["url", /url|website|link|address|web/i]],
    education: [
      ["gpa", /gpa|grade|result|score|cgpa|percentage/i],
      ["major", /major|field[\s_-]*of[\s_-]*study|discipline|area of study|specializ|subject|course/i],
      ["degree", /degree|qualification|level|diploma/i],
      ["school", /school|university|college|institut/i],
      ["start", /\bfrom\b|start|begin/i],
      ["end", /\bto\b|\bend\b|graduat|complet|expected/i],
      ["location", /location|city|country/i],
    ],
  };

  const ident = (el) => [el.name, el.id, el.getAttribute("data-automation-id"), el.getAttribute("formcontrolname")].filter(Boolean).join(" ");

  // Which section a field sits in: its own name first (experienceData[1].title),
  // then up to 10 ancestors' ids, classes, labels and headings.
  function sectionOf(el) {
    const own = ident(el);
    if (EXP.test(own) && !/years?/i.test(own)) return "experience";
    if (EDU.test(own)) return "education";
    if (/websites?\b|webaddress|web_address/i.test(own)) return "websites";
    let n = el.parentElement;
    for (let i = 0; n && i < 10; i++, n = n.parentElement) {
      const attrs = [n.id, typeof n.className === "string" ? n.className : "", n.getAttribute("data-automation-id"), n.getAttribute("aria-label")].filter(Boolean).join(" ");
      if (/experience|employment|work[\s_-]*history/i.test(attrs)) return "experience";
      if (/education|academic/i.test(attrs)) return "education";
      if (/websites?(section|\b)/i.test(attrs)) return "websites";
      const head = n.querySelector?.(":scope > h2, :scope > h3, :scope > h4, :scope > legend, :scope > [role=heading]");
      const t = head?.textContent || "";
      if (/work experience|employment|work history|professional experience/i.test(t)) return "experience";
      if (/^\s*education/i.test(t)) return "education";
      if (/^\s*websites?\b/i.test(t)) return "websites";
    }
    return null;
  }

  // Explicit index in the name, like experienceData[1]. (Workday's "-5-" ids
  // are counters, not positions, so only brackets count.)
  const explicitIndex = (el) => {
    const m = ident(el).match(/\[(\d+)\]/);
    return m ? Number(m[1]) : null;
  };

  const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

  // "2022-12" → the shape this field wants.
  function dateFor(el, ym, part) {
    if (!ym) return "";
    const [y, m = "01"] = String(ym).split("-");
    if (part === "year") return y;
    if (part === "month") return MONTHS[Number(m) - 1];
    if (el.type === "month") return `${y}-${m}`;
    if (el.type === "date") return `${y}-${m}-01`;
    const hint = `${el.placeholder || ""} ${el.getAttribute("aria-label") || ""}`.toLowerCase();
    if (/dd/.test(hint)) return `${m}/01/${y}`;
    if (/^\s*yyyy\s*$/.test(el.placeholder || "")) return y;
    return `${m}/${y}`;
  }

  // A select of months or years splits a date into two fields.
  function datePart(el) {
    if (el.tagName !== "SELECT") return null;
    const opts = [...el.options].map((o) => o.textContent.trim().toLowerCase()).filter(Boolean);
    if (opts.filter((o) => MONTHS.some((mo) => o.startsWith(mo.slice(0, 3)))).length >= 10) return "month";
    if (opts.filter((o) => /^(19|20)\d\d$/.test(o)).length >= 5) return "year";
    return null;
  }

  /**
   * One pass over the page's controls: which section entry and subfield each belongs to.
   * @returns {Map<Element, {section, index, sub, part}>}
   */
  function plan(controls, describe) {
    const out = new Map();
    const seen = {}; // section:sub:part -> count, for pages without explicit indexes
    for (const el of controls) {
      const section = sectionOf(el);
      if (!section) continue;
      const label = `${describe(el)} ${ident(el)}`;
      if (section === "websites" && /linked\s?in|github|twitter|x\.com|facebook|instagram/i.test(label)) continue;
      const tick = el.type === "checkbox" || el.type === "radio";
      // "I currently work here" is a tick box; a text field mentioning "present" is something else.
      const sub = SUB[section].find(([name, re]) => (name !== "current" || tick) && re.test(label))?.[0];
      if (!sub) continue;
      const part = sub === "start" || sub === "end" ? datePart(el) : null;
      const k = `${section}:${sub}:${part}`;
      const index = explicitIndex(el) ?? (seen[k] = (seen[k] ?? -1) + 1);
      out.set(el, { section, index, sub, part });
    }
    return out;
  }

  /** The profile's list for a section; websites come from the profile's links. */
  function listFor(profile, section) {
    if (section === "experience") return profile.experience;
    if (section === "education") return profile.education;
    if (section === "websites") {
      const urls = Array.isArray(profile.websites) ? profile.websites : [profile.portfolio, profile.github];
      return [...new Set(urls.filter(Boolean))].map((url) => ({ url }));
    }
    return null;
  }

  /** The value for one planned field, or null when the profile has no such entry. */
  function valueFor(el, p, profile) {
    const list = listFor(profile, p.section);
    const e = Array.isArray(list) ? list[p.index] : null;
    if (!e) return null;
    if (p.sub === "current") return e.current ? "Yes" : null;
    if (p.sub === "start") return dateFor(el, e.start, p.part);
    if (p.sub === "end") return e.current ? null : dateFor(el, e.end, p.part);
    return e[p.sub] ?? null;
  }

  // Forms name degrees their own way ("M.S.", "Master's Degree"): other ways to say the profile's degree.
  const DEGREES = [
    [/master of science|^m\.?\s?s\.?c?\.?$/i, ["M.S.", "MS", "Master of Science", "Master's Degree", "Masters", "Master's"]],
    [/bachelor of science|^b\.?\s?s\.?c?\.?$/i, ["B.S.", "BS", "Bachelor of Science", "Bachelor's Degree", "Bachelors", "Bachelor's"]],
    [/business administration|^m\.?b\.?a\.?$/i, ["MBA", "M.B.A.", "Master of Business Administration", "Master's Degree"]],
    [/bachelor of arts|^b\.?a\.?$/i, ["B.A.", "BA", "Bachelor of Arts", "Bachelor's Degree"]],
    [/master of arts|^m\.?a\.?$/i, ["M.A.", "MA", "Master of Arts", "Master's Degree"]],
    [/bachelor of (technology|engineering)|^b\.?\s?tech|^b\.?e\.?$/i, ["B.Tech", "B.E.", "Bachelor of Technology", "Bachelor of Engineering", "Bachelor's Degree"]],
    [/master of (technology|engineering)|^m\.?\s?tech|^m\.?e\.?$/i, ["M.Tech", "M.E.", "Master of Engineering", "Master's Degree"]],
    [/ph\.?\s?d|doctor/i, ["Ph.D.", "PhD", "Doctorate", "Doctoral Degree", "Doctor of Philosophy"]],
    [/associate/i, ["Associate's Degree", "Associate", "Associates"]],
    [/master/i, ["Master's Degree", "Masters", "Master's"]],
    [/bachelor/i, ["Bachelor's Degree", "Bachelors", "Bachelor's"]],
  ];
  const degreeAliases = (v) => DEGREES.find(([re]) => re.test(String(v || "").trim()))?.[1] || [];

  NS.sections = { plan, valueFor, listFor, sectionOf, dateFor, degreeAliases };
})();
