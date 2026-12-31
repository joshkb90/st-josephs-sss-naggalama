# St. Joseph's SSS Naggalama

An existing static website for St. Joseph's Senior Secondary School Naggalama, refined in place. It keeps the cream, ivory, white, powder-blue and navy design, all nine public pages, the school's original photographs and the verified article archive.

## Public pages

| Page | File |
| --- | --- |
| Home | `index.html` |
| About Us | `about.html` |
| Academics | `academics.html` |
| Clubs & Societies | `clubs.html` |
| Our Projects | `projects.html` |
| UNEB Results | `uneb-results.html` |
| Photo Gallery | `gallery.html` |
| News | `news.html` |
| Contact Us | `contact.html` |

The public site works from the static content and connects to Firebase and the Cloudflare Worker for dynamic News, Gallery, announcements, contact information and the enquiry form. The legacy Supabase client remains only as a rollback path. The private staff portal is under `admin/`.

## Run locally

Serve the project folder over HTTP (for example, `python -m http.server 8000`) and open `http://localhost:8000/`. For staff setup, use `http://localhost:8000/admin/login.html`.

## Backend setup

See [FIREBASE_SETUP.md](FIREBASE_SETUP.md) for Firebase configuration, [FIRESTORE_SCHEMA.md](FIRESTORE_SCHEMA.md) for the data model, and [docs/HANDOVER_READINESS.md](docs/HANDOVER_READINESS.md) for the current handover state and school-owner decisions. The browser configuration file contains only public identifiers. Keep service-account keys and API secrets in Cloudflare Worker secrets, never in the repository.

## SEO and static files

`robots.txt` and `sitemap.xml` support search indexing. `build_articles.py` regenerates `articles/`, `news.html` and `sitemap.xml` together; run `python build_articles.py` after editing `content/posts.json`.

## Existing content and assets

- `content/posts.json` holds the extracted article text, dates and categories.
- `articles/` contains the existing full article pages.
- `assets/img/` holds the school's localized photographs; `web/` and `thumb/` contain optimized copies used by the pages.
- `INVENTORY.md` records the source review and identifies information that was not verified.
- `supabase/seed.sql` imports the 29 verified public articles and creates the album list. Regenerate it with `node supabase/seed_from_posts.mjs` after editing the source content. It is kept for migration history; the live backend is Firebase.
