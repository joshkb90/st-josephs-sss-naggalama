import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const root = process.cwd();
const script = await readFile(path.join(root, "assets/js/firebase/public-site.js"), "utf8");

class Element {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.attributes = {};
    this.className = "";
    this.parentNode = null;
    this.textContent = "";
  }

  setAttribute(name, value) { this.attributes[name] = String(value); }

  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  insertBefore(child) { return this.appendChild(child); }

  remove() {
    if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((item) => item !== this);
  }

  querySelector(selector) {
    const className = selector.slice(1);
    if (this.className.split(/\s+/).includes(className)) return this;
    for (const child of this.children) {
      const match = child.querySelector(selector);
      if (match) return match;
    }
    return null;
  }
}

function runPublicSite(scriptUrl) {
  const body = new Element("body");
  const topbar = new Element("div");
  topbar.className = "wrap";
  const right = new Element("span");
  right.className = "tb-right";
  topbar.appendChild(right);
  const header = new Element("header");
  header.parentNode = body;
  const document = {
    body,
    currentScript: { src: scriptUrl },
    querySelector(selector) {
      if (selector === ".topbar .wrap") return topbar;
      if (selector === ".site-header") return header;
      return null;
    },
    getElementById() { return null; },
    createElement(tagName) { return new Element(tagName); },
    createElementNS(_namespace, tagName) { return new Element(tagName); }
  };
  const window = {
    NAG_BK_FIREBASE_CONFIG: {},
    dispatchEvent() {},
    location: new URL(scriptUrl)
  };
  const context = { document, window, URL, Promise, console };
  vm.runInNewContext(script, context, { filename: "public-site.js" });
  return { document, topbar, right };
}

async function htmlFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await htmlFiles(fullPath));
    else if (entry.isFile() && entry.name.endsWith(".html")) files.push(fullPath);
  }
  return files;
}

test("shared public script adds an accessible login link under the GitHub Pages base path", () => {
  const { topbar, right } = runPublicSite("https://school.github.io/st-josephs-sss-naggalama/assets/js/firebase/public-site.js");
  const link = topbar.querySelector(".tb-staff-portal");

  assert.ok(link);
  assert.equal(link.href, "https://school.github.io/st-josephs-sss-naggalama/admin/login.html");
  assert.equal(link.attributes["aria-label"], "Staff Portal sign in");
  assert.equal(link.children[0].attributes["aria-hidden"], "true");
  assert.equal(link.children[1].textContent, "Staff Portal");

  runPublicSite("https://school.github.io/st-josephs-sss-naggalama/articles/academic-excellence.html");
  vm.runInNewContext(script, {
    document: {
      ...makeDocument(topbar, right, "https://school.github.io/st-josephs-sss-naggalama/assets/js/firebase/public-site.js"),
      body: new Element("body")
    },
    window: { NAG_BK_FIREBASE_CONFIG: {}, dispatchEvent() {} },
    URL,
    Promise,
    console
  });
  assert.equal(right.children.filter((child) => child.className.includes("tb-staff-portal")).length, 1);
});

function makeDocument(topbar, right, scriptUrl) {
  return {
    currentScript: { src: scriptUrl },
    querySelector(selector) { return selector === ".topbar .wrap" ? topbar : null; },
    getElementById() { return null; },
    createElement(tagName) { return new Element(tagName); },
    createElementNS(_namespace, tagName) { return new Element(tagName); }
  };
}

test("every public page with a top information bar loads the shared portal script", async () => {
  const rootEntries = await readdir(root, { withFileTypes: true });

  const rootHtmlFiles = rootEntries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".html"))
    .map((entry) => path.join(root, entry.name));

  const files = [
    ...rootHtmlFiles,
    ...await htmlFiles(path.join(root, "articles"))
  ];
  const topbarPages = [];
  for (const file of files) {
    const html = await readFile(file, "utf8");
    if (!/class=["'][^"']*\btopbar\b/.test(html)) continue;
    topbarPages.push(file);
    assert.match(html, /public-site\.js/, path.relative(root, file));
  }
  assert.ok(topbarPages.length > 0);
});

test("topbar styles retain wrapping, a visible focus indicator, and a non-wrapping portal label", async () => {
  const css = await readFile(path.join(root, "assets/css/styles.css"), "utf8");
  assert.match(css, /\.topbar \.wrap\{[^}]*flex-wrap:wrap/);
  assert.match(css, /\.topbar \.tb-staff-portal\{[^}]*white-space:nowrap/);
  assert.match(css, /\.topbar \.tb-staff-portal:focus-visible\{[^}]*outline:/);
});
