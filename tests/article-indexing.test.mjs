import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const root = process.cwd();
const articleHtml = await readFile(path.join(root, "article.html"), "utf8");
const supabaseSource = await readFile(path.join(root, "assets/js/supabase-client.js"), "utf8");
const firebaseSource = await readFile(path.join(root, "assets/js/firebase/public-site.js"), "utf8");
const staticSlugs = (await readdir(path.join(root, "articles")))
  .filter((name) => name.endsWith(".html"))
  .map((name) => name.slice(0, -5))
  .sort();

function loadSupabaseBackend() {
  const window = { NAG_BK_CONFIG: {} };
  const document = { readyState: "loading", addEventListener() {} };
  vm.runInNewContext(supabaseSource, { window, document, console, Promise, URL });
  return window.NaggalamaBackend;
}

function loadFirebaseBackend() {
  const window = { NAG_BK_FIREBASE_CONFIG: {}, dispatchEvent() {} };
  const document = {
    currentScript: null,
    body: null,
    querySelector() { return null; },
    getElementById() { return null; }
  };
  vm.runInNewContext(firebaseSource, { window, document, console, Promise, URL });
  return window.NaggalamaBackend;
}

test("article.html has a static noindex, follow robots meta tag", () => {
  const head = articleHtml.slice(articleHtml.indexOf("<head>"), articleHtml.indexOf("</head>"));
  assert.match(head, /<meta name="robots" content="noindex, follow">/);
  assert.doesNotMatch(head, /<script/);
});

test("article.html introduces no static canonical tag", () => {
  assert.doesNotMatch(articleHtml, /rel=["']canonical["']/i);
  assert.doesNotMatch(supabaseSource, /canonical/i);
  assert.doesNotMatch(firebaseSource, /canonical/i);
});

test("both article clients embed the actual static article inventory", () => {
  for (const backend of [loadSupabaseBackend(), loadFirebaseBackend()]) {
    assert.deepEqual(Object.keys(backend.staticArticleSlugs).sort(), staticSlugs);
  }
});

test("known static slugs resolve to their article HTML files", () => {
  for (const backend of [loadSupabaseBackend(), loadFirebaseBackend()]) {
    for (const slug of staticSlugs) {
      assert.equal(backend.articleHref(slug), `articles/${slug}.html`, slug);
    }
  }
});

test("unknown and CMS-only slugs retain the dynamic article fallback", () => {
  for (const backend of [loadSupabaseBackend(), loadFirebaseBackend()]) {
    for (const slug of ["cms-only-article", "audit-missing-article", "new-cms-post-2027"]) {
      assert.equal(backend.articleHref(slug), `article.html?slug=${slug}`);
    }
  }
});

test("unsafe and malformed slugs never produce a static path", () => {
  const unsafeSlugs = [
    "../secret", "../../etc/passwd", "a/b", "269-2/../hello-world", "269-2?x=1", "269-2#x",
    "HELLO-WORLD", "hello world", "hello-world.html", "\\..\\secret", ".."
  ];
  for (const backend of [loadSupabaseBackend(), loadFirebaseBackend()]) {
    for (const slug of unsafeSlugs) {
      const href = backend.articleHref(slug);
      assert.ok(href.startsWith("article.html?slug="), `${slug} -> ${href}`);
      assert.equal(href.split("?")[0], "article.html", `${slug} -> ${href}`);
      assert.equal(href.startsWith("articles/"), false, `${slug} -> ${href}`);
    }
    assert.equal(backend.articleHref(""), "article.html?slug=");
    assert.equal(backend.articleHref(null), "article.html?slug=");
    assert.equal(backend.articleHref(undefined), "article.html?slug=");
  }
});

test("article cards keep their card markup and use the resolved href", () => {
  for (const source of [supabaseSource, firebaseSource]) {
    assert.match(source, /var href = articleHref\(a\.slug\);/);
    assert.match(source, /class=\\?"post-card\\?"/);
    assert.doesNotMatch(source, /var href = "article\.html\?slug="/);
  }
});
