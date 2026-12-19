# Testing and Deployment — St. Joseph's SSS Naggalama

Updated: 2026-12-18

## Test results in this build (local only)

| Suite | Command | Result |
| --- | --- | --- |
| Node test suite | `node --test` | 65 tests: 48 pass, 0 fail, 17 skipped (Emulator-only) |
| Firestore Emulator rules | `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node --test tests/firestore-rules.emulator.test.mjs` | 17 tests: 17 pass, 0 fail, 0 skipped |
| Syntax checks | `node --check` on Worker/admin/public/script files | Passed |

Coverage added: SEC-02 fail-closed enquiry writes, D1 rate limiting, input
validation/honeypot, combined admin enquiry rule, gallery owner-folder
replacement (admin and teacher), Worker-only deletion/cleanup, private preview
proxy (no `Location` header), staff update type/last-admin/rollback/invite
rollback/cleanup route, backup path containment + restore rehearsal, Supabase
mapping helpers.

## Not tested (no live access used)

- Real Firebase Auth sign-in, password reset emails, Firestore production rules.
- Real Cloudinary uploads/previews/replacements/deletions.
- Deployed Worker, D1 binding, production CORS.
- Browser rendering/responsiveness (no browser automation run).
- Real Supabase data export/migration and real school backups.

## Local testing with the Emulator

1. Start the Firestore Emulator (Java 25 required for firebase-tools 16).
2. Export `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080`.
3. Run the emulator test file above.
4. For browser portal testing: set `useEmulators: true` in
   `assets/js/firebase/config.js`, start Auth (port 9099) and Firestore (8080)
   emulators, seed an admin profile + custom claim, and run a local Worker.

## Deployment preparation (requires explicit approval; not done)

1. Publish `firestore.rules` and `firestore.indexes.json` to the school's
   Firebase project.
2. Set Worker secrets: `FIREBASE_SERVICE_ACCOUNT_EMAIL`,
   `FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY`, `CLOUDINARY_API_SECRET`; set vars in
   `wrangler.toml`; create/bind D1 and apply `enquiry-rate.schema.sql`; add the
   production origin to `ALLOWED_ORIGINS`.
3. Deploy the Worker; copy its URL into `assets/js/firebase/config.js`.
4. Verify Firebase Console auth settings (no public sign-up, authorized domains,
   reset email template).
5. Serve/sync the static site (GitHub Pages) and test all pages, contact form,
   gallery/article dynamic content, and portal workflows.
6. Take backups before any data operation; keep the Supabase rollback until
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
