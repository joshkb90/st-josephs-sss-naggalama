# Final Independent Audit — St. Joseph's SSS Naggalama

Audit date: 2026-12-18/19
Scope: local repository only. No commit, push, deployment or live-service change was done.

> **Historical snapshot.** This report predates the final three-role and
> ownership-control implementation. Its five-role descriptions, bootstrap
> procedure and test counts are superseded by `docs/OWNER_HANDOVER.md`,
> `FIREBASE_SETUP.md`, `firestore.rules`, and `docs/TESTING_AND_DEPLOYMENT.md`.
> Read those current files for the implementation and validation status. For
> the current live deployment and acceptance status, see
> `docs/HANDOVER_READINESS.md`.

## Follow-up verification — 2026-12-19

Local follow-up changes distinguish Firebase SDK initialization from successful
Firestore reads, display a backend-availability notice, classify common
authentication configuration errors, expose article revision history, report
audit-write failures, and add Firestore publication/consent consistency checks.
The Firebase CLI project and Worker origin configuration were aligned with the
known browser project and GitHub Pages origin. The supplied Cloudinary cloud
name and D1 binding/database ID are now in Wrangler; the Cloudinary API key
remains a placeholder, the D1 schema has not been applied remotely, and
`workerUrl` remains empty.

The full Node suite at the time of this snapshot reported **81 tests: 58 passed, 0 failed, 23
skipped**. Subsequent validation with JDK 25 ran the current Firestore rules
against the Emulator: **24 passed, 0 failed, 0 skipped**. This confirms local
rules behavior only; production deployment and authorized live testing remain
outstanding.

## 1. Verified implementation

These parts were read in the code and checked locally.

- **Firebase integration**
  - `assets/js/firebase/firebase-app.mjs` loads the Firebase 13.5.1 modular SDK, initialises the `naggalama` app and exposes Auth and Firestore services. Emulator connection is supported by config.
  - `assets/js/firebase/auth-service.mjs` provides sign-in, sign-out, session read and role checks. It reads the `role` claim and needs an active matching staff profile; current Owner access also requires the singleton ownership record.
  - `assets/js/firebase/firestore-service.mjs`, `cloudinary-service.mjs`, `backend-service.mjs` and `public-site.js` connect portal actions, Cloudinary uploads, Worker calls and public dynamic content.
  - Active public and admin pages no longer load Supabase. Supabase files remain only as migration reference.
- **Firestore rules** (`firestore.rules`)
  - Public read is limited to published articles, visible gallery items, public settings and similar public data.
  - Teacher and admin writes use role checks from the staff profile.
  - Current source adds publication timestamp consistency, gallery consent
    evidence, and role-specific access checks. Subsequent Emulator validation
    exposed and fixed gallery asset-identity and cross-account edit gaps; the
    corrected rules passed all 24 Emulator tests.
- **Cloudflare Worker** (`cloudflare/worker.mjs`)
  - Routes cover health, public enquiry, staff invite/update, audit log writes, signed Cloudinary uploads, authenticated media delivery and gallery cleanup.
  - Worker verifies Firebase ID tokens, checks the certificate and claims, checks the role against Firestore, checks allowed origins, and signs Cloudinary requests with the owner folder.
  - Production enquiry rate limiting uses D1 and fails closed if the binding is
    unavailable. An isolate-local fallback is restricted to development mode.
  - Worker tests passed locally with mocked services as part of the 58 passing tests.
- **Portal** (`admin/`)
  - Login, password reset, dashboard, articles, gallery, enquiries, staff, approvals, settings and activity pages exist.
  - At the time of this historical snapshot, portal navigation/actions and
    backend rules used a five-role model. The current platform uses only
    `owner`, `admin`, and `editor`.
    The `notifications` page/read logic exists.
  - Article revision history is now visible in the article preview modal.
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
4. `scripts/bootstrap-admin.mjs`: subsequently replaced with a protected,
   one-time bootstrap for an Auth UID already created in Firebase Console.
5. `cloudflare/worker.mjs`:
   - Staff invite/update use the service access token, so a missing service account returns a clear 503.
   - Duplicate email returns 409.
   - `/media/cleanup` now paginates through all gallery records (no 300-record limit).
