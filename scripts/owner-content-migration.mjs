import { pathToFileURL } from "node:url";
import { adminAuthRequest, googleAccessToken } from "../cloudflare/worker.mjs";
import {
  CONTENT_COLLECTIONS,
  EXPECTED_PROJECT_ID,
  booleanValue,
  inspectStringField,
  isInOwnerGalleryFolder,
  planOwnerAttribution,
  stringValue
} from "../cloudflare/content-migration-planner.mjs";

export { isInOwnerGalleryFolder, planOwnerAttribution };

// This migration assigns management ownership only. Creator attribution fields
// (articles.author_id/author_name, gallery.uploaded_by, gallery_albums.created_by)
// are never read, populated, or changed by it.
function documentUrl(projectId, path) {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/${path}`;
}

const AUDIT_DETAIL_FIELDS = Object.freeze([
  "articles_updated", "gallery_updated", "albums_updated", "skipped", "failed"
]);

async function getDocument(projectId, path, accessToken, fetcher) {
  const response = await fetcher(documentUrl(projectId, path), {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Firestore preflight failed (HTTP ${response.status}).`);
  return response.json();
}

async function listCollection(projectId, collection, accessToken, fetcher) {
  const documents = [];
  let pageToken = "";
  do {
    const query = new URLSearchParams({ pageSize: "300" });
    if (pageToken) query.set("pageToken", pageToken);
    const response = await fetcher(`${documentUrl(projectId, collection)}?${query}`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (!response.ok) throw new Error(`Firestore listing failed for ${collection} (HTTP ${response.status}).`);
    const result = await response.json();
    for (const document of result.documents || []) {
      documents.push({
        id: document.name.split("/").pop(),
        updateTime: document.updateTime,
        fields: document.fields || {}
      });
    }
    pageToken = result.nextPageToken || "";
  } while (pageToken);
  return documents;
}

async function validateOwner(env, projectId, ownerUid, accessToken, authRequest, fetcher) {
  const accountResult = await authRequest(
    env,
    "lookup",
    { localId: [ownerUid] },
    accessToken,
    fetcher
  );
  const account = (accountResult.users || []).find((user) => user.localId === ownerUid);
  if (!account || account.disabled === true) throw new Error("The configured Owner Auth account is missing or disabled.");
  let claims;
  try { claims = JSON.parse(account.customAttributes || "{}"); }
  catch { throw new Error("The configured Owner account has invalid custom claims."); }
  if (!claims || claims.role !== "owner") throw new Error("The configured Auth account does not have the Owner role.");

  const [profile, ownership, marker] = await Promise.all([
    getDocument(projectId, `teachers/${encodeURIComponent(ownerUid)}`, accessToken, fetcher),
    getDocument(projectId, "platform_state/ownership", accessToken, fetcher),
    getDocument(projectId, "platform_state/owner_bootstrap", accessToken, fetcher)
  ]);
  if (!profile || stringValue(profile, "uid") !== ownerUid
    || stringValue(profile, "role") !== "owner" || !booleanValue(profile, "is_active")) {
    throw new Error("The configured Owner does not have a matching active teacher profile.");
  }
  if (!ownership || stringValue(ownership, "owner_uid") !== ownerUid) {
    throw new Error("The configured Owner does not match the platform ownership record.");
  }
  if (!marker || stringValue(marker, "owner_uid") !== ownerUid || !booleanValue(marker, "completed")) {
    throw new Error("The initial Owner bootstrap marker does not match the configured account.");
  }
}

function validateConfiguration(env, args) {
  const projectId = env.FIREBASE_PROJECT_ID;
  const ownerUid = env.OWNER_FIREBASE_UID;
  if (projectId !== EXPECTED_PROJECT_ID || env.BOOTSTRAP_CONFIRM_PROJECT_ID !== projectId) {
    throw new Error("Set FIREBASE_PROJECT_ID and BOOTSTRAP_CONFIRM_PROJECT_ID to the intended school project.");
  }
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(ownerUid || "")) {
    throw new Error("Set OWNER_FIREBASE_UID to the existing Firebase Auth Owner UID.");
  }
  if (!env.FIREBASE_API_KEY || !env.FIREBASE_SERVICE_ACCOUNT_EMAIL || !env.FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY) {
    throw new Error("Provide the Firebase API key and service-account credentials through the secure local environment.");
  }
  const apply = args.includes("--apply");
  if (apply && args.includes("--dry-run")) throw new Error("Choose either --dry-run or --apply, not both.");
  if (apply && (!args.includes(`--confirm-project=${projectId}`)
    || !args.includes(`--confirm-owner=${ownerUid}`) || !args.includes("--allow-live"))) {
    throw new Error("Apply requires matching --confirm-project, --confirm-owner, and --allow-live confirmations.");
  }
  return { projectId, ownerUid, apply };
}

