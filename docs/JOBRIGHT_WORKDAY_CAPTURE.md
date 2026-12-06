# Jobright on a Workday application (Citi, 2026-12-05)

What Jobright 1.27 did on a 6-step Workday application (My Information, My Experience,
Application Questions 1 and 2, Voluntary Disclosures, Review), captured from the screen and
the Review page text. Personal values are left out; only the behavior is recorded.

| Area | Jobright | Appliqué (0.7.3) |
|---|---|---|
| Work experience | One Workday "Work Experience" block per role line on the resume: a role repeated for 4 projects became 4 blocks, then one per other company (6 in all) | Same: `engine/applique-core/src/resume.rs`, one entry per role line |
| Role description | The resume block verbatim: "Implementation partner – …", "Project: …", "Overview:" paragraph, every bullet as "- …" | Same, wrapped lines joined; 4 of 6 identical character for character on the test resume, 2 differ only where Jobright used an older resume version or a non-breaking hyphen |
| Dates | MM/YYYY; "I currently work here" = Yes and no To date for the current role | Same |
| Education | School, Degree as Workday's option ("M.S."), GPA, From/To as years; Field of Study left empty | Same, plus Field of Study from the resume; degree aliases map "Master of Science" to "M.S." |
| Blocks | Pressed Workday's Add / Add Another until every job had a block | Same, stops if a press adds nothing |
| Resume upload | The PDF attached 4 times | Once |
| Websites | Portfolio URL added | Same (0.7.4): presses the Websites section's Add once per link (portfolio, GitHub) and fills each URL; LinkedIn/GitHub fields stay with their own rules |
| Screening questions | Answered all (authorization, relatives, KPMG, SGO/SCP, sponsorship, 18+, armed forces) | Profile + AI answers + remembered answers |
| Voluntary disclosures | Filled from the profile | Same |
| Terms and Conditions | **Ticked "I have read and consent" for the user** | Never ticks consent or legal boxes; listed under "Left for you to decide" |
| Match score | "88%" on the job card, no breakdown | "72% keyword match" with which keywords are **missing** from your resume and which are there; computed locally by the engine (career-ops' skill vocabulary, or the AI summary's keywords) |
| Progress UI | "11/11 required fields filled 100%", "Autofilling… 0%", "Please stay on the Workday page while Autofill fills out the form", its own "Continue To The Next Page" and "Submit Application" buttons, credits ("3 Credits Left") | Panel checklist and Continue; never submits |
