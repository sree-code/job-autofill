//! Reading a resume's text into work experience and education.
//!
//! Input: the resume as lines of text (the extension reads PDFs with pdf.js
//! and DOCX files itself, and marks a wide gap between words on one line, such
//! as a right-aligned date, with a tab). Output: jobs and schools in resume
//! order, with dates as `YYYY-MM` (or `YYYY`). Nothing is invented: a field the
//! resume doesn't state stays empty.

use serde::Serialize;

#[derive(Serialize, Debug, Default, Clone, PartialEq)]
pub struct Job {
    pub title: String,
    pub company: String,
    pub location: String,
    pub start: String,
    pub end: String,
    pub current: bool,
    pub description: String,
}

#[derive(Serialize, Debug, Default, Clone, PartialEq)]
pub struct School {
    pub school: String,
    pub degree: String,
    pub major: String,
    pub location: String,
    pub start: String,
    pub end: String,
    pub gpa: String,
}

#[derive(Serialize, Debug, Default)]
pub struct Resume {
    pub experience: Vec<Job>,
    pub education: Vec<School>,
}

const MONTHS: &[(&str, u32)] = &[
    ("jan", 1), ("feb", 2), ("mar", 3), ("apr", 4), ("may", 5), ("jun", 6), ("jul", 7), ("aug", 8), ("sep", 9), ("oct", 10), ("nov", 11), ("dec", 12),
];

/// One date: "Dec 2022", "December 2022", "12/2022", "2022-12", "2022". Returns (normalized, chars consumed).
fn date_at(s: &str) -> Option<(String, usize)> {
    let lower = s.to_lowercase();
    let b = lower.as_bytes();
    // Month name + year
    for (name, m) in MONTHS {
        if lower.starts_with(name) {
            let mut i = name.len();
            while i < b.len() && b[i].is_ascii_alphabetic() { i += 1; }
            if i < b.len() && b[i] == b'.' { i += 1; }
            if i < b.len() && b[i] == b',' { i += 1; }
            while i < b.len() && b[i] == b' ' { i += 1; }
            if lower.get(i..i + 4).is_some_and(|y| y.bytes().all(|c| c.is_ascii_digit())) {
                return Some((format!("{}-{:02}", &lower[i..i + 4], m), i + 4));
            }
            return None;
        }
    }
    // 12/2022 or 12-2022
    if b.len() >= 6 && b[0].is_ascii_digit() {
        let slash = lower.find(['/', '-']).filter(|p| *p <= 2);
        if let Some(p) = slash {
            let m: u32 = lower[..p].parse().ok()?;
            if (1..=12).contains(&m) && lower.get(p + 1..p + 5).is_some_and(|y| y.bytes().all(|c| c.is_ascii_digit())) {
                return Some((format!("{}-{:02}", &lower[p + 1..p + 5], m), p + 5));
            }
        }
    }
    // 2022-12 or 2022
    if let Some(y) = lower.get(..4).filter(|y| y.bytes().all(|c| c.is_ascii_digit())) {
        let yn: u32 = y.parse().ok()?;
        if !(1960..=2100).contains(&yn) { return None; }
        if b.len() >= 7 && (b[4] == b'-' || b[4] == b'/') && lower.get(5..7).is_some_and(|m| m.bytes().all(|c| c.is_ascii_digit())) {
            let m: u32 = lower[5..7].parse().ok()?;
            if (1..=12).contains(&m) { return Some((format!("{y}-{m:02}"), 7)); }
        }
        if b.len() > 4 && b[4].is_ascii_digit() { return None; }
        return Some((y.to_string(), 4));
    }
    None
}

/// A date range anywhere in the line: (byte start, byte end, start date, end date, current).
pub fn date_range(line: &str) -> Option<(usize, usize, String, String, bool)> {
    let idx: Vec<usize> = line.char_indices().map(|(i, _)| i).collect();
    for &i in &idx {
        // a date starts at a word boundary
        if i > 0 && line[..i].chars().last().is_some_and(|c| c.is_alphanumeric()) { continue; }
        let Some((start, n)) = date_at(&line[i..]) else { continue };
        let mut j = i + n;
        let rest = &line[j..];
        let trimmed = rest.trim_start_matches([' ', '\t']);
        let sep = ["–", "—", "-", "to ", "~"].iter().find(|s| trimmed.to_lowercase().starts_with(*s));
        let Some(sep) = sep else { continue };
        j += rest.len() - trimmed.len() + sep.len();
        let after = line[j..].trim_start_matches([' ', '\t']);
        j = line.len() - after.len();
        let al = after.to_lowercase();
        for word in ["present", "current", "now", "today", "date"] {
            if al.starts_with(word) {
                return Some((i, j + word.len(), start, String::new(), true));
            }
        }
        if let Some((end, m)) = date_at(after) {
            return Some((i, j + m, start, end, false));
        }
    }
    None
}

