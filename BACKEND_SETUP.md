# Backend Setup — Cloudflare Worker, D1, Cloudinary, Firebase

Updated: 2026-12-18

The backend is the existing Cloudflare Worker in `cloudflare/worker.mjs`. The
browser portals call it for enquiries, signed image uploads, private preview,
replacement, deletion/cleanup and staff management.

## Local environment

Copy `cloudflare/.dev.vars.example` to `cloudflare/.dev.vars` (ignored by Git)
and set:

- `FIREBASE_PROJECT_ID`, `FIREBASE_API_KEY`
- `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`
- `FIREBASE_SERVICE_ACCOUNT_EMAIL`, `FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY`
  (required for enquiry writes, gallery mutation/cleanup, staff audit)
- `ALLOWED_ORIGINS` (comma-separated browser origins, e.g. localhost and the
  school domain)

The supplied Cloudinary identifiers and Firebase project values were placed in
the ignored local `.dev.vars` only; no secret is in browser code or Git.

## Cloudflare production setup (manual; needs approval)

1. Create D1 database `naggalama-enquiries`, apply
   `cloudflare/enquiry-rate.schema.sql`, uncomment/fill `[[d1_databases]]` in
   `cloudflare/wrangler.toml` with binding `ENQUIRY_RATE_DB`.
2. Set vars in `wrangler.toml`; set secrets with `wrangler secret put` for
   `CLOUDINARY_API_SECRET`, `FIREBASE_SERVICE_ACCOUNT_EMAIL`,
   `FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY`.
3. Set `ALLOWED_ORIGINS` to the school production origin.
4. Deploy the Worker (requires Wrangler, not installed in this workspace) and
   put its URL in `assets/js/firebase/config.js` → `workerUrl`.

## Worker routes

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/health` | public | health check |
| POST | `/enquiries` | public (rate limited, honeypot, service-account write) | contact form |
| GET | `/media/public/<id>` | public | redirect to signed delivery for published image |
| GET | `/media/preview/<id>` | staff | proxied private preview bytes (no-store) |
| POST | `/media/sign-upload` | staff | signed Cloudinary authenticated upload (optional `replaceDocumentId`) |
| POST | `/media/replace` | staff/admin | verified replacement in record owner folder |
| POST | `/media/delete` | owner/admin | Cloudinary delete + Firestore record delete |
| POST | `/media/cleanup` | admin | retry failed deletions/orphaned old assets |
| POST | `/staff/invite` | admin | invite staff via Auth + profile + reset email |
| POST | `/staff/update` | admin | role/active update with guards/rollback/audit |

See `docs/IMPLEMENTATION_GUIDE.md` for the full architecture and role mapping.
Supabase setup is retained only as historical rollback reference; HTML pages no
longer load `assets/js/supabase-client.js` or `assets/js/config.js`.
