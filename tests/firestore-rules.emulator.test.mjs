// Real Firestore Security Rules tests, executed against the Firestore Emulator.
// NOT run by plain `node --test`: skipped unless run under the Emulator
// (firebase emulators:exec sets FIRESTORE_EMULATOR_HOST) or FIRESTORE_EMULATOR_TESTS=1.
// Run with:  npm run test:emulator        (requires Java 25+ for firebase-tools 16)
// (firebase emulators:exec starts the Emulator, sets env, then runs this file.)
import test, { before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const ENABLED = process.env.FIRESTORE_EMULATOR_TESTS === "1" || !!process.env.FIRESTORE_EMULATOR_HOST;
const skip = ENABLED ? false : "Emulator suite: run via `npm run test:emulator`";

const TEACHER_A = "editorA";
const TEACHER_B = "editorB";
const ADMIN = "admin1";
const OWNER = "owner1";
const EDITOR = "editor1";
const LEGACY_VIEWER = "viewer1";
const assetOf = (uid, name = "photo-1") => `school/gallery/${uid}/${uid}-${name}`;

function galleryRecord(overrides = {}) {
  return {
    public_id: assetOf(TEACHER_A),
    asset_id: "asset-a1",
    format: "jpg",
    title: "School photograph",
    caption: "A caption",
    uploaded_by: TEACHER_A,
    status: "draft",
    is_published: false,
    sort_order: 0,
    ...overrides
  };
}

async function seedArticle(id, overrides = {}) {
  const stamp = new Date();
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await api.setDoc(api.doc(dbFor(context), "articles", id), {
      title: "Test article", slug: "test-article", content: "<p>Body</p>",
      author_id: TEACHER_A, author_name: "Original author", status: "draft",
      is_published: false, published_at: null, created_at: stamp, updated_at: stamp,
      ...overrides
    });
  });
}

async function seedWorkflowRecord(collection, id, fields) {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await api.setDoc(api.doc(dbFor(context), collection, id), fields);
  });
}

let testEnv;
let api;
let rulesText;

before(async () => {
  if (!ENABLED) return;
  const rulesUnitTesting = await import("@firebase/rules-unit-testing");
  const firestoreApi = await import("firebase/firestore");
  api = {
    ...firestoreApi,
    rawUpdateDoc: firestoreApi.updateDoc,
    updateDoc: (reference, data) => firestoreApi.updateDoc(reference, {
      ...data,
      updated_at: firestoreApi.serverTimestamp()
    })
  };
  rulesText = await readFile(new URL("../firestore.rules", import.meta.url), "utf8");
  const emuHostPort = process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080";
  const emuSep = emuHostPort.lastIndexOf(":");
  testEnv = await rulesUnitTesting.initializeTestEnvironment({
    projectId: "demo-naggalama",
    firestore: {
      host: emuHostPort.slice(0, emuSep),
      port: Number(emuHostPort.slice(emuSep + 1)) || 8080,
      rules: rulesText
    }
  });
});

after(async () => {
  if (testEnv) await testEnv.cleanup();
});

beforeEach(async () => {
  if (!ENABLED) return;
  await testEnv.clearFirestore();
  // Seed staff profiles + one gallery record per teacher, bypassing rules.
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = dbFor(context);
    const stamp = new Date();
    for (const [uid, role] of [
      [TEACHER_A, "editor"], [TEACHER_B, "editor"], [ADMIN, "admin"],
      [OWNER, "owner"], [EDITOR, "editor"], [LEGACY_VIEWER, "viewer"]
    ]) {
      await api.setDoc(api.doc(db, "teachers", uid), {
        uid, email: `${uid}@school.example`, display_name: uid, role,
        is_active: true, created_at: stamp, updated_at: stamp
      });
    }
    await api.setDoc(api.doc(db, "platform_state", "ownership"), {
      owner_uid: OWNER, version: 1
    });
    await api.setDoc(api.doc(db, "gallery", "photoA"), galleryRecord());
    await api.setDoc(api.doc(db, "gallery", "photoB"), galleryRecord({
      public_id: assetOf(TEACHER_B), asset_id: "asset-b1", uploaded_by: TEACHER_B
    }));
    await api.setDoc(api.doc(db, "enquiries", "enquiry1"), {
      name: "A Parent", email: "parent@example.org", phone: "", topic: "Admissions",
      message: "Please share admission details.", status: "pending", created_at: stamp
    });
    await api.setDoc(api.doc(db, "site_settings", "contact"), {
      value: { email: "office@example.org" }, updated_by: ADMIN, updated_at: stamp
    });
    await api.setDoc(api.doc(db, "gallery", "photoPublished"), galleryRecord({
      public_id: assetOf(TEACHER_B, "published-1"), uploaded_by: TEACHER_B,
      status: "published", is_published: true, published_at: stamp,
      consent_confirmed_at: stamp, consent_confirmed_by: ADMIN
    }));
  });
});

