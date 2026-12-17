# St. Joseph's SSS Naggalama — Redesigned Website

A complete, premium redesign of https://stjoseph-naggalama.sc.ug/ — every original page
and all 29 news articles recreated in a new cream / white / light-blue editorial design,
with the school's original content and photographs preserved.

Full audit of the original site (pages, content, photos, dead links, missing material):
see **[INVENTORY.md](INVENTORY.md)**.

## Pages
| File | Page |
|---|---|
| `index.html` | Home — hero, vision/mission, Headmistress' message, academics, UNEB performance, school life, Governing Body, latest news, gallery preview |
| `about.html` | About Us — history since 1967, vision & mission, facilities, library & computer lab, Governing Body |
| `academics.html` | Academics — programmes, curriculum, performance history, e-learning, library, ICT, mentorship, 2025 subject rankings, testimonials |
| `clubs.html` | Clubs & Societies — rationale, categories, **full patron tables**, meeting times |
| `projects.html` | Our Projects — clubs, school farm / project-based learning, capital developments |
| `uneb-results.html` | UNEB Results — UCE 2025/2024/2023, UACE 2025 highlights, 2020 archive + PDF downloads |
| `gallery.html` | Photo Gallery — featured photos with original captions + lightbox |
| `news.html` | News & Announcements — all 29 articles, category filters + search |
| `articles/<slug>.html` | 29 individual news articles (full original text) |
| `contact.html` | Contact Us — real office details, enquiry form, Governing Body |

## Run it
No build step needed for the main pages. Serve the folder over HTTP (recommended):

```
python -m http.server 8000
```
then open http://localhost:8000/

Opening `index.html` directly from disk also works in a normal browser.

## Regenerating news pages
Article pages and `news.html` are generated from the extracted original content:

```
python build_articles.py
```
Source data: `content/posts.json` (29 posts with full text, dates, categories)
and `content/image-manifest.json` (media id → local filename). To refresh content
from the live site, re-export via the WordPress REST API in a browser session
(direct scripted requests are blocked by Cloudflare) and replace `posts.json`.

## Assets
- `assets/css/styles.css` — design system (Playfair Display + Manrope; cream `#F7F4EC`,
  white, powder blue `#EAF3FA`, deep navy `#183653`)
- `assets/js/main.js` — mobile nav, reveal animations, news filter/search, gallery lightbox, enquiry form (mailto)
- `assets/img/` — originals (72 school photographs, localized from the original site)
- `assets/img/web/` — ≤1600px optimized images used by pages
- `assets/img/thumb/` — ≤800px thumbnails used in cards/gallery grids

## Notes
- Contact details verified on the original site: +256 414 376935 ·
  naggalamast@gmail.com · Kayunga Road, 40km from Kampala · Mon–Fri 8:00 a.m.–5:00 p.m.
- UNEB PDF result sheets are linked from the school's original uploads.
- The enquiry form composes a real email to the school office (no backend needed);
  swap the `mailto:` handler in `assets/js/main.js` for a form endpoint when deploying.
- Lighthouse (desktop, local): Accessibility 100 · Best Practices 100 · SEO 100.
