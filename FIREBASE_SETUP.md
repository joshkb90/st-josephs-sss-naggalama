# Firebase Setup — St. Joseph's SSS Naggalama

Updated: 2026-12-18

The application uses **Firebase Authentication (email/password, invite only)**
and **Cloud Firestore**. The browser configuration lives in
`assets/js/firebase/config.js` (public identifiers only) and already contains
the school web app settings supplied for this build. `workerUrl` must be filled
in after the Cloudflare Worker is deployed.

## Firebase Console checklist (manual; not changed by code)

1. **Authentication → Sign-in method:** enable Email/Password. Do not enable
   public self-sign-up flows; there is no sign-up UI in the portal.
2. **Authentication → Templates:** review the password-reset email template.
   Staff invitations use Firebase password-reset emails.
3. **Authentication → Settings → Authorized domains:** add the school domain
   and `localhost`/`127.0.0.1` for local testing.
4. **Firestore Database:** create the database, publish `firestore.rules` and
   deploy `firestore.indexes.json`.
5. **Service account (server-side only):** create a school-owned service
   account with Cloud Datastore User + Firebase Authentication Admin roles and
   store its email/key as Cloudflare Worker secrets
   (`FIREBASE_SERVICE_ACCOUNT_EMAIL`, `FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY`).
   Never place it in browser files or Git.
6. **First administrator:** run `scripts/bootstrap-admin.mjs` locally with
   temporary bootstrap env vars, or create the admin manually, then remove the
   temporary key.

## Collections

`articles`, `article_revisions`, `gallery`, `gallery_albums`, `teachers`,
`enquiries`, `announcements`, `site_settings`, `approval_comments`,
`notifications`, `audit_logs`. See `FIRESTORE_SCHEMA.md` and `firestore.rules`.

## Local Emulator

Set `useEmulators: true` in `assets/js/firebase/config.js` for browser testing
(Auth 9099, Firestore 8080). Rules tests are described in
`docs/TESTING_AND_DEPLOYMENT.md`; documentation and deployment steps are in
`docs/IMPLEMENTATION_GUIDE.md` and `docs/REMAINING_TASKS.md`.
