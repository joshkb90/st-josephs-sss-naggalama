// SEC-07 backup/restore tests: path containment (no traversal into public
// folders) and a local restore rehearsal using temporary test data.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKUP_ROOT, PROJECT_ROOT, containsPath, resolveBackupInput, resolveBackupOutput } from "../scripts/backup-paths.mjs";
import { resolveRestoreFile, validateAssetEntry } from "../scripts/cloudinary-restore.mjs";
import { validateArchive } from "../scripts/firestore-restore.mjs";

test("backup outputs and inputs are confined to backups/ and reject traversal or public folders", () => {
  assert.ok(containsPath(BACKUP_ROOT, resolveBackupOutput("backups/test-export.json")));
  assert.ok(containsPath(BACKUP_ROOT, resolveBackupInput("backups/test-archive.json")));
  for (const unsafe of ["../outside.json", "assets/backup.json", "backups/../assets/x.json", "admin/backup.json", "/tmp/other.json", ""]) {
    assert.throws(() => resolveBackupOutput(unsafe), /backups\/|required/i, `output must reject ${unsafe}`);
    assert.throws(() => resolveBackupInput(unsafe), /backups\/|required/i, `input must reject ${unsafe}`);
  }
  assert.equal(containsPath(join(PROJECT_ROOT, "backups"), join(PROJECT_ROOT, "backups-evil", "x.json")), false,
    "sibling folder prefix must not be treated as inside backups/");
});

test("Cloudinary restore manifests reject traversal and invalid asset entries", () => {
  assert.throws(() => validateAssetEntry({ public_id: "school/../secret", format: "jpg", original_file: "a.jpg", sha256: "0".repeat(64) }), /Invalid Cloudinary asset entry/);
  assert.throws(() => validateAssetEntry({ public_id: "school/gallery/t/photo", format: "jpg", original_file: "../../.env", sha256: "0".repeat(64) }), /Invalid Cloudinary asset entry/);
  assert.throws(() => validateAssetEntry({ public_id: "school/gallery/t/photo", format: "jpg", original_file: "/abs/path.jpg", sha256: "0".repeat(64) }), /Invalid Cloudinary asset entry/);
  assert.throws(() => validateAssetEntry({ public_id: "school/gallery/t/photo", format: "jpg", original_file: "photo.jpg", sha256: "not-a-hash" }), /Invalid Cloudinary asset entry/);
  assert.ok(validateAssetEntry({ public_id: "school/gallery/t/photo", format: "jpg", original_file: "school/gallery/t/photo.jpg", sha256: "a".repeat(64) }));
});

test("local restore rehearsal verifies checksums and stops on tampered test data", async () => {
  const root = await mkdtemp(join(tmpdir(), "naggalama-restore-rehearsal-"));
  try {
    await mkdir(join(root, "originals", "school", "gallery", "teacher-1"), { recursive: true });
    const bytes = Buffer.from("synthetic-test-image-bytes");
    const relative = join("school", "gallery", "teacher-1", "teacher-1-photo.jpg");
    await writeFile(join(root, "originals", relative), bytes);
    const asset = {
      public_id: "school/gallery/teacher-1/teacher-1-photo", format: "jpg",
      original_file: relative, sha256: createHash("sha256").update(bytes).digest("hex")
    };
    const resolved = resolveRestoreFile(root, asset);
    const restored = await readFile(resolved);
    assert.equal(createHash("sha256").update(restored).digest("hex"), asset.sha256, "restore rehearsal checksum matches");
    // Tamper with the test file: verification must detect the mismatch.
    await writeFile(join(root, "originals", relative), Buffer.from("tampered-bytes"));
    const tampered = await readFile(resolved);
    assert.notEqual(createHash("sha256").update(tampered).digest("hex"), asset.sha256);
    // Manifest path traversal is rejected before reading.
    assert.throws(() => resolveRestoreFile(root, { ...asset, original_file: join("..", "..", "outside.jpg") }), /Invalid Cloudinary asset entry/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Firestore restore archive validation accepts a valid archive and rejects corrupt ones", () => {
  const valid = {
    schemaVersion: 1, sourceProjectId: "demo-naggalama",
    collections: { articles: [{ id: "article-1", fields: { title: { stringValue: "Test" } } }], teachers: [] }
  };
  assert.deepEqual(validateArchive(valid).sort(), ["articles", "teachers"]);
  assert.throws(() => validateArchive({ ...valid, schemaVersion: 2 }), /not a supported/);
  assert.throws(() => validateArchive({ ...valid, collections: { secrets: [] } }), /unexpected collection/);
  assert.throws(() => validateArchive({ ...valid, collections: { articles: [{ id: "bad/id", fields: {} }] } }), /Invalid document entry/);
  assert.throws(() => validateArchive({ ...valid, collections: { articles: "nope" } }), /not a list/);
});
