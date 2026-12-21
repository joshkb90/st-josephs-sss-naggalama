import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const adminJs = await readFile(new URL("admin/assets/admin.js", root), "utf8");
const galleryJs = await readFile(new URL("admin/assets/gallery.js", root), "utf8");
const firestoreService = await readFile(new URL("assets/js/firebase/firestore-service.mjs", root), "utf8");

const collectionsBlock = firestoreService.match(/export const COLLECTIONS = Object\.freeze\(\{([\s\S]*?)\}\);/);
assert.ok(collectionsBlock, "COLLECTIONS export must exist");
const supportedCollections = new Set(
  [...collectionsBlock[1].matchAll(/:\s*"([^"]+)"/g)].map((match) => match[1])
);

test("Admin staff record lists use supported Firestore collection identifiers", () => {
  const requested = [...adminJs.matchAll(/listStaffRecords\(\s*"([^"]+)"/g)].map((match) => match[1]);
  assert.ok(requested.length > 0, "Admin must request at least one staff record list");
  for (const collectionName of requested) {
    assert.ok(supportedCollections.has(collectionName),
      `listStaffRecords("${collectionName}") must use an actual collection name, not an alias`);
  }
  assert.ok(requested.includes("gallery_albums"), "gallery albums must use the gallery_albums collection");
  assert.equal(requested.includes("galleryAlbums"), false, "galleryAlbums is not a Firestore collection name");
  assert.equal(supportedCollections.has("gallery_albums"), true);
});

test("Admin management ownership is distinct from creator attribution", () => {
  assert.match(adminJs, /record\.managed_by === user\.uid/);
  assert.match(adminJs, /createdByUser\(a, "author_id"\)/);
  assert.match(adminJs, /createdByUser\(a, "created_by"\)/);
  assert.match(galleryJs, /p\.managed_by === uid/);
  assert.match(galleryJs, /p\.uploaded_by === uid/);
  assert.match(firestoreService, /data\.managed_by === user\.uid \|\| data\.uploaded_by === user\.uid/);
});