// @firebase/rules-unit-testing v6 contexts carry their own Firestore instance.
function dbFor(ctx) {
  return ctx.firestore();
}

function teacherCtx(uid = TEACHER_A) {
  return testEnv.authenticatedContext(uid, { role: "editor" });
}
function adminCtx() {
  return testEnv.authenticatedContext(ADMIN, { role: "admin" });
}
function ownerCtx() {
  return testEnv.authenticatedContext(OWNER, { role: "owner" });
}
function editorCtx() {
  return testEnv.authenticatedContext(EDITOR, { role: "editor" });
}
function legacyViewerCtx() {
  return testEnv.authenticatedContext(LEGACY_VIEWER, { role: "viewer" });
}
function unauthCtx() {
  return testEnv.unauthenticatedContext();
}
async function assertAllowed(promise, message) {
  const { assertSucceeds } = await import("@firebase/rules-unit-testing");
  await assertSucceeds(promise, message);
}
async function assertDenied(promise, message) {
  const { assertFails } = await import("@firebase/rules-unit-testing");
  await assertFails(promise, message);
}

test("direct Firestore gallery creation is denied even for an editor-owned Cloudinary path", { skip }, async () => {
  const db = dbFor(teacherCtx());
  await assertDenied(api.setDoc(api.doc(db, "gallery", "ownNew"), galleryRecord({
    public_id: assetOf(TEACHER_A, "newphoto")
  })));
});

test("an editor cannot create a record referencing another account's Cloudinary asset", { skip }, async () => {
  const db = dbFor(teacherCtx());
  await assertDenied(api.setDoc(api.doc(db, "gallery", "stolen"), galleryRecord({
    public_id: assetOf(TEACHER_B),
    asset_id: "asset-b1"
  })));
});

test("an editor cannot repoint a record at another account's asset", { skip }, async () => {
  const db = dbFor(teacherCtx());
  await assertDenied(api.updateDoc(api.doc(db, "gallery", "photoA"), {
    public_id: assetOf(TEACHER_B)
  }));
});

test("an editor cannot change protected asset identity fields", { skip }, async () => {
  const db = dbFor(teacherCtx());
  await assertDenied(api.updateDoc(api.doc(db, "gallery", "photoA"), { asset_id: "asset-forged" }));
  await assertDenied(api.updateDoc(api.doc(db, "gallery", "photoA"), { format: "png" }));
});

test("an editor can edit caption/title and submit their own record", { skip }, async () => {
  const db = dbFor(teacherCtx());
  await assertAllowed(api.updateDoc(api.doc(db, "gallery", "photoA"), {
    title: "Renamed", caption: "Updated caption", status: "submitted"
  }));
});

test("an editor cannot modify another account's gallery record", { skip }, async () => {
  const db = dbFor(teacherCtx());
  await assertDenied(api.updateDoc(api.doc(db, "gallery", "photoB"), { title: "Hijacked" }));
  await assertDenied(api.deleteDoc(api.doc(db, "gallery", "photoB")));
});

test("an editor cannot review or approve another account's gallery record", { skip }, async () => {
  const db = dbFor(teacherCtx());
  await assertDenied(api.updateDoc(api.doc(db, "gallery", "photoB"), {
    status: "under_review", updated_at: new Date()
  }));
  await assertDenied(api.updateDoc(api.doc(db, "gallery", "photoB"), {
    status: "approved"
  }));
});

test("an editor cannot bypass gallery approval or forge consent evidence", { skip }, async () => {
  const db = dbFor(teacherCtx());
  const stamp = new Date();
  await assertDenied(api.updateDoc(api.doc(db, "gallery", "photoA"), {
    status: "published", is_published: true, published_at: stamp,
    consent_confirmed_at: stamp, consent_confirmed_by: TEACHER_A
  }));
  await assertDenied(api.updateDoc(api.doc(db, "gallery", "photoA"), {
    status: "approved"
  }));
  await assertDenied(api.updateDoc(api.doc(db, "gallery", "photoA"), {
    consent_confirmed_at: stamp, consent_confirmed_by: TEACHER_A
  }));
});

test("an editor cannot create a record claiming another account as uploader", { skip }, async () => {
  const db = dbFor(teacherCtx());
  await assertDenied(api.setDoc(api.doc(db, "gallery", "fakeOwner"), galleryRecord({
    public_id: assetOf(TEACHER_A, "another"), uploaded_by: TEACHER_B
  })));
});

test("unauthenticated users cannot create gallery records or read drafts, but can read published photos", { skip }, async () => {
  const db = dbFor(unauthCtx());
  await assertDenied(api.setDoc(api.doc(db, "gallery", "anon"), galleryRecord()));
  await assertDenied(api.getDoc(api.doc(db, "gallery", "photoB")));
  await assertAllowed(api.getDoc(api.doc(db, "gallery", "photoPublished")));
});

