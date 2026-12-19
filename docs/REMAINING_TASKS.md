# Remaining Tasks — Manual and External Work

Updated: 2026-12-18. All local code work requested in the build directive is
complete. The items below need school-owned accounts, credentials or explicit
deployment approval.

## Required before deployment

1. **Firebase service account for the Worker**
   - Create/use a school-owned service account with Firestore Datastore User and
     Firebase Authentication Admin roles.
   - Set Worker secrets `FIREBASE_SERVICE_ACCOUNT_EMAIL` and
     `FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY` (never in browser files or Git).
   - Needed for enquiry writes, gallery replacement/deletion/cleanup and staff
     audit logs.
2. **Cloudflare D1 rate limiting**
   - `wrangler d1 create naggalama-enquiries`
   - `wrangler d1 execute naggalama-enquiries --file cloudflare/enquiry-rate.schema.sql`
   - Uncomment and fill `[[d1_databases]]` in `cloudflare/wrangler.toml`.
3. **Worker deployment**
   - Install Wrangler (not installed locally), set `ALLOWED_ORIGINS` to the
     school production origin, deploy, then put the Worker URL into
     `assets/js/firebase/config.js` → `workerUrl`.
4. **Firebase Console settings**
   - Authentication → Sign-in method: Email/Password enabled; disable public
     user self-registration in the application (no client sign-up code exists).
   - Authentication → Templates: review the password-reset email template used
     for staff invitations.
   - Authentication → Settings → Authorized domains: add the school domain and
     localhost for local testing.
   - Firestore: publish `firestore.rules` and indexes (`firestore.indexes.json`).
5. **First administrator**
   - Run `scripts/bootstrap-admin.mjs` locally with temporary bootstrap service
     account env vars, then remove that key. Or create the first admin manually.
6. **Cloudinary**
   - Confirm the account is owned by the school; the supplied cloud name/API
     key/secret are configured locally in ignored `cloudflare/.dev.vars` only.
7. **Site data**
   - Create initial site settings, announcements and publish gallery images
     through the portal.
   - Optional: migrate existing Supabase content with
     `scripts/supabase-to-firestore.mjs` (dry-run first; re-upload gallery
     images manually via Cloudinary).

## Verification still required with real services

- Sign in as admin and teacher; verify session persistence, role restrictions,
  invitation/reset email, and revocation.
- Upload, preview, replace, publish, delete and cleanup a test Cloudinary image.
- Submit a test enquiry; confirm it appears only in the admin portal and rate
  limiting survives Worker restarts (D1 bound).
- Run the Firestore Emulator suite again after any rules edit.
- Browser checks: public pages on desktop/mobile, dynamic news/gallery/article,
  contact form, portal pages, keyboard/focus, console errors.

## After live verification

- Remove obsolete Supabase client references and `supabase/` runtime code only
  after the school confirms Firebase parity and rollback is no longer needed.
- Take a real Firestore + Cloudinary backup and rehearse a restore with
  school-owned accounts.

## Blocked / not done (needs authorization)

- Any Git commit or push, GitHub Pages deployment, Worker deployment, live
  Firestore/Cloudinary changes, production data migration, account ownership
  transfer, billing changes, or creating paid resources.
