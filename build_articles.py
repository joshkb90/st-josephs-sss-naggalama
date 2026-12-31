# -*- coding: utf-8 -*-
"""Generate news.html + articles/<slug>.html from content/posts.json.
Run:  python build_articles.py   (from project root)
All article text is preserved verbatim from the original site export.
"""
import json, os, re, html, struct, urllib.parse

WS = os.path.dirname(os.path.abspath(__file__))
SITE_URL = 'https://joshkb90.github.io/st-josephs-sss-naggalama/'
DEFAULT_OG_IMAGE = SITE_URL + 'assets/img/web/Arial-View.jpg'


def abs_url(path):
    return urllib.parse.urljoin(SITE_URL, path)


def seo_head(title, desc, canonical_path, og_image=None, og_type='website', jsonld=None):
    full_title = f"{title} — St. Joseph's SS Naggalama"
    url = abs_url(canonical_path)
    image = og_image or DEFAULT_OG_IMAGE
    t = html.escape(full_title, quote=True)
    d = html.escape(desc, quote=True)
    u = html.escape(url, quote=True)
    i = html.escape(image, quote=True)
    parts = [
        f'<link rel="canonical" href="{u}">',
        '<meta property="og:site_name" content="St. Joseph\'s SSS Naggalama">',
        f'<meta property="og:type" content="{og_type}">',
        f'<meta property="og:title" content="{t}">',
        f'<meta property="og:description" content="{d}">',
        f'<meta property="og:url" content="{u}">',
        f'<meta property="og:image" content="{i}">',
        '<meta name="twitter:card" content="summary_large_image">',
        f'<meta name="twitter:title" content="{t}">',
        f'<meta name="twitter:description" content="{d}">',
        f'<meta name="twitter:image" content="{i}">',
    ]
    if jsonld:
        data = json.dumps(jsonld, ensure_ascii=False).replace('</', '<\\/')
        parts.append(f'<script type="application/ld+json">{data}</script>')
    return '\n'.join(parts)


def article_jsonld(title, desc, url, image, date_iso):
    return {
        '@context': 'https://schema.org',
        '@type': 'NewsArticle',
        'headline': title,
        'description': desc,
        'image': [image],
        'datePublished': date_iso,
        'dateModified': date_iso,
        'author': {'@type': 'Person', 'name': 'Andrew Kutesakwe'},
        'publisher': {
            '@type': 'Organization',
            'name': "St. Joseph's SSS Naggalama",
            'logo': {'@type': 'ImageObject', 'url': SITE_URL + 'assets/img/web/Logo-1.jpg'},
        },
        'mainEntityOfPage': {'@type': 'WebPage', '@id': url},
    }


