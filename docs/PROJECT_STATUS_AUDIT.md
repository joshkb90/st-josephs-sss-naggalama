# Project Status Audit — St. Joseph's SSS Naggalama

Updated: 2026-12-18 (local implementation complete; no production deployment)

## Summary

The public website and the private staff portal now use Firebase Authentication
and Cloud Firestore for all application data, with the Cloudflare Worker as the
trusted backend for enquiry writes, signed Cloudinary uploads, private preview,
replacement, deletion/cleanup, and staff management. Supabase code remains in
the repository for rollback/reference but is no longer loaded by any HTML page.

No live Firebase, Cloudinary, Cloudflare, Supabase or GitHub service was
contacted during this build. Everything below is locally implemented and tested
with mocks, the Node test runner, and the Firestore Emulator.

## Security work status

| Item | Status | Notes |
| --- | --- | --- |
| SEC-01 gallery ownership | Implemented and emulator tested | Rules + Worker preview/public/replace/delete checks; existing ownership tests preserved. |
| SEC-02 enquiry abuse prevention | Implemented | Direct client creation denied; Worker service-account writer; validation/honeypot; D1 limiter primary with documented isolate-local fallback; combined admin update rule fixed. Service-account secrets and D1 binding are still required in the deployment environment. |
| SEC-03 uploads/replacement | Implemented | Signed `overwrite=false`, unique IDs, size/format limits, browser response verification, server verification, replacement in record owner's folder, Worker-only deletion, admin cleanup route. |
| SEC-04 private preview | Implemented | Preview bytes are proxied by the Worker with `Cache-Control: private, no-store`; no signed Cloudinary URL is exposed. |
| SEC-05 staff management | Implemented | Type validation, last-active-admin guard, Auth rollback on profile failure, invitation rollback on email failure, audit logs. |
| SEC-06 Firestore rules | Implemented and emulator tested | 17/17 emulator rules tests pass. |
| SEC-07 backups/restore | Implemented | Paths confined to `backups/`, traversal rejected, credentials not copied, restore validation + local rehearsal test. |
| SEC-08 content sanitization | Implemented | Public and admin article rendering use an allow-list sanitizer; text fields escaped. |
| SEC-09 image validation | Implemented | Client type/8 MB check, signed upload constraints, Cloudinary response verification on client and server. |
| SEC-10 no public registration | Implemented in code; console setting manual | No self-registration UI or client call; invite-only through Worker. Firebase Console must keep Email/Password sign-up disabled (cannot be changed by code). |

## Firebase integration status

- Public pages: `assets/js/firebase/public-site.js` reads published content and settings from Firestore and sends enquiries to the Worker.
- Admin portal: `admin/assets/admin.js` + `admin/assets/gallery.js` use Firebase Auth/Firestore and the Worker.
- Browser config: `assets/js/firebase/config.js` contains the public Firebase web app identifiers supplied by the school. `workerUrl` is empty until the school's Worker URL is known.
- Role mapping: Supabase `super_admin` → `admin`, `editor` → `admin`, `teacher` → `teacher`, `viewer` → not auto-migrated (manual review).

## Verified locally

- `node --test`: 65 tests, 48 pass, 17 skipped (Emulator-only), 0 fail.
- Firestore Emulator rules suite: 17 tests, 17 pass, 0 fail, 0 skipped.
- Syntax checks for Worker, admin scripts, public scripts and backup/migration scripts.

## Not verified / blocked

- Live Firebase Auth sign-in, Firestore reads/writes and password-reset email delivery.
- Live Cloudinary upload, preview, replacement and deletion.
- Live Worker deployment and D1 binding.
- Browser/UI visual verification and responsive checks.
- Real Supabase data migration (dry-run tooling only; no live migration run).
- Real-school backup capture/restore (procedures and local rehearsal only).
