# Publishing Appliqué on the Chrome Web Store

Checked against Google's documentation on 2026-12-05:
[register](https://developer.chrome.com/docs/webstore/register),
[OAuth in extensions](https://developer.chrome.com/docs/extensions/how-to/integrate/oauth),
[review process](https://developer.chrome.com/docs/webstore/review-process),
[disclosure requirements](https://developer.chrome.com/docs/webstore/program-policies/disclosure-requirements).

**Steps marked YOU** happen in your own Google accounts. Claude doesn't create accounts or credentials.
**Steps marked CLAUDE** are run from this repo once you send what the previous step produced.

**Status (2026-12-05):** steps 1–5 done. Store item `idblfedbdijgdolfgobcenebhdclopae`; Google Cloud project `applique`, OAuth client `540989721812-vhtj22bquok56dbpive77daeqibp634j.apps.googleusercontent.com` (Chrome Extension), app in Testing with one test user; `GOOGLE_CLIENT_ID` and `ACCOUNT_KEY` set on Vercel. Left: test sign-in, then step 6. Before inviting testers, either add them as test users (up to 100) or **Publish app** on the Audience page (no verification needed for the email and profile scopes).

Already done: the extension (0.7.0), the store zip (`npm run package` → `store/job-autofill-<version>.zip`), screenshots (`store/screenshots/`), listing text and privacy answers (`store/LISTING.md`), and these pages:

| Page | URL |
|---|---|
| Home | https://job-autofill-telemetry.vercel.app/ |
| Privacy policy | https://job-autofill-telemetry.vercel.app/privacy |
| Terms of service | https://job-autofill-telemetry.vercel.app/terms |
| Support | https://github.com/sree-code/job-autofill/issues |

---

## 1. YOU: Register as a Chrome Web Store developer

1. Open the [developer dashboard](https://chrome.google.com/webstore/devconsole) with the Google account that should own Appliqué. Its email can't be changed later.
2. Accept the developer agreement and pay the one-time registration fee.
3. **Trader or non-trader:** for a free beta published as an individual, *non-trader* is usual. A trader account shows your legal name, phone number and address on the listing to EU users. Choose trader if you publish as a business or plan to charge.
4. Finish **Account** settings: publisher name ("Appliqué" or your name) and a contact email you check. Verify the email when Google asks.

## 2. YOU: Upload a draft (don't submit) to get the item ID

1. Dashboard → **Add new item** → upload `store/job-autofill-0.7.0.zip`.
2. Copy the **Item ID** (32 letters, a–p), shown at the top of the item.
3. **Package** tab → **View public key** → copy the text between `BEGIN PUBLIC KEY` and `END PUBLIC KEY`.
4. Send both to Claude. They aren't secret (the public key ends up in the extension anyway).

## 3. CLAUDE: Pin the extension ID

```bash
node scripts/set-oauth.mjs --key "<public key>"
```

The script prints the extension ID the key produces; it must equal the Item ID. Your unpacked copy then has the same ID as the store item, which the Google sign-in client needs. The store zip leaves the key out automatically.

## 4. YOU: Create the Google sign-in client (Google Cloud)

1. Open [Google Cloud console](https://console.cloud.google.com/) → create a project, for example "Appliqué".
2. **Google Auth Platform → Branding** (the OAuth consent screen):
   - App name: `Appliqué`
   - User support email: your email
   - App home page: `https://job-autofill-telemetry.vercel.app/`
   - Privacy policy: `https://job-autofill-telemetry.vercel.app/privacy`
   - Terms of service: `https://job-autofill-telemetry.vercel.app/terms`
   - Authorized domain: `job-autofill-telemetry.vercel.app`. If Google asks you to verify it, send Claude the verification tag and Claude adds it to the home page.
   - Developer contact: your email
3. **Audience**: External. While testing, add your testers' emails as test users; then **Publish app**. Appliqué asks only for `userinfo.email` and `userinfo.profile`, which are not sensitive scopes.
4. **Data access**: add the scopes `.../auth/userinfo.email` and `.../auth/userinfo.profile` (openid is harmless but unused).
5. **Clients → Create client** → Application type **Chrome Extension** → Item ID = the ID from step 2 → **Create**.
6. Send the **Client ID** (`…apps.googleusercontent.com`) to Claude.

## 5. CLAUDE: Switch sign-in on

```bash
node scripts/set-oauth.mjs --client-id "<client id>"
```

Claude also sets `GOOGLE_CLIENT_ID` on the Vercel project (the account server rejects tokens issued to any other client), redeploys, rebuilds the zip, and copies the build to `~/Desktop/job-autofill-extension`. `ACCOUNT_KEY`, the backup encryption key, is already set on Vercel. If it's ever lost, existing backups can't be decrypted.

Then you test it: reload the unpacked extension → options page → **Continue with Google** → you see "Signed in as …", and **Back up now** shows a time.

## 6. YOU: Fill in the listing and submit

All the text is in `store/LISTING.md`; copy each block into the matching tab.

1. **Package**: upload the new zip that Claude built in step 5.
2. **Store listing**: description, category, screenshots (`store/screenshots/`), icon (`icons/icon128.png`), homepage and support URLs.
3. **Privacy practices**: single purpose, a justification for each permission (`storage`, `identity`, host permissions), the remote code answer (No), the data-use checkboxes and the three certifications, plus the privacy policy URL.
4. **Distribution**: Free, **Unlisted** for the beta (only people with the link find it), all regions.
5. **Submit for review**. Google says most reviews finish within a few days but can take up to a few weeks, and access to all websites (which Appliqué needs because job forms are on thousands of sites) can make it longer.

## Each later update

1. Bump `version` in `manifest.json` and `package.json`.
2. `npm test` and `npm run test:e2e`
3. `npm run package` → upload the zip under **Package** → **Submit for review**.
4. If what Appliqué collects changes, update `telemetry/vercel/privacy.html` and `store/LISTING.md` first, and redeploy (`cd telemetry/vercel && vercel deploy --prod`).