async function updateOwnershipField(projectId, collection, document, field, ownerUid, accessToken, fetcher) {
  if (!document.updateTime) throw new Error("The document has no update timestamp for a safe conditional write.");
  const query = new URLSearchParams();
  query.append("updateMask.fieldPaths", field);
  query.set("currentDocument.updateTime", document.updateTime);
  const url = `${documentUrl(projectId, `${collection}/${encodeURIComponent(document.id)}`)}?${query}`;
  const response = await fetcher(url, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ fields: { [field]: { stringValue: ownerUid } } })
  });
  if (!response.ok) throw new Error(`Conditional update failed (HTTP ${response.status}).`);
}

export function buildContentOwnerMigrationAuditFields({ ownerUid, summary, timestamp = new Date().toISOString() } = {}) {
  if (typeof ownerUid !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(ownerUid)) {
    throw new Error("The Owner UID is invalid for audit logging.");
  }
  const counts = {
    articles_updated: summary?.updated?.articles,
    gallery_updated: summary?.updated?.gallery,
    albums_updated: summary?.updated?.gallery_albums,
    skipped: summary?.skipped,
    failed: summary?.failed
  };
  const detailFields = {};
  for (const key of AUDIT_DETAIL_FIELDS) {
    const value = counts[key];
    if (!Number.isInteger(value) || value < 0 || value > 1000000) {
      throw new Error(`The audit detail ${key} is invalid.`);
    }
    detailFields[key] = { integerValue: String(value) };
  }
  if (typeof timestamp !== "string" || Number.isNaN(Date.parse(timestamp))) {
    throw new Error("The audit timestamp is invalid.");
  }
  return {
    actor_uid: { stringValue: ownerUid },
    actor_role: { stringValue: "owner" },
    action: { stringValue: "content_owner_migration" },
    entity: { stringValue: "content_ownership" },
    entity_id: { stringValue: "initial-owner-management" },
    details: { mapValue: { fields: detailFields } },
    created_at: { timestampValue: new Date(timestamp).toISOString() }
  };
}

async function writeAuditSummary(projectId, ownerUid, summary, accessToken, fetcher) {
  const fields = buildContentOwnerMigrationAuditFields({ ownerUid, summary });
  const response = await fetcher(documentUrl(projectId, "audit_logs"), {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ fields })
  });
  if (!response.ok) throw new Error(`Audit summary write failed (HTTP ${response.status}).`);
}

export async function runOwnerContentMigration({
  env = process.env,
  args = [],
  fetcher = fetch,
  getAccessToken = googleAccessToken,
  authRequest = adminAuthRequest
} = {}) {
  const { projectId, ownerUid, apply } = validateConfiguration(env, args);
  const token = await getAccessToken(env, fetcher);
  await validateOwner(env, projectId, ownerUid, token, authRequest, fetcher);

  const records = [];
  for (const collection of CONTENT_COLLECTIONS) {
    const documents = await listCollection(projectId, collection, token, fetcher);
    for (const document of documents) {
      const plan = planOwnerAttribution(collection, document, ownerUid);
      records.push({ collection, id: document.id, updateTime: document.updateTime, ...plan });
    }
  }

  const summary = {
    mode: apply ? "apply" : "dry-run",
    outcome: apply ? "in-progress" : "dry-run",
    wouldUpdate: records.filter((record) => record.action === "update").length,
    updated: { articles: 0, gallery: 0, gallery_albums: 0 },
    updatedTotal: 0,
    skipped: records.filter((record) => record.action === "skip").length,
    failed: 0,
    dataUpdatesApplied: false,
    auditWritten: false,
    partialSuccess: false,
    records: records.map(({ collection, id, action, field, reason }) => ({ collection, id, action, field, reason }))
  };

  if (!apply) return summary;

  for (const record of records.filter((item) => item.action === "update")) {
    try {
      await updateOwnershipField(projectId, record.collection, record, record.field, ownerUid, token, fetcher);
      summary.updated[record.collection] += 1;
      record.action = "updated";
    } catch (error) {
      summary.failed += 1;
      record.action = "failed";
      record.reason = error.message;
    }
  }

  summary.records = records.map(({ collection, id, action, field, reason }) => ({ collection, id, action, field, reason }));
  summary.updatedTotal = summary.updated.articles + summary.updated.gallery + summary.updated.gallery_albums;
  summary.dataUpdatesApplied = summary.updatedTotal > 0;
  try {
    await writeAuditSummary(projectId, ownerUid, summary, token, fetcher);
    summary.auditWritten = true;
  } catch (error) {
    summary.failed += 1;
    summary.auditWritten = false;
    summary.auditError = error.message;
  }
  if (summary.auditWritten) {
    summary.outcome = summary.failed ? "completed-with-failures" : "completed";
  } else if (summary.dataUpdatesApplied) {
    summary.partialSuccess = true;
    summary.outcome = "updates-applied-audit-failed";
    summary.warning = "Data updates were applied to Firestore and were NOT rolled back. Audit logging failed and must be reconciled manually.";
  } else {
    summary.outcome = "audit-failed";
  }
  return summary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const summary = await runOwnerContentMigration({ args: process.argv.slice(2) });
    console.log(JSON.stringify(summary, null, 2));
    if (summary.failed) process.exitCode = 1;
  } catch (error) {
    console.error(error.message || "Content ownership migration preflight failed.");
    process.exitCode = 1;
  }
}
