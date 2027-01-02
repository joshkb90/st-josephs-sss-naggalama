# Testing and Deployment — St. Joseph's SSS Naggalama

Updated: 2027-01-02

## Test results in this build (local only)

| Suite | Command | Result |
| --- | --- | --- |
| Node test suite | `npm.cmd test` | 197 tests: 157 pass, 0 fail, 40 skipped (Emulator-only) |
| Article generator tests (Python) | `python -m unittest discover -s tests -p "test_build_articles.py"` | 9 tests: 9 pass, 0 fail |
| Python compile | `python -m py_compile build_articles.py` | Passed |
| Firestore Emulator rules | `npm.cmd run test:emulator` | Not re-run in the 2026-12-31 phase (rules unchanged); last local run passed |
| JavaScript syntax | `node --check` on Worker, Firebase service, portal JS and changed MJS tests | Passed |
| Whitespace check | `git diff --check` | Passed; Git emitted only LF-to-CRLF notices |

Coverage includes fail-closed enquiries and D1 rate limiting, role and legacy
migration boundaries, Owner bootstrap/transfer concurrency, concurrent
last-Admin protection, audit/notification client-write denial, profile-derived
article authorship, approval gates across articles/gallery/albums/announcements,
Cloudinary identity verification, stale gallery replacement/deletion
preconditions, ambiguous deletion recovery, and role-aware dashboard service
gating. The current local rules were exercised in the Emulator. These tests do
not validate production deployment, external credentials or signed-in live
workflows.

## Public site checks (`tests/seo-handover.test.mjs`)

The 2026-12-31 phase added automated checks for `robots.txt`, `sitemap.xml`
completeness and XML validity, canonical URLs, Open Graph and Twitter tags,
`School` and `NewsArticle` JSON-LD, `noindex` on `article.html` and the staff
portal, internal links and assets, and image `width`/`height` attributes.

## Live acceptance (Phase 4C-5, 2026-12-31)

The deployed site at `https://joshkb90.github.io/st-josephs-sss-naggalama/`
passed live acceptance testing:

- All 9 public pages, 3 static articles, `article.html`, admin login/activate
  pages, `robots.txt` and `sitemap.xml` returned HTTP 200.
- A crawl of 146 live internal links and assets found no real failures.
- `sitemap.xml` lists 38 URLs (9 pages and 29 articles) on the correct domain;
  all return HTTP 200 and match their canonical URLs.
- Titles, descriptions, canonical, Open Graph and Twitter tags, and JSON-LD
  parse as valid on the checked pages.
- Real-browser checks at 360, 390, 768 and 1366 px found no horizontal
  overflow and no broken images. The mobile menu, news filter, gallery filter
  and lightbox, and contact form validation worked.
- The enquiry form was tested with a mocked backend (`NaggalamaBackend.submitEnquiry`
  was replaced in the browser). The payload was captured, the success state was
  shown, the form was reset and no `/enquiries` network POST was sent. No real
  enquiry was sent.
- The live Firebase client connected and read public articles with 0 errors.
- The deployed Worker allowed the GitHub Pages origin (`OPTIONS /enquiries` →
  204). `GET /` and `GET /enquiries` returned 401, which shows that staff
  authentication is required.
- `article.html` and `admin/login.html` carry `noindex, follow`.

These checks do not cover signed-in portal work, Firestore rules/indexes
alignment, Cloudinary uploads/deletes, the D1 schema, Worker secrets or a real
enquiry write. See `docs/HANDOVER_READINESS.md` for the full status.

## Still not tested (needs authorised school access)

- Real Firebase Auth sign-in, password reset emails, staff role flows and
  Firestore production write rules/indexes.
- Real Cloudinary uploads/previews/replacements/deletions.
- Whether the D1 schema is applied remotely, Worker secret values, a real
  enquiry write, and rate limiting across Worker restarts.
- The current role-specific portal pages and ownership handover UI with
  authorized signed-in accounts.
- Real Supabase data export/migration, real school backups and a restore
  rehearsal.

## Local testing with the Emulator

### Open the staff portal over HTTP

