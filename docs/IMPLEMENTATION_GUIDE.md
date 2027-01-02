# Implementation Guide — St. Joseph's SSS Naggalama

Updated: 2027-01-02

## Architecture

- **Public site**: static HTML/CSS/JS in the project root and `articles/`.
  `assets/js/firebase/public-site.js` loads the Firebase web SDK from the
  official CDN, reads published Firestore content (articles, gallery, albums,
  announcements, site settings) and falls back to the static HTML if the service
  is unavailable. Gallery images are delivered by the Worker `/media/public/<id>`
  route. Contact form posts to Worker `POST /enquiries` (honeypot included).
  `NaggalamaBackend.firebaseStatus` distinguishes SDK initialization from
  successful Firestore reads, records read errors and preserves the static
  fallback with an availability notice.
- **Staff portal**: `/admin/*.html` with `admin/assets/admin.js` and
  `admin/assets/gallery.js`. Uses Firebase Authentication (email/password,
  session persistence) and Firestore. Administrators additionally use Worker
  routes for staff invites/updates and media cleanup.
- **Backend implementation**: `cloudflare/worker.mjs` for Cloudflare Workers. Verifies Firebase
  ID tokens (RS256 certificates), checks the active Firestore staff profile
  against the token claim and singleton Owner record, enforces the CORS allow-list,
  signs Cloudinary authenticated uploads, verifies/registers gallery assets,
  proxies private previews, performs replacement/deletion with Cloudinary Admin
  API + service-account Firestore writes, and writes allowlisted audit events.
  A private asset registry and transaction preconditions protect replacement/
  deletion races and queue orphan cleanup. Ownership handover uses Firestore
  transactions plus Auth custom-claim synchronization and a repairable post-commit
  step. Enquiry rate limiting uses D1 (`ENQUIRY_RATE_DB`).
- **Images**: Cloudinary authenticated assets in folders
  `school/gallery/<ownerUid>/` (gallery) and `school/article/<ownerUid>/`.
  Public delivery and previews are signed server-side by the Worker.
- **Database**: Cloud Firestore with rules in `firestore.rules` and indexes in
  `firestore.indexes.json`.

## Configuration

### Browser (public)
`assets/js/firebase/config.js` — Firebase web API key, auth domain, project ID,
storage bucket, messaging sender ID, app ID (all public identifiers) and
`workerUrl`. Copy from `assets/js/firebase/config.example.js` for a new
environment. Never place service-account keys or Cloudinary secrets here.

### Worker
- Local: `cloudflare/.dev.vars` (ignored by Git; copy `.dev.vars.example`).
- Production: `cloudflare/wrangler.toml` vars + Cloudflare encrypted secrets.
- Required server values: `FIREBASE_PROJECT_ID`, `FIREBASE_API_KEY`,
  `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`,
  `FIREBASE_SERVICE_ACCOUNT_EMAIL`, `FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY`,
  `ALLOWED_ORIGINS`.
- D1: `naggalama-enquiries` and `ENQUIRY_RATE_DB` are set in `wrangler.toml`.
  Whether the schema in `cloudflare/enquiry-rate.schema.sql` is applied remotely
  is not verified. Production rate limiting fails closed if D1 is
  missing/unavailable; local development can explicitly use the in-memory
  limiter.

### Backups / scripts
Use short-lived service accounts exported in the shell only:
`FIREBASE_BACKUP_SERVICE_ACCOUNT_*` (read-only),
`FIREBASE_RESTORE_SERVICE_ACCOUNT_*` (write), and the secure local
`FIREBASE_SERVICE_ACCOUNT_*` variables for `bootstrap-admin.mjs`. See
`BACKUP_RECOVERY.md` and `docs/OWNER_HANDOVER.md`.

## Authentication and role mapping

| Role | Capabilities |
| --- | --- |
| `owner` | Full authority; appoints admins/editors, manages platform content/settings/enquiries/staff, transfers ownership |
| `admin` | Manages editors, content, approvals, gallery, announcements, enquiries and operational settings; cannot appoint or modify Owners |
| `editor` | Editorial and content-management workflows only; no staff/ownership, enquiries, audit-log or sensitive settings access |

These are the only active platform roles. Roles are stored in the `teachers`
profile (`role`, `is_active`) and mirrored in the Firebase custom claim `role`.
Rules require the claim/profile match; Owner additionally must match
`platform_state/ownership.owner_uid`. Stale claims fail closed. Legacy
`super_admin`, `teacher` and `viewer` records have no active access and need
explicit review; migration never silently grants them another role.

Direct Firestore client writes to `audit_logs` are denied. Notifications are
readable only by their recipient and can only be updated with a server-timestamp
read receipt; clients cannot create or change notification content.

## Portal features

- **Dashboard**: counts are limited to data readable by the signed-in role;
  staff counts are owner/admin-only.
- **Articles**: Editors create/edit eligible drafts and submit for review;
  Admins review, approve, publish and unpublish. Owners retain full authority,
  including direct publication. Authorship is derived from the active staff
  profile and protected metadata/timestamps are enforced by rules.
- **Gallery**: signed Cloudinary upload (up to 20 at a time), metadata editing,
  albums, ordering, authenticated private preview (blob), verified Worker-side
  asset registration, Editor draft editing/submission, Admin review/approval
  and Owner authority, consent-attested publishing, secure replacement, Worker
  deletion and Admin cleanup retry. Consent is an attestation, not independent
  verification.
