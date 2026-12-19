# Final Independent Audit — St. Joseph's SSS Naggalama

Audit date: 2026-12-18/19
Scope: local repository only. No commit, push, deployment or live-service change was done.

## 1. Verified implementation

These parts were read in the code and checked locally.

- **Firebase integration**
  - `assets/js/firebase/firebase-app.mjs` loads the Firebase 13.5.1 modular SDK, initialises the `naggalama` app and exposes Auth and Firestore services. Emulator connection is supported by config.
  - `assets/js/firebase/auth-service.mjs` provides sign-in, sign-out, session read and role checks. It reads the `role` claim and needs an active `teachers/{uid}` profile with a matching role.
  - `assets/js/firebase/firestore-service.mjs`, `cloudinary-service.mjs`, `backend-service.mjs` and `public-site.js` connect portal actions, Cloudinary uploads, Worker calls and public dynamic content.
  - Active public and admin pages no longer load Supabase. Supabase files remain only as migration reference.
- **Firestore rules** (`firestore.rules`)
  - Public read is limited to published articles, visible gallery items, public settings and similar public data.
  - Teacher and admin writes use role checks from the staff profile.
  - Emulator tests passed: **17 tests, 17 pass, 0 fail, 0 skipped**.
- **Cloudflare Worker** (`cloudflare/worker.mjs`)
  - Routes cover health, public enquiry, staff invite/update, audit log writes, signed Cloudinary uploads, authenticated media delivery and gallery cleanup.
  - Worker verifies Firebase ID tokens, checks the certificate and claims, checks the role against Firestore, checks allowed origins, and signs Cloudinary requests with the owner folder.
  - Enquiry rate limiting uses D1 when the `ENQUIRY_RATE_DB` binding exists, with a documented fallback when it is not bound.
  - Worker tests passed locally (mocked services): part of the 48 passing tests.
- **Portal** (`admin/`)
  - Login, password reset, dashboard, articles, gallery, enquiries, staff, approvals, settings and activity pages exist.
  - Role guards hide admin-only pages and the rules enforce permissions. The `notifications` page/read logic exists.
  - Unauthenticated access to `admin/index.html` redirects to `login.html` (checked in headless Chrome).
- **Public site**
  - Dynamic content loads from Firestore with static fallback. `public-site.js` only replaces static social links when a `socials` setting document exists.
- **Scripts**
  - Backup/restore helpers, `bootstrap-admin.mjs` and `supabase-to-firestore.mjs` exist and have tests.
  - Migration maps site settings to the fixed document IDs the public site and rules use: `contact`, `socials`, `footer`, `homepage`, `announcement`.

### Corrections made during this audit

1. `.env.example`: removed leftover `[TEMPLATE]` lines. File now has valid variable names and comments only.
2. `scripts/supabase-to-firestore.mjs`: site settings were written under `mig-contact` etc., which the public site and rules never read. Changed to fixed IDs and added a warning/skip for unsupported keys.
3. `tests/supabase-migration.test.mjs`: updated the expected setting ID from `mig-contact` to `contact`.
4. `scripts/bootstrap-admin.mjs`: now fails closed. If the profile write or reset email fails, it removes the teacher profile and Auth user and records `updated_at`.
5. `cloudflare/worker.mjs`:
   - Staff invite/update use the service access token, so a missing service account returns a clear 503.
   - Duplicate email returns 409.
   - `/media/cleanup` now paginates through all gallery records (no 300-record limit).
6. `assets/js/firebase/public-site.js`: social link override happens only when the `socials` setting exists, so an empty database does not hide static links.
7. `admin/assets/admin.js`: article save message changed from "Saved as draft." to "Article saved." because existing articles keep their current status.
8. `assets/js/firebase/auth-service.mjs`: `getSession()` now waits for `authStateReady()` before reading `currentUser`, so a reload of an admin page does not treat a saved staff session as signed out. Syntax check and the full test suite passed after this edit; the unauthenticated redirect was checked in the browser before this edit.

Note: an audit-only test change to `admin/assets/admin.js` import paths (`../assets` instead of `../../assets`) was wrong and was reverted. The `../../assets` path is correct for dynamic `import()` inside `/admin/assets/admin.js`, including subfolder hosting. Headless Chrome caught the regression.

