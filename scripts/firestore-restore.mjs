import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { googleAccessToken } from "../cloudflare/worker.mjs";
import { resolveBackupInput } from "./backup-paths.mjs";

const ALLOWED_COLLECTIONS = new Set([
  "articles", "article_revisions", "gallery", "gallery_albums", "teachers",
  "enquiries", "announcements", "site_settings", "approval_comments",
  "notifications", "audit_logs"
]);

export function validateArchive(archive) {
  if (!archive || archive.schemaVersion !== 1 || typeof archive.sourceProjectId !== "string" || !archive.sourceProjectId
    || !archive.collections || typeof archive.collections !== "object" || Array.isArray(archive.collections)) {
    throw new Error("This is not a supported Firestore backup archive.");
  }
  const collectionNames = Object.keys(archive.collections);
  if (collectionNames.some((name) => !ALLOWED_COLLECTIONS.has(name))) throw new Error("The archive contains an unexpected collection name.");
  for (const collection of collectionNames) {
    const entries = archive.collections[collection];
    if (!Array.isArray(entries)) throw new Error(`The archive collection ${collection} is not a list.`);
    for (const document of entries) {
      if (!document || typeof document.id !== "string" || document.id.length < 1 || document.id.length > 1500 || document.id.includes("/")
        || !document.fields || typeof document.fields !== "object" || Array.isArray(document.fields)) {
        throw new Error(`Invalid document entry in collection ${collection}.`);
      }
    }
  }
  return collectionNames;
}

async function main() {
  const archiveArg = process.argv[2];
  const targetProjectId = process.env.FIREBASE_PROJECT_ID;
  if (!archiveArg || !targetProjectId) throw new Error("Pass the archive JSON path (inside backups/) and set the target FIREBASE_PROJECT_ID.");
  const archivePath = resolveBackupInput(archiveArg, { label: "Restore archive path" });
  if (!archivePath.toLowerCase().endsWith(".json")) throw new Error("Restore archive must be a .json file inside backups/.");
  const archive = JSON.parse(await readFile(archivePath, "utf8"));
  const collectionNames = validateArchive(archive);
  const documentCount = collectionNames.reduce((sum, name) => sum + archive.collections[name].length, 0);
  const confirmation = `--confirm-target=${targetProjectId}`;
  if (!process.argv.includes("--apply") || !process.argv.includes(confirmation)) {
    console.log(JSON.stringify({ dryRun: true, sourceProjectId: archive.sourceProjectId, targetProjectId, collections: collectionNames.length, documents: documentCount }));
    console.log(`Dry run only. To write these document IDs, rerun with --apply ${confirmation}`);
    return;
  }
  const token = await googleAccessToken({
    FIREBASE_PROJECT_ID: targetProjectId,
    FIREBASE_SERVICE_ACCOUNT_EMAIL: process.env.FIREBASE_RESTORE_SERVICE_ACCOUNT_EMAIL,
    FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY: process.env.FIREBASE_RESTORE_SERVICE_ACCOUNT_PRIVATE_KEY
  });
  const base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(targetProjectId)}/databases/(default)/documents`;
  for (const collection of collectionNames) {
    let restored = 0;
    for (const document of archive.collections[collection]) {
      const url = `${base}/${encodeURIComponent(collection)}/${encodeURIComponent(document.id)}`;
      const response = await fetch(url, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ fields: document.fields })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(`Firestore restore failed at ${collection}/${document.id}: ${result.error?.message || response.statusText}`);
      restored++;
    }
    console.log(`${collection}: restored ${restored} documents`);
  }
  // Verification read-back: confirm every collection is readable after restore.
  let verified = 0;
  for (const collection of collectionNames) {
    const response = await fetch(`${base}/${encodeURIComponent(collection)}?pageSize=1`, { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) throw new Error(`Restore verification failed for ${collection}.`);
    verified++;
  }
  console.log(`Restored ${documentCount} Firestore documents into ${targetProjectId}; verified ${verified} collections readable.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