Do not open `admin/login.html` with a `file://` URL. Firebase web SDK modules
and Authentication require a supported web origin; `file://` may block module
loading and is not an authorized Firebase Auth domain. From the repository
root, run:

```powershell
py -m http.server 8000
```

Then open `http://localhost:8000/admin/login.html`. If `py` is unavailable,
use `python -m http.server 8000`. Confirm `localhost` is listed under Firebase
Authentication authorized domains. This local server does not emulate Firebase:
with `useEmulators: false`, signing in still contacts the configured Firebase
project. Do not use the production Owner credentials against an emulator.

1. Install Java 25+ (required by the installed firebase-tools version).
2. In PowerShell, expose the JDK to the current terminal and run the
   repository's configured Emulator suite:

   ```powershell
   $env:JAVA_HOME = 'C:\Program Files\Eclipse Adoptium\jdk-25.0.5.10002-hotspot'
   $env:Path = "$env:JAVA_HOME\bin;$env:Path"
   java -version
   npm.cmd run test:emulator
   ```

   `firebase emulators:exec --only firestore --project demo-naggalama` starts
   and stops the local Emulator around the existing rules tests.
3. For other local Emulator tests, set
   `$env:FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080"` in PowerShell.
4. For browser portal testing: set `useEmulators: true` in
   `assets/js/firebase/config.js`, start Auth (port 9099) and Firestore (8080)
   emulators, seed Owner state/profile/claim and active Admin/Editor profiles,
   and run a local Worker.

## Deployment status and remaining production steps

GitHub Pages and the Cloudflare Worker are deployed, and `workerUrl` in
`assets/js/firebase/config.js` is set to the deployed Worker URL. The live
public site passed Phase 4C-5 acceptance testing (above).

The steps below still need authorised school access and approval. Do not
assume they are done:

1. Confirm the Firestore production rules and indexes match this repository.
   The 2026-12-31 live check read public articles successfully, but the earlier
   2026-12-19 check found the public `site_settings/contact` read denied.
   Confirm project/database alignment, publish `firestore.rules` and
   `firestore.indexes.json` with approval, and retest. Notifications require
   the `notifications` composite index (`recipient_id` ASCENDING,
   `created_at` DESCENDING) declared in `firestore.indexes.json`; deploy
   indexes before using the notifications page.
2. Confirm the D1 schema is applied to `naggalama-enquiries`. If it is not,
   after confirming the target and receiving approval, apply it from the
   repository root with:
   `npx wrangler d1 execute naggalama-enquiries --remote --file=cloudflare\enquiry-rate.schema.sql --config=cloudflare\wrangler.toml`
   This command has not been run as part of the documented checks.
3. Confirm the Worker secrets `FIREBASE_SERVICE_ACCOUNT_EMAIL`,
   `FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY` and `CLOUDINARY_API_SECRET` are set.
   Verify the Cloudinary API key and other vars, and confirm the production
   origin in `ALLOWED_ORIGINS`. Never place private values in source or browser
   config.
4. If the Worker is redeployed or moved to a school-owned Cloudflare account,
   verify its exact URL and health route, then set that URL in
   `assets/js/firebase/config.js`.
5. Verify Firebase Console auth settings (no public sign-up, authorized domains,
   reset email template).
6. Follow `docs/OWNER_HANDOVER.md` to create the first Owner only after
   authorized project and account review. No account has been created.
7. After any change, test the affected pages, contact form, gallery/article
   dynamic content and portal workflows.
8. Take backups before any data operation; keep the Supabase rollback until
   live Firebase verification passes.

## Rollback

- Static hosting: redeploy the previous commit (Git history preserved).
- Client portals: `assets/js/supabase-client.js` and `supabase/` remain in the
  repository; HTML pages currently point to Firebase. Reverting HTML script tags
  and `admin/assets/` restores the Supabase-only portal, but Supabase data would
  not include changes made after migration.
- Worker/rules: redeploy previous Worker version and rules snapshot.
- Data: use `scripts/firestore-restore.mjs` (dry-run first) and
  `scripts/cloudinary-restore.mjs` (dry-run first, checksum verified).