## 2. Claims that could not be confirmed

- Live Firebase Authentication login, password reset emails and role claims.
- Live Firestore reads/writes and deployed security rules.
- Live Cloudinary uploads, signed delivery and asset deletion.
- Deployed Cloudflare Worker, its secrets, CORS behaviour and D1 rate limiting.
- Live enquiry delivery and any email notification path.
- Real browser interaction with signed-in admin workflows (article, gallery, enquiry, staff and approval screens).
- Real backup, restore and Supabase migration runs against the school's data.
- Firebase Console settings (Auth providers, authorized domains, quotas), and whether the committed public `appId` is complete in the Console. The `appId` format matches Firebase reference examples (41 characters, 22 hex characters after `web:`), but this does not prove it is the full Console value.
- Firebase Hosting content: `https://st-josephs-sss-naggalama.firebaseapp.com/__/firebase/init.json` returned HTTP 404 ("Site Not Found"), so a deployed site could not be verified.
- Worker URL is empty in `assets/js/firebase/config.js`, so no live backend call could be made.

## 3. Integration problems discovered

- **Notifications have no producer.** Portal code reads and marks notifications, but no portal action or Worker route creates a notification document.
- **Article media upload has no portal UI.** The Cloudinary service and Worker routes support article media, but the article editor does not use them.
- **Article revisions are stored but not shown.** No screen displays revision history.
- **Deleting an article leaves its revisions and comments.** No cleanup step was found.
- **Deleting an album leaves `album_id` on photos.** The UI says photos become unfiled; the stored field is not cleared.
- **Approval previews can show broken images.** Image preview placeholders for missing/blocked media were not confirmed.
- **Orphaned Cloudinary assets are possible.** If an upload succeeds and the Firestore write fails (or an image is replaced), the old or new asset can remain without a record.
- **Gallery publish consent is enforced only in UI/function code.** Rules do not enforce the consent flag for an admin publishing a photo.
- **Article publication fields are checked only in client/function code.** Rules do not strictly require `is_published` and `published_at` to agree.
- **Admin last-admin guard is not atomic.** Two concurrent requests could deactivate or demote different admins and leave zero active admins.
- **Teachers can edit submitted images/articles before approval.** The rules allow this, which may be intended, but it allows changes after submission.
- **Audit logging is best-effort and incomplete.** Some actions write no audit event, and a client-side log failure does not block the action.
- **Staff invite/update and cleanup now depend on `FIREBASE_SERVICE_ACCOUNT_EMAIL` and `FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY`.** Without them the routes return 503/clear errors (checked by local tests).

Fixed during audit: migration setting IDs, bootstrap rollback, Worker duplicate-email status, Worker cleanup pagination, social-link override on empty settings, draft toast text, and session restore wait.

## 4. Security concerns

- Rules do not enforce gallery publish consent; a person with admin/teacher write access can bypass the UI with a direct SDK call.
- Rules do not fully enforce article publication field consistency.
- Worker last-admin protection can be defeated by concurrent requests.
- A teacher can modify submitted content while it awaits approval (rule-allowed).
- Audit log writes are client-initiated and best-effort; some actions have no audit event.
- Signed-in staff sessions are restored from browser storage; shared computers need staff sign-out discipline.
- Cloudinary assets can become orphaned on partial failures; `/media/cleanup` relies on deletion-queue records, not a full asset scan.
- Error messages for some Worker token/service failures are partly generic. Missing service-account configuration now returns 503 instead of a misleading error.
- No secret values were found in tracked source types. The only real Cloudinary value found locally is in ignored `cloudflare/.dev.vars` (which has no Firebase service-account key filled). `.gitignore` covers `.dev.vars`. `.env.example` and `cloudflare/.dev.vars.example` contain placeholders only.
- `firebase.json`, `firestore.rules` and `firestore.indexes.json` exist; deployment was not done and rules must be deployed and emulator/Console checked by the school.

## 5. Test results

Commands run from the project root.

- **Full test suite** (`node --test`): **65 tests, 48 pass, 0 fail, 17 skipped, 0 cancelled**.
  - 17 skipped tests are the Firestore emulator tests (`tests/firestore-rules.emulator.test.mjs`), skipped because `FIRESTORE_EMULATOR_HOST` is not set in the normal run.
  - The other 48 tests cover Worker security/hardening/enquiry/upload/gallery ownership, backup/restore, Supabase migration and static rules checks, all with mocked services.
