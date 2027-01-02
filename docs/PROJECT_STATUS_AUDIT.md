# Project Status Audit — St. Joseph's SSS Naggalama

Updated: 2026-12-18 (local implementation complete; no production deployment)

> **Historical baseline.** The status below predates the final three-role
> correction and Owner bootstrap/transfer. Its five-role mapping and Emulator
> pass claims do not describe the current rules. See
> `docs/OWNER_HANDOVER.md` and `docs/TESTING_AND_DEPLOYMENT.md` for current
> procedures and validation status. For the current live deployment and
> acceptance status, see `docs/HANDOVER_READINESS.md`.

## Summary

The public website and the private staff portal now use Firebase Authentication
and Cloud Firestore for all application data, with the Cloudflare Worker as the
trusted backend for enquiry writes, signed Cloudinary uploads, private preview,
replacement, deletion/cleanup, and staff management. Supabase code remains in
the repository for rollback/reference but is no longer loaded by any HTML page.

No live Firebase, Cloudinary, Cloudflare, Supabase or GitHub service was
contacted during this build. The current local implementation is tested with
mocks and the Node test runner; current Firestore rules have not been run in the
Emulator.

## Security work status

| Item | Status | Notes |
| --- | --- | --- |
| SEC-01 gallery ownership | Implemented and emulator tested | Rules + Worker preview/public/replace/delete checks; existing ownership tests preserved. |
| SEC-02 enquiry abuse prevention | Implemented | Direct client creation denied; Worker service-account writer; validation/honeypot; D1 limiter primary with documented isolate-local fallback; combined admin update rule fixed. Service-account secrets and D1 binding are still required in the deployment environment. |
| SEC-03 uploads/replacement | Implemented | Signed `overwrite=false`, unique IDs, size/format limits, browser response verification, server verification, replacement in record owner's folder, Worker-only deletion, admin cleanup route. |
| SEC-04 private preview | Implemented | Preview bytes are proxied by the Worker with `Cache-Control: private, no-store`; no signed Cloudinary URL is exposed. |
| SEC-05 staff management | Superseded | Current Worker enforces Owner/Admin/Editor boundaries; staff escalation and role rules pass local tests. |
| SEC-06 Firestore rules | Locally Emulator-validated | Current local rules pass 24/24 Emulator tests; production deployment remains unverified. |
| SEC-07 backups/restore | Implemented | Paths confined to `backups/`, traversal rejected, credentials not copied, restore validation + local rehearsal test. |
| SEC-08 content sanitization | Implemented | Public and admin article rendering use an allow-list sanitizer; text fields escaped. |
| SEC-09 image validation | Implemented | Client type/8 MB check, signed upload constraints, Cloudinary response verification on client and server. |
| SEC-10 no public registration | No public portal registration UI | No client self-registration call; staff role access requires the approved profile/claim. Auth provider configuration remains a Console responsibility. |

## Firebase integration status

- Public pages: `assets/js/firebase/public-site.js` reads published content and settings from Firestore and sends enquiries to the Worker.
- Admin portal: `admin/assets/admin.js` + `admin/assets/gallery.js` use Firebase Auth/Firestore and the Worker.
- Browser config: `assets/js/firebase/config.js` contains the public Firebase web app identifiers supplied by the school. `workerUrl` is empty until the school's Worker URL is known.
- Current active roles are exactly `owner`, `admin`, and `editor`.
  Supabase `admin`/`editor` may map to the corresponding role; legacy
  `super_admin`, `teacher`, and `viewer` are skipped for explicit review.
  Migration does not assign Owner.

## Verified locally

- Historical `node --test`: 65 tests, 48 pass, 17 skipped (Emulator-only), 0 fail.
- Current `npm.cmd test`: 98 tests, 74 pass, 24 skipped (Emulator-only), 0 fail.
- Current Firestore Emulator rules suite: 24 pass, 0 fail, 0 skipped using JDK 25 and the `demo-naggalama` project.
- Syntax checks for Worker, admin scripts, public scripts and backup/migration scripts.

## Not verified / blocked

- Live Firebase Auth sign-in, Firestore reads/writes and password-reset email delivery.
- Live Cloudinary upload, preview, replacement and deletion.
- Live Worker deployment and D1 binding.
- Browser/UI visual verification and responsive checks.
- Real Supabase data migration (dry-run tooling only; no live migration run).
- Real-school backup capture/restore (procedures and local rehearsal only).
