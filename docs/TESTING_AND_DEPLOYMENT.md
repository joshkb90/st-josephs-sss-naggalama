# Testing and Deployment — St. Joseph's SSS Naggalama

Updated: 2026-12-31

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
The local browser panel did not attach during the 2026-12-31 check, so no
browser smoke test was completed. A local HTTP smoke check served `index.html`,
`news.html`, an article page, `gallery.html`, `contact.html`, `admin/login.html`,
`robots.txt` and `sitemap.xml` with HTTP 200.

## Not tested (no live access used)

- Real Firebase Auth sign-in, password reset emails, Firestore production rules.
- Real Cloudinary uploads/previews/replacements/deletions.
- Deployed Worker, D1 binding, production CORS.
- The current role-specific portal pages and ownership handover UI have not
  been browser-tested with authorized signed-in accounts.
- Real Supabase data export/migration and real school backups.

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

## Deployment preparation (requires explicit approval; not done)

1. After emulator validation, publish `firestore.rules` and
   `firestore.indexes.json` to the school's Firebase project. The last
   read-only production check found the public `site_settings/contact` read
   denied; confirm project/database alignment and retest after deployment.
   Notifications require the `notifications` composite index
   (`recipient_id` ASCENDING, `created_at` DESCENDING) that is declared in
   `firestore.indexes.json`; deploy indexes before using the notifications
   page.
2. The D1 binding and supplied database ID are configured in
   `cloudflare/wrangler.toml`. After confirming the target and receiving
   approval, apply the schema from the repository root with:
   `npx wrangler d1 execute naggalama-enquiries --remote --file=cloudflare\enquiry-rate.schema.sql --config=cloudflare\wrangler.toml`
   This command has **not** been run.
3. Set Worker secrets: `FIREBASE_SERVICE_ACCOUNT_EMAIL`,
    `FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY`, and `CLOUDINARY_API_SECRET`; verify
    the Cloudinary API key and other vars, and confirm the production origin in
    `ALLOWED_ORIGINS`. Never place private values in source or browser config.
4. Deploy the Worker only with approval; verify its exact URL and health route,
    then set that URL in `assets/js/firebase/config.js`. The URL is intentionally
    blank until a deployment is confirmed.
5. Verify Firebase Console auth settings (no public sign-up, authorized domains,
   reset email template).
6. Follow `docs/OWNER_HANDOVER.md` to create the first Owner only after
    authorized project and account review. No account has been created.
7. Serve/sync the static site (GitHub Pages) and test all pages, contact form,
   gallery/article dynamic content, and portal workflows.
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
