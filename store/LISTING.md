# Chrome Web Store submission: Appliqué

Copy each block into the matching field of the Chrome Web Store developer dashboard.

- **Upload:** `store/job-autofill-<version>.zip` (build it with `npm run package`)
- **Screenshots:** `store/screenshots/*.png` (1280×800; rebuild with `npm run store:screenshots`)
- **Icon:** `icons/icon128.png` (source: `icons/src/icon.svg`; re-render with `node scripts/icons.mjs`)
- **Privacy policy URL:** https://job-autofill-telemetry.vercel.app/privacy
- **Homepage URL:** https://job-autofill-telemetry.vercel.app/
- **Support URL:** https://github.com/sree-code/job-autofill/issues
- **Visibility (beta):** Unlisted. Share the store link only with testers.

---

## Store listing tab

**Name** (taken from the manifest): `Appliqué: Job Application Autofill`

**Summary** (from the manifest, 132 characters max):
Fill job applications from a profile that stays in your browser. Works on Workday, Greenhouse, Lever, Ashby and more.

**Category:** Tools (or Workflow & Planning)

**Language:** English

**Description:**

```
Appliqué fills job application forms for you using a profile you enter once. Sign in with Google and your profile, resume and saved jobs are backed up, encrypted, so they follow you to another computer.

WHAT IT DOES
• Fills name, contact details, address, links, work history, education, work authorization and other common questions on job application forms.
• Works on Workday, Greenhouse, Lever, Ashby and most company career sites, including forms built with React, Angular, Vue and Ext JS.
• Attaches your saved resume and cover letter to upload fields.
• A panel docked to the side of each application shows what was filled, what still needs you, and which answers the AI drafted. Click any item to jump to that field. "Continue" moves to the form's next step and never presses Submit.
• Tick boxes that sign you up for things or make legal statements (talent communities, newsletters, "I certify", "I agree") are never ticked for you. They're listed for you to decide.
• Marks every field it filled with a stitched outline: gold for answers from your profile, blue for AI-drafted answers you should check.
• Never overwrites anything you've already typed, and never submits an application. You review every answer and click Submit yourself.
• Notices job postings: a small tab appears at the right edge, reads the posting on your computer (role, pay, location, requirements, sponsorship and clearance notes) and saves it in your browser. With an API key it also gets a short AI summary. On LinkedIn nothing runs until you click.
• Optional: copies each job to your own career-ops folder through its local capture server on this computer.
• Remembers answers you type and changes you make, and uses them on your next application.
• Fill all open applications: one click fills every application tab in turn.
• Optional AI answers: add your own DeepSeek or Anthropic API key and the extension drafts answers to questions your profile doesn't cover, such as "Why do you want to work here?".

HOW TO USE
1. Open the extension's options page and click Continue with Google (this also accepts the beta terms below).
2. Fill in your profile or paste it as JSON, attach your resume, and click Save.
3. Open a job application. The Appliqué panel appears on the right; click Fill this page (or press Alt+Shift+F). Review the answers, then submit the application yourself.

PRIVACY
• Your profile, resume, cover letter and API key are stored in this browser (chrome.storage.local).
• Account and backup: you sign in with Google (basic sign-in only: your Google account ID and email). Your profile, resume, cover letter, remembered answers and saved jobs are backed up to Appliqué's server, encrypted (AES-256). Settings and API keys are never backed up. Delete your account and backup at any time from the options page.
• If you turn on AI answers, questions the extension can't answer from your profile are sent, together with your profile, directly from your browser to the AI provider you chose, using your own key. The developer never receives them.
• With an API key, the text of job postings you open is sent to your AI provider for a summary (without your profile). Saved jobs stay in chrome.storage.local.

BETA: GOOGLE SIGN-IN AND ANONYMOUS USAGE METRICS ARE REQUIRED
This is a beta release. Before the extension fills any form, you must sign in with Google and accept anonymous usage metrics on its options page. Metrics are not linked to your account. These metrics are: a random install ID, the extension and browser version, the job site's hostname (no page path), the number and types of fields found and filled, question labels it couldn't match (with emails and numbers masked), how a job page was recognized and how much of it was read, timings, the AI provider and model, and error messages. Your profile values, form contents, AI answers, posting text, summaries, API keys, resume and full URLs are never sent. If you don't want this, don't install the extension, or uninstall it at any time to stop all collection.

Privacy policy: https://job-autofill-telemetry.vercel.app/privacy
Source code: https://github.com/sree-code/job-autofill
```