test("public settings are readable without authentication while staff profiles remain private", { skip }, async () => {
  const db = dbFor(unauthCtx());
  await assertAllowed(api.getDoc(api.doc(db, "site_settings", "contact")));
  await assertDenied(api.getDoc(api.doc(db, "teachers", "teacherA")));
});

test("editors can manage content but cannot access enquiries, staff or settings", { skip }, async () => {
  const stamp = new Date();
  await seedArticle("editorArticle", { title: "Editorial draft", slug: "editorial-draft" });
  const db = dbFor(editorCtx());
  await assertDenied(api.getDoc(api.doc(db, "enquiries", "enquiry1")));
  await assertAllowed(api.updateDoc(api.doc(db, "articles", "editorArticle"), { title: "Reviewed title" }));
  await assertDenied(api.updateDoc(api.doc(db, "teachers", TEACHER_A), { role: "admin" }));
  await assertDenied(api.updateDoc(api.doc(db, "site_settings", "contact"), {
    value: { email: "attacker@example.org" }, updated_by: EDITOR, updated_at: stamp
  }));
});

test("editors can edit drafts but cannot publish, approve, or change article authorship", { skip }, async () => {
  await seedArticle("editorOwnedArticle", {
    author_id: EDITOR, status: "draft", title: "Editor draft", slug: "editor-draft"
  });
  const db = dbFor(editorCtx());
  await assertAllowed(api.updateDoc(api.doc(db, "articles", "editorOwnedArticle"), {
    title: "Edited draft", content: "<p>Updated body</p>"
  }));
  const stamp = new Date();
  await assertDenied(api.updateDoc(api.doc(db, "articles", "editorOwnedArticle"), {
    status: "published", is_published: true, published_at: stamp
  }));
  await assertDenied(api.updateDoc(api.doc(db, "articles", "editorOwnedArticle"), {
    status: "approved"
  }));
  await assertDenied(api.updateDoc(api.doc(db, "articles", "editorOwnedArticle"), {
    author_id: TEACHER_A
  }));
});

test("article creation derives authorship from the authenticated staff profile", { skip }, async () => {
  const db = dbFor(editorCtx());
  const validArticle = {
    title: "Editor-authored", slug: "editor-authored", content: "<p>Body</p>",
    author_id: EDITOR, author_name: EDITOR, status: "draft", is_published: false,
    published_at: null, created_at: api.serverTimestamp(), updated_at: api.serverTimestamp()
  };
  await assertAllowed(api.setDoc(api.doc(db, "articles", "validEditorArticle"), validArticle));
  await assertDenied(api.setDoc(api.doc(db, "articles", "forgedAuthorName"), {
    ...validArticle, author_name: "School Director"
  }));
  await assertDenied(api.setDoc(api.doc(db, "articles", "forgedArticleTime"), {
    ...validArticle, created_at: new Date("2020-01-01T00:00:00.000Z")
  }));
});

test("an Admin cannot publish an unapproved article, while the Owner may publish directly", { skip }, async () => {
  await seedArticle("adminUnapproved", { status: "draft" });
  await seedArticle("ownerDirectPublish", { status: "draft" });
  const adminDb = dbFor(adminCtx());
  const ownerDb = dbFor(ownerCtx());
  await assertDenied(api.updateDoc(api.doc(adminDb, "articles", "adminUnapproved"), {
    status: "published", is_published: true, published_at: api.serverTimestamp()
  }));
  await assertAllowed(api.updateDoc(api.doc(ownerDb, "articles", "ownerDirectPublish"), {
    status: "published", is_published: true, published_at: api.serverTimestamp()
  }));
});

test("editors cannot forge approval or publishing activity", { skip }, async () => {
  const db = dbFor(editorCtx());
  await assertDenied(api.setDoc(api.doc(db, "approval_comments", "forgedApproval"), {
    article_id: "editorOwnedArticle", actor_id: EDITOR, action: "approve",
    note: "Forged approval", created_at: new Date()
  }));
});

test("staff clients cannot forge authoritative audit records or arbitrary notifications", { skip }, async () => {
  const editorDb = dbFor(editorCtx());
  const adminDb = dbFor(adminCtx());
  const log = {
    actor_uid: EDITOR, actor_role: "editor", action: "staff_update",
    entity: "teacher", entity_id: ADMIN, timestamp: api.serverTimestamp()
  };
  const notification = {
    recipient_id: ADMIN, title: "Urgent", body: "Open this external link",
    type: "announcement", destination: "https://attacker.example",
    created_at: api.serverTimestamp()
  };
  await assertDenied(api.setDoc(api.doc(editorDb, "audit_logs", "forged-editor"), log));
  await assertDenied(api.setDoc(api.doc(adminDb, "audit_logs", "forged-admin"), log));
  await assertDenied(api.setDoc(api.doc(editorDb, "notifications", "forged-link"), notification));
  await assertDenied(api.setDoc(api.doc(adminDb, "notifications", "forged-link-admin"), notification));
});

