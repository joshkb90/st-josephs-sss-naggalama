# Backup and Recovery — St. Joseph's SSS Naggalama

Updated: 2026-12-18

## Rules

- All backups are written under `<project>/backups/` (ignored by Git). The
  scripts reject any `--out`/input path outside `backups/`, empty paths, path
  traversal and paths inside public/source folders (`scripts/backup-paths.mjs`).
- Backups must be copied to school-owned storage outside the public site; never
  commit them or place them in `assets/`, `admin/`, `articles/` or `content/`.
- Credentials are never copied into backups. Scripts read short-lived,
  least-privilege service accounts from the shell environment only; do not put
  them in backup files or documentation.
- Backups use `flag: "wx"` so an existing file/folder is never silently
  overwritten.

## Firestore backup

```bash
export FIREBASE_PROJECT_ID="<school-project-id>"
export FIREBASE_BACKUP_SERVICE_ACCOUNT_EMAIL="<read-only service account email>"
export FIREBASE_BACKUP_SERVICE_ACCOUNT_PRIVATE_KEY="<private key with \n>"
node scripts/firestore-export.mjs --out=backups/firestore-YYYYMMDD.json
```

The archive (`schemaVersion: 1`) contains the allowed application collections
only and exports document IDs, fields, create/update times.
Verify: check the printed per-collection counts and that the file opens as JSON.

## Firestore restore

```bash
# 1. Dry run (default) — validates the archive and prints counts
export FIREBASE_PROJECT_ID="<target-project-id>"
node scripts/firestore-restore.mjs backups/firestore-YYYYMMDD.json
# 2. Apply only to the intended project (explicit confirmation required)
export FIREBASE_RESTORE_SERVICE_ACCOUNT_EMAIL="<write service account email>"
export FIREBASE_RESTORE_SERVICE_ACCOUNT_PRIVATE_KEY="<private key>"
node scripts/firestore-restore.mjs backups/firestore-YYYYMMDD.json \
  --apply --confirm-target="<target-project-id>"
```

Restore writes each document by its archived ID (idempotent), then performs a
read-back verification for each collection. Do not restore over production
without school approval and a fresh backup taken first.

## Cloudinary backup

```bash
export CLOUDINARY_CLOUD_NAME="<cloud name>"
export CLOUDINARY_API_KEY="<api key>"
export CLOUDINARY_API_SECRET="<api secret>"
node scripts/cloudinary-backup.mjs --out=backups/cloudinary-YYYYMMDD
```

Downloads authenticated originals into `originals/` and writes
`cloudinary-manifest.json` with public IDs, formats, sizes and SHA-256 hashes.

## Cloudinary restore

```bash
# 1. Dry run — validates manifest entries/paths, no uploads
node scripts/cloudinary-restore.mjs backups/cloudinary-YYYYMMDD
# 2. Apply (checksums verified; uploads with overwrite=false, authenticated)
node scripts/cloudinary-restore.mjs backups/cloudinary-YYYYMMDD \
  --apply --confirm-target="<cloud name>"
```

Writes `cloudinary-restore-map-<cloud>.json`; compare the resulting
`public_id` values with Firestore gallery records before switching use. A
checksum mismatch stops the upload.

## Local restore rehearsal (test data)

Run `node --test tests/backup-restore.test.mjs`. It verifies path containment,
rejects traversal entries, simulates a restore with temporary test data under
the OS temp folder, confirms matching SHA-256, detects tampered bytes, and
validates Firestore archive structures. No production data is used.

## Recommended school routine

- Weekly Firestore export (and before major edits) to school-owned storage.
- Monthly Cloudinary backup; keep at least two generations.
- Once per term: restore into a test Firebase project/Cloudinary test account
  (not production) and verify counts, articles, gallery metadata and a sample
  image.
- Document who holds the service-account keys and rotate them on staff change.
