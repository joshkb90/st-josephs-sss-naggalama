import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const rules = await readFile(new URL("../firestore.rules", import.meta.url), "utf8");
const auth = await readFile(new URL("../assets/js/firebase/auth-service.mjs", import.meta.url), "utf8");
const portal = await readFile(new URL("../admin/assets/admin.js", import.meta.url), "utf8");

test("Firestore rules tie staff access to verified role claims and active profiles", () => {
  assert.match(rules, /request\.auth\.token\.role in \['owner', 'admin', 'editor'\]/);
  assert.match(rules, /request\.auth\.token\.role == 'admin'/);
  assert.match(rules, /request\.auth\.token\.role == 'owner'/);
  assert.match(rules, /platform_state\/ownership/);
  assert.doesNotMatch(rules, /'super_admin'|'teacher'|'viewer'/);
  assert.match(rules, /get\(\/databases\/\$\(database\)\/documents\/teachers\/\$\(request\.auth\.uid\)\)\.data\.is_active == true/);
});

test("required data collections and supplemental workflow collections are rules-covered", () => {
  for (const name of ["articles", "gallery", "teachers", "enquiries", "announcements", "site_settings", "audit_logs", "article_revisions", "gallery_albums", "approval_comments", "notifications"]) {
    assert.match(rules, new RegExp(`match \\/${name}\\/\\{`), `${name} has an explicit rules match`);
  }
});

test("public enquiry creation is constrained and no catch-all grants access", () => {
  assert.match(rules, /function validEnquiry/);
  assert.match(rules, /data\.message\.size\(\) <= 5000/);
  assert.match(rules, /match \/\{document=\*\*\} \{ allow read, write: if false; \}/);
  assert.doesNotMatch(rules, /allow read, write: if true/);
});

test("staff self-service cannot change role or active status", () => {
  assert.match(rules, /affectedKeys\(\)\.hasOnly\(\['display_name', 'updated_at'\]\)/);
  assert.match(rules, /request\.resource\.data\.role == resource\.data\.role/);
  assert.match(rules, /allow create, delete: if false/);
  assert.match(rules, /allow get: if isOwner\(\)/);
  assert.doesNotMatch(auth, /createUserWithEmailAndPassword|createPublicUser/);
});

test("public content rejects unrecognized fields and staff roles cannot be changed by clients", () => {
  assert.match(rules, /data\.keys\(\)\.hasOnly\(\['title', 'slug', 'excerpt'/);
  assert.match(rules, /match \/enquiries\/\{enquiryId\}[\s\S]*?allow get, list: if isAdmin\(\)/);
  assert.match(rules, /match \/audit_logs\/\{logId\}[\s\S]*?allow read: if isAdmin\(\)/);
});

test("management ownership is optional, validated and Owner-controlled", () => {
  assert.match(rules, /function validManagedBy\(data\)/);
  assert.match(rules, /function initialManagedByAllowed\(data\)/);
  assert.match(rules, /function managedByUpdateAllowed\(before, after\)/);
  assert.match(rules, /data\.managed_by is string && data\.managed_by\.size\(\) > 0 && data\.managed_by\.size\(\) <= 128/);
  assert.match(rules, /after\.get\('managed_by', null\) == before\.get\('managed_by', null\)/);
  for (const whitelist of [
    /'author_id', 'author_name', 'managed_by'/,
    /'uploaded_by', 'managed_by'/,
    /'created_by', 'updated_by', 'managed_by'/
  ]) assert.match(rules, whitelist);
});

test("publication state requires matching timestamps and gallery consent evidence", () => {
  assert.match(rules, /function validArticlePublication\(data\)/);
  assert.match(rules, /function validGalleryPublication\(before, after\)/);
  assert.match(rules, /after\.get\('consent_confirmed_at', null\) is timestamp/);
  assert.match(rules, /after\.get\('consent_confirmed_by', ''\) == request\.auth\.uid/);
});

test("article and gallery publication require an authorized approval transition", () => {
  assert.match(rules, /function articleIdentityUnchanged\(before, after\)/);
  assert.match(rules, /function articleTransitionAllowed\(before, after\)/);
  assert.match(rules, /function validEditorArticleUpdate\(before, after\)/);
  assert.match(rules, /function galleryTransitionAllowed\(before, after\)/);
  assert.match(rules, /before\.status == 'approved'/);
});

test("dashboard calls staff, enquiry, and audit services only for Admins and Owners", () => {
  const dashboard = portal.slice(portal.indexOf("dashboard: function ()"), portal.indexOf("articles: function ()"));
  assert.match(dashboard, /isAdmin\(\) \? fs\.listTeachers\(\)/);
  assert.match(dashboard, /isAdmin\(\) \? fs\.listEnquiries\(\)/);
  assert.match(dashboard, /if \(isAdmin\(\)\) \{\s*fs\.listAuditLogs/);
  assert.match(dashboard, /Activity logs are available to Administrators and Owners/);
  assert.match(dashboard, /Notifications will appear here when an authorized system workflow is enabled/);
});

// These source checks do not execute Firestore Security Rules. Emulator tests
// remain required before the rules can be considered verified.
