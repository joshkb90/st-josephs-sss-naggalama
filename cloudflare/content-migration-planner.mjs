// Shared, runtime-neutral planning logic for the initial Owner content
// ownership migration. Used by both the local CLI and the Worker dry-run route.
export const EXPECTED_PROJECT_ID = "st-josephs-sss-naggalama";
export const CONTENT_COLLECTIONS = Object.freeze(["articles", "gallery", "gallery_albums"]);

const MANAGEMENT_FIELD = "managed_by";
const COLLECTION_FIELDS = Object.freeze({
  articles: MANAGEMENT_FIELD,
  gallery: MANAGEMENT_FIELD,
  gallery_albums: MANAGEMENT_FIELD
});
const LEGACY_OWNER_VALUES = new Set(["", "migration"]);
const AMBIGUOUS_REASONS = new Set([
  "malformed-management",
  "malformed-public-id",
  "cloudinary-folder-does-not-match-owner"
]);

export function inspectStringField(document, field) {
  const fields = document?.fields;
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) return { status: "malformed" };
  if (!Object.prototype.hasOwnProperty.call(fields, field)) return { status: "missing" };
  const value = fields[field];
  if (!value || typeof value !== "object" || Array.isArray(value)) return { status: "malformed" };
  const keys = Object.keys(value);
  if (keys.length !== 1 || keys[0] !== "stringValue" || typeof value.stringValue !== "string") {
    return { status: "malformed" };
  }
  return { status: "valid", value: value.stringValue };
}

export function stringValue(document, field) {
  const result = inspectStringField(document, field);
  return result.status === "valid" ? result.value : null;
}

function isWellFormedPublicId(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 500
    && /^[A-Za-z0-9][A-Za-z0-9_-]*(?:\/[A-Za-z0-9][A-Za-z0-9_-]*)*$/.test(value);
}

export function booleanValue(document, field) {
  return document?.fields?.[field]?.booleanValue === true;
}

export function isInOwnerGalleryFolder(publicId, ownerUid) {
  if (typeof publicId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(ownerUid || "")) return false;
  const prefix = `school/gallery/${ownerUid}/`;
  if (publicId.length > 500 || !publicId.startsWith(prefix) || publicId.includes("..")) return false;
  return /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(publicId.slice(prefix.length));
}

export function planOwnerAttribution(collection, document, ownerUid) {
  const field = COLLECTION_FIELDS[collection];
  if (!field) throw new Error("Unsupported content collection.");
  const management = inspectStringField(document, field);
  if (management.status === "malformed") return { action: "skip", reason: "malformed-management" };
  if (management.status === "valid") {
    if (management.value === ownerUid) return { action: "skip", reason: "already-owner" };
    if (!LEGACY_OWNER_VALUES.has(management.value)) {
      return { action: "skip", reason: "existing-management" };
    }
  }
  if (collection === "gallery") {
    const publicId = inspectStringField(document, "public_id");
    if (publicId.status !== "valid" || !isWellFormedPublicId(publicId.value)) {
      return { action: "skip", reason: "malformed-public-id" };
    }
    // The Cloudinary folder is supporting evidence only. It does not prove who
    // uploaded the asset, so it is used conservatively before assigning
    // management ownership to the initial Owner.
    if (!isInOwnerGalleryFolder(publicId.value, ownerUid)) {
      return { action: "skip", reason: "cloudinary-folder-does-not-match-owner" };
    }
  }
  const reason = management.status === "missing"
    ? "missing-management"
    : management.value === "" ? "empty-legacy-management" : "legacy-placeholder";
  return { action: "update", field, reason };
}

export function classifyOwnerAttribution(plan) {
  if (plan?.action === "update") return "eligible";
  if (AMBIGUOUS_REASONS.has(plan?.reason)) return "ambiguous";
  return "skipped";
}
