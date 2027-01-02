# Developer Handover — St. Joseph's SSS Naggalama

Updated: 2027-01-02

## What changed

- Public pages now load `assets/js/firebase/public-site.js` instead of the
  Supabase client. Static content remains the fallback if Firebase/Worker is
  unavailable.
- `admin/assets/admin.js` and `admin/assets/gallery.js` were rewritten for
  Firebase Authentication, Firestore and the Cloudflare Worker routes.
- Admin pages load `assets/js/firebase/config.js` (public Firebase config).
- `cloudflare/worker.mjs` implements hardened SEC-02/SEC-03/SEC-04/SEC-05
  behavior: fail-closed service-account writes, token caching, D1 limiter,
  owner-folder replacement signing, private preview proxy, Worker-only gallery
  deletion/cleanup, staff rollback/guards/audit, and least-privilege scope.
- `firestore.rules` blocks client gallery deletes/deletion statuses, requires
  owner-folder assets, and allows combined admin enquiry updates.
- `scripts/backup-paths.mjs` adds backup/restore path containment; backup
  scripts use it. `scripts/supabase-to-firestore.mjs` adds dry-run-first data
  migration mapping.

## Key files

| Area | Files |
| --- | --- |
| Browser Firebase config | `assets/js/firebase/config.js` (public identifiers; `workerUrl` set to the deployed Worker) |
| Firebase services | `assets/js/firebase/{firebase-app,auth-service,firestore-service,cloudinary-service,backend-service}.mjs` |
| Public dynamic client | `assets/js/firebase/public-site.js`, `assets/js/main.js`, `article.html` |
| Staff portal | `admin/assets/admin.js`, `admin/assets/gallery.js`, `admin/*.html` |
| Backend | `cloudflare/worker.mjs`, `cloudflare/wrangler.toml`, `cloudflare/enquiry-rate.schema.sql`, `cloudflare/.dev.vars` (ignored) |
| Rules/indexes | `firestore.rules`, `firestore.indexes.json`, `firebase.json` |
| Scripts | `scripts/bootstrap-admin.mjs`, `scripts/firestore-{export,restore}.mjs`, `scripts/cloudinary-{backup,restore}.mjs`, `scripts/supabase-to-firestore.mjs`, `scripts/backup-paths.mjs` |
| Tests | `tests/*.test.mjs` |

## Local commands

```bash
npm test                         # Node tests (Emulator tests skip)
npm run test:emulator            # starts Firestore Emulator via firebase-tools
# In this environment Java is not on PATH; use the portable JDK:
#   /tmp/opencode/jdk25-extract/jdk-25.0.5.1+2/bin/java.exe
# or start the cached JAR directly and run:
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node --test tests/firestore-rules.emulator.test.mjs
```

Local site preview: serve the project root with a static server on
`http://127.0.0.1:8000` and add that origin to Worker `ALLOWED_ORIGINS`.
For local Emulator work set `useEmulators: true` in
`assets/js/firebase/config.js` and point `workerUrl` at a local Worker.

## Secrets handling

- Public Firebase config is safe in `assets/js/firebase/config.js`.
- Private values belong only in ignored `cloudflare/.dev.vars` or Cloudflare
  Worker secrets / local shell environment for scripts.
- The attached credential text file was used locally and is ignored via
  `.cloud-attachments/`; it was not copied into public folders or committed.

## Open issues

See `docs/REMAINING_TASKS.md` and `docs/HANDOVER_READINESS.md`. The public site
is live on GitHub Pages and the Worker is deployed with `workerUrl` set. Still
open: Worker service-account secrets, the remote D1 schema, Firebase Console
settings, a real enquiry write, Cloudinary upload/delete, signed-in role tests
and the first-Owner bootstrap.
