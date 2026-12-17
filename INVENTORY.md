# St. Joseph's SSS Naggalama — Website Inventory (Phase 1–2)

Source inspected: https://stjoseph-naggalama.sc.ug/ (WordPress, MagNewsPress theme, Yoast sitemaps + REST API via browser, Dec 2026).
Note: direct scripted requests are blocked by Cloudflare; content was extracted through a real browser session.

## Identity (verified on site)
- **Name:** St. Joseph's Senior Secondary School Naggalama ("St. Joseph's SS Naggalama")
- **Motto:** "DISCIPLINED WE SUCCEED" / "Disciplined We Succeed"
- **Nature:** Catholic-founded, non-profit, private co-educational day & boarding school, owned by the Registered Trustees of Lugazi Diocese; started 1967 by Naggalama Parish.
- **Logo:** `Logo-1.jpg` (golden crest, "St. Joseph's S.S.S. Naggalama — Disciplined We Succeed"; 50-years variant `banner1.png` 1967–2017 also in library)
- **Governing Body (sidebar widget on every page):**
  - Rt. Rev. Christopher Kakooza — Bishop of Lugazi Diocese (`clip1.jpg`)
  - Msgr. Richard Kayondo — Chairman, Board of Governors (`clip2.jpg`)
  - Mrs. Agnes Nsubuga — Headmistress (`clip4.jpg`)
- **Headmistress:** Mrs. Agnes Nsubuga (also "Nsubuga Agnes" in speeches)
- **Chaplain / Clubs Patron:** Rev. Fr. Vincent Wasswa; Deputy Coordinator: Mr. Mpaga Nathan
- **Address:** Kayunga Road, 40km from Kampala
- **Phone:** +256 414 376935 · **WhatsApp:** https://wa.me/256700811715 · **Email:** naggalamast@gmail.com (Cloudflare-obfuscated in footer; decoded & verified)
- **Office hours:** Monday–Friday 8:00 a.m. – 5:00 p.m.
- **Social (real URLs on site):** Facebook (St-Joseph-Senior-Secondary-School-Naggalama), X (@StNagalama81845), Instagram (ig.naggalama), TikTok, LinkedIn (st-joseph-s-s-s-s-naggalama), WhatsApp. Spotify/Telegram links were dead `#` placeholders — dropped.
- **Footer credit:** "Proudly powered by St. Joseph's SS Naggalama ICT Team" (original shows truncated "+256 660111." — incomplete number, not reproduced).

## Navigation (original header menu, flat, no dropdowns)
Home · About Us · Academics · Clubs · Our Projects · UNEB Results · Photo Gallery · Contact Us
(News articles were surfaced on the homepage; there was no dedicated News page. The redesign adds a News index so every article is reachable.)

## Pages (8) and their content — all recreated
| # | Original URL | Redesign file | Key content |
|---|---|---|---|
| 1 | `/` (Home) | `index.html` | UCE 2025 highlight (2nd nationally; 981 A, 1,746 B, 135 C), Headmistress' 2025 Patron Saint's Day message excerpt, latest articles, Governing Body |
| 2 | `/about-us/` | `about.html` | History (1967), Board/funding, Vision & Mission verbatim, Academic/Transport/Residential (Prince of Peace dorm, 450) / Religious / Health (St. Francis Naggalama Hospital) / Sports sections, Library & Computer Lab features |
| 3 | `/academics/` | `academics.html` | Academic Programs (S.1–S.2 compulsory; S.3–S.4 electives; A-Level PCM/PCB/HEL/HEG…; NCDC electives list), Curriculum, Performance History (2024: 2nd nationally, 1,820 A / 1,430 B / 98 C, no D; 2023: 293 candidates all passed), E-Learning, Library, ICT, Mentorship, testimonials (4, preserved as published) |
| 4 | `/clubs/` | `clubs.html` | Intro + 4 benefits, categories, **full patron tables** (Academic 14 clubs incl. Biology/Physics/Chemistry sub-rows; Faith & Community Development 14), meeting times (Sat/Sun 2:20–3:40pm), Patron Rev Fr Vincent Wasswa |
| 5 | `/our-projects/` | `projects.html` | Sparse original: Clubs & Societies excerpt + "SCHOOL FARM — In the e…" (truncated stub). Redesign presents that content honestly plus the school's documented projects from the PTA report (Our Lady Tower of Ivory dormitory, Adoration Chapel, swimming pool, smart boards) each linked to its source article |
| 6 | `/uneb-results/` | `uneb-results.html` | UCE 2025 (981/1,746/135, 2nd to Uganda Martyrs SS Namugongo) + PDF; 2024 figures; 2023 (98.6% Division 1); UCE/UACE 2020 + PDFs; 2025 subject rankings & UACE summary from Headmistress' 2026 speech |
| 7 | `/photo-gallery/` | `gallery.html` | Bishop welcome series (DSC_0004/0009/0013/0014 captions verbatim), Girls' dormitory, dormitory handover (DSC_0126/0129), Former VP at new dormitory (DSC_0142), campus/sports/debate/robotics photos from media library. (Original page also contained theme-demo junk — fake staff cards & restaurant FAQs — discarded, see below.) |
| 8 | `/contact-us/` | `contact.html` | Original main body: "We would love to hear from you…" + fake template staff (John Smith, Emily Johnson…) with Unsplash portraits — **discarded as placeholder theme content**; replaced with the school's real contact details, Governing Body, and a working enquiry form (mailto-based). |