---

## Privacy practices tab

**Single purpose:**

```
Fill job application forms on career websites with the user's own saved profile and resume, so the user doesn't retype the same information on every application.
```

**Permission justifications:**

| Permission | Justification |
|---|---|
| `storage` | Stores the user's profile, resume, cover letter, settings, saved job postings, remembered answers and optional AI API key locally in chrome.storage.local. |
| `identity` | Google sign-in (chrome.identity.getAuthToken, scopes userinfo.email and userinfo.profile) for the user's Appliqué account, which backs up their profile, resume and saved jobs so they can use them on another computer. Only the Google account ID and email are used. |
| Host permissions (`https://*/*`, `http://*/*`) | Job applications are hosted on thousands of different domains: applicant-tracking systems such as Workday, Greenhouse, Lever and Ashby, plus each company's own career site. The content script has to run on these pages to detect form fields and fill them. It only reads and writes form fields, and only acts when the user clicks Fill this page or has turned on auto-fill. On job postings it reads the page to save and summarize the posting. The service worker also uses host access to call the AI provider the user configured (api.deepseek.com or api.anthropic.com), to send the usage metrics the user accepted, and, only if the user turns it on, to reach the user's own career-ops capture server on 127.0.0.1. |

**Remote code:** No, I am not using remote code. (All JavaScript is in the package. The AI provider returns JSON text only, and that text is never executed.)

**Data usage: what user data do you collect?** Check these boxes:

| Category | Check? | Why |
|---|---|---|
| Personally identifiable information | ✅ | Name, email, address and phone in the profile; the Google account email for sign-in. Stored locally and in the user's encrypted account backup; sent to the user's chosen AI provider only if AI answers are on. |
| Health information | ✅ | Optional disability self-identification answer in the profile. Stored locally and in the encrypted account backup. |
| Financial and payment information | ☐ | |
| Authentication information | ✅ | The user's own AI provider API key (stored locally, sent only to that provider, never backed up) and the Google sign-in token (sent to Appliqué's server to identify the account, not stored). |
| Personal communications | ☐ | |
| Location | ✅ | Address, city and state in the profile. Stored locally and in the encrypted account backup. |
| Web history | ☐ | Only the job site's hostname is sent in metrics, never full URLs or history. If a reviewer disagrees, check this box too. |
| User activity | ✅ | Anonymous fill counts and timings (the usage metrics). |
| Website content | ✅ | Form question labels and job posting text (sent to the user's AI provider when AI is on; unmatched labels, masked, in metrics; postings saved locally). |

**Certifications:** Check all three:
- I do not sell or transfer user data to third parties, apart from the approved use cases.
- I do not use or transfer user data for purposes unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

**Privacy policy URL:** https://job-autofill-telemetry.vercel.app/privacy

---

## Distribution tab

- **Visibility:** Unlisted
- **Regions:** All regions (or only where your testers are)
- **Payment:** Free

## Notes for the reviewer (optional field, if offered)

```
To test: open the options page, click "Continue with Google" and sign in with any Google account, click "Import profile from JSON", paste {"firstName":"Test","lastName":"User","email":"test@example.com","phone":"555-0100","city":"Austin","state":"Texas"}, click "Fill form from JSON", then Save. Open any Greenhouse or Lever job application (for example a job on job-boards.greenhouse.io) and click "Fill this page" in the Appliqué panel on the right. The extension never submits forms. AI answers are optional and need the reviewer's own API key; everything else works without one.
```

## Before each new upload

1. Bump `version` in both `manifest.json` and `package.json`.
2. `npm test`
3. `npm run package`
4. Upload the new zip under **Package** in the dashboard, then **Submit for review**.
