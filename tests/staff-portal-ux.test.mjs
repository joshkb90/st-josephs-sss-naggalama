import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const root = process.cwd();
const dashboardScript = await readFile(path.join(root, "admin/assets/dashboard.js"), "utf8");
const adminJs = await readFile(path.join(root, "admin/assets/admin.js"), "utf8");
const adminCss = await readFile(path.join(root, "admin/assets/admin.css"), "utf8");
const dashboardHtml = await readFile(path.join(root, "admin/index.html"), "utf8");
const loginHtml = await readFile(path.join(root, "admin/login.html"), "utf8");
const authService = await readFile(path.join(root, "assets/js/firebase/auth-service.mjs"), "utf8");

function loadDashboardModel() {
  const window = {};
  vm.runInNewContext(dashboardScript, { window }, { filename: "dashboard.js" });
  assert.equal(typeof window.NaggalamaDashboard.computeDashboardStats, "function");
  const compute = window.NaggalamaDashboard.computeDashboardStats;
  return {
    computeDashboardStats: (...args) => JSON.parse(JSON.stringify(compute(...args)))
  };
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

test("public mobile header has no stray chevron text or white strip before the blue topbar", async () => {
  const entries = await readdir(root, { withFileTypes: true });
  const files = [
    ...entries.filter((entry) => entry.isFile() && entry.name.endsWith(".html"))
      .map((entry) => path.join(root, entry.name)),
    ...await htmlFiles(path.join(root, "articles"))
  ];
  let checked = 0;
  for (const file of files) {
    const html = await readFile(file, "utf8");
    if (!/class=["'][^"']*\btopbar\b/.test(html)) continue;
    checked++;
    const relative = path.relative(root, file);
    assert.doesNotMatch(html, /<\/script>>/, relative);
    assert.doesNotMatch(html, /">>/, relative);
    assert.match(
      html,
      /<body>\s*<a class="skip-link" href="#main-content">Skip to main content<\/a>\s*<div class="topbar">/,
      `${relative} must start the page with the blue topbar after the skip link`
    );
    assert.match(html, /public-site\.js/, relative);
  }
  assert.ok(checked >= 8, "all public pages with a topbar must be checked");
  const css = await readFile(path.join(root, "assets/css/styles.css"), "utf8");
  assert.match(css, /\.topbar\{background:var\(--deep\)/);
});

test("existing authenticated users are sent to the dashboard before the login form is shown", () => {
  assert.match(loginHtml, /<body data-page="login" class="login-body auth-pending">/);
  assert.match(loginHtml, /class="login-checking"/);
  assert.match(adminCss, /\.login-body\.auth-pending \.login-page\{display:none\}/);
  assert.match(adminCss, /\.login-body\.auth-pending \.login-checking\{display:flex/);
  assert.match(adminJs, /authApi\.getSession\(\)\.then\(function \(session\) \{\s*if \(session && session\.role\) \{\s*window\.location\.replace\("index\.html"\);\s*return;\s*\}\s*document\.body\.classList\.remove\("auth-pending"\);/);
  assert.match(authService, /await auth\.authStateReady\(\);\s*const user = auth\.currentUser;/);
});

test("unauthenticated users still see login and protected portal content stays hidden until role validation", () => {
  assert.match(loginHtml, /id="loginForm"/);
  assert.match(loginHtml, /id="loginEmail"/);
  assert.match(loginHtml, /id="loginPass"/);
  assert.match(adminJs, /document\.body\.classList\.remove\("auth-pending"\);\s*reportAuthFailure\("session restore", error\)/);
  assert.match(adminJs, /authApi\.getSession\(function \(stage\)/);
  assert.match(adminJs, /if \(!session \|\| !session\.role\) \{\s*reportLoginRedirect/);
  assert.match(adminJs, /if \(!profile\) return;/);
  assert.match(adminCss, /body\.auth-pending \.admin-shell\{visibility:hidden\}/);
  assert.match(dashboardHtml, /<body data-page="dashboard" class="auth-pending">/);
  const sessionCheck = adminJs.indexOf("authApi.getSession(function (stage)");
  const profileCheck = adminJs.indexOf("if (profileFailureReason)");
  const reveal = adminJs.indexOf('failingStage = "sidebar-render";\r\n          document.body.classList.remove("auth-pending");');
  const controller = adminJs.indexOf("var fn = controllers[page];");
  assert.ok(sessionCheck >= 0 && profileCheck > sessionCheck, "profile validation must follow session verification");
  assert.ok(reveal > profileCheck, "portal shell must stay hidden until profile validation passes");
  assert.ok(controller > reveal, "dashboard controller must start only after authentication and role validation");
});

test("dashboard renders skeleton placeholders instead of dashes or premature zeros", () => {
  for (const id of ["statPublished", "statDrafts", "statPending", "statEnquiries", "statPhotos", "statAlbums", "statStaff"]) {
    assert.match(dashboardHtml, new RegExp(`id="${id}"><span class="skeleton skeleton-stat"`), id);
  }
  assert.match(dashboardHtml, /id="recentActivity"><span class="skeleton skeleton-line"/);
  assert.match(dashboardHtml, /id="recentAnnounce"><span class="skeleton skeleton-line"/);
  assert.match(dashboardHtml, /id="recentNotifications"><span class="skeleton skeleton-line"/);
  assert.match(dashboardHtml, /id="dashboardStats" aria-busy="true"/);
  assert.doesNotMatch(dashboardHtml, /id="statPublished">[–0]/);
  assert.match(adminCss, /\.skeleton\{display:block/);
  assert.match(adminCss, /@keyframes skeleton-shimmer/);
  assert.match(adminCss, /@media \(prefers-reduced-motion:reduce\)\{\.skeleton,\.login-spinner\{animation:none\}\}/);
  assert.match(adminCss, /\.stat-card \.n\{[^}]*min-height:2\.1rem/);
  const dashboard = adminJs.slice(adminJs.indexOf("dashboard: function ()"), adminJs.indexOf("articles: function ()"));
  assert.doesNotMatch(dashboard, /catch\(function \(\) \{ return \[\]/);
  assert.doesNotMatch(dashboard, /textContent = "0"/);
  assert.match(dashboard, /errorBox\.style\.display = ""/);
});

test("dashboard statistics match successful query results for owners and administrators", () => {
  const model = loadDashboardModel();
  const results = {
    articles: { ok: true, items: [
      { status: "published" }, { status: "published" }, { status: "draft" },
      { status: "submitted" }, { status: "under_review" }, { status: "archived" }
    ] },
    gallery: { ok: true, items: [{ status: "submitted" }, { status: "published" }] },
    albums: { ok: true, items: [{ status: "published" }, { status: "draft" }] },
    teachers: { ok: true, items: [
      { is_active: true }, { is_active: true }, { is_active: false }
    ] },
    enquiries: { ok: true, items: [{ status: "pending" }, { status: "resolved" }, { status: "pending" }] }
  };
  for (const role of ["owner", "admin"]) {
    const stats = model.computeDashboardStats(results, role);
    assert.deepEqual(stats.published, { state: "ready", value: 2 }, role);
    assert.deepEqual(stats.drafts, { state: "ready", value: 1 }, role);
    assert.deepEqual(stats.pending, { state: "ready", value: 3 }, role);
    assert.deepEqual(stats.photos, { state: "ready", value: 2 }, role);
    assert.deepEqual(stats.albums, { state: "ready", value: 2 }, role);
    assert.deepEqual(stats.staff, { state: "ready", value: 2 }, role);
    assert.deepEqual(stats.enquiries, { state: "ready", value: 2 }, role);
    assert.deepEqual(stats.errors, [], role);
  }
});

test("dashboard keeps staff and enquiry figures restricted for editors without reporting errors", () => {
  const model = loadDashboardModel();
  const stats = model.computeDashboardStats({
    articles: { ok: true, items: [{ status: "published" }, { status: "draft" }] },
    gallery: { ok: true, items: [] },
    albums: { ok: true, items: [] },
    teachers: { restricted: true },
    enquiries: { restricted: true }
  }, "editor");
  assert.deepEqual(stats.published, { state: "ready", value: 1 });
  assert.deepEqual(stats.drafts, { state: "ready", value: 1 });
  assert.deepEqual(stats.staff, { state: "restricted", value: null });
  assert.deepEqual(stats.enquiries, { state: "restricted", value: null });
  assert.deepEqual(stats.errors, []);
});

test("genuine empty Firestore collections render as zero without errors", () => {
  const model = loadDashboardModel();
  const empty = { ok: true, items: [] };
  const stats = model.computeDashboardStats({
    articles: empty, gallery: empty, albums: empty, teachers: empty, enquiries: empty
  }, "owner");
  for (const key of ["published", "drafts", "pending", "photos", "albums", "staff", "enquiries"]) {
    assert.deepEqual(stats[key], { state: "ready", value: 0 }, key);
  }
  assert.deepEqual(stats.errors, []);
});

test("failed Firestore queries report errors instead of zeros", () => {
  const model = loadDashboardModel();
  const stats = model.computeDashboardStats({
    articles: { ok: false, items: null },
    gallery: { ok: false, items: null },
    albums: { ok: true, items: [] },
    teachers: { ok: false, items: null },
    enquiries: { ok: true, items: [] }
  }, "owner");
  assert.deepEqual(stats.published, { state: "error", value: null });
  assert.deepEqual(stats.drafts, { state: "error", value: null });
  assert.deepEqual(stats.pending, { state: "error", value: null });
  assert.deepEqual(stats.photos, { state: "error", value: null });
  assert.deepEqual(stats.staff, { state: "error", value: null });
  assert.deepEqual(stats.albums, { state: "ready", value: 0 });
  assert.deepEqual(stats.enquiries, { state: "ready", value: 0 });
  assert.ok(stats.errors.includes("Articles"));
  assert.ok(stats.errors.includes("Gallery images"));
  assert.ok(stats.errors.includes("Pending approvals"));
  assert.ok(stats.errors.includes("Active staff accounts"));
});

test("dashboard keeps the mobile layout: two-column stats, stacked panels and drawer controls", () => {
  assert.match(dashboardHtml, /<meta name="viewport" content="width=device-width, initial-scale=1">/);
  assert.match(adminCss, /@media \(max-width:960px\)\{[\s\S]*?\.stat-grid\{grid-template-columns:repeat\(2,1fr\)\}/);
  assert.match(adminCss, /@media \(max-width:960px\)\{[\s\S]*?\.two-col,\.row2\{grid-template-columns:1fr\}/);
  assert.match(adminCss, /@media \(max-width:960px\)\{[\s\S]*?\.main\{padding:1\.2em 1em 3em\}/);
  assert.match(adminJs, /function ensureDrawerControls\(\)/);
  assert.match(adminJs, /matchMedia\("\(max-width:960px\)"\)/);
});