- **Emulator rules + workflow check** (run earlier against the Cloud Firestore emulator with the same `firestore.rules`): **21 tests, 21 pass, 0 fail, 0 skipped**.
  - 17 were the existing emulator rules tests.
  - 4 were temporary workflow tests in `tests/_audit-workflows.tmp.mjs` (deleted after the run).
  - Rules were not changed after this run.
- **Syntax checks** (`node --check`) passed for all modified JS/MJS files: `auth-service.mjs`, `public-site.js`, `admin.js`, `worker.mjs`, `bootstrap-admin.mjs`, `supabase-to-firestore.mjs`.
- **Local link/asset checker**: no missing local links or assets across public and admin HTML.
- **Secret scan** of tracked file types: no real secret found. Only placeholder `YOUR_CLOUDINARY_API_SECRET` in `cloudflare/.dev.vars.example` matched the pattern.

## 6. Browser-testing results

Headless Chrome (CDP) against a local static server under a `/sub/` subfolder path, mobile viewport 390x844. These tests used a fresh browser profile with no staff account.

- `index.html`: mobile menu opened and closed; `NaggalamaBackend` present, configured and ready; 6 social links visible; 0 broken images; no horizontal overflow; no JS exceptions, console errors, failed requests or HTTP errors.
- `news.html`: 29 cards, 6 filters, search box present; 0 broken images; no overflow; no errors.
- `gallery.html`: 20 items; lightbox opened and closed; album filter worked; 0 broken images; no overflow; no errors.
- `contact.html`: honeypot field present. Submitted with Worker URL empty: showed "The online enquiry service is not connected yet..." error, no false success, submit re-enabled; no overflow; no errors.
- `article.html?slug=audit-missing-article`: showed "Article not available" and "This article could not be found."; no overflow; no errors.
- `admin/login.html`: form and fields present; empty submit blocked by validation; password reset link present; no errors.
- `admin/activate.html`: invalid email shows "Enter the school email address for your staff account."; no errors.
- `admin/index.html` without sign-in: redirected to `admin/login.html`. A focused rerun showed the redirect about 3–4 seconds after load. A separate browser script waited only 6 seconds and missed it during a slow network load; this is not a code defect.
- **Not verified in the browser**: signed-in admin/teacher workflows, Firebase Auth/Firestore network behaviour with a real account, Cloudinary uploads, Worker contact submission with a live Worker, and desktop viewport layout.

The admin pages load without module errors under the subfolder path after the reverted import path.

## 7. Deployment blockers

The local code cannot be deployed as-is until these are resolved:

1. `assets/js/firebase/config.js` has `workerUrl: ""`. The contact form, uploads and portal backend calls stay offline until a deployed Worker URL is set.
2. Firebase Authentication (Email/Password) and authorized domains are not confirmed in the Firebase Console. Live login/password reset is untested.
3. Firestore security rules and indexes are not deployed. Rules must be deployed to `st-josephs-sss-naggalama`.
4. Cloudflare Worker secrets are missing (`FIREBASE_SERVICE_ACCOUNT_EMAIL`/`PRIVATE_KEY`, Cloudinary secret, real `ALLOWED_ORIGINS`, project/API key). `wrangler.toml` still has placeholder values.
5. D1 database is not created or bound; `ENQUIRY_RATE_DB` is commented out in `wrangler.toml` and `enquiry-rate.schema.sql` is not applied.
6. No first admin account has been created in the live project. Staff cannot sign in until an admin exists and invites staff.
7. Worker is not deployed, so enquiry delivery, staff invite/reset, Cloudinary signing and cleanup are untested against live services.
8. Firebase Hosting serves 404 for the project domain; the site is not published there.
9. Firestore rules do not enforce gallery publish consent or strict publication timestamps; decide whether to accept the client-side enforcement or strengthen the rules before launch.
10. Backups and restoration have not been rehearsed with school-owned service accounts.
11. Supabase data migration has not been run on real data; old Supabase references remain as migration material until the school approves removal.

## 8. Exact remaining configuration steps