6. `assets/js/firebase/public-site.js`: social link override happens only when the `socials` setting exists, so an empty database does not hide static links.
7. `admin/assets/admin.js`: article save message changed from "Saved as draft." to "Article saved." because existing articles keep their current status.
8. `assets/js/firebase/auth-service.mjs`: `getSession()` now waits for `authStateReady()` before reading `currentUser`, so a reload of an admin page does not treat a saved staff session as signed out. Syntax check and the full test suite passed after this edit; the unauthenticated redirect was checked in the browser before this edit.
9. Follow-up: `.firebaserc` selects the matching Firebase project; Wrangler
   contains the known public Firebase project settings and Pages origin, the
   supplied D1 binding, and Cloudinary cloud name. Private secrets were not
   inspected or set; the D1 schema and Worker deployment remain unverified.
10. Follow-up: Firebase read failures and auth errors are observable; article
    revisions are displayed; Worker and client audit failures are surfaced;
    publication consistency, gallery consent and role boundaries are checked
    in source rules.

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
- Worker URL is empty in `assets/js/firebase/config.js`, so no live Worker request could be made from the site.

## 3. Integration problems discovered

- **Notifications have no producer.** Portal code reads and marks notifications, but no portal action or Worker route creates a notification document.
- **Article media upload has no portal UI.** The Cloudinary service and Worker routes support article media, but the article editor does not use them.
- **Deleting an article leaves its revisions and comments.** No cleanup step was found.
- **Deleting an album leaves `album_id` on photos.** The UI says photos become unfiled; the stored field is not cleared.
- **Approval previews can show broken images.** Image preview placeholders for missing/blocked media were not confirmed.
- **Orphaned Cloudinary assets are possible.** If an upload succeeds and the Firestore write fails (or an image is replaced), the old or new asset can remain without a record.
- **Production rules remain unverified.** The current local rules passed all
  24 Emulator tests, but no production rules were deployed or live-tested.
- **Last-Administrator guard is not atomic.** Concurrent normal staff updates
  could remove the final active Administrator; the singleton Owner invariant
  is protected separately by transfer transactions.
- **Editors can edit submitted images/articles before approval.** The rules
  allow this, which may be intended, but it allows changes after submission.
- **Audit logging is best-effort and incomplete.** Some actions write no audit event, and a client-side log failure does not block the action.
- **Staff invite/update and cleanup now depend on `FIREBASE_SERVICE_ACCOUNT_EMAIL` and `FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY`.** Without them the routes return 503/clear errors (checked by local tests).

Fixed during audit: migration setting IDs, bootstrap rollback, Worker duplicate-email status, Worker cleanup pagination, social-link override on empty settings, draft toast text, and session restore wait.

## 4. Security concerns

- Latest source rules check gallery publish consent, article publication
  fields, and role boundaries, and passed the local Emulator suite. They have
  not been deployed or verified against production.
- Worker last-admin protection can be defeated by concurrent requests.
- A teacher can modify submitted content while it awaits approval (rule-allowed).
- Audit log writes remain best-effort and some actions have no audit event. Failures are now reported to the user/console or returned as `auditLogged: false`.
- Signed-in staff sessions are restored from browser storage; shared computers need staff sign-out discipline.
- Cloudinary assets can become orphaned on partial failures; `/media/cleanup` relies on deletion-queue records, not a full asset scan.
- Error messages for some Worker token/service failures are partly generic. Missing service-account configuration now returns 503 instead of a misleading error.
- No secret values were found in tracked source types. The only real Cloudinary value found locally is in ignored `cloudflare/.dev.vars` (which has no Firebase service-account key filled). `.gitignore` covers `.dev.vars`. `.env.example` and `cloudflare/.dev.vars.example` contain placeholders only.
- `firebase.json`, `firestore.rules` and `firestore.indexes.json` exist; deployment was not done and rules must be deployed and emulator/Console checked by the school.

## 5. Test results

Commands run from the project root.

- **Full test suite at the time of this snapshot** (`npm.cmd test`): **81 tests, 58 pass, 0 fail, 23 skipped, 0 cancelled**. Current counts are in `docs/TESTING_AND_DEPLOYMENT.md`.
  - The 23 skipped tests require the Firestore Emulator; the default run does not start it.
  - Other tests cover Worker security/hardening/enquiry/upload/gallery ownership, backup/restore, Supabase migration and static rules checks, with mocked services where applicable.
