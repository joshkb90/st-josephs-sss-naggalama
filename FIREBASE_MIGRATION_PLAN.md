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
| `admin` | `admin` | maps to Administrator; cannot appoint or manage Owners |
| `editor` | `editor` | maps to editorial access; no staff or sensitive settings access |
| `super_admin` | **manual review** | never copied or automatically downgraded/promoted; Owner is established separately |
| `teacher` | **manual review** | legacy role is not active in the three-role platform |
| `viewer` | **manual review** | legacy role is not active in the three-role platform |
| `owner` | **manual review** | Owner must be established through the protected bootstrap or handover workflow |

Implementation: `ROLE_MAPPING` / `mapRole()` in `scripts/supabase-to-firestore.mjs`.

## Data mapping

- **Articles**: deduplicated by slug; preserves title, slug, excerpt, content,
  category, featured image URL, author name/ID (mapped to Firebase UID when the
  export provides `profiles.firebase_uid`), status, timestamps.
- **Announcements, albums, enquiries, site settings**: mapped with field limits
  matching `firestore.rules`; supported settings use the fixed public document
  IDs `contact`, `socials`, `footer`, `homepage`, and `announcement`.
- **Teachers**: created only when a Firebase Authentication UID is supplied in
  the export (`firebase_uid`) and the role maps to `admin` or `editor`;
  otherwise the script skips the profile and reports a manual action. It never
  creates Firebase Auth users, assigns custom claims, or bootstraps an Owner.
  Legacy `super_admin`, `teacher` and `viewer` profiles are not automatically
  given active access. Reassign them explicitly after review by the Owner.
- **Gallery photos**: skipped for auto-import — binaries must be re-uploaded via
  Gallery Management so the Worker creates a Cloudinary asset in the owner's
  folder; captions/descriptions/albums are reported for manual entry.
- **Article revisions / activity logs**: not imported (reported as warnings).

## Usage (dry-run first)

```powershell
# Place the Supabase export JSON under backups/ (ignored by Git).
node scripts/supabase-to-firestore.mjs --in=backups/supabase-export.json \
  --report=backups/migration-report.json
# Apply only to the Firestore Emulator or a demo/test project:
$env:FIREBASE_PROJECT_ID = "demo-naggalama"
$env:FIREBASE_RESTORE_SERVICE_ACCOUNT_EMAIL = "<emulator/test service account>"
$env:FIREBASE_RESTORE_SERVICE_ACCOUNT_PRIVATE_KEY = "<private key>"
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
4. Provision the corresponding Auth users/claims through the approved
   school-owned process. Perform any legacy reassignment explicitly and verify
   every role's access boundaries; never infer Owner from a legacy role.
5. Confirm public pages show migrated published articles/settings.
6. Only then plan Supabase decommissioning with rollback retained.
