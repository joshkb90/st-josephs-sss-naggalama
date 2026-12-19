# Firebase Migration Plan — Supabase to Firebase

Updated: 2026-12-18 (local implementation complete; no live migration run)

## Status

- Public site and admin portal now use Firebase Authentication + Firestore and
  the Cloudflare Worker (see `docs/IMPLEMENTATION_GUIDE.md`).
- Supabase code (`supabase/`, `assets/js/supabase-client.js`) is preserved for
  rollback but is no longer referenced by HTML pages.
- Do not delete Supabase until live Firebase verification passes and the school
  approves.

## Role mapping

| Supabase | Firebase | Note |
| --- | --- | --- |
| `super_admin` | `admin` | full access |
| `editor` | `admin` | approval/publishing mapped to admin |
| `teacher` | `teacher` | own content workflows |
| `viewer` | none | not auto-migrated; manual review (no read-only Firebase role) |

Implementation: `ROLE_MAPPING` / `mapRole()` in `scripts/supabase-to-firestore.mjs`.

## Data mapping

- **Articles**: deduplicated by slug; preserves title, slug, excerpt, content,
  category, featured image URL, author name/ID (mapped to Firebase UID when the
  export provides `profiles.firebase_uid`), status, timestamps.
- **Announcements, albums, enquiries, site settings**: mapped with field limits
  matching `firestore.rules`; settings keyed as `mig-<key>`.
- **Teachers**: created only when a Firebase Authentication UID is supplied in
  the export (`firebase_uid`); otherwise the script reports manual invitations.
  It never creates Firebase Auth users.
- **Gallery photos**: skipped for auto-import — binaries must be re-uploaded via
  Gallery Management so the Worker creates a Cloudinary asset in the owner's
  folder; captions/descriptions/albums are reported for manual entry.
- **Article revisions / activity logs**: not imported (reported as warnings).

## Usage (dry-run first)

```bash
# Place the Supabase export JSON under backups/ (ignored by Git).
node scripts/supabase-to-firestore.mjs --in=backups/supabase-export.json \
  --report=backups/migration-report.json
# Apply only to the Firestore Emulator or a demo/test project:
export FIREBASE_PROJECT_ID="demo-naggalama"
export FIREBASE_RESTORE_SERVICE_ACCOUNT_EMAIL="<emulator/test service account>"
export FIREBASE_RESTORE_SERVICE_ACCOUNT_PRIVATE_KEY="<private key>"
node scripts/supabase-to-firestore.mjs --in=backups/supabase-export.json \
  --apply --confirm-target=demo-naggalama
```

Non-`demo-` projects additionally require `--allow-live`. The script verifies
collection readability after writes. Live production migration is not
authorized or performed here.

## Verification checklist

1. Dry-run report counts match export counts (minus duplicates/skips).
2. Apply against emulator/test project; verify verification read-back.
3. Manually re-upload gallery images and confirm gallery document ownership/
   status workflow.
4. Sign in with a migrated staff account (after Firebase Auth provisioning) and
   verify role restrictions.
5. Confirm public pages show migrated published articles/settings.
6. Only then plan Supabase decommissioning with rollback retained.
