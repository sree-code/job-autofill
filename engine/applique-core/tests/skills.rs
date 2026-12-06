//! The Rust skill extractor must find the same skills as career-ops' JavaScript
//! (fixture: engine/scripts/gen-skills.mjs; "Fine-tuning" is not ported and left out of the fixture).
use applique_core::skills::extract;
use serde::Deserialize;

#[derive(Deserialize)]
struct Case { text: String, skills: Vec<String> }
#[derive(Deserialize)]
struct Golden { cases: Vec<Case> }

#[test]
fn matches_career_ops_extract_skills() {
    let g: Golden = serde_json::from_str(include_str!("fixtures/skills_golden.json")).unwrap();
    let mut failures = Vec::new();
    for c in &g.cases {
        let mut got: Vec<String> = extract(&c.text).into_iter().map(|(n, _)| n).collect();
        got.sort();
        if got != c.skills { failures.push(format!("{:?}\n  got  {:?}\n  want {:?}", c.text, got, c.skills)); }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}
