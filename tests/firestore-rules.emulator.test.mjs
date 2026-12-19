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

const TEACHER_A = "teacherA";
const TEACHER_B = "teacherB";
const ADMIN = "admin1";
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

let testEnv;
let api;
let rulesText;

before(async () => {
  if (!ENABLED) return;
  const rulesUnitTesting = await import("@firebase/rules-unit-testing");
  api = await import("firebase/firestore");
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
    for (const [uid, role] of [[TEACHER_A, "teacher"], [TEACHER_B, "teacher"], [ADMIN, "admin"]]) {
      await api.setDoc(api.doc(db, "teachers", uid), {
        uid, email: `${uid}@school.example`, display_name: uid, role,
        is_active: true, created_at: stamp, updated_at: stamp
      });
    }
    await api.setDoc(api.doc(db, "gallery", "photoA"), galleryRecord());
    await api.setDoc(api.doc(db, "gallery", "photoB"), galleryRecord({
      public_id: assetOf(TEACHER_B), asset_id: "asset-b1", uploaded_by: TEACHER_B
    }));
    await api.setDoc(api.doc(db, "enquiries", "enquiry1"), {
      name: "A Parent", email: "parent@example.org", phone: "", topic: "Admissions",
      message: "Please share admission details.", status: "pending", created_at: stamp
    });
    await api.setDoc(api.doc(db, "gallery", "photoPublished"), galleryRecord({
      public_id: assetOf(TEACHER_B, "published-1"), uploaded_by: TEACHER_B,
      status: "published", is_published: true
    }));
  });
});

// @firebase/rules-unit-testing v6 contexts carry their own Firestore instance.
function dbFor(ctx) {
  return ctx.firestore();
}

function teacherCtx(uid = TEACHER_A) {
  return testEnv.authenticatedContext(uid, { role: "teacher" });
}
function adminCtx() {
  return testEnv.authenticatedContext(ADMIN, { role: "admin" });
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

test("teacher A can create a gallery record referencing an asset in their own folder", { skip }, async () => {
  const db = dbFor(teacherCtx());
  await assertAllowed(api.setDoc(api.doc(db, "gallery", "ownNew"), galleryRecord({
    public_id: assetOf(TEACHER_A, "newphoto")
  })));
});

test("teacher A cannot create a record referencing teacher B's Cloudinary asset (direct SDK write)", { skip }, async () => {
  const db = dbFor(teacherCtx());
  await assertDenied(api.setDoc(api.doc(db, "gallery", "stolen"), galleryRecord({
    public_id: assetOf(TEACHER_B),
    asset_id: "asset-b1"
  })));
});

test("teacher A cannot repoint their own record at teacher B's asset by updating public_id", { skip }, async () => {
  const db = dbFor(teacherCtx());
  await assertDenied(api.updateDoc(api.doc(db, "gallery", "photoA"), {
    public_id: assetOf(TEACHER_B)
  }));
});

test("teacher A cannot change protected asset identity fields (asset_id, format) on their own record", { skip }, async () => {
  const db = dbFor(teacherCtx());
  await assertDenied(api.updateDoc(api.doc(db, "gallery", "photoA"), { asset_id: "asset-forged" }));
  await assertDenied(api.updateDoc(api.doc(db, "gallery", "photoA"), { format: "png" }));
});

test("teacher A can still edit caption/title and submit their own record", { skip }, async () => {
  const db = dbFor(teacherCtx());
  await assertAllowed(api.updateDoc(api.doc(db, "gallery", "photoA"), {
    title: "Renamed", caption: "Updated caption", status: "submitted"
  }));
});

test("teacher A cannot modify or delete teacher B's gallery record", { skip }, async () => {
  const db = dbFor(teacherCtx());
  await assertDenied(api.updateDoc(api.doc(db, "gallery", "photoB"), { title: "Hijacked" }));
  await assertDenied(api.deleteDoc(api.doc(db, "gallery", "photoB")));
});

test("teacher A cannot create a record claiming teacher B as uploader", { skip }, async () => {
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

test("claim/profile role mismatch grants no staff access", { skip }, async () => {
  // teacherA's profile says "teacher" but the token claims "admin".
  const db = dbFor(testEnv.authenticatedContext(TEACHER_A, { role: "admin" }));
  await assertDenied(api.setDoc(api.doc(db, "gallery", "mismatch"), galleryRecord({
    public_id: assetOf(TEACHER_A, "mismatch1")
  })));
});

test("administrator can moderate and publish another teacher's gallery record", { skip }, async () => {
  const db = dbFor(adminCtx());
  await assertAllowed(api.updateDoc(api.doc(db, "gallery", "photoB"), {
    status: "published", is_published: true
  }));
  await assertAllowed(api.updateDoc(api.doc(db, "gallery", "photoB"), {
    public_id: assetOf(TEACHER_B, "replaced-1"), asset_id: "asset-b2"
  }));
});

test("SEC-03: gallery records cannot be deleted directly by administrators or teachers (Worker-only cleanup)", { skip }, async () => {
  await assertDenied(api.deleteDoc(api.doc(dbFor(adminCtx()), "gallery", "photoB")));
  await assertDenied(api.deleteDoc(api.doc(dbFor(teacherCtx(TEACHER_A)), "gallery", "photoA")));
  await assertDenied(api.deleteDoc(api.doc(dbFor(teacherCtx(TEACHER_B)), "gallery", "photoPublished")));
});

test("SEC-03: teachers cannot enter deletion workflow statuses on their own record", { skip }, async () => {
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

test("SEC-02: anonymous and teacher clients cannot create enquiries directly (Worker is sole writer)", { skip }, async () => {
  const enquiry = {
    name: "Direct Writer", email: "direct@example.org", phone: "", topic: "Admissions",
    message: "This direct Firestore write must be denied.", status: "pending",
    created_at: new Date()
  };
  const anonDb = dbFor(unauthCtx());
  await assertDenied(api.setDoc(api.doc(anonDb, "enquiries", "directAnon"), enquiry));
  const teacherDb = dbFor(teacherCtx());
  await assertDenied(api.setDoc(api.doc(teacherDb, "enquiries", "directTeacher"), enquiry));
});

test("SEC-02: enquiries are unreadable to anonymous/teachers, but admin workflow is preserved", { skip }, async () => {
  await assertDenied(api.getDoc(api.doc(dbFor(unauthCtx()), "enquiries", "enquiry1")));
  await assertDenied(api.getDoc(api.doc(dbFor(teacherCtx()), "enquiries", "enquiry1")));
  const adminDb = dbFor(adminCtx());
  await assertAllowed(api.getDoc(api.doc(adminDb, "enquiries", "enquiry1")));
  await assertAllowed(api.updateDoc(api.doc(adminDb, "enquiries", "enquiry1"), {
    status: "resolved", updated_at: new Date()
  }));
});

test("rules source sanity: no permissive catch-all", { skip }, () => {
  assert.match(rulesText, /match \/\{document=\*\*\} \{ allow read, write: if false; \}/);
  assert.doesNotMatch(rulesText, /allow read, write: if true/);
});
