# Implementation Guide — St. Joseph's SSS Naggalama

Updated: 2026-12-18

## Architecture

- **Public site**: static HTML/CSS/JS in the project root and `articles/`.
  `assets/js/firebase/public-site.js` loads the Firebase web SDK from the
  official CDN, reads published Firestore content (articles, gallery, albums,
  announcements, site settings) and falls back to the static HTML if the service
  is unavailable. Gallery images are delivered by the Worker `/media/public/<id>`
  route. Contact form posts to Worker `POST /enquiries` (honeypot included).
- **Staff portal**: `/admin/*.html` with `admin/assets/admin.js` and
  `admin/assets/gallery.js`. Uses Firebase Authentication (email/password,
  session persistence) and Firestore. Administrators additionally use Worker
  routes for staff invites/updates and media cleanup.
- **Backend**: `cloudflare/worker.mjs` on Cloudflare Workers. Verifies Firebase
  ID tokens (RS256 certificates), checks the Firestore staff profile is active
  and role-matches the token claim, enforces CORS allow-list, signs Cloudinary
  authenticated uploads, proxies private previews, performs replacement/deletion
  with Cloudinary Admin API + service-account Firestore writes, and writes staff
  audit logs. Enquiry rate limiting uses D1 (`ENQUIRY_RATE_DB`).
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
- D1: create `naggalama-enquiries`, apply `cloudflare/enquiry-rate.schema.sql`,
  bind `ENQUIRY_RATE_DB` in `wrangler.toml`.

### Backups / scripts
Use short-lived service accounts exported in the shell only:
`FIREBASE_BACKUP_SERVICE_ACCOUNT_*` (read-only),
`FIREBASE_RESTORE_SERVICE_ACCOUNT_*` (write), and the bootstrap variables for
`bootstrap-admin.mjs`. See `docs/BACKUP_RECOVERY.md`.

## Authentication and role mapping

| Supabase role | Firebase role | Notes |
| --- | --- | --- |
| super_admin | admin | Full portal access |
| editor | admin | Approvals/publishing mapped to admin; review content permissions before migration |
| teacher | teacher | Own articles (draft/submit), own gallery uploads, announcements, albums |
| viewer | none | No read-only Firebase role: not auto-migrated; provision inactive teacher only after manual review |

Roles are stored in the `teachers` profile (`role`, `is_active`) and mirrored as
a Firebase custom claim `role` set by the Worker. Rules require claim role ==
profile role and `is_active == true`. Role changes take effect immediately for
Data/API access (the profile check rejects stale claims); the Auth token
refreshes the custom claim on the next token refresh.

## Portal features

- **Dashboard**: real counts for articles, gallery, albums, staff (admin),
  pending enquiries (admin), recent activity (admin), announcements,
  notifications.
- **Articles**: create/edit/save draft, submit, admin approve/publish/unpublish/
  archive/restore/delete, sanitized preview, revisions, status filter.
- **Gallery**: signed Cloudinary upload (up to 20 at a time), metadata editing,
  albums, ordering, authenticated private preview (blob), submit, admin approve/
  consent-gated publish/unpublish/archive/restore, secure replace, Worker delete,
  admin failed-cleanup retry.
- **Albums, Announcements**: create/edit, admin publish/unpublish, delete.
- **Approvals** (admin): article and gallery submissions with review notes.
- **Enquiries** (admin): search/filter, status, assignment, internal notes,
  delete; private to administrators.
- **Staff** (admin): invite via Worker (email reset link), role change,
  deactivate/reactivate, last-admin protection.
- **Activity** (admin): audit log of portal/Worker events (no secrets/tokens).
- **Settings** (admin): contact, socials, homepage/hero, featured photos,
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
  available; maps roles as above; skips viewers for manual review; skips gallery
  photos (must be re-uploaded through Cloudinary path) and reports manual
  actions; preserves settings/enquiries/announcements/albums.
- Reports written with `--report=backups/<file>.json`; never executed against
  live production in this build.

## Backup and recovery

See `docs/BACKUP_RECOVERY.md`. Scripts enforce `backups/` containment and
checksums; local rehearsal test is in `tests/backup-restore.test.mjs`.

## School ownership and handover checklist

- **GitHub**: repository owned by the school; transfer only via explicit
  account action; keep branch protection and backups.
- **Firebase**: school-owned Google account/project; billing left on free tier;
  staff added with least privilege.
- **Cloudinary**: school-owned account; API secret stored only in Cloudflare
  secrets; key rotation procedure documented.
- **Cloudflare**: school-owned account with Worker + D1; domain/DNS ownership
  transferred explicitly.
- **Domain & hosting**: school-owned registrar/GitHub Pages/DNS; renewals
  tracked by the school.
- **Access revocation**: disable/delete staff profile and Auth account (staff
  page/Worker), rotate Worker/Cloudinary/service-account secrets when a
  developer leaves.
- **Recovery**: keep `backups/` copies off the web server and in school-owned
  storage; rehearse restore with `scripts/firestore-restore.mjs` and
  `scripts/cloudinary-restore.mjs` (dry-run, then `--apply --confirm-target`).
- **Maintenance**: review Firebase/Cloudflare free-tier quotas, dependency
  updates, rules/emulator tests, backup schedule and secret rotation.
