import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const root = process.cwd();
const activityScript = await readFile(path.join(root, "admin/assets/activity.js"), "utf8");
const adminJs = await readFile(path.join(root, "admin/assets/admin.js"), "utf8");
const adminCss = await readFile(path.join(root, "admin/assets/admin.css"), "utf8");
const activityHtml = await readFile(path.join(root, "admin/activity.html"), "utf8");
const dashboardHtml = await readFile(path.join(root, "admin/index.html"), "utf8");
const rules = await readFile(path.join(root, "firestore.rules"), "utf8");
const firestoreService = await readFile(path.join(root, "assets/js/firebase/firestore-service.mjs"), "utf8");

function loadActivityModel() {
  const window = {};
  vm.runInNewContext(activityScript, { window }, { filename: "activity.js" });
  assert.equal(typeof window.NaggalamaActivity.renderActivityList, "function");
  return window.NaggalamaActivity;
}

const staffProfiles = [
  { id: "uid-owner", display_name: "Josephine Nakato", email: "owner@stjosephs.ac.ug" },
  { id: "uid-admin", display_name: "Peter Ssemwogerere", email: "admin@stjosephs.ac.ug" },
  { id: "uid-email-only", display_name: "   ", email: "editor@stjosephs.ac.ug" }
];

const auditRows = [
  { id: "log-1", actor_uid: "uid-owner", action: "gallery_replace", entity: "gallery", entity_id: "65b7a705-61fd-443c-a8fb-648de2b4297d", created_at: { seconds: 1767312000 } },
  { id: "log-2", actor_uid: "uid-admin", action: "article_publish", entity: "articles", entity_id: "a-1", created_at: { seconds: 1767225600 } },
  { id: "log-3", actor_uid: "uid-missing", action: "staff_update", entity: "teachers", entity_id: "uid-missing", created_at: { seconds: 1767139200 } }
];

test("known actor IDs resolve to the registered staff display name", () => {
  const model = loadActivityModel();
  const lookup = model.buildStaffLookup(staffProfiles);
  assert.equal(model.resolveActorName("uid-owner", lookup), "Josephine Nakato");
  assert.equal(model.resolveActorName("uid-admin", lookup), "Peter Ssemwogerere");
  assert.equal(model.resolveActorName("uid-email-only", lookup), "editor@stjosephs.ac.ug");
});

test("activity list shows readable staff names for multiple staff members instead of raw UIDs", () => {
  const model = loadActivityModel();
  const lookup = model.buildStaffLookup(staffProfiles);
  const html = model.renderActivityList(auditRows, lookup);
  assert.match(html, /Josephine Nakato/);
  assert.match(html, /Peter Ssemwogerere/);
  assert.doesNotMatch(html, /uid-owner/);
  assert.doesNotMatch(html, /uid-admin/);
  assert.doesNotMatch(html, /wOlmnBv6cCPU9gXVpf3dAn7ebP12/);
});

test("missing, deleted or inactive staff profiles show the neutral fallback name", () => {
  const model = loadActivityModel();
  const lookup = model.buildStaffLookup(staffProfiles);
  assert.equal(model.resolveActorName("uid-missing", lookup), "Unknown staff member");
  assert.equal(model.resolveActorName("uid-missing", {}), "Unknown staff member");
  assert.equal(model.resolveActorName("uid-missing", null), "Unknown staff member");
  const html = model.renderActivityList(auditRows, lookup);
  assert.match(html, /class="activity-actor">Unknown staff member<\/span>/);
  assert.doesNotMatch(html, /class="activity-actor">uid-missing/);
});

test("blank names, null values and blank actor IDs never display undefined or null", () => {
  const model = loadActivityModel();
  const lookup = model.buildStaffLookup([
    { id: "blank", display_name: "   ", email: "" },
    { id: "nullish", display_name: null, email: null },
    null,
    { display_name: "No ID" }
  ]);
  assert.equal(lookup.blank, undefined);
  assert.equal(lookup.nullish, undefined);
  assert.equal(model.resolveActorName("blank", lookup), "Unknown staff member");
  assert.equal(model.resolveActorName(null, lookup), "System");
  assert.equal(model.resolveActorName(undefined, lookup), "System");
  assert.equal(model.resolveActorName("", lookup), "System");
  const html = model.renderActivityList([
    { actor_uid: "blank", action: "staff_invite", created_at: null },
    { actor_uid: null, action: null, created_at: null }
  ], lookup);
  assert.doesNotMatch(html, /undefined|null/);
  assert.match(html, /Unknown staff member/);
  assert.match(html, /System/);
});

