# Firebase Setup — St. Joseph's SSS Naggalama

Updated: 2027-01-02

The application uses **Firebase Authentication (email/password, invite only)**
and **Cloud Firestore**. The browser configuration lives in
`assets/js/firebase/config.js` (public identifiers only) and already contains
the school web app settings supplied for this build. `workerUrl` holds the
deployed Cloudflare Worker base URL. `.firebaserc` selects the same project as
the browser configuration for Firebase CLI commands.

## Production verification status

A read-only browser check on 2026-12-31 (Phase 4C-5) against the live GitHub
Pages site showed the Firebase client connected and read public articles with
no errors (`firebaseStatus: connected`, `errorCount: 0`).

An earlier read-only check on 2026-12-19 found that an anonymous read of
`site_settings/contact` returned `permission-denied`, although the checked-in
rules allow that document to be read publicly. The live read of public
articles now succeeds, but the `site_settings/contact` read, staff write paths,
the notifications index and whether the deployed rules and indexes match this
repository remain unverified. No production settings or data were changed.

With school approval, publish the reviewed local rules and indexes if the live
database does not match this repository:

```text
firebase deploy --only firestore:rules,firestore:indexes --project st-josephs-sss-naggalama
```

Then recheck that `site_settings/contact` is readable without authentication,
that the notifications index is deployed, and that staff profiles and
enquiries remain denied to anonymous users. See `docs/HANDOVER_READINESS.md`
for the remaining handover checks.

## Firebase Console checklist (manual; not changed by code)

1. **Authentication → Sign-in method:** enable Email/Password. Do not enable
   public self-sign-up flows; there is no sign-up UI in the portal.
2. **Authentication → Templates:** review the password-reset email template.
   Staff invitations use Firebase password-reset emails.
3. **Authentication → Settings → Authorized domains:** add
   `joshkb90.github.io` and any other school/preview domains, plus
   `localhost`/`127.0.0.1` for local testing.
4. **Firestore Database:** create the database if needed, publish
   `firestore.rules` and deploy `firestore.indexes.json`. Confirm the live
   database uses the same rules as this repository.
5. **Service account (server-side only):** create a school-owned service
   account with Cloud Datastore User + Firebase Authentication Admin roles and
   store its email/key as Cloudflare Worker secrets
   (`FIREBASE_SERVICE_ACCOUNT_EMAIL`, `FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY`).
   Never place it in browser files or Git.
6. **First Owner:** follow the one-time procedure in `docs/OWNER_HANDOVER.md`.
   Create the Auth user in the Firebase Console first, then run the protected
   local bootstrap CLI with that user's UID and a server-side service account.
   The CLI does not create Auth users and there is no public bootstrap route.
   Never run it against a project until the school confirms the target.

## Staff roles

| Role | Capabilities |
| --- | --- |
| `owner` | Full platform authority; manages admins/editors, sensitive data and settings; can transfer ownership |
| `admin` | Manages editors, content, approvals, gallery, announcements, enquiries and operational settings; cannot appoint or modify Owners |
| `editor` | Editorial and content-management workflows only; cannot manage staff, ownership, enquiries, audit logs or sensitive settings |

These are the only active platform roles. Legacy `super_admin`, `teacher` and
`viewer` profiles/claims fail closed and need explicit review/reassignment by
the Owner; they are never automatically promoted. Firestore rules, Worker
authorization and custom claims enforce access in addition to portal
navigation. Direct client role changes are denied.

## Collections

`articles`, `article_revisions`, `gallery`, `gallery_albums`, `teachers`,
`enquiries`, `announcements`, `site_settings`, `approval_comments`,
`notifications`, `audit_logs`. See `FIRESTORE_SCHEMA.md` and `firestore.rules`.

## Local Emulator

Set `useEmulators: true` in `assets/js/firebase/config.js` for browser testing
(Auth 9099, Firestore 8080). Rules tests are described in
`docs/TESTING_AND_DEPLOYMENT.md`; documentation and deployment steps are in
`docs/IMPLEMENTATION_GUIDE.md` and `docs/REMAINING_TASKS.md`.
