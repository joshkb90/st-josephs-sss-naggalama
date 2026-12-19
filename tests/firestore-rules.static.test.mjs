import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const rules = await readFile(new URL("../firestore.rules", import.meta.url), "utf8");
const auth = await readFile(new URL("../assets/js/firebase/auth-service.mjs", import.meta.url), "utf8");

test("Firestore rules tie staff access to verified role claims and active profiles", () => {
  assert.match(rules, /request\.auth\.token\.role == 'admin'/);
  assert.match(rules, /request\.auth\.token\.role == 'teacher'/);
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
  assert.doesNotMatch(auth, /createUserWithEmailAndPassword|createPublicUser/);
});

test("public content rejects unrecognized fields and teacher revisions stay attached to their article", () => {
  assert.match(rules, /data\.keys\(\)\.hasOnly\(\['title', 'slug', 'excerpt'/);
  assert.match(rules, /documents\/articles\/\$\(request\.resource\.data\.article_id\)/);
});

// These source checks do not execute Firestore Security Rules. Emulator tests
// remain required before the rules can be considered verified.