- **Albums, Announcements**: Editors create/edit eligible drafts and submit;
  Admins review, approve and publish; Owners retain full authority. Client
  Firestore rules deny unauthorized publication transitions.
- **Approvals** (owner/admin): article and gallery submissions with review notes.
- **Enquiries** (owner/admin): search/filter, status, internal notes,
  assignment and deletion; private from editors.
- **Staff** (owner/admin): Owner invites admins/editors and manages both;
  admins invite/manage editors only. Owner changes and ownership transfers are
  excluded from normal staff-update routes.
- **Activity** (owner/admin): immutable audit events from trusted server
  operations (Worker and the one-time bootstrap CLI); records contain no
  credentials. The current allowlist does not yet cover every editorial event.
  Audit-write failures are surfaced rather than silently treated as success.
- **Notifications**: users can read their own notification records and mark
  them read. Client creation is denied and there is no producer yet. A future
  trusted Worker producer must validate the active recipient, bounded plain
  text and an internal destination; external links are not supported.
- **Settings** (owner/admin): contact, socials, homepage/hero, featured photos,
  announcement bar, footer.
- **Profile**: own display name.

## Public website integration

- `news.html` merges published Firestore articles with static fallback cards.
- `article.html?slug=...` loads a published article and sanitizes HTML.
- `gallery.html` / home featured grid use `/media/public/<id>` for published
  images; static photos remain if none are published.
- `contact.html` + `assets/js/main.js` submit to Worker `/enquiries` with
  honeypot; friendly fallback message if Worker URL is not configured.
- Dynamic contact/social/footer/homepage settings apply when present.

## Supabase migration

Use `scripts/supabase-to-firestore.mjs` with a JSON export under `backups/`:
- Dry-run by default; writes require `--apply --confirm-target=<projectId>`
  (and `--allow-live` for non-`demo-` projects).
- Deduplicates articles by slug; preserves content/timestamps/authors where
  available; only maps `admin` and `editor`. Legacy roles are left for
  explicit Owner reassignment. Skips gallery photos (must be re-uploaded through
  Cloudinary path) and reports manual
  actions; preserves settings/enquiries/announcements/albums.
- Reports written with `--report=backups/<file>.json`; never executed against
  live production in this build.

## Backup and recovery

See `BACKUP_RECOVERY.md`. Scripts enforce `backups/` containment and
checksums; local rehearsal test is in `tests/backup-restore.test.mjs`.

## School ownership and handover checklist

- **First Owner bootstrap**: a school-authorized operator creates the first
  Firebase Auth account in the Firebase Console and runs the one-time local
  bootstrap with the account UID and secure server-side credentials. The CLI
  atomically creates the Owner profile, singleton ownership record, permanent
  bootstrap marker and audit event. It does not create accounts and is not
  exposed to browsers. See `docs/OWNER_HANDOVER.md`.
- **Ownership transfer**: only the current Owner can select an active
  Administrator and initiate a 10-minute pending transfer. Both initiation and
  completion require fresh password reauthentication and exact confirmation.
  Worker transactions swap profiles and the singleton owner UID, write an audit
  record, and synchronize claims. If the previous claim cannot be demoted, the
  new Owner can retry the recorded repair; stale tokens fail the profile/state
  check.

- **GitHub**: repository owned by the school; transfer only via explicit
  account action; keep branch protection and backups. See
  `docs/HANDOVER_READINESS.md` section 7.1 for the transfer steps and Pages
  checks.
- **Firebase**: school-owned Google account/project; billing left on free tier;
  staff added with least privilege. See section 7.2 for account and Owner
  handover.
- **Cloudinary**: school-owned account; API secret stored only in Cloudflare
  secrets; key rotation procedure documented. See section 7.4 for media
  handover.
- **Cloudflare**: school-owned account with Worker + D1; domain/DNS ownership
  transferred explicitly. See section 7.3 for Worker and D1 handover.
- **Domain & hosting**: school-owned registrar/GitHub Pages/DNS; renewals
  tracked by the school. See section 7.5 for custom domain and DNS steps.
- **Access revocation**: disable/delete staff profile and Auth account (staff
  page/Worker), rotate Worker/Cloudinary/service-account secrets when a
  developer leaves.
- **Recovery**: keep `backups/` copies off the web server and in school-owned
  storage; rehearse restore with `scripts/firestore-restore.mjs` and
  `scripts/cloudinary-restore.mjs` (dry-run, then `--apply --confirm-target`).
- **Maintenance**: review Firebase/Cloudflare free-tier quotas, dependency
  updates, rules/emulator tests, backup schedule and secret rotation.

## Current production verification

The public site is live on GitHub Pages and uses the deployed Cloudflare
Worker URL in `workerUrl` (`https://naggalama-api.joshuakawanguzi22.workers.dev`).
The 2026-12-31 live acceptance check (Phase 4C-5) showed that the Firebase SDK
connected and read public articles with 0 errors, and that the Worker allows the
GitHub Pages origin (`OPTIONS /enquiries` → 204) and requires staff sign-in
(`GET /` → 401).

Still unverified: whether the deployed Firestore rules/indexes match this
repository (the 2026-12-19 check found the public `site_settings/contact` read
denied), Worker secret values, the remote D1 schema, a real enquiry write, and
Cloudinary upload/delete. Do not equate `sdkReady` with a successful backend
read. See `docs/HANDOVER_READINESS.md` for the full status.
