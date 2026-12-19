import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { googleAccessToken } from "../cloudflare/worker.mjs";
import { resolveBackupOutput } from "./backup-paths.mjs";

const COLLECTIONS = [
  "articles", "article_revisions", "gallery", "gallery_albums", "teachers",
  "enquiries", "announcements", "site_settings", "approval_comments",
  "notifications", "audit_logs"
];
const projectId = process.env.FIREBASE_PROJECT_ID;
const outputFlag = process.argv.find((argument) => argument.startsWith("--out="));
if (!projectId || !outputFlag) {
  throw new Error("Set FIREBASE_PROJECT_ID and pass --out=backups/<name>.json (inside backups/).");
}

// SEC-07: validate the destination before any network call or file write.
const outputPath = resolveBackupOutput(outputFlag.slice("--out=".length));
if (!outputPath.toLowerCase().endsWith(".json")) throw new Error("Firestore backup output must be a .json file inside backups/.");

const environment = {
  FIREBASE_PROJECT_ID: projectId,
  FIREBASE_SERVICE_ACCOUNT_EMAIL: process.env.FIREBASE_BACKUP_SERVICE_ACCOUNT_EMAIL,
  FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY: process.env.FIREBASE_BACKUP_SERVICE_ACCOUNT_PRIVATE_KEY
};
const token = await googleAccessToken(environment);
const base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;

async function listCollection(collection) {
  const documents = [];
  let pageToken = "";
  do {
    const query = new URLSearchParams({ pageSize: "300", orderBy: "__name__" });
    if (pageToken) query.set("pageToken", pageToken);
    const response = await fetch(`${base}/${collection}?${query}`, { headers: { Authorization: `Bearer ${token}` } });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`Firestore export failed for ${collection}: ${result.error?.message || response.statusText}`);
    for (const document of result.documents || []) {
      documents.push({
        id: document.name.split("/").at(-1),
        fields: document.fields || {},
        createTime: document.createTime || null,
        updateTime: document.updateTime || null
      });
    }
    pageToken = result.nextPageToken || "";
  } while (pageToken);
  return documents;
}

const collections = {};
for (const collection of COLLECTIONS) {
  collections[collection] = await listCollection(collection);
  console.log(`${collection}: ${collections[collection].length} documents`);
}
// The archive contains only Firestore document data. Credentials are never read
// from disk or written into the archive; they are supplied through environment
// variables for this process only.
const archive = { schemaVersion: 1, sourceProjectId: projectId, exportedAt: new Date().toISOString(), collections };
await mkdir(dirname(outputPath), { recursive: true });
await writeFile(outputPath, `${JSON.stringify(archive, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
console.log(`Firestore backup saved: ${outputPath}`);
