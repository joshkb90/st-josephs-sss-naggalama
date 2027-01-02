# Backend Setup — Cloudflare Worker, D1, Cloudinary, Firebase

Updated: 2027-01-02

The backend is the existing Cloudflare Worker in `cloudflare/worker.mjs`. The
browser portals call it for enquiries, signed image uploads, private preview,
replacement, deletion/cleanup and staff management.

## Local environment

Copy `cloudflare/.dev.vars.example` to `cloudflare/.dev.vars` (ignored by Git)
and set:

- `FIREBASE_PROJECT_ID`, `FIREBASE_API_KEY`
- `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`
- `FIREBASE_SERVICE_ACCOUNT_EMAIL`, `FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY`
  (required for enquiry writes, gallery mutation/cleanup, staff management,
  ownership handover and audit)
- `ALLOWED_ORIGINS` (comma-separated browser origins, e.g. localhost and the
  school domain)

The checked-in Wrangler config targets the Firebase project and GitHub Pages
origin, includes the Cloudinary cloud name and API key and the D1 database
binding, and uses production fail-closed rate limiting. Local `.dev.vars` and
production secrets were not inspected. Whether the D1 schema is applied and
which secrets are set in the deployed Worker are not verified.

## Cloudflare production status

The Worker is deployed at `https://naggalama-api.joshuakawanguzi22.workers.dev`,
and `assets/js/firebase/config.js` has this exact base URL in `workerUrl`.

Live checks on 2026-12-31 (Phase 4C-5):

- `GET /` and `GET /enquiries` return HTTP 401 (`Sign in is required.`).
- `OPTIONS /enquiries` with the GitHub Pages origin returns HTTP 204, so the
  site origin is allowed by CORS.
- No real enquiry was submitted. A mocked browser test confirmed the form
  payload path and that the page sends no direct Firestore write.

Not verified (needs authorised school access): D1 schema applied remotely,
Worker secret values, service-account permissions, Cloudinary upload/delete,
a real enquiry write, and rate limiting across Worker restarts.

## Cloudflare production setup (manual; needs approval)

The steps below are still required if the Worker moves to a school-owned
Cloudflare account or the configuration changes. Confirm the Cloudflare account
and database target before you run them. The D1 database `naggalama-enquiries`
and `ENQUIRY_RATE_DB` binding/ID are recorded in
`cloudflare/wrangler.toml`. From the repository root, the command is:

```powershell
npx wrangler d1 execute naggalama-enquiries --remote --file=cloudflare\enquiry-rate.schema.sql --config=cloudflare\wrangler.toml
```

Only run it after confirming the target and approving a remote schema change.
Then set the remaining public vars in `wrangler.toml` and the private values
using `npx wrangler secret put` for `CLOUDINARY_API_SECRET`,
`FIREBASE_SERVICE_ACCOUNT_EMAIL`, and `FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY`.
Never put private keys in `.dev.vars.example`, browser config, or Git.

Before any approved deployment, confirm `ALLOWED_ORIGINS` includes
`https://joshkb90.github.io` (or the final site origin), verify Cloudinary
identifiers and Firebase service-account permissions, deploy from this
checked-out configuration, verify `GET /health`, and only then set the exact
deployed base URL in `assets/js/firebase/config.js` → `workerUrl`. Do not guess
the Worker URL from the Cloudflare account or subdomain. Verify Firebase
Authentication authorized domains separately.

## Worker routes

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/health` | public | health check |
| POST | `/enquiries` | public (rate limited, honeypot, service-account write) | contact form |
| GET | `/media/public/<id>` | public | redirect to signed delivery for published image |
| GET | `/media/preview/<id>` | staff | proxied private preview bytes (no-store) |
| POST | `/media/sign-upload` | staff | signed Cloudinary authenticated upload (optional `replaceDocumentId`) |
| POST | `/media/replace` | staff | verified replacement in record owner folder |
| POST | `/media/delete` | owner/admin | Cloudinary delete + Firestore record delete |
| POST | `/media/cleanup` | owner/admin | retry failed deletions/orphaned old assets |
| POST | `/staff/invite` | owner/admin | owner may invite admin/editor; admin may invite editor |
| POST | `/staff/update` | owner/admin | owner manages admin/editor; admin manages editors only |
| POST | `/ownership/transfer/initiate` | owner + recent reauthentication | start a 10-minute transfer to an active admin |
| POST | `/ownership/transfer/complete` | owner + recent reauthentication | atomically change profiles and singleton owner state |
| GET | `/ownership/transfer/status` | current owner | read pending transfer / claim-sync state |
| POST | `/ownership/transfer/reconcile` | current owner + recent reauthentication | retry previous owner's claim demotion |

See `docs/IMPLEMENTATION_GUIDE.md` for the full architecture and role mapping.
Bootstrap is deliberately not a Worker route; see `docs/OWNER_HANDOVER.md`.
Supabase setup is retained only as historical rollback reference; HTML pages no
longer load `assets/js/supabase-client.js` or `assets/js/config.js`.

The live public site uses the deployed Worker above. A page served from a
different origin must be added to `ALLOWED_ORIGINS` before the Worker accepts
its calls. Worker secrets, the D1 schema and Cloudinary credentials cannot be
inferred from the public site or source configuration; see
`docs/HANDOVER_READINESS.md` for the handover checks.