test("staff can mark only their own trusted notification as read", { skip }, async () => {
  await seedWorkflowRecord("notifications", "ownNotification", {
    recipient_id: EDITOR, title: "Internal update", body: "Review your draft.",
    type: "content_review", destination: "/admin/articles.html",
    created_at: new Date(), read_at: null
  });
  const editorDb = dbFor(editorCtx());
  await assertAllowed(api.rawUpdateDoc(api.doc(editorDb, "notifications", "ownNotification"), {
    read_at: api.serverTimestamp()
  }));
  await assertDenied(api.rawUpdateDoc(api.doc(editorDb, "notifications", "ownNotification"), {
    read_at: new Date(), destination: "https://attacker.example"
  }));
});

test("admins and owners can approve then publish articles without changing authorship", { skip }, async () => {
  await seedArticle("adminApproval", { status: "submitted" });
  await seedArticle("ownerApproval", { status: "submitted" });
  const adminDb = dbFor(adminCtx());
  const ownerDb = dbFor(ownerCtx());
  await assertAllowed(api.updateDoc(api.doc(adminDb, "articles", "adminApproval"), {
    status: "approved"
  }));
  await assertAllowed(api.updateDoc(api.doc(adminDb, "articles", "adminApproval"), {
    status: "published", is_published: true, published_at: new Date()
  }));
  await assertAllowed(api.updateDoc(api.doc(ownerDb, "articles", "ownerApproval"), {
    status: "approved"
  }));
  await assertAllowed(api.updateDoc(api.doc(ownerDb, "articles", "ownerApproval"), {
    status: "published", is_published: true, published_at: new Date()
  }));
  await assertDenied(api.updateDoc(api.doc(adminDb, "articles", "adminApproval"), {
    author_id: OWNER
  }));
});

test("Editors submit albums and announcements for Admin approval; publication is enforced by rules", { skip }, async () => {
  const timestamp = new Date();
  for (const [collection, id, fields] of [
    ["gallery_albums", "albumReview", {
      name: "School events", slug: "school-events", description: "Events",
      created_by: EDITOR, updated_by: EDITOR, status: "draft", is_published: false,
      published_at: null, created_at: timestamp, updated_at: timestamp
    }],
    ["announcements", "announcementReview", {
      title: "Term notice", body: "School opens Monday.", kind: "general",
      created_by: EDITOR, updated_by: EDITOR, status: "draft", is_published: false,
      published_at: null, created_at: timestamp, updated_at: timestamp
    }]
  ]) await seedWorkflowRecord(collection, id, fields);

  const editorDb = dbFor(editorCtx());
  const adminDb = dbFor(adminCtx());
  for (const [collection, id] of [
    ["gallery_albums", "albumReview"], ["announcements", "announcementReview"]
  ]) {
    await assertDenied(api.updateDoc(api.doc(editorDb, collection, id), {
      status: "published", is_published: true, published_at: api.serverTimestamp(),
      updated_by: EDITOR
    }));
    await assertAllowed(api.updateDoc(api.doc(editorDb, collection, id), {
      status: "submitted", submitted_at: api.serverTimestamp(), updated_by: EDITOR
    }));
    await assertAllowed(api.updateDoc(api.doc(adminDb, collection, id), {
      status: "approved", updated_by: ADMIN
    }));
    await assertAllowed(api.updateDoc(api.doc(adminDb, collection, id), {
      status: "published", is_published: true, published_at: api.serverTimestamp(),
      updated_by: ADMIN
    }));
  }
});

