import assert from "node:assert/strict";
import { access, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

const root = process.cwd();
const SITE = "https://joshkb90.github.io/st-josephs-sss-naggalama/";
const publicPages = [
  "index.html", "about.html", "academics.html", "clubs.html", "projects.html",
  "uneb-results.html", "gallery.html", "news.html", "contact.html"
];

const read = (file) => readFile(path.join(root, file), "utf8");
const head = (html) => html.slice(html.indexOf("<head>"), html.indexOf("</head>"));

test("robots.txt allows crawling, blocks the staff portal and points to the sitemap", async () => {
  const robots = await read("robots.txt");
  assert.match(robots, /^User-agent: \*/m);
  assert.match(robots, /^Allow: \//m);
  assert.match(robots, /^Disallow: \/admin\/$/m);
  assert.match(robots, new RegExp(`^Sitemap: ${SITE}sitemap\\.xml$`, "m"));
});

test("sitemap.xml lists every public page and static article with valid absolute URLs", async () => {
  const xml = await read("sitemap.xml");
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(xml, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  const articles = (await readdir(path.join(root, "articles")))
    .filter((name) => name.endsWith(".html"))
    .map((name) => `articles/${name}`);
  const expected = publicPages.map((page) => (page === "index.html" ? SITE : SITE + page))
    .concat(articles.map((article) => SITE + article));
  for (const url of expected) assert.ok(locs.includes(url), `missing ${url}`);
  for (const url of locs) {
    assert.ok(url.startsWith(SITE), `unexpected origin: ${url}`);
    const rel = url.slice(SITE.length) || "index.html";
    assert.equal(rel.includes("admin/"), false, `admin page listed: ${url}`);
    await access(path.join(root, rel));
  }
  assert.equal(new Set(locs).size, locs.length, "sitemap URLs are unique");
  for (const lastmod of [...xml.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)].map((m) => m[1])) {
    assert.match(lastmod, /^\d{4}-\d{2}-\d{2}$/);
  }
});

test("every public page has a canonical URL and social sharing metadata", async () => {
  for (const page of publicPages) {
    const html = await read(page);
    const h = head(html);
    const url = page === "index.html" ? SITE : SITE + page;
    assert.match(h, /<title>[^<]+<\/title>/, `${page} title`);
    assert.match(h, /<meta name="description" content="[^"]+"/, `${page} description`);
    assert.match(h, new RegExp(`<link rel="canonical" href="${url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}">`), `${page} canonical`);
    assert.match(h, /<meta property="og:title" content="[^"]+"/, `${page} og:title`);
    assert.match(h, /<meta property="og:description" content="[^"]+"/, `${page} og:description`);
    assert.match(h, new RegExp(`<meta property="og:url" content="${url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}">`), `${page} og:url`);
    assert.match(h, /<meta property="og:image" content="https:\/\/[^"]+"/, `${page} og:image`);
    assert.match(h, /<meta name="twitter:card" content="summary_large_image">/, `${page} twitter card`);
    assert.doesNotMatch(h, /<meta name="robots" content="noindex/, `${page} should be indexable`);
  }
});

test("static article pages have canonical URLs and valid NewsArticle structured data", async () => {
  const files = (await readdir(path.join(root, "articles"))).filter((n) => n.endsWith(".html"));
  for (const file of files) {
    const html = await read(`articles/${file}`);
    const h = head(html);
    const url = `${SITE}articles/${file}`;
    assert.match(h, new RegExp(`<link rel="canonical" href="${url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}">`), `${file} canonical`);
    assert.match(h, /<meta property="og:type" content="article">/, `${file} og:type`);
    assert.match(h, /<meta property="og:image" content="https:\/\/[^"]+"/, `${file} og:image`);
    const blocks = [...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    assert.equal(blocks.length, 1, `${file} json-ld count`);
    const data = JSON.parse(blocks[0][1]);
    assert.equal(data["@context"], "https://schema.org");
    assert.equal(data["@type"], "NewsArticle");
    assert.ok(data.headline && data.datePublished && data.author && data.publisher, `${file} fields`);
    assert.equal(data.mainEntityOfPage["@id"], url);
  }
});

test("homepage structured data is valid School JSON-LD", async () => {
  const html = await read("index.html");
  const blocks = [...head(html).matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.equal(blocks.length, 1);
  const data = JSON.parse(blocks[0][1]);
  assert.equal(data["@context"], "https://schema.org");
  assert.equal(data["@type"], "School");
  assert.equal(data.name, "St. Joseph's Senior Secondary School Naggalama");
  assert.equal(data.url, SITE);
  assert.equal(data.address["@type"], "PostalAddress");
});

test("dynamic article preview and staff portal pages stay noindex", async () => {
  const article = await read("article.html");
  assert.match(head(article), /<meta name="robots" content="noindex, follow">/);
  assert.doesNotMatch(head(article), /rel="canonical"/);
  const adminFiles = (await readdir(path.join(root, "admin"))).filter((n) => n.endsWith(".html"));
  for (const file of adminFiles) {
    const html = await read(`admin/${file}`);
    assert.match(head(html), /<meta name="robots" content="noindex, follow">/, `admin/${file}`);
  }
});

test("internal links and page assets resolve to local files", async () => {
  const articleFiles = (await readdir(path.join(root, "articles")))
    .filter((n) => n.endsWith(".html")).map((n) => `articles/${n}`);
  const pages = [...publicPages, ...articleFiles];
  for (const page of pages) {
    const html = await read(page);
    const baseDir = path.dirname(path.join(root, page));
    const refs = [...html.matchAll(/\b(?:href|src)="([^"]+)"/g)].map((m) => m[1]);
    for (const raw of refs) {
      if (/^(?:https?:|mailto:|tel:|data:|#|\/\/)/.test(raw)) continue;
      const clean = raw.split("#")[0].split("?")[0];
      if (!clean) continue;
      const target = clean.startsWith("/")
        ? path.join(root, clean.slice(1))
        : path.resolve(baseDir, clean);
      assert.ok(target.startsWith(root), `${page}: ref escapes project: ${raw}`);
      await access(target).catch(() => {
        assert.fail(`${page}: broken link ${raw}`);
      });
    }
  }
});

test("local images in public pages declare width and height attributes", async () => {
  const articleFiles = (await readdir(path.join(root, "articles")))
    .filter((n) => n.endsWith(".html")).map((n) => `articles/${n}`);
  for (const page of [...publicPages, ...articleFiles]) {
    const html = await read(page);
    for (const tag of html.match(/<img\b[^>]*>/g) || []) {
      if (!/\bsrc="[^"]+"/.test(tag)) continue;
      assert.match(tag, /\bwidth="\d+"/, `${page}: width missing in ${tag.slice(0, 90)}`);
      assert.match(tag, /\bheight="\d+"/, `${page}: height missing in ${tag.slice(0, 90)}`);
    }
  }
});