- **Emulator rules check**: earlier results apply only to prior rules versions.
  The current suite has 23 Emulator-only cases, including new role checks; the
  latest rules remain unverified in an Emulator.
- **Targeted checks**: configuration, static rules, Worker hardening/security,
  and migration tests passed (34/34); `node --check` passed for all modified
  JavaScript/MJS files.
- **Local link/asset checker**: no missing local links or assets across public and admin HTML.
- **Secret scan** of tracked file types: no real secret found. Only placeholder `YOUR_CLOUDINARY_API_SECRET` in `cloudflare/.dev.vars.example` matched the pattern.

## 6. Browser-testing results

Earlier Headless Chrome (CDP) checks used a local static server under a `/sub/` subfolder path, mobile viewport 390x844, and a fresh browser profile with no staff account. Those checks predate the follow-up UI changes.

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

1. `assets/js/firebase/config.js` has `workerUrl: ""`. The contact form, uploads and portal backend calls stay offline until a deployed Worker URL is set. This does not establish whether a Worker exists independently.
2. Firebase Authentication (Email/Password) and authorized domains are not confirmed in the Firebase Console. Live login/password reset is untested.
3. Firestore security rules and indexes are not deployed. Rules must be deployed to `st-josephs-sss-naggalama`.
4. Cloudflare Worker secrets and Cloudinary API key are not verified; the
   Cloudinary API key remains a placeholder. The Firebase project/public API
   key and Pages origin are populated, but their production use is unverified.
5. D1 binding and ID are configured in `wrangler.toml`, but the schema is not
   applied remotely and live D1 connectivity is unverified.
6. No first Owner account has been created in the live project.
   Staff cannot sign in until one exists and invites staff.
7. Worker deployment is not verified, so enquiry delivery, staff invite/reset, Cloudinary signing and cleanup are untested against live services.
8. Firebase Hosting serves 404 for the project domain; the site is not published there.
9. The new Firestore publication/consent and role checks need Emulator
   validation and then deployment; the deployed rules were not checked or
   changed.
10. Backups and restoration have not been rehearsed with school-owned service accounts.
11. Supabase data migration has not been run on real data; old Supabase references remain as migration material until the school approves removal.

## 8. Exact remaining configuration steps

1. **Firebase project** (`st-josephs-sss-naggalama`)
   - In Firebase Console: enable Authentication > Sign-in method > Email/Password.
   - Add `joshkb90.github.io` and any preview hostnames to Authentication > Settings > Authorized domains. Add `localhost` only for local testing.
   - Confirm the web app's full config and copy any missing value into `assets/js/firebase/config.js` (the browser-safe fields only).
2. **Firestore rules and indexes**
   - Install Firebase CLI, sign in as the school account.
   - Run the Emulator suite with Java 25+ and resolve any failures before deployment.
   - From the project root: `firebase deploy --only firestore:rules,firestore:indexes --project st-josephs-sss-naggalama` (requires school approval).
   - Confirm the rules in the Console match `firestore.rules`.
3. **First Owner**
   - Follow the current Firebase Console and local CLI steps in
     `docs/OWNER_HANDOVER.md`; create the Auth account first and bootstrap only
     its UID with approved server-side credentials.
   - Remove temporary local credential material, then verify signed-in access.
     No account has been created by this repository work.
4. **Cloudflare Worker**
   - Confirm `FIREBASE_PROJECT_ID`, `FIREBASE_API_KEY` and `ALLOWED_ORIGINS` in `cloudflare/wrangler.toml`; the supplied `CLOUDINARY_CLOUD_NAME` is configured, while `CLOUDINARY_API_KEY` remains a placeholder.
   - After confirming the D1 target and receiving approval, run from the repository root:
     `npx wrangler d1 execute naggalama-enquiries --remote --file=cloudflare\enquiry-rate.schema.sql --config=cloudflare\wrangler.toml`.
     This command has not been run.
   - Set Worker secrets with `wrangler secret put` for `CLOUDINARY_API_SECRET`, `FIREBASE_SERVICE_ACCOUNT_EMAIL` and `FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY` (the private key is the full service-account JSON key content; never commit it).
   - Deploy the Worker with the school's approval: `wrangler deploy` from `cloudflare/`.
   - Put the exact deployed Worker base URL into `assets/js/firebase/config.js` as `workerUrl`; do not infer or guess the URL.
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