test("Admins cannot publish unapproved albums or announcements; Owners retain full authority", { skip }, async () => {
  const timestamp = new Date();
  for (const [collection, id, fields] of [
    ["gallery_albums", "albumOwnerDirect", {
      name: "Owner album", slug: "owner-album", created_by: OWNER, updated_by: OWNER,
      status: "draft", is_published: false, published_at: null,
      created_at: timestamp, updated_at: timestamp
    }],
    ["announcements", "announcementOwnerDirect", {
      title: "Owner notice", body: "Important update.", created_by: OWNER, updated_by: OWNER,
      status: "draft", is_published: false, published_at: null,
      created_at: timestamp, updated_at: timestamp
    }]
  ]) await seedWorkflowRecord(collection, id, fields);

  const ownerDb = dbFor(ownerCtx());
  const adminDb = dbFor(adminCtx());
  for (const [collection, id, ownerId] of [
    ["gallery_albums", "albumOwnerDirect", "albumAdminDraft"],
    ["announcements", "announcementOwnerDirect", "announcementAdminDraft"]
  ]) {
    const source = collection === "gallery_albums"
      ? { name: "Admin album", slug: ownerId, created_by: EDITOR, updated_by: EDITOR }
      : { title: "Admin notice", body: "Review required.", created_by: EDITOR, updated_by: EDITOR };
    await seedWorkflowRecord(collection, ownerId, {
      ...source, status: "draft", is_published: false, published_at: null,
      created_at: timestamp, updated_at: timestamp
    });
    await assertDenied(api.updateDoc(api.doc(adminDb, collection, ownerId), {
      status: "published", is_published: true, published_at: api.serverTimestamp(),
      updated_by: ADMIN
    }));
    await assertAllowed(api.updateDoc(api.doc(ownerDb, collection, id), {
      status: "published", is_published: true, published_at: api.serverTimestamp(),
      updated_by: OWNER
    }));
  }
});

test("staff clients cannot promote themselves or change any role directly", { skip }, async () => {
  const adminDb = dbFor(adminCtx());
  await assertDenied(api.updateDoc(api.doc(adminDb, "teachers", ADMIN), { role: "editor" }));
  await assertDenied(api.updateDoc(api.doc(adminDb, "teachers", TEACHER_B), { role: "admin" }));
  const ownerDb = dbFor(ownerCtx());
  await assertDenied(api.updateDoc(api.doc(ownerDb, "teachers", TEACHER_B), { role: "admin" }));
  await assertDenied(api.setDoc(api.doc(ownerDb, "teachers", "new-staff"), {
    uid: "new-staff", email: "new@school.example", display_name: "New Staff",
    role: "admin", is_active: true
  }));
  await assertAllowed(api.getDoc(api.doc(ownerDb, "platform_state", "ownership")));
});

test("legacy viewer claims fail closed except for content explicitly public to anonymous users", { skip }, async () => {
  const stamp = new Date();
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = dbFor(context);
    await api.setDoc(api.doc(db, "articles", "publishedArticle"), {
      title: "Public article", slug: "public-article", content: "<p>Body</p>",
      author_id: TEACHER_A, status: "published", is_published: true, published_at: stamp,
      created_at: stamp, updated_at: stamp
    });
    await api.setDoc(api.doc(db, "articles", "draftArticle"), {
      title: "Private draft", slug: "private-draft", content: "<p>Body</p>",
      author_id: TEACHER_A, status: "draft", is_published: false, published_at: null,
      created_at: stamp, updated_at: stamp
    });
  });
  const db = dbFor(legacyViewerCtx());
  await assertAllowed(api.getDoc(api.doc(db, "articles", "publishedArticle")));
  await assertDenied(api.getDoc(api.doc(db, "articles", "draftArticle")));
  await assertDenied(api.getDoc(api.doc(db, "enquiries", "enquiry1")));
});

test("claim/profile role mismatch grants no staff access", { skip }, async () => {
  // The profile is editor but this token claims admin.
  const db = dbFor(testEnv.authenticatedContext(TEACHER_A, { role: "admin" }));
  await assertDenied(api.setDoc(api.doc(db, "gallery", "mismatch"), galleryRecord({
    public_id: assetOf(TEACHER_A, "mismatch1")
  })));
});

test("administrator can approve and publish another teacher's gallery record but cannot replace its asset directly", { skip }, async () => {
  const uploaderDb = dbFor(teacherCtx(TEACHER_B));
  await assertAllowed(api.updateDoc(api.doc(uploaderDb, "gallery", "photoB"), {
    status: "submitted", updated_at: new Date()
  }));
  const db = dbFor(adminCtx());
  await assertAllowed(api.updateDoc(api.doc(db, "gallery", "photoB"), {
    status: "approved"
  }));
  await assertAllowed(api.updateDoc(api.doc(db, "gallery", "photoB"), {
    status: "published", is_published: true, published_at: new Date(),
    consent_confirmed_at: new Date(), consent_confirmed_by: ADMIN
  }));
  await assertDenied(api.updateDoc(api.doc(db, "gallery", "photoB"), {
    status: "approved", consent_confirmed_by: OWNER
  }));
  await assertDenied(api.updateDoc(api.doc(db, "gallery", "photoB"), {
    public_id: assetOf(TEACHER_B, "replaced-1")
  }));
  await assertDenied(api.updateDoc(api.doc(db, "gallery", "photoB"), { asset_id: "forged-asset" }));
  await assertDenied(api.updateDoc(api.doc(db, "gallery", "photoB"), { format: "png" }));
});

