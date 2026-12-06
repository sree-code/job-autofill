# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
Job seekers applying to many roles at once, often a dozen applications in an evening across Workday, Greenhouse, Lever, Ashby and company career sites, sometimes with three applications split side by side on one monitor. They want the repetitive typing gone, and they want to know where each application stands.

## Product Purpose
Appliqué is a Chrome extension that fills job application forms from a profile entered once, reads job postings into a short summary, remembers the answers the user gives, and keeps a record of every job from saved posting to offer. Success: an application filled in seconds, nothing submitted without the user, and a dashboard that answers "where did I apply and what happened?" at a glance.

## Positioning
Runs in the user's own browser: postings are read by a local Rust/WebAssembly engine, AI uses the user's own key, and the account backup is encrypted. It never submits and never ticks consent or legal boxes for the user.

## Operating Context
- In-page panel and pill on job pages; toolbar popup with "Fill this page" and "Fill all open applications"; options page for profile, work history, settings and account.
- Jobs dashboard (`src/jobs.html`): a full-page extension tab, opened from the popup, settings and the panel; reads `chrome.storage.local` directly, works offline.
- Job stages: Saved (posting read) → Filled (Appliqué filled its form) → Applied (thank-you page detected, or set by the user) → Interview → Offer / Rejected; Archive hides a job.
- One job's detail: AI summary, must-haves, nice-to-haves, keywords; pay, location, workplace and dates; what was filled and what still needs the user; free-text notes.

## Capabilities and Constraints
- Chrome MV3; no remote code; content scripts in a shadow root on host pages.
- Beta: Google sign-in and anonymous usage metrics required; profile, resume, remembered answers and saved jobs backed up encrypted.
- LinkedIn: nothing runs automatically.

## Brand Commitments
- Name: Appliqué. Identity: a stitched denim patch (denim `#2C4B83`, gold thread `#E9A93A`) with a needle; the needle-and-thread loader; Apple-style system UI with grouped lists and a single accent.

## Evidence on Hand
- No testimonials, user counts or benchmarks exist; do not invent them.

## Product Principles
- The user stays in charge: Appliqué fills and drafts, the user reviews and submits.
- Show state plainly: what was filled, what needs you, where each job stands.
- Quiet by default: no motion or color without a job to do.
