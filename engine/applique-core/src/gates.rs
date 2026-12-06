//! Fact and style gates for AI-written resume lines and cover letters.
//!
//! An AI rewrite may only say what the resume already supports. A rewritten
//! line is rejected when it brings in a skill that isn't anywhere in the resume
//! (unless the user ticked that they have it), a number the original line didn't
//! have, an em dash, a machine-sounding word or cliché, or doubles in length.
//! The word list follows the humanizer skill (blader/humanizer, MIT: "AI
//! vocabulary", promotional language, chatbot phrases) plus resume clichés.

use crate::skills::extract;
use serde::Serialize;

/// Lowercase phrases that read as machine-written or as resume filler.
pub const AI_PHRASES: &[&str] = &[
    // humanizer: AI vocabulary
    "additionally", "align with", "crucial", "delve", "emphasizing", "enduring", "fostering", "garner", "interplay", "intricate",
    "intricacies", "pivotal", "showcase", "showcasing", "tapestry", "testament", "underscore", "vibrant", "landscape",
    // humanizer: significance, promotion, chatbot
    "serves as", "stands as", "plays a vital role", "plays a key role", "a key role", "evolving landscape", "groundbreaking",
    "renowned", "boasts", "commitment to", "i hope this", "let me know", "certainly", "as an ai",
    // resume and cover-letter clichés
    "leverage", "leveraging", "spearhead", "synergy", "synergies", "passionate", "results-driven", "proven track record",
    "fast-paced", "cutting-edge", "seamless", "seamlessly", "robust", "utilize", "utilizing", "go-getter", "dynamic team",
    "thrilled", "i am excited to", "i'm excited to", "best-in-class", "world-class", "game-changer", "rockstar", "ninja",
];

#[derive(Serialize, Debug, Default, PartialEq)]
pub struct Check {
    pub ok: bool,
    pub problems: Vec<String>,
}

fn numbers(s: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    for c in s.chars() {
        if c.is_ascii_digit() || (!cur.is_empty() && (c == '.' || c == ',')) {
            cur.push(c);
        } else if !cur.is_empty() {
            out.push(cur.trim_end_matches(['.', ',']).to_string());
            cur.clear();
        }
    }
    if !cur.is_empty() {
        out.push(cur.trim_end_matches(['.', ',']).to_string());
    }
    out
}

fn phrases_added(original: &str, revised: &str) -> Vec<&'static str> {
    let (o, r) = (format!(" {} ", original.to_lowercase()), format!(" {} ", revised.to_lowercase()));
    AI_PHRASES.iter().copied().filter(|p| r.contains(p) && !o.contains(p)).collect()
}

/// Skills in `text` that the resume doesn't show and the user didn't confirm.
fn unsupported_skills(text: &str, resume: &str, confirmed: &[String]) -> Vec<String> {
    let have: Vec<String> = extract(resume).into_iter().map(|(n, _)| n.to_lowercase())
        .chain(confirmed.iter().flat_map(|c| { let e = extract(c); if e.is_empty() { vec![c.to_lowercase()] } else { e.into_iter().map(|(n, _)| n.to_lowercase()).collect() } }))
        .collect();
    extract(text).into_iter().map(|(n, _)| n).filter(|n| !have.contains(&n.to_lowercase())).collect()
}

/// Check one rewritten resume line against its original and the whole resume.
pub fn check_revision(original: &str, revised: &str, resume: &str, confirmed: &[String]) -> Check {
    let mut problems = Vec::new();
    for s in unsupported_skills(revised, resume, confirmed) {
        problems.push(format!("adds {s}, which isn't in your resume"));
    }
    let had = numbers(original);
    for n in numbers(revised) {
        if !had.contains(&n) {
            problems.push(format!("adds the number {n}, which the original line doesn't have"));
        }
    }
    if revised.contains('—') && !original.contains('—') {
        problems.push("adds an em dash".into());
    }
    for p in phrases_added(original, revised) {
        problems.push(format!("sounds machine-written (\"{p}\")"));
    }
    let (lo, lr) = (original.chars().count(), revised.chars().count());
    if lr > lo * 3 / 2 + 30 {
        problems.push("is much longer than the original".into());
    }
    if revised.trim().is_empty() {
        problems.push("is empty".into());
    }
    Check { ok: problems.is_empty(), problems }
}

/// Check a cover letter: no skills beyond the resume (or confirmed), no clichés, no em dashes.
pub fn check_letter(letter: &str, resume: &str, confirmed: &[String]) -> Check {
    let mut problems = Vec::new();
    for s in unsupported_skills(letter, resume, confirmed) {
        problems.push(format!("mentions {s}, which isn't in your resume"));
    }
    if letter.contains('—') {
        problems.push("uses em dashes".into());
    }
    for p in phrases_added("", letter) {
        problems.push(format!("sounds machine-written (\"{p}\")"));
    }
    let words = letter.split_whitespace().count();
    if !(120..=450).contains(&words) {
        problems.push(format!("is {words} words; aim for 200 to 350"));
    }
    Check { ok: problems.is_empty(), problems }
}

#[cfg(test)]
mod tests {
    use super::*;
    const RESUME: &str = "Built Spring Boot microservices in Java on Kubernetes with Kafka. Cut latency by 35%.";

    #[test]
    fn a_faithful_rewrite_passes() {
        let c = check_revision("Built REST APIs in Java, cutting latency by 35%.", "Built RESTful Spring Boot APIs in Java, cutting latency by 35%.", RESUME, &[]);
        assert_eq!(c, Check { ok: true, problems: vec![] });
    }

    #[test]
    fn invented_skills_numbers_and_ai_words_fail() {
        let c = check_revision("Built REST APIs in Java.", "Leveraged Terraform to build 12 REST APIs in Java — seamlessly.", RESUME, &[]);
        assert!(!c.ok);
        let p = c.problems.join(" | ");
        assert!(p.contains("adds Terraform"), "{p}");
        assert!(p.contains("adds the number 12"), "{p}");
        assert!(p.contains("em dash"), "{p}");
        assert!(p.contains("\"seamless"), "{p}");
    }

    #[test]
    fn a_skill_the_user_confirmed_is_allowed() {
        let c = check_revision("Built REST APIs in Java.", "Built REST APIs in Java and provisioned them with Terraform.", RESUME, &["Terraform".into()]);
        assert!(c.ok, "{:?}", c.problems);
    }

    #[test]
    fn letters() {
        let good = "Dear Hiring Team,\n\n".to_string() + &"I build Java services on Kubernetes with Kafka and Spring Boot. ".repeat(20);
        assert!(check_letter(&good, RESUME, &[]).ok, "{:?}", check_letter(&good, RESUME, &[]).problems);
        let bad = good.clone() + " I am passionate about AWS — truly.";
        let c = check_letter(&bad, RESUME, &[]);
        assert!(c.problems.iter().any(|p| p.contains("AWS")) && c.problems.iter().any(|p| p.contains("passionate")) && c.problems.iter().any(|p| p.contains("em dash")));
    }
}