fn clean(s: &str) -> String {
    let t: String = s.chars().map(|c| if c == '\t' { ' ' } else { c }).collect();
    let t = t.split_whitespace().collect::<Vec<_>>().join(" ");
    t.trim_matches(|c: char| c == '|' || c == '·' || c == ',' || c == '-' || c == '–' || c == '—' || c == ':' || c == '•' || c.is_whitespace()).to_string()
}

fn is_bullet(line: &str) -> bool {
    let t = line.trim_start();
    t.starts_with(['•', '●', '▪', '◦', '-', '*', '–', '‣', '■', '○']) || t.starts_with("o ")
}

#[derive(PartialEq, Clone, Copy, Debug)]
enum Sec { Other, Experience, Education }

fn section_of(line: &str) -> Option<Sec> {
    let t = clean(line).to_lowercase();
    if t.is_empty() || t.split_whitespace().count() > 5 || line.trim_start().starts_with(['•', '-', '*']) { return None; }
    let has = |ws: &[&str]| ws.iter().any(|w| t == *w || t.starts_with(&format!("{w} ")) || t.ends_with(&format!(" {w}")));
    if has(&["experience", "professional experience", "work experience", "employment", "employment history", "work history", "career history", "relevant experience", "professional background"]) {
        Some(Sec::Experience)
    } else if has(&["education", "education and training", "academic background", "academics", "qualifications"]) {
        Some(Sec::Education)
    } else if has(&["skills", "technical skills", "summary", "professional summary", "profile", "projects", "certifications", "certificates", "awards", "publications", "achievements", "notable achievements", "languages", "interests", "volunteer", "references", "core competencies", "objective"]) {
        Some(Sec::Other)
    } else {
        None
    }
}

/// Split "Title  Location" (left of the dates) on a tab, " | ", " · " or ", " near a place.
fn title_and_location(left: &str) -> (String, String) {
    let left = left.trim_end_matches(|c: char| c.is_whitespace() || "|·,-–—".contains(c));
    for sep in ['\t', '|', '·'] {
        if let Some(p) = left.rfind(sep) {
            let (a, b) = (clean(&left[..p]), clean(&left[p + sep.len_utf8()..]));
            if !a.is_empty() { return (a, b); }
        }
    }
    (clean(left), String::new())
}

const DEGREE_WORDS: &[&str] = &["bachelor", "master", "b.s", "b.sc", "bsc", "b.a.", "m.s", "m.sc", "msc", "mba", "ph.d", "phd", "doctor", "associate", "diploma", "b.tech", "btech", "m.tech", "mtech", "b.e.", "m.e.", "b.com", "m.com", "bachelors", "masters", "degree"];
const SCHOOL_WORDS: &[&str] = &["university", "college", "institute", "school", "academy", "polytechnic", "iit ", "universidad", "université"];

fn has_any(s: &str, words: &[&str]) -> bool {
    let l = format!("{} ", s.to_lowercase());
    words.iter().any(|w| l.contains(w))
}

