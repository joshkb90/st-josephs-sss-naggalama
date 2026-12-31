# Remaining Tasks — Manual and External Work

Updated: 2026-12-31. Local implementation has been hardened further, but
production integration still requires school-owned accounts, credentials and
deployment approval. This checklist must not be interpreted as proof that live
services are configured.

## Required before deployment

1. **Firebase service account for the Worker**
   - Create/use a school-owned service account with Firestore Datastore User and
     Firebase Authentication Admin roles.
   - Set Worker secrets `FIREBASE_SERVICE_ACCOUNT_EMAIL` and
     `FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY` (never in browser files or Git).
   - Needed for enquiry writes, gallery replacement/deletion/cleanup, staff
     management, ownership handover and audit logs.
2. **Cloudflare D1 rate limiting**
   - The database binding and supplied database ID are now in
     `cloudflare/wrangler.toml`; the schema is not yet applied remotely.
   - After confirming the target and getting approval, run from the repository
     root:
     `npx wrangler d1 execute naggalama-enquiries --remote --file=cloudflare\enquiry-rate.schema.sql --config=cloudflare\wrangler.toml`
   - Production mode fails closed when D1 is missing/unavailable. The local
     example explicitly selects development mode and uses an isolate-local
     fallback; it is not suitable for production.
3. **Worker deployment**
   - Set the Cloudinary API key and encrypted service-account secrets, apply
     the D1 schema, deploy the Worker, and put its exact URL into
     `assets/js/firebase/config.js` → `workerUrl`.
   - The checked-in project ID, public Firebase API key and GitHub Pages
     origin are populated in `wrangler.toml`; secret values and Worker
     deployment were not verified.
4. **Firebase Console settings**
   - Authentication → Sign-in method: Email/Password enabled; disable public
     user self-registration in the application (no client sign-up code exists).
   - Authentication → Templates: review the password-reset email template used
     for staff invitations.
   - Authentication → Settings → Authorized domains: add
     `joshkb90.github.io` and any other school/preview domains, plus localhost
     for local testing.
   - Firestore: publish `firestore.rules` and indexes (`firestore.indexes.json`).
     A 2026-12-19 read-only production check found `site_settings/contact`
     denied even though the checked-in rules allow that public document. Confirm
     the selected project/database, deploy the reviewed rules, and retest.
5. **First Owner**
   - Follow `docs/OWNER_HANDOVER.md`: create the Auth user in Firebase Console,
     then run the protected local bootstrap CLI for that exact UID with
     authorized server-side credentials. Bootstrap is one-time and cannot be
     repeated after its marker is committed. No account has been created here.
6. **Cloudinary**
   - Confirm the account is owned by the school. The supplied cloud name is
     configured in Wrangler; the API key remains a placeholder and the API
     secret must be set as a Cloudflare Worker secret.
7. **Site data**
   - Create initial site settings, announcements and publish gallery images
     through the portal.
   - Optional: migrate existing Supabase content with
     `scripts/supabase-to-firestore.mjs` (dry-run first; re-upload gallery
     images manually via Cloudinary).

## Verification still required with real services

- Sign in with each supported role (`owner`, `admin`, `editor`); verify the
  role boundaries, persistence,
  invitation/reset email, and revocation.
- Verify first-Owner bootstrap and ownership transfer/claim repair in an
  authorized test Firebase project. Do not test by bypassing authentication.
- Upload, preview, replace, publish, delete and cleanup a test Cloudinary image.
- Submit a test enquiry; confirm it appears only in the admin portal and rate
  limiting survives Worker restarts (D1 bound).
- The current rules passed all 24 Firestore Emulator tests using JDK 25 and
  the `demo-naggalama` project. Rerun the suite after future rules edits; this
  local result does not verify deployed production rules.
- Browser checks: public pages on desktop/mobile, dynamic news/gallery/article,
  contact form, portal pages, keyboard/focus, console errors.

## Account ownership and handover

See `docs/HANDOVER_READINESS.md` for the school-owner decisions: transferring
GitHub, Firebase, Cloudflare, Cloudinary and domain accounts to the school,
choosing the final domain, confirming social accounts and article authorship,
and submitting the sitemap to search engines after the final domain is agreed.

## After live verification

- Remove obsolete Supabase client references and `supabase/` runtime code only
  after the school confirms Firebase parity and rollback is no longer needed.
- Take a real Firestore + Cloudinary backup and rehearse a restore with
  school-owned accounts.

## Blocked / not done (needs authorization)

- GitHub Pages and Worker deployment, live
  Firestore/Cloudinary changes, production data migration, account ownership
  transfer, billing changes, or creating paid resources.
