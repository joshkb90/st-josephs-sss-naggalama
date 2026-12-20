// Local tests for the Supabase -> Firestore migration mapping helpers.
// No live Supabase or Firebase services are contacted.
import test from "node:test";
import assert from "node:assert/strict";
import { buildMigrationPlan, mapArticle, mapEnquiry, mapProfile, mapRole, safeDocId, toFirestoreFields } from "../scripts/supabase-to-firestore.mjs";

test("migration preserves only admin and editor roles and leaves legacy roles for explicit review", () => {
  assert.equal(mapRole("super_admin").role, null);
  assert.equal(mapRole("admin").role, "admin");
  assert.equal(mapRole("editor").role, "editor");
  assert.equal(mapRole("teacher").role, null);
  assert.equal(mapRole("viewer").role, null);
  assert.equal(mapProfile({ role: "super_admin", firebase_uid: "former-root-1" }).record, null);
  assert.equal(mapProfile({ role: "admin", firebase_uid: "admin-1" }).record.role, "admin");
  assert.equal(mapRole("unknown-role").role, null);
});

test("article mapping preserves content, category, author and timestamps", () => {
  const record = mapArticle({
    id: "uuid-1", title: "School News", slug: "School-News-2026", content: "<p>Body</p>",
    excerpt: "Summary", category: "Academics", author_id: "supa-author", author_name: "Mrs Teacher",
    status: "published", created_at: "2026-01-02T03:04:05.000Z", updated_at: "2026-02-03T04:05:06.000Z"
  }, { "supa-author": "firebase-teacher-1" });
  assert.equal(record.slug, "school-news-2026");
  assert.equal(record.author_id, "firebase-teacher-1");
  assert.equal(record.is_published, true);
  assert.equal(record.status, "published");
  assert.equal(record.created_at, "2026-01-02T03:04:05.000Z");
  assert.equal(record.published_at, "2026-01-02T03:04:05.000Z");
});

test("migration plan deduplicates articles, maps settings/enquiries and reports gallery/staff manual work", () => {
  const plan = buildMigrationPlan({ tables: {
    profiles: [
      { id: "supa-admin", email: "Admin@School.example", display_name: "Admin", role: "admin", firebase_uid: "fb-admin", is_active: true },
      { id: "supa-super", email: "Former Owner@School.example", display_name: "Former Owner", role: "super_admin", firebase_uid: "fb-former", is_active: true },
      { id: "supa-viewer", email: "viewer@school.example", display_name: "Viewer", role: "viewer" }
    ],
    articles: [
      { id: "a1", slug: "same-slug", title: "Old", content: "<p>old</p>", status: "draft" },
      { id: "a2", slug: "same-slug", title: "New", content: "<p>new</p>", status: "published", created_at: "2026-01-01T00:00:00Z" }
    ],
    gallery_photos: [{ id: "p1", title: "Photo", storage_path: "media/1.jpg" }],
    gallery_albums: [{ id: "al1", name: "St. Joseph's Day", slug: "st-josephs-day", is_published: true, created_by: "supa-admin" }],
    announcements: [{ id: "n1", title: "Notice", body: "Body", is_published: true, created_by: "supa-admin" }],
    enquiries: [{ id: "e1", name: "Parent", email: "p@example.org", phone: "", topic: "Admissions", message: "Hello there", status: "resolved", created_at: "2026-01-01T00:00:00Z" }],
    site_settings: [{ key: "contact", value: { phone: "+256 414 376935" } }]
  } });
  assert.equal(plan.collections.articles.length, 1, "duplicate slug is imported once");
  assert.equal(plan.collections.articles[0].record.title, "New");
  assert.equal(plan.collections.teachers.length, 1);
  assert.equal(plan.collections.teachers[0].record.role, "admin");
  assert.equal(plan.collections.teachers[0].record.email, "admin@school.example");
  assert.equal(plan.skipped.some((s) => s.table === "profiles" && s.role === "viewer"), true);
  assert.equal(plan.skipped.some((s) => s.table === "profiles" && s.role === "super_admin"), true);
  assert.equal(plan.skipped.some((s) => s.table === "gallery_photos"), true, "gallery needs Cloudinary re-upload");
  assert.equal(plan.collections.enquiries[0].record.status, "resolved");
  assert.equal(plan.collections.site_settings[0].id, "contact");
  assert.equal(plan.collections.gallery_albums[0].record.created_by, "fb-admin");
});

test("Firestore field conversion preserves booleans, maps, arrays and timestamps", () => {
  const fields = toFirestoreFields({ title: "Hi", count: 2, published: true, created_at: "2026-01-02T03:04:05.000Z", value: { phone: "123", list: ["a", "b"] }, nothing: null });
  assert.deepEqual(fields.title, { stringValue: "Hi" });
  assert.deepEqual(fields.count, { integerValue: "2" });
  assert.deepEqual(fields.published, { booleanValue: true });
  assert.deepEqual(fields.created_at, { timestampValue: "2026-01-02T03:04:05.000Z" });
  assert.deepEqual(fields.value.mapValue.fields.phone, { stringValue: "123" });
  assert.deepEqual(fields.value.mapValue.fields.list.arrayValue.values, [{ stringValue: "a" }, { stringValue: "b" }]);
  assert.deepEqual(fields.nothing, { nullValue: null });
  assert.equal(mapEnquiry({ name: "N", email: "", phone: "", topic: "", message: "Hello", status: "weird", created_at: null }).status, "pending");
  assert.equal(safeDocId("bad/id with spaces", "Hello World"), "mig-hello-world");
});
