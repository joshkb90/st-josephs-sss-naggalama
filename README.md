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

The public site continues to work from the local content when Supabase is not configured. When connected, public News, Gallery, announcements, contact information and the enquiry form use the backend. The private staff portal is under `admin/`.

## Run locally

Serve the project folder over HTTP (for example, `python -m http.server 8000`) and open `http://localhost:8000/`. For staff setup, use `http://localhost:8000/admin/login.html`.

## Backend setup

See [BACKEND_SETUP.md](BACKEND_SETUP.md) for the Supabase schema, buckets, staff authentication, Edge Functions, first administrator, data seed, and connection checks. The public configuration file contains only the publishable/anon key. Keep server keys in Supabase function secrets.

## Existing content and assets

- `content/posts.json` holds the extracted article text, dates and categories.
- `articles/` contains the existing full article pages.
- `assets/img/` holds the school's localized photographs; `web/` and `thumb/` contain optimized copies used by the pages.
- `INVENTORY.md` records the source review and identifies information that was not verified.
- `supabase/seed.sql` imports the 29 verified public articles and creates the album list. Regenerate it with `node supabase/seed_from_posts.mjs` after editing the source content.