def sitemap_xml(posts):
    entries = []
    for path in ['', 'about.html', 'academics.html', 'clubs.html', 'projects.html',
                 'uneb-results.html', 'gallery.html', 'contact.html']:
        entries.append((abs_url(path), None))
    latest = max((p['date'][:10] for p in posts), default=None)
    entries.append((abs_url('news.html'), latest))
    for p in posts:
        entries.append((abs_url(f"articles/{p['slug']}.html"), p['date'][:10]))
    out = ['<?xml version="1.0" encoding="UTF-8"?>',
           '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
    for loc, lastmod in entries:
        out.append('  <url>')
        out.append(f'    <loc>{html.escape(loc)}</loc>')
        if lastmod:
            out.append(f'    <lastmod>{html.escape(lastmod)}</lastmod>')
        out.append('  </url>')
    out.append('</urlset>')
    return '\n'.join(out) + '\n'

FEAT = {
 'st-josephs-sss-naggalama-dedicates-s-6-candidates-the-emperyeans-to-god-in-solemn-blessing-mass-ahead-of-uace-exams':379,
 'swearing-in-ceremony-of-student-leaders-at-st-josephs-naggalama-2026':376,
 'st-josephs-naggalama-concludes-a-spectacular-2026-sports-season':373,
 'school-parenting-at-st-josephs-sss-naggalama':368,
 'academic-conference-held-at-st-josephs-sss-naggalama-on-25th-june-2025':365,
 'the-battle-for-house-supremacy-is-on':350,
 'the-school-debate-team-shines-in-nairobi':346,
 'uganda-martyrs-day-celebration-at':341,
 'st-josephs-sss-naggalama-sends-36-students-who-excelled-to-university-on-government-sponsorship':334,
 'headmistress-speech-on-st-josephs-day-and-59th-school-anniversary-celebrations-held-on-saturday-14th-march-2026':330,
 'robotics-at-st-josephs-sss-naggalama-hands-on-learning-that-shapes-tomorrows-innovators':325,
 'outstanding-performance-st-joseph-naggalama-ss-shines-in-2025-uce-results':313,
 'the-st-kizito-victory-party':305,
 'the-sun-sets-for-the-benedict-pauline-cabinet-and-rises-for-the-john-mary-noeline-cabinet':299,
 'sports-day-success-at-st-josephs-sss-naggalama':295,
 '290-2':291,
 'annual-academic-conference-held-on-16th-july-2025':288,
 'the-second-inter-university-symposium-and-exhibition-2025':281,
 '269-2':270,
 'the-african-union-summit-mock-debate-2025':261,
 'project-based-education':239,
 'st-josephs-day-and-58th-school-anniversary-celebrations-held-on-saturday-15th-march-2025':122,
 'shaping-future-leaders-at-st-josephs-ss-naggalama':218,
 'sports-and-co-curricula-activities-at-naggalama':71,
 'implementation-of-new-curriculum-at-naggalama':75,
 'academic-excellence-at-naggalama':62,
 'new-curriculum-takes-centre-stage':219,
 'hello-world':56,
 'new-curriculum-takes-centre-stage-2':47,
}

# Remote basenames that become ambiguous after stripping numeric prefixes from
# manifest filenames. Each pair was visually checked against the remote image.
VERIFIED_BODY_IMAGE_IDS = {
    ('the-african-union-summit-mock-debate-2025', 'image.jpeg'): '258',
    ('the-school-debate-team-shines-in-nairobi', 'image.jpeg'): '345',
}

def web_name(base):
    return os.path.splitext(base)[0] + '.jpg'

def img_size(path):
    """Read intrinsic width and height from a local JPEG or PNG without extra dependencies."""
    try:
        with open(path, 'rb') as f:
            d = f.read(32)
            if d[:8] == b'\x89PNG\r\n\x1a\n':
                w, h = struct.unpack('>II', d[16:24])
                return w, h
            if d[:2] == b'\xff\xd8':
                f.seek(2)
                # Valid SOF markers: C0-C3, C5-C7, C9-CB, CD-CF.
                # C4 (DHT), C8 (JPG) and CC (DAC) are not SOF markers.
                sof_markers = set(range(0xC0, 0xD0)) - {0xC4, 0xC8, 0xCC}
                while True:
                    b = f.read(1)
                    if not b:
                        return None
                    if b != b'\xff':
                        continue
                    m = f.read(1)
                    while m == b'\xff':
                        m = f.read(1)
                    if not m:
                        return None
                    mv = m[0]
                    if mv in sof_markers:
                        f.read(3)
                        data = f.read(4)
                        if len(data) < 4:
                            return None
                        h, w = struct.unpack('>HH', data)
                        return w, h
                    if mv in (0xD8, 0xD9) or 0xD0 <= mv <= 0xD7:
                        continue
                    seg_data = f.read(2)
                    if len(seg_data) < 2:
                        return None
                    seg = struct.unpack('>H', seg_data)[0]
                    if seg < 2:
                        return None
                    f.seek(seg - 2, 1)
    except (OSError, struct.error):
        return None
    return None

def load():
    d = json.load(open(os.path.join(WS, 'content', 'posts.json'), encoding='utf-8'))
    man = json.load(open(os.path.join(WS, 'content', 'image-manifest.json'), encoding='utf-8'))
    return d, man

def fmt_date(iso):
    months = ['January','February','March','April','May','June','July','August','September','October','November','December']
    y, m, dd = iso[:4], int(iso[5:7]), int(iso[8:10])
    return f"{dd} {months[m-1]} {y}"

def clean_title(p):
    t = (p.get('title') or '').strip()
    t = html.unescape(t).replace('\u2019', '\u2019')
    if not t:
        # derive from first line of body (PTA report post has empty CMS title)
        for line in p['text'].split('\n'):
            line = line.strip()
            if len(line) > 20:
                t = line[:120]
                break
    return t

def primary_cat(p):
    names = [c['name'] for c in p['cats'] if c['name'] != 'Uncategorized']
    if names:
        return names[0]
    return 'Uncategorized'

def excerpt(p, n=210):
    t = re.sub(r'\[\[IMG:[^\]]*\]\]', '', p['text'])
    t = re.sub(r'\((https?://[^)]+)\)', '', t)
    t = re.sub(r'\*+', '', t).replace('_', '')
    t = ' '.join(t.split())
    return (t[:n].rsplit(' ', 1)[0] + '…') if len(t) > n else t

ICONS = {
 'phone': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/></svg>',
 'mail': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/></svg>',
 'pin': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>',
 'clock': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
 'menu': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="17" x2="20" y2="17"/></svg>',
 'arrow': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>',
 'cal': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>',
 'user': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>',
 'tag': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12.586 2.586A2 2 0 0 1 14 2h6a2 2 0 0 1 2 2v6a2 2 0 0 1-.586 1.414l-8.704 8.704a2.426 2.426 0 0 1-3.42 0l-6.704-6.704a2.426 2.426 0 0 1 0-3.42z"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/></svg>',
 'fb': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z"/></svg>',
 'x': '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>',
 'ig': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="20" rx="5"/><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/><line x1="17.5" y1="6.5" x2="17.51" y2="6.5"/></svg>',
 'tiktok': '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64 2.93 2.93 0 0 1 .88.13V9.4a6.84 6.84 0 0 0-1-.05A6.33 6.33 0 0 0 5 20.1a6.34 6.34 0 0 0 10.86-4.43v-7a8.16 8.16 0 0 0 4.77 1.52v-3.4a4.85 4.85 0 0 1-1-.1z"/></svg>',
 'in': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-2-2 2 2 0 0 0-2 2v7h-4v-7a6 6 0 0 1 6-6z"/><rect x="2" y="9" width="4" height="12"/><circle cx="4" cy="4" r="2"/></svg>',
 'wa': '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413z"/></svg>',
 'up': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>',
}

def header(active, prefix):
    nav = [
        ('index.html', 'Home'), ('about.html', 'About Us'), ('academics.html', 'Academics'),
        ('clubs.html', 'Clubs'), ('projects.html', 'Our Projects'), ('uneb-results.html', 'UNEB Results'),
        ('gallery.html', 'Photo Gallery'), ('news.html', 'News'),
    ]
    links = ''.join(f'<li><a href="{prefix}{u}" class="{"active" if u==active else ""}">{t}</a></li>' for u, t in nav)
    mlinks = ''.join(f'<a href="{prefix}{u}" class="{"active" if u==active else ""}">{t}</a>' for u, t in nav)
    return f"""<div class="topbar"><div class="wrap">
  <span class="tb-item">{ICONS['phone']}<a href="tel:+256414376935">+256 414 376935</a></span>
  <span class="tb-item">{ICONS['mail']}<a href="mailto:naggalamast@gmail.com">naggalamast@gmail.com</a></span>
  <span class="tb-right">
    <span class="tb-item">{ICONS['pin']} Kayunga Road &middot; 40km from Kampala</span>
    <span class="tb-item tb-hours">{ICONS['clock']} Mon&ndash;Fri: 8:00 a.m. &ndash; 5:00 p.m.</span>
  </span></div></div>
<header class="site-header"><div class="wrap header-in">
  <a class="brand" href="{prefix}index.html" >
    <img src="{prefix}assets/img/web/Logo-1.jpg" alt="St. Joseph's SSS Naggalama crest" width="54" height="54">
    <span class="brand-text"><span class="brand-name">St. Joseph&rsquo;s SS Naggalama</span><span class="brand-motto">Disciplined We Succeed</span></span>
  </a>
  <button class="nav-toggle" id="navToggle" aria-label="Open navigation menu" aria-expanded="false" aria-controls="mobilePanel">{ICONS['menu']}</button>
  <nav class="main-nav" aria-label="Main navigation"><ul class="nav-list">{links}<li class="nav-cta"><a href="{prefix}contact.html">Contact Us</a></li></ul></nav>
</div>
<div class="mobile-panel" id="mobilePanel"><div class="wrap">{mlinks}<a class="btn btn-gold" href="{prefix}contact.html">Contact Us</a></div></div>
</header>"""

def footer(prefix):
    return f"""<footer class="site-footer">
<div class="wrap footer-grid">
  <div class="footer-brand">
    <img src="{prefix}assets/img/web/Logo-1.jpg" alt="St. Joseph's SSS Naggalama crest" width="64" height="64">
    <div class="fname">St. Joseph&rsquo;s SSS Naggalama</div>
    <div class="fmotto">Disciplined We Succeed</div>
    <p>St. Joseph&rsquo;s Senior Secondary School Naggalama is a Catholic founded non-profit making private co-educational day and boarding school owned by the Registered Trustees of Lugazi Diocese. It was started in 1967 by Naggalama Parish.</p>
    <div class="socials">
      <a href="https://www.facebook.com/p/St-Joseph-Senior-Secondary-School-Naggalama-100083639580983/" target="_blank" rel="noopener" aria-label="Facebook">{ICONS['fb']}</a>
      <a href="https://x.com/StNagalama81845" target="_blank" rel="noopener" aria-label="X (Twitter)">{ICONS['x']}</a>
      <a href="https://www.instagram.com/ig.naggalama/" target="_blank" rel="noopener" aria-label="Instagram">{ICONS['ig']}</a>
      <a href="https://www.tiktok.com/discover/st-josephs-naggalama-secondary-school?lang=en" target="_blank" rel="noopener" aria-label="TikTok">{ICONS['tiktok']}</a>
      <a href="https://www.linkedin.com/school/st-joseph-s-s-s-s-naggalama/?originalSubdomain=ug" target="_blank" rel="noopener" aria-label="LinkedIn">{ICONS['in']}</a>
      <a href="https://wa.me/256700811715" target="_blank" rel="noopener" aria-label="WhatsApp">{ICONS['wa']}</a>
    </div>
  </div>
  <div><h3>About the School</h3><ul class="f-links">
    <li><a href="{prefix}about.html">About Us</a></li>
    <li><a href="{prefix}about.html#governing-body">Board of Governors</a></li>
    <li><a href="{prefix}clubs.html">Clubs &amp; Societies</a></li>
    <li><a href="{prefix}gallery.html">Photo Gallery</a></li>
    <li><a href="{prefix}contact.html">Contact Us</a></li>
  </ul></div>
  <div><h3>Academics &amp; News</h3><ul class="f-links">
    <li><a href="{prefix}academics.html">Academic Programmes</a></li>
    <li><a href="{prefix}uneb-results.html">UNEB Results</a></li>
    <li><a href="{prefix}projects.html">Our Projects</a></li>
    <li><a href="{prefix}news.html">School News</a></li>
    <li><a href="{prefix}contact.html#enquiry">Admissions Enquiries</a></li>
  </ul></div>
  <div><h3>Contact Us</h3><ul class="f-contact">
    <li>{ICONS['pin']}<span>Kayunga Road, 40km from Kampala<br>St. Joseph&rsquo;s SSS Naggalama</span></li>
    <li>{ICONS['phone']}<span><a href="tel:+256414376935">+256 414 376935</a></span></li>
    <li>{ICONS['mail']}<span><a href="mailto:naggalamast@gmail.com">naggalamast@gmail.com</a></span></li>
    <li>{ICONS['clock']}<span>Monday &ndash; Friday<br>8:00 a.m. &ndash; 5:00 p.m.</span></li>
  </ul></div>
</div>
<div class="footer-bottom"><div class="wrap">
  <span>&copy; <span id="yr">2026</span> St. Joseph&rsquo;s SS Naggalama &middot; Disciplined We Succeed</span>
  <span>Proudly powered by St. Joseph&rsquo;s SS Naggalama ICT Team</span>
</div></div>
</footer>
<button class="to-top" id="toTop" aria-label="Back to top">{ICONS['up']}</button>"""

def page_shell(title, desc, active, prefix, body, canonical_path='', og_image=None, og_type='website', jsonld=None):
    seo = seo_head(title, desc, canonical_path, og_image, og_type, jsonld)
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{html.escape(title)} — St. Joseph's SS Naggalama</title>
<meta name="description" content="{html.escape(desc, quote=True)}">
{seo}
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;600;700;800&family=Playfair+Display:ital,wght@0,600;0,700;1,600&display=swap" rel="stylesheet">
<link rel="icon" href="{prefix}assets/img/favicon/favicon.ico" sizes="any">
<link rel="icon" type="image/png" sizes="32x32" href="{prefix}assets/img/favicon/favicon-32x32.png">
<link rel="icon" type="image/png" sizes="16x16" href="{prefix}assets/img/favicon/favicon-16x16.png">
<link rel="apple-touch-icon" sizes="180x180" href="{prefix}assets/img/favicon/apple-touch-icon.png">
<link rel="stylesheet" href="{prefix}assets/css/styles.css">
</head>
<body>
<a class="skip-link" href="#main-content">Skip to main content</a>
{header(active, prefix)}
{body}
{footer(prefix)}
<script src="{prefix}assets/js/firebase/config.js"></script>
<script src="{prefix}assets/js/firebase/public-site.js"></script>
<script src="{prefix}assets/js/main.js"></script>
</body>
</html>
"""

def inline_md(text, man):
    """Escape, then restore light emphasis/links from the plain-text export."""
    s = html.escape(text)
    # links written as  Text (https://...)  in export
    s = re.sub(r'([^\n(&lt;]{2,120}?)\s*\((https?://[^)\s]+)\)',
               r'<a href="\2" target="_blank" rel="noopener">\1</a>', s)
    s = re.sub(r'\*([^*]{2,300}?)\*', r'<strong>\1</strong>', s)
    s = re.sub(r'_([^_]{2,300}?)_', r'<em>\1</em>', s)
    s = re.sub(r'(?<![\w@.]) ((?:[\w.+-]+@[\w-]+\.[\w.]+))', r' <a href="mailto:\1">\1</a>', s)
    return s

def local_image_file(local):
    return os.path.join(WS, 'assets', 'img', 'web', web_name(local))

def find_local_image(url, man, slug=None):
    """Resolve a remote image to a verified local manifest file, or None.

    Exact basename stems win. A unique local filename with its manifest ID as a
    numeric prefix also matches (for example 61-In-another-view.jpg). If several
    prefixed files share the same stripped stem, only an explicitly verified
    slug/basename mapping may choose one; otherwise the caller keeps the remote
    fallback instead of guessing.
    """
    base = urllib.parse.unquote(url.split('/')[-1].split('?')[0])
    target = os.path.splitext(base)[0].lower()
    if not target:
        return None
    exact = []
    prefixed = []
    for key, name in man.items():
        if not os.path.isfile(local_image_file(name)):
            continue
        stem = os.path.splitext(os.path.basename(name))[0]
        if stem.lower() == target:
            exact.append((key, name))
            continue
        prefix = f'{key}-'
        if stem.startswith(prefix) and stem[len(prefix):].lower() == target:
            prefixed.append((key, name))
    if len(exact) == 1:
        return exact[0][1]
    if exact:
        return None
    if len(prefixed) == 1:
        return prefixed[0][1]
    match_id = VERIFIED_BODY_IMAGE_IDS.get(((slug or '').lower(), base.lower()))
    if match_id:
        for key, name in prefixed:
            if key == str(match_id):
                return name
    return None

def img_figure(url, alt, man, prefix, slug=None):
    local = find_local_image(url, man, slug)
    if local:
        src = f"{prefix}assets/img/web/{web_name(local)}"
    else:
        src = url  # fallback: original URL
    a = html.escape(alt or '', quote=True)
    dims = ''
    if local:
        sz = img_size(local_image_file(local))
        if sz:
            dims = f' width="{sz[0]}" height="{sz[1]}"'
    return f'<figure><img src="{src}" alt="{a}"{dims} loading="lazy"></figure>'

def render_body(text, man, prefix, slug=None):
    blocks = [b.strip() for b in text.split('\n\n') if b.strip()]
    out = []
    i = 0
    n = len(blocks)
    while i < n:
        b = blocks[i]
        # image-only or image-leading block
        imgs = re.findall(r'\[\[IMG:([^|\]]*)\|([^\]]*)\]\]', b)
        if imgs and len(b.replace('[[IMG:', '').split(']]')[0]) < 4000 and b.count('[[IMG:') >= 1 and re.sub(r'\[\[IMG:[^\]]*\]\]', '', b).strip() == '':
            for u, alt in imgs:
                out.append(img_figure(u.strip(), alt.strip(), man, prefix, slug))
            i += 1
            continue
        if b.startswith('### '):
            out.append(f"<h2>{inline_md(b[4:].strip(), man)}</h2>")
            i += 1
            continue
        # list block: consecutive lines starting with '- '
        lines = b.split('\n')
        if all((ln.strip().startswith('- ') or ln.strip() == '') for ln in lines if ln.strip()):
            items = [ln.strip()[2:] for ln in lines if ln.strip().startswith('- ')]
            if items:
                out.append('<ul>' + ''.join(f'<li>{inline_md(it, man)}</li>' for it in items) + '</ul>')
                i += 1
                continue
        # mixed block containing images mid-text: split around markers
        if '[[IMG:' in b:
            parts = re.split(r'(\[\[IMG:[^\]]*\]\])', b)
            for part in parts:
                part = part.strip()
                if not part:
                    continue
                m = re.match(r'\[\[IMG:([^|\]]*)\|([^\]]*)\]\]', part)
                if m and len(part) < 1200:
                    out.append(img_figure(m.group(1).strip(), m.group(2).strip(), man, prefix, slug))
                else:
                    cleaned = re.sub(r'\[\[IMG:[^\]]*\]\]', '', part).strip()
                    if cleaned:
                        out.append(f'<p>{inline_md(cleaned, man)}</p>')
            i += 1
            continue
        out.append(f'<p>{inline_md(b, man)}</p>')
        i += 1
    return '\n'.join(out)

def feat_local(p, man):
    mid = FEAT.get(p['slug'])
    if mid and str(mid) in man and os.path.isfile(local_image_file(man[str(mid)])):
        return man[str(mid)]
    m = re.search(r'\[\[IMG:([^|\]]+)\|', p['text'])
    if m:
        return find_local_image(m.group(1), man, p.get('slug'))
    return None

def main():
    d, man = load()
    posts = d['posts']
    os.makedirs(os.path.join(WS, 'articles'), exist_ok=True)

    # --- article pages ---
    for idx, p in enumerate(posts):
        title = clean_title(p)
        cat = primary_cat(p)
        local = feat_local(p, man)
        hero = ''
        if local:
            _hs = img_size(os.path.join(WS, 'assets', 'img', 'web', web_name(local)))
            _ha = f' width="{_hs[0]}" height="{_hs[1]}"' if _hs else ''
            hero = f'<img class="article-hero-img" src="../assets/img/web/{web_name(local)}" alt="{html.escape(title, quote=True)}"{_ha}>'
        body_html = render_body(p['text'], man, '../', p['slug'])
        cats_str = ', '.join(c['name'] for c in p['cats'])
        body = f"""
<main id="main-content">
<section class="page-hero"><div class="wrap">
  <nav class="breadcrumb" aria-label="Breadcrumb"><a href="../index.html">Home</a><span class="sep">/</span><a href="../news.html">News</a><span class="sep">/</span><span>{html.escape(cat)}</span></nav>
  <div class="article-wrap">
    <div class="article-head">
      <span class="chip gold">{html.escape(cat)}</span>
      <h1 style="margin-top:.7em">{html.escape(title)}</h1>
      <div class="article-meta">
        <span>{ICONS['user']} Andrew Kutesakwe</span>
        <span>{ICONS['cal']} {fmt_date(p['date'])}</span>
        <span>{ICONS['tag']} {html.escape(cats_str)}</span>
      </div>
    </div>
  </div>
</div></section>
<section class="section tight"><div class="wrap">
  <div class="article-wrap">
    {hero}
    <article class="article-body">
{body_html}
      <div class="article-signoff">Disciplined We Succeed &mdash; St. Joseph&rsquo;s SSS Naggalama</div>
    </article>
    <div style="margin-top:2.6em"><a class="btn btn-outline" href="../news.html">Back to all news {ICONS['arrow']}</a></div>
  </div>
</div></section>
</main>"""
        desc = excerpt(p, 160)
        canonical = f"articles/{p['slug']}.html"
        og_image = abs_url(f"assets/img/web/{web_name(local)}") if local else DEFAULT_OG_IMAGE
        jsonld = article_jsonld(title, desc, abs_url(canonical), og_image, p['date'][:10])
        with open(os.path.join(WS, 'articles', p['slug'] + '.html'), 'w', encoding='utf-8') as f:
            f.write(page_shell(title, desc, 'news.html', '../', body,
                               canonical_path=canonical, og_image=og_image,
                               og_type='article', jsonld=jsonld))
        print('article:', p['slug'])

    # --- news index ---
    counts = {}
    for p in posts:
        for c in p['cats']:
            counts[c['name']] = counts.get(c['name'], 0) + 1
    named = [c for c in counts if c != 'Uncategorized' and counts[c] > 0]
    named.sort(key=lambda c: -counts[c])
    filter_defs = [('all', 'All News')] + [(c, c) for c in named] + [('Uncategorized', 'Uncategorized')]
    fbtns = ''.join(f'<button type="button" class="fbtn{" active" if v=="all" else ""}" data-filter="{html.escape(v, quote=True)}" aria-pressed="{"true" if v=="all" else "false"}">{html.escape(t)}</button>' for v, t in filter_defs)
    cards = []
    for p in posts:
        title = clean_title(p)
        cat = primary_cat(p)
        local = feat_local(p, man)
        img = f'assets/img/thumb/{web_name(local)}' if local else 'assets/img/web/Logo-1.jpg'
        imgfull = f'assets/img/web/{web_name(local)}' if local else 'assets/img/web/Logo-1.jpg'
        thumb_file = os.path.join(WS, 'assets', 'img', 'thumb', web_name(local)) if local else os.path.join(WS, 'assets', 'img', 'web', 'Logo-1.jpg')
        thumb_sz = img_size(thumb_file)
        img_dims = f' width="{thumb_sz[0]}" height="{thumb_sz[1]}"' if thumb_sz else ''
        cats_csv = ','.join(c['name'] for c in p['cats'])
        search_key = html.escape((title + ' ' + cats_csv + ' ' + excerpt(p, 400)).lower(), quote=True)
        cards.append(f"""<article class="post-card" data-cat="{html.escape(cats_csv, quote=True)}" data-search="{search_key}">
  <a class="ph" href="articles/{p['slug']}.html"><img src="{img}" data-full="{imgfull}" alt="{html.escape(title, quote=True)}"{img_dims} loading="lazy"></a>
  <div class="pb"><span class="chip">{html.escape(cat)}</span>
    <h3><a href="articles/{p['slug']}.html">{html.escape(title)}</a></h3>
    <p class="ex">{html.escape(excerpt(p))}</p>
    <div class="post-meta"><span>{ICONS['cal']} {fmt_date(p['date'])}</span><span>Andrew Kutesakwe</span></div>
  </div></article>""")
    body = f"""
<main id="main-content">
<section class="page-hero"><div class="wrap">
  <nav class="breadcrumb" aria-label="Breadcrumb"><a href="index.html">Home</a><span class="sep">/</span><span>News</span></nav>
  <p class="eyebrow">The Naggalama Times &middot; School News</p>
  <h1>News &amp; Announcements</h1>
  <p class="lede">Stories from campus &mdash; academic conferences, sports seasons, celebrations and student achievements from St.&nbsp;Joseph&rsquo;s Senior Secondary School Naggalama.</p>
</div></section>
<section class="section"><div class="wrap">
  <h2 class="sr-only">Latest news and announcements</h2>
  <div class="filterbar" role="group" aria-label="Filter news by category">{fbtns}
    <div class="searchbox">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
      <input type="search" id="newsSearch" placeholder="Search news&hellip;" aria-label="Search news">
    </div>
  </div>
  <div class="news-grid" id="newsGrid">
{''.join(cards)}
  </div>
  <div class="empty-state" id="newsEmpty" style="display:none;margin-top:2em">
    <h3>No articles match your search</h3>
    <p>Try a different keyword, or browse another category above.</p>
  </div>
</div></section>
</main>"""
    with open(os.path.join(WS, 'news.html'), 'w', encoding='utf-8') as f:
        f.write(page_shell('News & Announcements', 'News, announcements and stories from St. Joseph\'s Senior Secondary School Naggalama, covering academics, sports, school events and student achievements.', 'news.html', '', body, canonical_path='news.html'))
    with open(os.path.join(WS, 'sitemap.xml'), 'w', encoding='utf-8') as f:
        f.write(sitemap_xml(posts))
    print('news.html written with', len(posts), 'articles')
    print('sitemap.xml written with', len(posts) + 9, 'urls')

if __name__ == '__main__':
    main()
