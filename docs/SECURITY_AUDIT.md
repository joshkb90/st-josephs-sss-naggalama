# Security Audit — St. Joseph's SSS Naggalama

Updated: 2026-12-18

## Resolved in this build

1. **Public enquiry creation bypass (SEC-02)** — `firestore.rules` denies all client
   `create` on `enquiries`; the Worker writes with a Firebase service account and
   fails closed (HTTP 502) when the service account is not configured.
2. **Enquiry rate limiting** — D1 (`ENQUIRY_RATE_DB`) is the primary persistent
   limiter using a hashed IP + hourly window; isolate-local memory remains only
   as a local development fallback. **Manual step:** create the D1 database and
   bind `ENQUIRY_RATE_DB` in `cloudflare/wrangler.toml`.
3. **Combined enquiry updates** — admin updates may now set `status`,
   `assigned_to`, `internal_notes` and `updated_at` in one write; emulator test
   covers both allowed and invalid status.
4. **Gallery ownership and replacement (SEC-01/SEC-03)** — replacement assets
   must live in the record owner's Cloudinary folder. Admin replacement signs an
   upload into the teacher's folder (`replaceDocumentId`); tests cover rejection
   of an admin-folder replacement for a teacher's record.
5. **Direct gallery deletion bypass** — Firestore now denies all client deletes
   on `gallery`. Deletion and Cloudinary cleanup run only through the Worker
   using its service account, with status transitions `deletion_pending` /
   `deletion_failed` written only by the Worker. Admin `/media/cleanup` retries
   failed cleanups and clears `cleanup_public_id` for orphaned old assets.
6. **Private preview bearer URL (SEC-04)** — `/media/preview/<id>` authenticates,
   authorizes (owner or admin), checks owner folder, then proxies image bytes
   with `Cache-Control: private, no-store`; the signed Cloudinary URL never
   leaves the Worker. Errors are generic.
7. **Upload constraints (SEC-03/SEC-09)** — signed parameters include
   `overwrite=false`, unique `public_id`, `allowed_formats`, `max_file_size`
   (8 MiB), `type=authenticated`, `folder`, `eager` and `timestamp`. Browser
   upload verifies Cloudinary's returned `public_id`, folder, `type`, format and
   size before saving. Server replacement re-verifies the asset via the Admin API.
8. **Staff management (SEC-05)** — strict type validation (`isActive` must be
   boolean), last-active-admin protection, Auth rollback when the Firestore
   profile update fails, full invitation rollback (Auth account + profile
   deleted) when the invitation email fails, and service-side audit logs.
   Authenticated requests also re-check the staff profile's `is_active` and
   `role` against the token claim.
9. **Service-account token caching and scope** — access tokens are cached until
   shortly before expiry; scope reduced to `datastore`, `identitytoolkit` and
   `userinfo.email`.
10. **HTML sanitization (SEC-08)** — public article pages and admin previews use
    an allow-list sanitizer; other dynamic text is escaped.
11. **Backup path traversal (SEC-07)** — backup export/output and restore input
    paths must resolve inside `<project>/backups/`; protected source/public
    directories are rejected; Cloudinary restore validates manifest entries and
    checksums.
12. **Malformed mobile nav class** fixed in `contact.html`.

## Remaining limitations and manual controls

- **Firebase service account secrets are not present in the supplied credential
  file.** Until `FIREBASE_SERVICE_ACCOUNT_EMAIL` and
  `FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY` are set as Worker secrets, enquiry
  submission, gallery delete/replace/cleanup and staff invitation fail closed
  (503/502). This is intentional.
- **D1 is not bound yet** (no Cloudflare credentials/database ID supplied).
  Create the database, apply `cloudflare/enquiry-rate.schema.sql`, bind
  `ENQUIRY_RATE_DB`. Without D1, the documented isolate-local fallback applies.
- **Firebase Console manual settings:** disable Email/Password public sign-up,
  configure the password-reset email template and authorized domains, and add
  the school web origin to Worker `ALLOWED_ORIGINS`.
- **Allowed origins:** `ALLOWED_ORIGINS` in `cloudflare/.dev.vars` currently
  holds localhost only; production school origin must be added before deploy.
- **Live-service verification** of Firebase, Cloudinary, Cloudflare, email
  delivery and D1 is outstanding (no production changes were authorized).
- **Supabase code** remains in `supabase/` and `assets/js/supabase-client.js`
  for rollback; it is no longer loaded by public or admin pages. Remove only
  after live Firebase verification.
- **Backups** need a real capture/restore rehearsal with school-owned accounts
  before relying on them operationally.