test("gallery publication requires consent evidence and consistent publication fields", { skip }, async () => {
  const uploaderDb = dbFor(teacherCtx(TEACHER_B));
  await assertAllowed(api.updateDoc(api.doc(uploaderDb, "gallery", "photoB"), {
    status: "submitted", updated_at: new Date()
  }));
  const db = dbFor(adminCtx());
  await assertDenied(api.updateDoc(api.doc(db, "gallery", "photoB"), {
    status: "published", is_published: true, published_at: new Date()
  }));
  await assertAllowed(api.updateDoc(api.doc(db, "gallery", "photoB"), { status: "approved" }));
  await assertDenied(api.updateDoc(api.doc(db, "gallery", "photoB"), {
    status: "published", is_published: true, published_at: new Date()
  }));
  await assertAllowed(api.updateDoc(api.doc(db, "gallery", "photoB"), {
    status: "published", is_published: true, published_at: new Date(),
    consent_confirmed_at: new Date(), consent_confirmed_by: ADMIN
  }));
});

test("owner can approve a submitted gallery item and publish a draft directly", { skip }, async () => {
  const uploaderDb = dbFor(teacherCtx());
  await assertAllowed(api.updateDoc(api.doc(uploaderDb, "gallery", "photoA"), {
    status: "submitted", updated_at: new Date()
  }));
  const directRecord = galleryRecord({
    public_id: assetOf(TEACHER_A, "owner-direct"), asset_id: "asset-owner-direct"
  });
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await api.setDoc(api.doc(dbFor(context), "gallery", "ownerDirect"), directRecord);
  });
  const ownerDb = dbFor(ownerCtx());
  await assertAllowed(api.updateDoc(api.doc(ownerDb, "gallery", "photoA"), {
    status: "approved"
  }));
  await assertAllowed(api.updateDoc(api.doc(ownerDb, "gallery", "photoA"), {
    status: "published", is_published: true, published_at: new Date(),
    consent_confirmed_at: new Date(), consent_confirmed_by: OWNER
  }));
  await assertAllowed(api.updateDoc(api.doc(ownerDb, "gallery", "ownerDirect"), {
    status: "published", is_published: true, published_at: api.serverTimestamp(),
    consent_confirmed_at: api.serverTimestamp(), consent_confirmed_by: OWNER
  }));
});

test("article publication requires consistent publication fields", { skip }, async () => {
  await seedArticle("articleA", { status: "approved" });
  const db = dbFor(adminCtx());
  await assertDenied(api.updateDoc(api.doc(db, "articles", "articleA"), {
    status: "published", is_published: true
  }));
  await assertAllowed(api.updateDoc(api.doc(db, "articles", "articleA"), {
    status: "published", is_published: true, published_at: new Date()
  }));
});

test("SEC-03: gallery records cannot be deleted directly by administrators or editors (Worker-only cleanup)", { skip }, async () => {
  await assertDenied(api.deleteDoc(api.doc(dbFor(adminCtx()), "gallery", "photoB")));
  await assertDenied(api.deleteDoc(api.doc(dbFor(teacherCtx(TEACHER_A)), "gallery", "photoA")));
  await assertDenied(api.deleteDoc(api.doc(dbFor(teacherCtx(TEACHER_B)), "gallery", "photoPublished")));
});

test("SEC-03: editors cannot enter Worker-only deletion workflow statuses", { skip }, async () => {
  const db = dbFor(teacherCtx());
  await assertDenied(api.updateDoc(api.doc(db, "gallery", "photoA"), { status: "deletion_pending" }));
  await assertDenied(api.updateDoc(api.doc(db, "gallery", "photoA"), { status: "deletion_failed" }));
});

test("SEC-03: administrator client updates cannot enter deletion statuses or point outside the owner folder", { skip }, async () => {
  const db = dbFor(adminCtx());
  await assertDenied(api.updateDoc(api.doc(db, "gallery", "photoB"), { status: "deletion_pending" }));
  await assertDenied(api.updateDoc(api.doc(db, "gallery", "photoB"), { public_id: assetOf(TEACHER_A, "stolen-1") }));
  await assertDenied(api.updateDoc(api.doc(db, "gallery", "photoB"), { uploaded_by: ADMIN }));
});

test("SEC-02: administrator can update enquiry status, assignment and notes in one write; invalid status is denied", { skip }, async () => {
  const adminDb = dbFor(adminCtx());
  await assertAllowed(api.updateDoc(api.doc(adminDb, "enquiries", "enquiry1"), {
    status: "resolved", assigned_to: ADMIN, internal_notes: "Call the parent", updated_at: new Date()
  }));
  await assertDenied(api.updateDoc(api.doc(adminDb, "enquiries", "enquiry1"), { status: "deleted" }));
});

