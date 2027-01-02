import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const root = process.cwd();
const dashboardScript = await readFile(path.join(root, "admin/assets/dashboard.js"), "utf8");
const adminJs = await readFile(path.join(root, "admin/assets/admin.js"), "utf8");
const galleryJs = await readFile(path.join(root, "admin/assets/gallery.js"), "utf8");
const activityJs = await readFile(path.join(root, "admin/assets/activity.js"), "utf8");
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

test("session-checking spinner sits above the centred message", () => {
  const spinnerIndex = loginHtml.indexOf('class="login-spinner"');
  const textIndex = loginHtml.indexOf("Checking your session");
  assert.ok(spinnerIndex > 0, "spinner markup must exist");
  assert.ok(textIndex > spinnerIndex, "message must come after the spinner in the stacked layout");
  assert.match(loginHtml, /<div class="login-checking"[^>]*>\s*<span class="login-spinner"[^>]*><\/span>\s*<span>Checking your session…<\/span>\s*<\/div>/);
  assert.match(adminCss, /\.login-body\.auth-pending \.login-checking\{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:[^;]+;min-height:100vh;min-height:100dvh;padding:[^;]+;text-align:center/);
  assert.match(adminCss, /\.login-checking \.login-spinner\{flex:none\}/);
  assert.match(adminCss, /\.login-body\.auth-pending \.login-page\{display:none\}/);
  assert.match(adminCss, /@media \(prefers-reduced-motion:reduce\)\{\.skeleton,\.login-spinner\{animation:none\}\}/);
});

test("every protected portal page hides its shell until authentication and role checks pass", async () => {
  const protectedPages = ["index.html", "articles.html", "gallery.html", "albums.html", "staff.html", "approvals.html", "enquiries.html", "activity.html", "announcements.html", "notifications.html", "settings.html", "profile.html"];
  for (const file of protectedPages) {
    const html = await readFile(path.join(root, "admin", file), "utf8");
    assert.match(html, /<body data-page="[a-z]+" class="auth-pending">/, file);
  }
  assert.match(adminCss, /body\.auth-pending \.admin-shell\{visibility:hidden\}/);
});

test("all portal data pages show shared skeleton placeholders instead of loading text", async () => {
  const containers = [
    ["articles.html", 'id="articleList"'],
    ["gallery.html", 'id="photoGrid"'],
    ["albums.html", 'id="albumList"'],
    ["staff.html", 'id="staffList"'],
    ["approvals.html", 'id="approvalList"'],
    ["enquiries.html", 'id="enqList"'],
    ["activity.html", 'id="activityList"'],
    ["announcements.html", 'id="annList"'],
    ["notifications.html", 'id="notificationList"'],
    ["settings.html", 'id="featuredPhotoList"']
  ];
  for (const [file, marker] of containers) {
    const html = await readFile(path.join(root, "admin", file), "utf8");
    const start = html.indexOf(marker);
    assert.ok(start >= 0, `${file} container must exist`);
    assert.match(html, new RegExp(marker + '[^>]*aria-busy="true"'), `${file} must start as busy`);
    assert.match(html.slice(start, start + 700), /class="skeleton[ "]/, `${file} must contain skeleton placeholders`);
    assert.match(html.slice(start, start + 700), /class="sr-only"/, `${file} must announce loading to assistive tech`);
    assert.doesNotMatch(html, /<p class="muted">Loading /, `${file} must not show old loading text`);
  }
  assert.match(adminCss, /\.skeleton-panel\{/);
  assert.match(adminCss, /\.skeleton-thumb\{/);
  assert.match(adminCss, /\.skeleton-title\{/);
  assert.match(adminCss, /\.skeleton-pill\{/);
  assert.match(adminCss, /\.sr-only\{/);
  assert.match(adminCss, /\.load-error\{/);
  assert.match(adminCss, /\.featured-photo-list\[aria-busy="true"\]\{display:block\}/);
});

test("portal controllers move from skeleton loading to content, empty state or error", () => {
  assert.match(adminJs, /function skeletonMarkup\(kind, count, label\)/);
  assert.match(adminJs, /function showLoading\(el, kind, count, label\)/);
  assert.match(adminJs, /function finishLoading\(el\)/);
  assert.match(adminJs, /function showLoadError\(el, message\)/);
  assert.match(adminJs, /showLoading\(listEl, "cards", 3, "Loading articles…"\)/);
  assert.match(adminJs, /showLoading\(\$\("approvalList"\), "cards", 2, "Loading submissions…"\)/);
  assert.match(adminJs, /showLoading\(\$\("myActivity"\), "lines", 3, "Loading review activity…"\)/);
  assert.match(adminJs, /showLoading\(\$\("notificationList"\), "cards", 2, "Loading notifications…"\)/);
  assert.match(adminJs, /showLoading\(\$\("albumList"\), "cards", 2, "Loading albums…"\)/);
  assert.match(adminJs, /showLoading\(\$\("annList"\), "cards", 2, "Loading announcements…"\)/);
  assert.match(adminJs, /showLoading\(\$\("enqList"\), "cards", 2, "Loading enquiries…"\)/);
  assert.match(adminJs, /showLoading\(\$\("staffList"\), "cards", 2, "Loading staff…"\)/);
  assert.match(adminJs, /showLoading\(\$\("activityList"\), "lines", 5, "Loading activity…"\)/);
  assert.match(adminJs, /showLoading\(\$\("featuredPhotoList"\), "lines", 4, "Loading published photographs…"\)/);
  assert.match(galleryJs, /api\.skeleton\(grid, "thumbs", 6, "Loading photographs…"\)/);
  assert.match(adminJs, /finishLoading\(listEl\)/);
  assert.match(adminJs, /finishLoading\(\$\("approvalList"\)\)/);
  assert.match(adminJs, /finishLoading\(\$\("myActivity"\)\)/);
  assert.match(adminJs, /finishLoading\(\$\("notificationList"\)\)/);
  assert.match(adminJs, /finishLoading\(\$\("albumList"\)\)/);
  assert.match(adminJs, /finishLoading\(\$\("annList"\)\)/);
  assert.match(adminJs, /finishLoading\(\$\("enqList"\)\)/);
  assert.match(adminJs, /finishLoading\(\$\("staffList"\)\)/);
  assert.match(adminJs, /finishLoading\(\$\("activityList"\)\)/);
  assert.match(adminJs, /finishLoading\(\$\("featuredPhotoList"\)\)/);
  assert.match(galleryJs, /grid\.removeAttribute\("aria-busy"\)/);
});

test("portal pages keep clear empty states after loading completes", () => {
  assert.match(adminJs, /No articles in this view yet\./);
  assert.match(adminJs, /No albums yet\./);
  assert.match(adminJs, /No announcements yet\./);
  assert.match(adminJs, /No staff profiles\./);
  assert.match(adminJs, /Nothing is waiting for review\./);
  assert.match(adminJs, /No enquiries match your filters\./);
  assert.match(adminJs, /No enquiries yet\./);
  assert.match(activityJs, /No activity logged yet\./);
  assert.match(adminJs, /No review activity yet\./);
  assert.match(adminJs, /Notifications will appear here when an authorized system workflow is enabled\./);
  assert.match(adminJs, /Publish photographs in Gallery Management to choose them here\./);
  assert.match(galleryJs, /No photographs yet\./);
});

test("failed portal queries show inline errors instead of empty states or endless skeletons", () => {
  assert.doesNotMatch(adminJs, /listStaffRecords\("articles"\)\.catch\(function \(\) \{ return \[\]; \}\)/);
  assert.doesNotMatch(adminJs, /listStaffRecords\("gallery"\)\.catch\(function \(\) \{ return \[\]; \}\)/);
  assert.match(adminJs, /showLoadError\(listEl, e\.message \|\| "Articles could not be loaded\./);
  assert.match(adminJs, /showLoadError\(\$\("albumList"\), e\.message \|\| "Albums could not be loaded\./);
  assert.match(adminJs, /showLoadError\(\$\("annList"\), e\.message \|\| "Announcements could not be loaded\./);
  assert.match(adminJs, /showLoadError\(\$\("notificationList"\), e\.message \|\| "Notifications could not be loaded\./);
  assert.match(adminJs, /showLoadError\(\$\("enqList"\), e\.message \|\| "Enquiries could not be loaded\./);
  assert.match(adminJs, /showLoadError\(\$\("staffList"\), e\.message \|\| "Staff records could not be loaded\./);
  assert.match(adminJs, /showLoadError\(\$\("activityList"\), e\.message \|\| "Activity could not be loaded\./);
  assert.match(adminJs, /showLoadError\(\$\("approvalList"\), e\.message \|\| "Submissions could not be loaded\./);
  assert.match(adminJs, /showLoadError\(\$\("myActivity"\), e\.message \|\| "Review activity could not be loaded\./);
  assert.match(adminJs, /showLoadError\(\$\("featuredPhotoList"\), e\.message \|\| "Settings could not be loaded\./);
  assert.match(adminJs, /showLoadError\(\$\("featuredPhotoList"\), "Published photographs could not be loaded\./);
  assert.match(galleryJs, /api\.loadError\(grid, message\)/);
  assert.match(adminJs, /el\.removeAttribute\("aria-busy"\);\s*el\.innerHTML = '<div class="load-error" role="alert">'/);
});

test("skeleton and session-checking layouts adapt to mobile without layout shift", () => {
  assert.match(adminCss, /\.skeleton-thumb\{background:#fff;border:1px solid var\(--line\);border-radius:14px;overflow:hidden\}/);
  assert.match(adminCss, /\.skeleton-img\{width:100%;aspect-ratio:4\/3;border-radius:0\}/);
  assert.match(adminCss, /\.thumb-grid\{display:grid;grid-template-columns:repeat\(auto-fill,minmax\(190px,1fr\)\)/);
  assert.match(adminCss, /@media \(max-width:960px\)\{[\s\S]*?\.stat-grid\{grid-template-columns:repeat\(2,1fr\)\}/);
  assert.match(adminCss, /\.skeleton-panel\{background:#fff;border:1px solid var\(--line\);border-radius:16px/);
  assert.match(adminCss, /@media \(prefers-reduced-motion:reduce\)\{\.skeleton,\.login-spinner\{animation:none\}\}/);
});
