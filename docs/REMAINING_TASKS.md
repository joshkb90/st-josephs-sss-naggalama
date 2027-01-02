# Remaining Tasks — Manual and External Work

Updated: 2027-01-02.

The public website is live and passed Phase 4C-5 acceptance testing (see
`docs/HANDOVER_READINESS.md`). The checklist below lists the work that still
needs school-owned accounts, credentials, approval or authorised access. It is
not proof that those items are complete.

## Live and confirmed (2026-12-31, Phase 4C-5)

- GitHub Pages serves the 9 public pages, static articles, `robots.txt` and
  `sitemap.xml` at `https://joshkb90.github.io/st-josephs-sss-naggalama/`.
- The Cloudflare Worker is deployed at
  `https://naggalama-api.joshuakawanguzi22.workers.dev`, and
  `assets/js/firebase/config.js` → `workerUrl` is set to that URL.
- The Worker CORS preflight for the GitHub Pages origin returns 204, and
  protected routes return 401 without a staff token.
- The live Firebase client read public articles with 0 errors.
- Public pages, news and gallery filters, the lightbox, contact validation and
  the staff portal link passed browser tests at mobile and desktop widths.
- The enquiry form path was tested with a mocked backend only. No real enquiry
  was sent.

## Required before full handover

1. **Firebase service account for the Worker**
   - Create/use a school-owned service account with Firestore Datastore User
     and Firebase Authentication Admin roles.
   - Set Worker secrets `FIREBASE_SERVICE_ACCOUNT_EMAIL` and
     `FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY` (never in browser files or Git).
     Whether these secrets are set in the deployed Worker is not verified.
   - Needed for enquiry writes, gallery replacement/deletion/cleanup, staff
     management, ownership handover and audit logs.
2. **Cloudflare D1 rate limiting**
   - The database binding and database ID are in `cloudflare/wrangler.toml`.
     Whether the schema is applied remotely is not verified.
   - After confirming the target and getting approval, run from the repository
     root:
     `npx wrangler d1 execute naggalama-enquiries --remote --file=cloudflare\enquiry-rate.schema.sql --config=cloudflare\wrangler.toml`
   - Production mode fails closed when D1 is missing/unavailable. The local
     example explicitly selects development mode and uses an isolate-local
     fallback; it is not suitable for production.
3. **Worker secrets and verification**
   - The Worker is deployed. Confirm the Cloudinary API key in
     `wrangler.toml` and set the encrypted `CLOUDINARY_API_SECRET` and
     service-account secrets, apply the D1 schema, then test `GET /health`, a
     real enquiry write and rate limiting.
   - The Worker URL is already set in `assets/js/firebase/config.js` →
     `workerUrl`.
4. **Firebase Console settings**
   - Authentication → Sign-in method: Email/Password enabled; disable public
     user self-registration in the application (no client sign-up code exists).
   - Authentication → Templates: review the password-reset email template used
     for staff invitations.
   - Authentication → Settings → Authorized domains: add
     `joshkb90.github.io` and any other school/preview domains, plus localhost
     for local testing.
   - Firestore: confirm the deployed `firestore.rules` and indexes
     (`firestore.indexes.json`) match this repository. A 2026-12-19 read-only
     production check found `site_settings/contact` denied even though the
     checked-in rules allow that public document. The 2026-12-31 live check
     read public articles successfully, but `site_settings/contact`, staff
     writes and the notifications index remain unverified. No rules or indexes
     were changed.
5. **First Owner**
   - Follow `docs/OWNER_HANDOVER.md`: create the Auth user in Firebase Console,
     then run the protected local bootstrap CLI for that exact UID with
     authorized server-side credentials. Bootstrap is one-time and cannot be
     repeated after its marker is committed. No account has been created here.
6. **Cloudinary**
   - Confirm the account is owned by the school. The cloud name and API key are
     configured in Wrangler; the API secret must be set as a Cloudflare Worker
     secret. Upload, preview, replace and delete have not been tested live, and
     no live page uses Cloudinary image URLs yet.
7. **Site data**
   - Create initial site settings, announcements and publish gallery images
     through the portal.
   - Optional: migrate existing Supabase content with
     `scripts/supabase-to-firestore.mjs` (dry-run first; re-upload gallery
     images manually via Cloudinary).

## Verification still required with real services

- Sign in with each supported role (`owner`, `admin`, `editor`); verify the
  role boundaries, persistence, invitation/reset email, and revocation.
- Verify first-Owner bootstrap and ownership transfer/claim repair in an
  authorized test Firebase project. Do not test by bypassing authentication.
- Upload, preview, replace, publish, delete and cleanup a test Cloudinary image.
- Submit a test enquiry; confirm it appears only in the admin portal and rate
  limiting survives Worker restarts (D1 bound).
- Confirm the Firestore production rules and indexes match this repository and
  that the notifications index is deployed.
- The current rules passed all 24 Firestore Emulator tests using JDK 25 and
  the `demo-naggalama` project. Rerun the suite after future rules edits; this
  local result does not verify deployed production rules.
- Take a real Firestore and Cloudinary backup and rehearse a restore with
  school-owned accounts.

## Account ownership and handover

See `docs/HANDOVER_READINESS.md` sections 6–8 for the school-owner decisions
and the step-by-step handover procedures for GitHub, Firebase, Cloudflare,
Cloudinary, custom domain/DNS, backups and final backend acceptance. This
includes transferring accounts to the school, choosing the final domain,
confirming social accounts and article authorship, and submitting the sitemap
to search engines after the final domain is agreed.

## After live verification

- Remove obsolete Supabase client references and `supabase/` runtime code only
  after the school confirms Firebase parity and rollback is no longer needed.

## Blocked / not done (needs authorization)

- Real enquiry writes, Worker secret changes, D1 schema changes, Firestore
  rules/indexes deployment, Cloudinary uploads/deletes, live Firestore/
  Cloudinary data changes, production data migration, staff account creation,
  account ownership transfer, billing changes, or creating paid resources.