test("SEC-02: anonymous and editor clients cannot create enquiries directly (Worker is sole writer)", { skip }, async () => {
  const enquiry = {
    name: "Direct Writer", email: "direct@example.org", phone: "", topic: "Admissions",
    message: "This direct Firestore write must be denied.", status: "pending",
    created_at: new Date()
  };
  const anonDb = dbFor(unauthCtx());
  await assertDenied(api.setDoc(api.doc(anonDb, "enquiries", "directAnon"), enquiry));
  const editorDb = dbFor(teacherCtx());
  await assertDenied(api.setDoc(api.doc(editorDb, "enquiries", "directEditor"), enquiry));
});

test("SEC-02: enquiries are unreadable to anonymous/editors, but admin workflow is preserved", { skip }, async () => {
  await assertDenied(api.getDoc(api.doc(dbFor(unauthCtx()), "enquiries", "enquiry1")));
  await assertDenied(api.getDoc(api.doc(dbFor(teacherCtx()), "enquiries", "enquiry1")));
  const adminDb = dbFor(adminCtx());
  await assertAllowed(api.getDoc(api.doc(adminDb, "enquiries", "enquiry1")));
  await assertAllowed(api.updateDoc(api.doc(adminDb, "enquiries", "enquiry1"), {
    status: "resolved", updated_at: new Date()
  }));
});

test("Owner can assign management ownership on articles, gallery records and albums", { skip }, async () => {
  const stamp = new Date();
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = dbFor(context);
    await api.setDoc(api.doc(db, "articles", "managedArticle"), {
      title: "Managed article", slug: "managed-article", content: "<p>Body</p>",
      author_id: TEACHER_A, author_name: "Original author", status: "draft",
      is_published: false, published_at: null, created_at: stamp, updated_at: stamp
    });
  });
  const ownerDb = dbFor(ownerCtx());
  await assertAllowed(api.updateDoc(api.doc(ownerDb, "articles", "managedArticle"), {
    managed_by: OWNER
  }));
  await assertAllowed(api.updateDoc(api.doc(ownerDb, "gallery", "photoA"), {
    managed_by: OWNER
  }));
  await seedWorkflowRecord("gallery_albums", "managedAlbum", {
    name: "Managed album", slug: "managed-album", description: "",
    created_by: EDITOR, updated_by: EDITOR, status: "draft", is_published: false,
    published_at: null, created_at: stamp, updated_at: stamp
  });
  await assertAllowed(api.updateDoc(api.doc(ownerDb, "gallery_albums", "managedAlbum"), {
    managed_by: OWNER, updated_by: OWNER
  }));
});

test("Owner-created content can include managed_by while non-Owner creation cannot assign it", { skip }, async () => {
  const stamp = api.serverTimestamp();
  const ownerDb = dbFor(ownerCtx());
  const editorDb = dbFor(editorCtx());
  await assertAllowed(api.setDoc(api.doc(ownerDb, "articles", "ownerManagedArticle"), {
    title: "Owner article", slug: "owner-article", content: "<p>Body</p>",
    author_id: OWNER, author_name: OWNER, managed_by: OWNER, status: "draft",
    is_published: false, published_at: null, created_at: stamp, updated_at: stamp
  }));
  await assertDenied(api.setDoc(api.doc(editorDb, "articles", "editorManagedArticle"), {
    title: "Editor article", slug: "editor-article", content: "<p>Body</p>",
    author_id: EDITOR, author_name: EDITOR, managed_by: EDITOR, status: "draft",
    is_published: false, published_at: null, created_at: stamp, updated_at: stamp
  }));
  await assertAllowed(api.setDoc(api.doc(editorDb, "gallery_albums", "editorAlbum"), {
    name: "Editor album", slug: "editor-album", description: "",
    created_by: EDITOR, updated_by: EDITOR, status: "draft", is_published: false,
    published_at: null, created_at: stamp, updated_at: stamp
  }));
  await assertDenied(api.setDoc(api.doc(editorDb, "gallery_albums", "editorManagedAlbum"), {
    name: "Editor managed album", slug: "editor-managed-album", description: "",
    created_by: EDITOR, updated_by: EDITOR, managed_by: EDITOR, status: "draft", is_published: false,
    published_at: null, created_at: stamp, updated_at: stamp
  }));
  await assertAllowed(api.setDoc(api.doc(ownerDb, "gallery_albums", "ownerManagedAlbum"), {
    name: "Owner managed album", slug: "owner-managed-album", description: "",
    created_by: OWNER, updated_by: OWNER, managed_by: OWNER, status: "draft", is_published: false,
    published_at: null, created_at: stamp, updated_at: stamp
  }));
});