1. **Firebase project** (`st-josephs-sss-naggalama`)
   - In Firebase Console: enable Authentication > Sign-in method > Email/Password.
   - Add the school hostname(s) and any preview hostnames to Authentication > Settings > Authorized domains. Add `localhost` only for local testing.
   - Confirm the web app's full config and copy any missing value into `assets/js/firebase/config.js` (the browser-safe fields only).
2. **Firestore rules and indexes**
   - Install Firebase CLI, sign in as the school account.
   - From the project root: `firebase deploy --only firestore:rules,firestore:indexes --project st-josephs-sss-naggalama` (requires school approval).
   - Confirm the rules in the Console match `firestore.rules`.
3. **First admin**
   - Create a short-lived school-owned service account with Identity Toolkit Admin and Cloud Datastore User roles.
   - Set `FIREBASE_PROJECT_ID`, `FIREBASE_API_KEY`, `BOOTSTRAP_SERVICE_ACCOUNT_EMAIL`, `BOOTSTRAP_SERVICE_ACCOUNT_PRIVATE_KEY`, `BOOTSTRAP_ADMIN_EMAIL` and `BOOTSTRAP_ADMIN_NAME` in your shell (see `.env.example` and `FIREBASE_SETUP.md`), then run `node scripts/bootstrap-admin.mjs`.
   - Remove the service-account key after bootstrap.
   - Sign in and invite staff from the Staff page. Each invited staff member must reset their password from the email.
4. **Cloudflare Worker**
   - In `cloudflare/wrangler.toml`, set real `FIREBASE_PROJECT_ID`, `FIREBASE_API_KEY`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` and `ALLOWED_ORIGINS` (school domain and local test origin).
   - Create a D1 database: `wrangler d1 create naggalama-enquiries`, apply `wrangler d1 execute naggalama-enquiries --file cloudflare/enquiry-rate.schema.sql`, then uncomment the `[[d1_databases]]` block and fill `database_id`.
   - Set Worker secrets with `wrangler secret put` for `CLOUDINARY_API_SECRET`, `FIREBASE_SERVICE_ACCOUNT_EMAIL` and `FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY` (the private key is the full service-account JSON key content; never commit it).
   - Deploy the Worker with the school's approval: `wrangler deploy` from `cloudflare/`.
   - Put the deployed Worker base URL into `assets/js/firebase/config.js` as `workerUrl`.
5. **Cloudinary**
   - Confirm the school Cloudinary cloud, API key and secret; check the upload presets/folders expected by the Worker and the authenticated delivery setup.
6. **Hosting**
   - Deploy the static site to the school's chosen host (or Firebase Hosting after setup). Do not leave the `/sub/` test prefix requirement in production unless the host uses a subfolder.
7. **Live smoke tests after configuration**
   - Public pages load, images display, news and gallery render from Firestore.
   - Contact form sends a real enquiry; check the Enquiries page and rate limiting.
   - Admin sign-in, password reset, staff invite/update, article publish, gallery upload/approve/publish, activity log, audit entries.
   - Backfill/verify settings documents (`contact`, `socials`, `footer`, `homepage`, `announcement`) if dynamic content is used.
8. **Backups and migration**
   - Run a backup with the backup service account and do a restore rehearsal into a test project or emulator.
   - Run `scripts/supabase-to-firestore.mjs` against a test project first, verify counts, then run on production with written approval. Keep Supabase read-only until the school approves removal.

## 9. Overall readiness assessment

Local code quality and local test coverage are good: 48/48 non-emulator tests pass, the 17 emulator rules tests pass, public pages and error states work in a real browser under a subfolder path, and the admin guard redirects unauthenticated users. The audit fixed several genuine local defects (migration setting IDs, bootstrap rollback, Worker cleanup pagination, duplicate-email status, settings override, save message, and session restore timing).

The system is **not ready for production deployment yet**. Every live dependency — Firebase Auth/Firestore rules, Cloudflare Worker secrets and deployment, D1 binding, Cloudinary, Worker URL, first admin, and hosting — is still unconfigured or unverified, and no signed-in workflow has been tested in a browser. After the steps in Section 8 and a signed-in smoke test pass, it can move to a controlled launch. Before launch, the school should also decide on the security gaps in Section 4 (especially gallery consent and publication fields in rules, the last-admin race, and orphaned Cloudinary assets).
