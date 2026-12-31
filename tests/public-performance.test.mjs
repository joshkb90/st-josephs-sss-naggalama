import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const root = process.cwd();
const css = await readFile(path.join(root, "assets/css/styles.css"), "utf8");
const mainJs = await readFile(path.join(root, "assets/js/main.js"), "utf8");
const publicSite = await readFile(path.join(root, "assets/js/firebase/public-site.js"), "utf8");
const articleHtml = await readFile(path.join(root, "article.html"), "utf8");

const config = {
  apiKey: "test-key",
  authDomain: "test.firebaseapp.com",
  projectId: "test-project",
  appId: "1:test:web:test",
  workerUrl: "https://worker.example"
};

function runPage(pathname, options = {}) {
  const events = [];
  const document = {
    currentScript: null,
    body: null,
    documentElement: { classList: { add() {} }, style: { setProperty() {} } },
    querySelector() { return null; },
    getElementById() { return null; },
    createElement() { return { setAttribute() {}, appendChild() {}, style: {}, innerHTML: "", textContent: "" }; },
    createElementNS() { return this.createElement(); }
  };
  const window = {
    NAG_BK_FIREBASE_CONFIG: options.cfg || config,
    location: new URL("https://school.github.io/st-josephs-sss-naggalama/" + pathname),
    dispatchEvent(event) { events.push(event); }
  };
  const context = {
    window,
    document,
    console: { error() {}, log() {} },
    Promise,
    URL,
    fetch: options.fetchImpl,
    CustomEvent: function (type, init) {
      this.type = type;
      this.detail = init && init.detail;
    }
  };
  vm.runInNewContext(publicSite, context, { filename: "public-site.js" });
  const backend = window.NaggalamaBackend;
  // The Firebase SDK cannot load inside this VM; suppress the expected rejection.
  if (backend && backend.readyPromise) backend.readyPromise.catch(() => {});
  return { backend, events };
}

test("reveal content stays visible by default and hides only after JS enables the observer", () => {
  assert.match(css, /\.reveal\{opacity:1;transform:none/);
  assert.match(css, /\.js-reveal \.reveal\{opacity:0;transform:translateY\(22px\)\}/);
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{\.reveal,\.js-reveal \.reveal\{opacity:1;transform:none;transition:none\}/);
  assert.match(mainJs, /document\.documentElement\.classList\.add\("js-reveal"\)/);
  const observeAt = mainJs.indexOf("io.observe(el)");
  const hideAt = mainJs.indexOf('classList.add("js-reveal")');
  assert.ok(observeAt > -1 && hideAt > observeAt, "observer must be active before js-reveal is added");
  assert.match(mainJs, /catch \(e\) \{\s*revealEls\.forEach\(function \(el\) \{ el\.classList\.add\("in"\); \}\);/);
});

test("unused announcement settings are no longer fetched", () => {
  assert.doesNotMatch(publicSite, /"contact", "socials", "footer", "homepage", "announcement"/);
  assert.doesNotMatch(publicSite, /site_settings\/announcement/);
  const news = runPage("news.html");
  assert.deepEqual([...news.backend.features.settings], ["contact", "socials", "footer"]);
  assert.equal(news.backend.features.settings.includes("announcement"), false);
});

test("homepage settings are scoped to the homepage only", () => {
  const index = runPage("");
  assert.deepEqual([...index.backend.features.settings], ["contact", "socials", "footer", "homepage"]);
  assert.equal(index.backend.features.homepage, true);

  for (const page of ["news.html", "gallery.html", "article.html"]) {
    const result = runPage(page);
    assert.equal(result.backend.features.homepage, false, page);
    assert.equal(result.backend.features.settings.includes("homepage"), false, page);
  }
});

test("static article pages and content-only pages do not initialise Firebase", () => {
  for (const page of ["articles/269-2.html", "about.html", "contact.html", "uneb-results.html"]) {
    const { backend } = runPage(page);
    assert.equal(backend.features.firebase, false, page);
    assert.equal(backend.readyPromise, null, page);
    assert.equal(backend.firebaseStatus, "static", page);
    assert.equal(typeof backend.submitEnquiry, "function", page);
    assert.equal(typeof backend.articleHref, "function", page);
  }
});

test("news and gallery pages keep their own backend features enabled", () => {
  const news = runPage("news.html");
  assert.equal(news.backend.features.firebase, true);
  assert.equal(news.backend.features.news, true);
  assert.equal(news.backend.features.gallery, false);
  assert.ok(news.backend.readyPromise);

  const gallery = runPage("gallery.html");
  assert.equal(gallery.backend.features.firebase, true);
  assert.equal(gallery.backend.features.gallery, true);
  assert.equal(gallery.backend.features.news, false);
  assert.ok(gallery.backend.readyPromise);

  const index = runPage("");
  assert.equal(index.backend.features.firebase, true);
  assert.equal(index.backend.features.gallery, true);
  assert.equal(index.backend.features.news, false);

  assert.match(publicSite, /if \(features\.news && document\.getElementById\("newsGrid"\)\)/);
  assert.match(publicSite, /if \(features\.gallery && galGrid && workerUrl\)/);
  assert.match(publicSite, /if \(features\.announcements\) observeFirebaseRead\("announcements"/);
});

test("article.html keeps the same-tick readyPromise and loadArticle contract", () => {
  const article = runPage("article.html");
  assert.equal(article.backend.features.firebase, true);
  assert.ok(article.backend.readyPromise);
  assert.equal(typeof article.backend.loadArticle, "function");
  assert.ok(articleHtml.indexOf("public-site.js") < articleHtml.indexOf("backend.loadArticle(slug)"));
  assert.match(articleHtml, /backend\.loadArticle\(slug\)/);
  assert.match(articleHtml, /setTimeout\(function \(\) \{ fail\(/);
});

test("enquiry submission works through the Worker without Firestore", async () => {
  let request = null;
  const { backend } = runPage("contact.html", {
    fetchImpl(url, options) {
      request = { url, options };
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true }) });
    }
  });
  assert.equal(backend.firebaseStatus, "static");
  assert.equal(backend.readyPromise, null);
  assert.equal(backend.workerConfigured, true);
  assert.equal(backend.configured, true);
  const result = await backend.submitEnquiry({ name: "Test", message: "Hello", website: "" });
  assert.equal(result.ok, true);
  assert.equal(request.url, "https://worker.example/enquiries");
  assert.equal(request.options.method, "POST");
});