test("non-Owners cannot assign or change managed_by and existing managers cannot be overwritten", { skip }, async () => {
  const stamp = new Date();
  await seedArticle("staffManagedArticle", {
    author_id: EDITOR, author_name: EDITOR, managed_by: OWNER
  });
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = dbFor(context);
    await api.setDoc(api.doc(db, "gallery", "managedPhoto"), galleryRecord({
      public_id: assetOf(TEACHER_A, "managed-photo"), asset_id: "asset-managed",
      uploaded_by: TEACHER_A, managed_by: OWNER
    }));
    await api.setDoc(api.doc(db, "gallery_albums", "staffManagedAlbum"), {
      name: "Staff managed album", slug: "staff-managed-album", description: "",
      created_by: TEACHER_A, updated_by: TEACHER_A, managed_by: OWNER,
      status: "draft", is_published: false, published_at: null,
      created_at: stamp, updated_at: stamp
    });
  });
  const editorDb = dbFor(teacherCtx());
  const adminDb = dbFor(adminCtx());
  await assertDenied(api.updateDoc(api.doc(editorDb, "articles", "staffManagedArticle"), {
    managed_by: EDITOR
  }));
  await assertDenied(api.updateDoc(api.doc(adminDb, "articles", "staffManagedArticle"), {
    managed_by: ADMIN
  }));
  await assertAllowed(api.updateDoc(api.doc(editorDb, "articles", "staffManagedArticle"), {
    title: "Preserved manager title"
  }));
  await assertDenied(api.updateDoc(api.doc(editorDb, "gallery", "managedPhoto"), {
    managed_by: TEACHER_A
  }));
  await assertDenied(api.updateDoc(api.doc(adminDb, "gallery", "managedPhoto"), {
    managed_by: ADMIN
  }));
  await assertAllowed(api.updateDoc(api.doc(editorDb, "gallery", "managedPhoto"), {
    caption: "Manager preserved caption"
  }));
  await assertDenied(api.updateDoc(api.doc(editorDb, "gallery_albums", "staffManagedAlbum"), {
    managed_by: EDITOR, updated_by: EDITOR
  }));
  await assertDenied(api.updateDoc(api.doc(adminDb, "gallery_albums", "staffManagedAlbum"), {
    managed_by: ADMIN, updated_by: ADMIN
  }));
  await assertAllowed(api.updateDoc(api.doc(editorDb, "gallery_albums", "staffManagedAlbum"), {
    name: "Preserved manager album", updated_by: TEACHER_A
  }));
});

test("missing managed_by remains compatible while creator attribution stays immutable", { skip }, async () => {
  const stamp = new Date();
  await seedArticle("noManagerArticle", { author_id: EDITOR, author_name: EDITOR });
  await seedWorkflowRecord("gallery_albums", "noManagerAlbum", {
    name: "No manager album", slug: "no-manager-album", description: "",
    created_by: TEACHER_A, updated_by: TEACHER_A, status: "draft", is_published: false,
    published_at: null, created_at: stamp, updated_at: stamp
  });
  const editorDb = dbFor(teacherCtx());
  await assertAllowed(api.updateDoc(api.doc(editorDb, "articles", "noManagerArticle"), {
    title: "Compatible article"
  }));
  await assertAllowed(api.updateDoc(api.doc(editorDb, "gallery", "photoA"), {
    caption: "Compatible missing manager"
  }));
  await assertAllowed(api.updateDoc(api.doc(editorDb, "gallery_albums", "noManagerAlbum"), {
    name: "Compatible album", updated_by: TEACHER_A
  }));
  await assertDenied(api.updateDoc(api.doc(editorDb, "gallery_albums", "noManagerAlbum"), {
    created_by: ADMIN, updated_by: TEACHER_A
  }));
  await assertDenied(api.updateDoc(api.doc(dbFor(adminCtx()), "articles", "noManagerArticle"), {
    author_id: ADMIN
  }));
});

test("managed_by does not loosen existing publication and workflow restrictions", { skip }, async () => {
  const stamp = new Date();
  await seedArticle("managedFlowArticle", {
    author_id: EDITOR, author_name: EDITOR, managed_by: OWNER, status: "draft"
  });
  await assertDenied(api.updateDoc(api.doc(dbFor(editorCtx()), "articles", "managedFlowArticle"), {
    status: "published", is_published: true, published_at: stamp
  }));
  await assertDenied(api.updateDoc(api.doc(dbFor(editorCtx()), "articles", "managedFlowArticle"), {
    status: "approved"
  }));
  await assertDenied(api.updateDoc(api.doc(dbFor(adminCtx()), "articles", "managedFlowArticle"), {
    status: "published", is_published: true, published_at: api.serverTimestamp()
  }));
  await assertAllowed(api.updateDoc(api.doc(dbFor(ownerCtx()), "articles", "managedFlowArticle"), {
    status: "published", is_published: true, published_at: api.serverTimestamp()
  }));
});

test("rules source sanity: no permissive catch-all", { skip }, () => {
  assert.match(rulesText, /match \/\{document=\*\*\} \{ allow read, write: if false; \}/);
  assert.doesNotMatch(rulesText, /allow read, write: if true/);
});
