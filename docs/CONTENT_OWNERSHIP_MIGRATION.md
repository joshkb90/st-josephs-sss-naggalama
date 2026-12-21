# Content management ownership and creator attribution

## Why these are separate

Creator attribution records who made the content. Management ownership records who is responsible for managing it. They are different facts and use different fields.

Creator attribution fields are kept unchanged:

- `articles.author_id` and `articles.author_name`
- `gallery.uploaded_by`
- `gallery_albums.created_by`

The migration never populates, overwrites, or removes these fields. Missing values stay missing. Public author displays and existing staff permissions that use creator fields continue to work as before.

Management ownership uses one field consistently:

- `articles.managed_by`
- `gallery.managed_by`
- `gallery_albums.managed_by`

The migration assigns the initial Owner UID to `managed_by` only where appropriate. The administrative interface checks `managed_by` for management access, while it also keeps the existing creator-based checks so existing staff permissions do not change. The Owner's role-based administrative privileges are unchanged.

## Repository content

- Static HTML articles and local photographs have no creator or management fields. They are left unchanged; no author, Owner, or publication date is inferred.
- Firestore articles display `author_name` on public pages. The migration changes only missing or legacy `managed_by` values and leaves `author_id`, `author_name`, article content, publication state, and dates unchanged.
- Firestore gallery photographs use `uploaded_by` as uploader attribution. Cloudinary asset verification requires the public ID to remain in `school/gallery/<Owner UID>/`. The migration updates only missing or legacy `managed_by` values when that existing asset path already matches the configured Owner. A folder path is supporting evidence only and is not proof of who uploaded the asset. The migration never moves, replaces, uploads, or deletes media.
- Gallery albums use `created_by` as creator attribution. Missing or legacy `managed_by` values may be assigned to the Owner; existing staff management assignments are preserved.

## Skip rules

Existing non-legacy `managed_by` values are not reassigned because they may represent a valid staff management assignment. Malformed or unexpected Firestore value types for `managed_by` are skipped as `malformed-management`. Gallery records with a missing or malformed `public_id` are skipped as `malformed-public-id`; they are never treated as missing management ownership. Other skip reasons include `already-owner`, `existing-management`, `empty-legacy-management`, `legacy-placeholder`, and `cloudinary-folder-does-not-match-owner`. Records that need a different decision are reported for manual review. A dry-run is read-only and reports candidate and skipped document paths with reasons.

## Firestore security model

`firestore.rules` allows optional `managed_by` on articles, gallery records and gallery albums. If present, it must be a non-empty string of at most 128 characters.

- Only the Owner (the active staff account whose UID matches `platform_state/ownership.owner_uid`) may assign or change `managed_by`.
- Non-Owner creates must omit `managed_by`.
- Non-Owner updates must keep `managed_by` exactly as it was, including when the field is missing.
- A missing `managed_by` field remains valid, so existing records and records created by non-Owners stay compatible.
- No client can assign management ownership to an arbitrary account. Only the Owner can set or change it to another valid staff account.
- Creator attribution fields remain protected: `articles.author_id` and `author_name`, `gallery.uploaded_by` with its Cloudinary folder check, and `gallery_albums.created_by` cannot be changed by staff updates.
- Publication, approval, consent, audit and deletion rules are unchanged.

Creation paths set management ownership only when the active Owner creates content:

- `saveArticle()` and `createGalleryAlbum()` add `managed_by = Owner UID` only for the Owner role. Editors and non-Owner Administrators omit it and keep using existing creator-based permissions.
- The Worker `/media/register` path adds `managed_by = Owner UID` only when the verified role is `owner`. `uploaded_by` remains the uploader and Cloudinary folder identity.
- The migration assigns `managed_by` to existing records as described above.

## Preconditions and safety

The script uses the existing Firebase service-account OAuth helper and Firebase Auth lookup. Before listing content it verifies that:

- `OWNER_FIREBASE_UID` identifies an enabled Auth account with the `owner` custom claim.
- `teachers/<UID>` is an active Owner profile.
- `platform_state/ownership` and the completed bootstrap marker identify that same UID.
- The project ID and explicit project confirmation match `st-josephs-sss-naggalama`.

Credentials must be provided through the secure, process-scoped local environment already used by the bootstrap/export scripts. Do not put keys in this file, command history, source control, or migration reports.

## Dry-run and apply

In PowerShell, set the project and obtain the Owner UID from the authorized Firebase Console operator; do not hardcode it in source:

```powershell
$env:FIREBASE_PROJECT_ID = "st-josephs-sss-naggalama"
$env:BOOTSTRAP_CONFIRM_PROJECT_ID = $env:FIREBASE_PROJECT_ID
$env:OWNER_FIREBASE_UID = Read-Host "Existing Owner Firebase UID"
node scripts/owner-content-migration.mjs --dry-run
```

Review the candidate records and skipped reasons before any change. Apply is deliberately opt-in and requires typing the exact project and UID confirmations:

```powershell
node scripts/owner-content-migration.mjs --apply `
  --confirm-project=st-josephs-sss-naggalama `
  --confirm-owner=$env:OWNER_FIREBASE_UID `
  --allow-live
```

Apply uses Firestore update masks and each document's observed `updateTime` as a precondition. Only `managed_by` is changed. Each apply run writes an aggregate `content_owner_migration` entry to `audit_logs` with validated integer detail counts. The terminal summary lists updated, skipped, and failed records. If a conditional write fails, the record is reported as failed and is not retried automatically. If data updates succeed but the audit write fails, the summary reports `partialSuccess: true` and `outcome: "updates-applied-audit-failed"` with a warning. Updates are not rolled back.

This migration has **not** been run against Firebase. Do not run `--apply` without explicit authorization to modify production content.

## Dry-run methods

There are two read-only dry-run methods.

- The local CLI (`node scripts/owner-content-migration.mjs --dry-run`) reports candidate and skipped document paths with reasons.
- The Cloudflare Worker endpoint (`GET /ownership/content-migration/dry-run`) returns aggregate counts, collection summaries and reason counts only. It does not expose individual document paths or document content.