At this historical snapshot, local tests passed (**58 passed, 23 emulator-only
skipped**). The current test count and missing-Java Emulator status are
recorded in `docs/TESTING_AND_DEPLOYMENT.md`. Earlier browser checks verified
pre-handover pages only; the current signed-in role and ownership UI has not
been browser-tested.

The system is **not ready for production deployment yet**. Live Firebase
Auth/rules, Cloudflare Worker deployment and secrets, D1 schema/connectivity,
Cloudinary API credentials, Worker URL, first Owner, and signed-in workflows
remain unverified. After Emulator validation, reviewed
rules deployment, external configuration, and an authorized signed-in smoke
test, it can move to a controlled launch. The last-admin race and orphaned
Cloudinary assets also need deliberate mitigation.

## Remediation follow-up — article and gallery approval

The later local remediation supersedes the earlier open article/gallery
approval finding in this historical audit. Firestore rules now require an
authorized Admin/Owner approval transition before publication, preserve article
authorship and protected timestamps, and prevent Editors from approving or
publishing. Gallery Cloudinary identity rules remain enforced, and consent
attestation is required at publication but is not treated as independent
verification.

Validation on the local demo Emulator: **29/29 rules tests passed**. The full
Node suite reported **104 tests: 75 passed, 0 failed, 29 Emulator-only
skipped**. Syntax checks passed for the five changed JS/MJS files, and
`git diff --check` passed. The Emulator was stopped after testing. No
production Firebase, Cloudflare, Cloudinary, or D1 service was contacted, and
no deployment was performed. These results do not verify production rules or
authorized signed-in workflows.

## Remediation follow-up — coordinated security hardening

This section supersedes the older findings above where current local
implementation has changed:

- Authoritative `audit_logs` writes are denied to all clients. Worker events
  validate action/entity/role/actor and bounded details, use server timestamps,
  and are recorded only after the operation succeeds. The bootstrap CLI is the
  other trusted writer. Audit coverage is still incomplete and best-effort;
  operators are shown when an event could not be recorded.
- Notification creation is denied to clients and no producer exists. The
  portal can read the signed-in recipient's notices and mark them read only.
  Any future producer must run in a trusted Worker operation and validate
  active recipients, bounded plain text and internal-only destinations.
- Article authorship is derived from the active profile at creation and
  protected thereafter. Firestore rules require server timestamps for content
  updates and enforce the approval state machine across articles, gallery
  items, albums and announcements. Admin publication requires prior approval;
  Owner direct publication is intentional full-authority behavior. Editors
  cannot edit submitted content or publish.
- Gallery creation now goes through Worker verification of Cloudinary resource
  type, format, size, owner folder, asset ID and upload recency. A private
  asset registry prevents reuse and backs compare-and-set replacement/deletion
  and orphan cleanup. Cleanup refuses referenced assets and retries retired
  assets after partial failures. Consent remains an attestation, not external
  verification.
- Dashboard enquiry, staff and audit queries are Admin/Owner-only. Failed
  Admin-only summary fetches show an unavailable state; the notification UI
  states that no trusted producer is configured.
- The final-active-Administrator check reads active Admins and conditionally
  updates staff profiles in one Firestore transaction. Concurrent attempts
  conflict rather than both succeeding. Auth changes are conditional and
  rollback is attempted if the profile/Auth operation cannot be reconciled.
- Legacy `deletion_failed` records without a trustworthy asset-registry entry
  remain queued and are not automatically deleted; a school-authorized
  operator must verify their ownership and references before manual recovery.

Final local validation: `npm.cmd test` reported **118 tests: 83 passed, 0
failed, 35 Emulator-only skipped**. `npm.cmd run test:emulator` reported **35
passed, 0 failed, 0 skipped** on the demo project with Java 25. JavaScript
syntax checks passed for the changed Worker, Firebase service, portal and test
files; `git diff --check` passed. The emulator was stopped by
`firebase emulators:exec`. The implementation has not been deployed. No
production service, remote database or account was accessed or changed.