test("unresolved actors do not break the activity list and every entry stays visible", () => {
  const model = loadActivityModel();
  const html = model.renderActivityList(auditRows, {});
  assert.equal((html.match(/<li>/g) || []).length, auditRows.length);
  assert.match(html, /gallery_replace/);
  assert.match(html, /article_publish/);
  assert.match(html, /staff_update/);
  assert.doesNotMatch(html, /gallery_replace[\s\S]*uid-missing[\s\S]*staff_update/, "raw UIDs must not leak into the list");
});

test("activity action, target and date remain visible after name resolution", () => {
  const model = loadActivityModel();
  const lookup = model.buildStaffLookup(staffProfiles);
  const html = model.renderActivityList(auditRows, lookup, function () { return "2 Jan 2027"; });
  assert.match(html, /<strong class="activity-action">gallery_replace<\/strong>/);
  assert.match(html, /gallery\/65b7a705-61fd-443c-a8fb-648de2b4297d/);
  assert.match(html, /2 Jan 2027/);
});

test("recent activity on the dashboard also resolves staff names", () => {
  const model = loadActivityModel();
  const lookup = model.buildStaffLookup(staffProfiles);
  const html = model.renderRecentActivity(auditRows.slice(0, 2), lookup, function () { return "2 Jan 2027"; });
  assert.match(html, /Josephine Nakato/);
  assert.match(html, /Peter Ssemwogerere/);
  assert.doesNotMatch(html, /uid-owner/);
  assert.doesNotMatch(html, /uid-admin/);
  assert.equal(model.renderRecentActivity([], lookup), "<p class='muted'>No activity yet.</p>");
});

test("both activity surfaces use one cached staff lookup and never render raw actor UIDs", () => {
  assert.match(adminJs, /var staffNameLookupPromise = null;/);
  assert.match(adminJs, /function getStaffNameLookup\(\) \{[\s\S]*?fs\.listTeachers\(\)[\s\S]*?activityApi\.buildStaffLookup\(rows\)[\s\S]*?\.catch\(function \(\) \{ return \{\}; \}\);/);
  assert.match(adminJs, /Promise\.all\(\[\s*fs\.listAuditLogs\(150\),\s*getStaffNameLookup\(\)\s*\]\)/);
  assert.match(adminJs, /activityApi\.renderActivityList\(res\[0\], res\[1\], fmtDate\)/);
  assert.match(adminJs, /if \(isAdmin\(\)\) \{\s*fs\.listAuditLogs\(8\)\.then\(function \(items\) \{\s*return getStaffNameLookup\(\)\.then\(function \(lookup\) \{\s*\$\(\"recentActivity\"\)\.innerHTML = activityApi\s*\? activityApi\.renderRecentActivity\(items, lookup, fmtDate\)/);
  assert.doesNotMatch(adminJs, /esc\(x\.actor_uid/);
  assert.match(activityHtml, /<script src="assets\/activity\.js"><\/script>\s*<script src="assets\/admin\.js"><\/script>/);
  assert.match(dashboardHtml, /<script src="assets\/activity\.js"><\/script>\s*<script src="assets\/admin\.js"><\/script>/);
});

test("activity display keeps audit records immutable and permissions unchanged", () => {
  assert.match(adminJs, /var activityApi = window\.NaggalamaActivity \|\| null;/);
  assert.doesNotMatch(activityScript, /fetch\(|setDoc|updateDoc|addDoc|deleteDoc/);
  assert.match(rules, /match \/audit_logs\/\{logId\}[\s\S]*?allow read: if isAdmin\(\)[\s\S]*?allow create, update, delete: if false/);
  assert.match(firestoreService, /export async function listAuditLogs\(limitCount = 150\) \{\s*await requireRole\(\.\.\.ADMIN_ROLES\);/);
  assert.match(firestoreService, /export async function listTeachers\(\) \{\s*await requireRole\(\.\.\.ADMIN_ROLES\);/);
});

test("activity list wraps long names and descriptions on mobile", () => {
  assert.match(adminCss, /\.activity-list\{list-style:none;padding:0;margin:0;max-width:100%\}/);
  assert.match(adminCss, /\.activity-list li\{overflow-wrap:anywhere;word-break:break-word;line-height:1\.55/);
  assert.match(adminCss, /\.activity-target\{overflow-wrap:anywhere\}/);
  assert.match(adminCss, /@media \(max-width:960px\)\{[\s\S]*?\.main\{padding:1\.2em 1em 3em\}/);
});