pub fn parse(text: &str) -> Resume {
    let lines: Vec<&str> = text.lines().map(|l| l.trim_end()).filter(|l| !l.trim().is_empty()).collect();
    let mut out = Resume::default();
    let mut sec = Sec::Other;
    let mut company = String::new();
    let mut desc: Vec<String> = Vec::new();

    let flush_desc = |out: &mut Resume, desc: &mut Vec<String>| {
        if let Some(job) = out.experience.last_mut() {
            if job.description.is_empty() && !desc.is_empty() {
                // The block as written: labels, the overview paragraph, "- " bullets, one per line.
                let d = desc.join("\n");
                job.description = d.chars().take(5000).collect::<String>().trim().to_string();
            }
        }
        desc.clear();
    };

    for (i, raw) in lines.iter().enumerate() {
        if let Some(s) = section_of(raw) {
            if sec == Sec::Experience { flush_desc(&mut out, &mut desc); }
            sec = s;
            continue;
        }
        match sec {
            Sec::Experience => {
                if let Some((a, b, start, end, current)) = date_range(raw) {
                    flush_desc(&mut out, &mut desc);
                    let left = &raw[..a];
                    let right = clean(&raw[b..]);
                    let (mut title, mut location) = title_and_location(left);
                    if location.is_empty() && !right.is_empty() { location = right; }
                    // "Title at Company" / "Title, Company" on the same line
                    let mut co = String::new();
                    if let Some(p) = title.find(" at ") { co = clean(&title[p + 4..]); title = clean(&title[..p]); }
                    // The line above names the company unless it's a bullet, a sentence or another role.
                    if co.is_empty() && i > 0 {
                        let prev = lines[i - 1];
                        let words = clean(prev).split_whitespace().count();
                        if !is_bullet(prev) && date_range(prev).is_none() && (1..=6).contains(&words) && !prev.trim_end().ends_with(['.', ':'])
                            && section_of(prev).is_none() && !has_any(prev, &["project:", "overview", "client:", "implementation partner"]) {
                            company = clean(prev);
                        }
                        co = company.clone();
                    }
                    if title.is_empty() && i + 1 < lines.len() && !is_bullet(lines[i + 1]) {
                        title = clean(lines[i + 1]);
                    }
                    let job = Job { title, company: co, location, start, end, current, description: String::new() };
                    // Each role line is its own entry, even the same role repeated per project:
                    // application forms (Workday) take one block per role, as recruiters read it.
                    out.experience.push(job);
                } else if !out.experience.is_empty() {
                    let l = clean(raw);
                    let low = l.to_lowercase();
                    let next_is_role = i + 1 < lines.len() && date_range(lines[i + 1]).is_some();
                    let words = l.split_whitespace().count();
                    if next_is_role && !is_bullet(raw) && (1..=6).contains(&words) && !raw.trim_end().ends_with(['.', ':']) { continue; } // the next role's company
                    let label = ["implementation partner", "client", "overview", "project", "environment", "technologies", "tech stack", "responsibilities"].iter().any(|w| low.starts_with(w));
                    let text = raw.split_whitespace().collect::<Vec<_>>().join(" "); // as written, colons kept
                    if is_bullet(raw) {
                        // Drop only the bullet mark; keep the line's own punctuation (a wrapped line often ends with a comma).
                        let body = text.trim_start_matches(|c: char| "•●▪◦-*–‣■○".contains(c)).trim_start();
                        let body = body.strip_prefix("o ").unwrap_or(body);
                        desc.push(format!("- {body}"));
                    } else if label {
                        if low.starts_with("project") && !desc.is_empty() { desc.push(String::new()); }
                        desc.push(text);
                    } else if let Some(last) = desc.last_mut().filter(|d| {
                        // A line wrapped from the bullet or paragraph above: the line above isn't finished,
                        // or this one carries on mid-sentence (lowercase, a digit, a bracket).
                        !d.is_empty() && (!d.ends_with(['.', '!', '?', ':', ')']) || text.starts_with(|c: char| c.is_lowercase() || c.is_ascii_digit() || c == '('))
                            && !d.ends_with(':')
                    }) {
                        last.push(' ');
                        last.push_str(&text);
                    } else {
                        desc.push(text);
                    }
                }
            }
            Sec::Education => {
                let l = clean(raw);
                let gpa = l.to_lowercase().find("gpa").map(|p| clean(&l[p + 3..]).split_whitespace().next().unwrap_or("").trim_matches(|c: char| !c.is_ascii_digit() && c != '.').to_string());
                if let Some(g) = gpa.filter(|g| !g.is_empty()) {
                    if let Some(s) = out.education.last_mut() { if s.gpa.is_empty() { s.gpa = g; } }
                    continue;
                }
                let dr = date_range(raw);
                let (body, start, end) = match &dr {
                    Some((a, b, s, e, cur)) => (format!("{}\t{}", &raw[..*a], &raw[*b..]), s.clone(), if *cur { String::new() } else { e.clone() }),
                    None => {
                        // a single year at the end: "Graduated 2022", "May 2022"
                        let lone = raw.char_indices().rev().find_map(|(i, _)| if i == 0 || raw[..i].ends_with([' ', '\t']) { date_at(&raw[i..]).filter(|(_, n)| i + n == raw.len()).map(|(d, _)| (i, d)) } else { None });
                        match lone { Some((i, d)) => (raw[..i].to_string(), String::new(), d), None => (raw.to_string(), String::new(), String::new()) }
                    }
                };
                let parts: Vec<String> = body.split('\t').map(clean).filter(|p| !p.is_empty()).collect();
                let head = parts.first().cloned().unwrap_or_default();
                let place = parts.get(1).cloned().unwrap_or_default();
                if has_any(&head, SCHOOL_WORDS) {
                    out.education.push(School { school: head, location: place, start, end, ..Default::default() });
                } else if has_any(&head, DEGREE_WORDS) {
                    let (degree, major) = match head.to_lowercase().find(" in ") { Some(p) => (clean(&head[..p]), clean(&head[p + 4..])), None => (head.clone(), String::new()) };
                    match out.education.last_mut() {
                        Some(s) if s.degree.is_empty() => {
                            s.degree = degree;
                            if s.major.is_empty() { s.major = major; }
                            if s.location.is_empty() { s.location = place; }
                            if s.end.is_empty() { s.end = end; s.start = if s.start.is_empty() { start } else { s.start.clone() }; }
                        }
                        _ => out.education.push(School { degree, major, location: place, start, end, ..Default::default() }),
                    }
                } else if let Some(s) = out.education.last_mut() {
                    let low = head.to_lowercase();
                    if let Some(p) = low.find("coursework") { if s.major.is_empty() { s.major = clean(&head[p + 10..]); } }
                    else if let Some(p) = low.find("major") { if s.major.is_empty() { s.major = clean(&head[p + 5..]); } }
                }
            }
            Sec::Other => {}
        }
    }
    if sec == Sec::Experience { flush_desc(&mut out, &mut desc); }
    out.experience.retain(|j| !j.title.is_empty() || !j.company.is_empty());
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    // A made-up resume in the common layout: company line, then "Title <tab> Place · Dates".
    const SAMPLE: &str = "Jane Example\nAustin, TX | jane@example.com\nSummary\nEngineer with 8 years of experience.\nExperience\nNorthwind Traders\nSenior Software Engineer\tAustin, TX · Mar 2021 - Present\nImplementation partner - Contoso\nProject: Billing\n• Built billing services in Java.\nSenior Software Engineer\tAustin, TX · Mar 2021 - Present\nProject: Payments\n• Led payments work.\nFabrikam Inc\nSoftware Engineer\tDallas, TX · Jun 2018 - Feb 2021\n• Built APIs.\nTailspin\nIntern | Remote | 01/2017 – 12/2017\nEducation\nState University of Somewhere\tAug 2014 - May 2018\nBachelor of Science in Computer Science\tTexas\n• GPA: 3.8\nSkills\nJava, Go";

    #[test]
    fn jobs_in_order_with_companies_dates_and_places() {
        let r = parse(SAMPLE);
        let rows: Vec<_> = r.experience.iter().map(|j| (j.title.as_str(), j.company.as_str(), j.location.as_str(), j.start.as_str(), j.end.as_str(), j.current)).collect();
        assert_eq!(rows, vec![
            ("Senior Software Engineer", "Northwind Traders", "Austin, TX", "2021-03", "", true),
            ("Senior Software Engineer", "Northwind Traders", "Austin, TX", "2021-03", "", true),
            ("Software Engineer", "Fabrikam Inc", "Dallas, TX", "2018-06", "2021-02", false),
            ("Intern", "Tailspin", "Remote", "2017-01", "2017-12", false),
        ]);
        assert_eq!(r.experience[0].description, "Implementation partner - Contoso\n\nProject: Billing\n- Built billing services in Java.");
        assert_eq!(r.experience[1].description, "Project: Payments\n- Led payments work.");
        assert_eq!(r.experience[2].description, "- Built APIs.", "the next company's name isn't part of this description");
    }

    #[test]
    fn education_school_degree_major_gpa() {
        let r = parse(SAMPLE);
        assert_eq!(r.education.len(), 1);
        let s = &r.education[0];
        assert_eq!((s.school.as_str(), s.degree.as_str(), s.major.as_str(), s.start.as_str(), s.end.as_str(), s.gpa.as_str()),
            ("State University of Somewhere", "Bachelor of Science", "Computer Science", "2014-08", "2018-05", "3.8"));
    }

    #[test]
    fn date_ranges() {
        assert_eq!(date_range("Engineer · Dec 2022 – Present").map(|d| (d.2, d.3, d.4)), Some(("2022-12".into(), "".into(), true)));
        assert_eq!(date_range("2019 - 2021").map(|d| (d.2, d.3)), Some(("2019".into(), "2021".into())));
        assert_eq!(date_range("September 2020 to March 2022").map(|d| (d.2, d.3)), Some(("2020-09".into(), "2022-03".into())));
        assert!(date_range("Raised $2-3M in 2020").is_none());
    }

    #[test]
    fn wrapped_lines_join_their_bullet_or_paragraph() {
        let r = parse("Experience\nAcme\nEngineer\tNYC · Jan 2020 - Present\nOverview:\nBuilt a platform for\nstores and warehouses.\n• Designed services that\nscale to millions.\n• Wrote tests.");
        assert_eq!(r.experience[0].description, "Overview:\nBuilt a platform for stores and warehouses.\n- Designed services that scale to millions.\n- Wrote tests.");
    }

    #[test]
    fn title_at_company_on_one_line() {
        let r = parse("Work Experience\nData Analyst at Contoso Ltd\tJan 2020 - Dec 2021\n• SQL");
        assert_eq!((r.experience[0].title.as_str(), r.experience[0].company.as_str()), ("Data Analyst", "Contoso Ltd"));
    }
}