## News articles (29 posts) — all recreated as article pages
Author on all posts: Andrew Kutesakwe. Categories on site (counts): Academics & Student Achievements (15), Uncategorized (16), Sports & Co-Curricular Activities (3), Admissions & Career Guidance (1), St. Joseph's Day (1); plus empty categories (Community Engagement, Events & Announcements, Religious & Spiritual Growth, School Life, Teachers' Corner, Technology) with 0 posts — listed on News page filters only if non-empty (they are dropped from filters; noted here).
Full text, dates, categories and featured images preserved verbatim in `content/posts.json`; article pages generated by `build_articles.py`.
Slugs include two opaque ones from the original CMS (`290-2` = PTA AGM 2025 report; `269-2` = East African Debate Championships 2025) and `hello-world` (title: "St. Augustine House Victory Party 2024") — kept as-is for traceability, displayed with their real titles.

## Other discovered items
- `/events/` — The Events Calendar page exists but **no events are published** (`tribe_events` empty). Not recreated as a page; announcements live in News. Noted here per brief.
- `/message-from-the-headmistress/` — linked from original homepage but returns **404**. The Headmistress' message content survives in her 2025 homepage excerpt and her 14 Mar 2026 speech article; the redesign links to the speech article instead.
- PDF downloads linked from UNEB page (hosted on original site, kept as external links to the school's own files): `UCE-2025-RESULTS.pdf`, `Results-UCE-2020.pdf`, `Results-UACE-2020.pdf`.
- Original footer "About / Academics / Publications" link columns were almost entirely dead `#` links (Admissions, Board of Governors, Fees Structure, magazines…). In the redesign every footer link points to a real page/section.

## Photography
76 media items in the original library; 72 images downloaded and localized (`assets/img/`, plus `web/` ≤1600px and `thumb/` ≤800px optimized variants). Includes: crest logo, 3 governing-body portraits, aerial campus views (`Arial-View.jpg`, `In-another-view.jpg`, `bodybg.jpg`), St. Joseph's Day bishop-welcome series, Our Lady Tower of Ivory dormitory & key handover, ICT lab, library, sports/awards, debate (Nairobi/AU Summit), robotics (IMG_9608), UCE 2025 newspaper ranking (`UCE_2025_Top_1000_Schools-1.png`), UCE 2024 "9 As in 9 subjects" poster (`New-Curriculum.jpg`), 50-year anniversary emblem (`banner1.png`).
Original gallery captions preserved verbatim where they exist.

## Missing / unverifiable material (not invented)
- No fees structure, school calendar, rules & regulations, staff directory (beyond Governing Body + club patrons), former headteachers list, or alumni page exists on the original — footer links to them were dead. The redesign does not fabricate them.
- "SCHOOL FARM" section text on Our Projects ends mid-sentence ("In the e…") on the original.
- Email appears only behind Cloudflare obfuscation; decoded value `naggalamast@gmail.com` also appears in page HTML — verified twice.
- ICT Team phone in footer is truncated on the original ("+256 660111.") — not reproduced.
