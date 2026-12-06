//! Skills in a text, and how well a resume covers a posting's keywords.
//!
//! `extract` is a port of career-ops `skill-extract.mjs` `extractSkills` (MIT):
//! the same vocabulary (generated into `skills_data.rs`), the same scan (at each
//! position the first vocabulary entry that matches, case-insensitive, not inside
//! a word), the same canonical names (k8s → Kubernetes), plus its case-sensitive
//! "Go" and "SAFe" rules. Checked against the JavaScript by `tests/skills.rs`.
//! Not ported: its "Fine-tuning" prose rules.

use crate::keywords::keyword_count;
use crate::skills_data::SKILL_VARIANTS;
use serde::Serialize;

fn word(c: u8) -> bool {
    c.is_ascii_alphanumeric() || c == b'_'
}

/// Canonical skills in order of first appearance, with how often each appears.
pub fn extract(text: &str) -> Vec<(String, usize)> {
    let b = text.as_bytes();
    let mut found: Vec<(String, usize)> = Vec::new();
    let mut add = |name: &str| match found.iter_mut().find(|(n, _)| n == name) {
        Some(e) => e.1 += 1,
        None => found.push((name.to_string(), 1)),
    };
    let mut i = 0;
    while i < b.len() {
        if i > 0 && word(b[i - 1]) {
            i += 1;
            continue;
        }
        let hit = SKILL_VARIANTS.iter().find(|(v, _)| {
            let v = v.as_bytes();
            b.len() >= i + v.len() && b[i..i + v.len()].eq_ignore_ascii_case(v) && (i + v.len() == b.len() || !word(b[i + v.len()]))
        });
        match hit {
            Some((v, canon)) => {
                add(canon);
                i += v.len();
            }
            None => i += 1,
        }
    }
    // career-ops: "Go" only as written (capital G, not "go-to"), and "SAFe" as written.
    let cased = |w: &str, hyphen_ok: bool| {
        let wb = w.as_bytes();
        let mut j = 0;
        while let Some(p) = text[j..].find(w) {
            let at = j + p;
            let end = at + wb.len();
            let before = at == 0 || !word(b[at - 1]);
            let after = end == b.len() || !(word(b[end]) || (!hyphen_ok && b[end] == b'-'));
            if before && after {
                return true;
            }
            j = end;
        }
        false
    };
    if cased("Go", false) && !found.iter().any(|(n, _)| n == "Go") {
        found.push(("Go".into(), 1));
    }
    if cased("SAFe", true) {
        found.push(("SAFe".into(), 1));
    }
    found
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Match {
    /// 0–100: share of the posting's keywords found in the resume.
    pub percent: u32,
    pub matched: Vec<String>,
    pub missing: Vec<String>,
    /// "ai" when the keywords came from the AI summary, "engine" when from the posting text.
    pub source: &'static str,
}

/// How well a resume covers a posting: the AI summary's keywords when there are
/// any, otherwise the posting's own skills (most mentioned first, up to 25).
pub fn keyword_match(posting: &str, resume: &str, ai_keywords: &[String]) -> Match {
    let (keys, source): (Vec<String>, &'static str) = if ai_keywords.iter().any(|k| !k.trim().is_empty()) {
        (ai_keywords.iter().filter(|k| !k.trim().is_empty()).cloned().collect(), "ai")
    } else {
        let mut s = extract(posting);
        s.sort_by(|a, b| b.1.cmp(&a.1));
        (s.into_iter().take(25).map(|(n, _)| n).collect(), "engine")
    };
    let have: Vec<String> = extract(resume).into_iter().map(|(n, _)| n.to_lowercase()).collect();
    let (mut matched, mut missing) = (Vec::new(), Vec::new());
    for k in keys {
        // Same skill under another name (k8s/Kubernetes), or the keyword itself in the text.
        let canon: Vec<String> = extract(&k).into_iter().map(|(n, _)| n.to_lowercase()).collect();
        let hit = have.contains(&k.to_lowercase()) || canon.iter().any(|c| have.contains(c)) || keyword_count(&k, resume) > 0;
        if hit { matched.push(k) } else { missing.push(k) }
    }
    let total = matched.len() + missing.len();
    let percent = if total == 0 { 0 } else { ((matched.len() as f64 / total as f64) * 100.0).round() as u32 };
    Match { percent, matched, missing, source }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn longer_names_win_and_aliases_merge() {
        let s: Vec<String> = extract("React Native and React; k8s plus Kubernetes; javascript not java").into_iter().map(|(n, _)| n).collect();
        assert_eq!(s, ["React Native", "React", "Kubernetes", "JavaScript", "Java"]);
    }

    #[test]
    fn match_against_a_resume() {
        let posting = "Requirements: Java, Spring, Kafka, Kubernetes, AWS. Kafka experience a must. Nice: Terraform.";
        let resume = "Built Spring Boot services in Java on k8s with Kafka.";
        let m = keyword_match(posting, resume, &[]);
        assert_eq!(m.source, "engine");
        assert_eq!(m.matched, ["Kafka", "Java", "Spring", "Kubernetes"]);
        assert_eq!(m.missing, ["AWS", "Terraform"]);
        assert_eq!(m.percent, 67);
        let ai = keyword_match(posting, resume, &["Kubernetes".into(), "payments".into()]);
        assert_eq!((ai.source, ai.percent, ai.missing.clone()), ("ai", 50, vec!["payments".to_string()]));
    }
}
