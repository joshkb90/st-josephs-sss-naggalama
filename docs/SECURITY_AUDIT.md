# Security Audit — St. Joseph's SSS Naggalama

Updated: 2027-01-02

> **Status note.** Current live deployment and acceptance status is recorded in
> `docs/HANDOVER_READINESS.md`. Phase 4C-5 live checks covered the public site
> and the deployed Worker's CORS and auth gating only. The controls below are
> not yet verified with signed-in production accounts.

## Three-role ownership controls (local implementation)

The current local implementation supersedes earlier five-role descriptions in
this historical audit. Only `owner`, `admin`, and `editor` are active. Legacy
claims/profiles (`super_admin`, `teacher`, `viewer`) fail closed until explicit
reassignment.

- Firestore rules validate the profile and matching claim, require the
  singleton ownership UID for Owner access, deny client role-profile writes,
  restrict enquiries/audit logs to Owner/Administrator, and deny client writes
  to ownership state.
- The Worker permits staff management only to Owner/Administrator. Admins may
  manage Editors only; only the Owner can appoint Administrators. No staff
  endpoint can assign or modify an Owner.
- Initial bootstrap is a local CLI that accepts an existing Auth UID, checks
  for existing ownership in a transaction, and writes a permanent marker and
  audit event. It is not exposed as a browser/Worker route.
- Ownership handover requires recent reauthentication, exact confirmations,
  an active Admin recipient, singleton-owner checks and conditional Firestore
  transaction writes. Claim synchronization after the transaction is
  recoverable and stale claims fail closed.
- These are source-level controls only. They are not deployed or live-verified.
  Run Node tests and the Firestore Emulator suite; then obtain authorized
  signed-in service verification before any production-readiness claim.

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
5. **Direct gallery write/deletion bypass** — Firestore denies client gallery
   creation and deletion. The Worker verifies uploaded Cloudinary resource
   type, format, size, owner folder, asset ID and recency before registering
   records. An inaccessible-to-clients asset registry prevents reuse and tracks
   active, deleting, shared and retired assets. Replacement/deletion use
   Firestore transactions and update-time preconditions; cleanup checks that an
   asset is not referenced before deleting it and retries retired orphan assets.
6. **Private preview bearer URL (SEC-04)** — `/media/preview/<id>` authenticates,
   authorizes (owner or admin), checks owner folder, then proxies image bytes
   with `Cache-Control: private, no-store`; the signed Cloudinary URL never
   leaves the Worker. Errors are generic.
7. **Upload constraints (SEC-03/SEC-09)** — signed parameters include
   `overwrite=false`, unique `public_id`, `allowed_formats`, `type=authenticated`,
   `folder`, `eager` and `timestamp`, which are the Cloudinary Upload API
   parameters used by this flow. `max_file_size` is not an Upload API parameter
   and is not sent, because doing so invalidates the upload signature. Browser
   upload rejects files over 8 MiB before upload and verifies Cloudinary's
   returned `public_id`, folder, `type`, format and size before saving. Server
   replacement re-verifies the asset via the Admin API. The browser sends the
   signed parameter set unchanged and adds only `file`, `api_key` and
   `signature`.
13. **Bounded notification reads** — `listOwnNotifications()` filters by the
    signed-in `recipient_id`, orders by `created_at` descending and applies a
    Firestore `limit` (capped at 200) at query level. This uses the existing
    composite index in `firestore.indexes.json` (`notifications`:
    `recipient_id` ASCENDING, `created_at` DESCENDING). That index must be
    deployed before notifications are used. This is a source/deployment
    requirement and is not live-verified.
8. **Staff management (SEC-05)** — strict type validation, role-specific
   invite/update restrictions, legacy-role reassignment only by an authorized
   manager, transaction-backed final-active-Administrator protection,
   conditional Auth rollback when the Firestore profile update fails,
   invitation rollback when reset email fails, and server-side audit records.
   Concurrent demotions/deactivations are serialized by Firestore transaction
   conflict detection. The Worker checks the active profile and matching claim;
   Owner requests must match the singleton owner UID.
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
  submission, gallery registration/delete/replace/cleanup and staff
  invitation fail closed (503/502). This is intentional.
- **D1 production status is unverified.** Confirm the binding and apply
  `cloudflare/enquiry-rate.schema.sql` only with school approval. Production
  mode fails closed when D1 is missing/unavailable.
- **Firebase Console manual settings:** disable Email/Password public sign-up,
  configure the password-reset email template and authorized domains, and add
  the school web origin to Worker `ALLOWED_ORIGINS`.
- **Allowed origins:** `ALLOWED_ORIGINS` in `cloudflare/.dev.vars` currently
  holds localhost only; production school origin must be added before deploy.
- **Live-service verification** of Firebase, Cloudinary, Cloudflare, email
  delivery and D1 is outstanding (no production changes were authorized).
- Older `deletion_failed` gallery records created before the private asset
  registry existed are not automatically deleted if no matching registry
  entry can be proven. The cleanup endpoint fails closed and reports them as
  remaining; an authorized operator must reconcile legacy records and asset
  references before any manual cleanup.
- **Supabase code** remains in `supabase/` and `assets/js/supabase-client.js`
  for rollback; it is no longer loaded by public or admin pages. Remove only
  after live Firebase verification.
- **Backups** need a real capture/restore rehearsal with school-owned accounts
  before relying on them operationally.

## Article and gallery approval enforcement

The local rules now make approval a server-enforced state transition for
articles, gallery items, albums and announcements:

- Article Editors may edit eligible non-approved content and submit it, but
  cannot approve, publish, unpublish, or change authorship. `author_id`,
  profile-derived `author_name`, and `created_at` remain unchanged on client
  updates; creation/update timestamps must be Firestore request-time values.
  Admins must approve before publishing. Owners retain direct publishing
  authority. Publication fields must match the transition. Editor content
  edits to submitted, approved or published articles are denied.
- Gallery Editors may edit their own eligible records, submit, and archive or
  restore them. Only the Worker can create records after verifying the
  Cloudinary asset. Admins must approve before publishing; Owners may publish
  directly. Publishing requires the publisher's consent attestation and
  consistent publication fields. Consent is not independent verification.
- Management ownership is stored in optional `managed_by` for articles, gallery
  records and gallery albums. Only the Owner may assign or change it. Non-Owner
  writes must preserve the existing value or keep it missing. `managed_by`
  does not replace creator attribution (`author_id`, `uploaded_by`,
  `created_by`) and does not loosen publication or workflow transitions.
- Album and announcement Editors can create/edit eligible drafts and submit
  them. Admins review, approve and publish; Owners have full authority. Direct
  Editor/Admin publication without the required transition is denied by rules.
- Audit-log writes are trusted-server-only and immutable to clients. Worker
  operations allowlist action/entity/role combinations, derive actor UID/role
  from the verified token and stamp events server-side; the one-time bootstrap
  CLI records its own event. Audit coverage remains
  best-effort and does not yet include every editorial action; failure is
  surfaced as `auditLogged: false`.
- Notification creation is denied to all clients. No trusted notification
  producer currently exists. A future producer must be a Worker operation
  that validates an active recipient and bounded plain-text content, and allows
  only safe internal destinations; external links are not supported.
- The dashboard gates staff, enquiry and audit queries to Admin/Owner and
  shows explicit unavailable/no-producer states instead of presenting failed
  data fetches as empty results.

These are local source changes only. See `docs/TESTING_AND_DEPLOYMENT.md` for
the current Emulator and Node results. No production rules were deployed or
live workflows tested.
