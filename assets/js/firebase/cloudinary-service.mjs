import { getFirebaseServices } from "./firebase-app.mjs";
import { requireRole } from "./auth-service.mjs";
import { requestSchoolBackend } from "./backend-service.mjs";

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const ALLOWED_FORMATS = new Set(["jpg", "jpeg", "png", "webp"]);
const MEDIA_ROLES = ["owner", "admin", "editor"];
const ADMIN_ROLES = ["owner", "admin"];

export function validateSchoolImage(file) {
  if (!(file instanceof File) || !ALLOWED_TYPES.has(file.type) || file.size > MAX_IMAGE_BYTES) {
    throw new Error("Choose a JPEG, PNG, or WebP image no larger than 8 MB.");
  }
}

// Submit the signed parameters unchanged from the Worker. Only the file,
// api_key and signature fields are added for Cloudinary's signed upload.
export function buildSignedUploadForm(file, signed) {
  const form = new FormData();
  form.append("file", file);
  for (const [key, value] of Object.entries(signed.parameters)) form.append(key, String(value));
  form.append("api_key", signed.apiKey);
  form.append("signature", signed.signature);
  return form;
}

export async function uploadSchoolImage(file, assetType = "gallery", replaceDocumentId = null) {
  await requireRole(...MEDIA_ROLES);
  validateSchoolImage(file);
  if (!["gallery", "article"].includes(assetType)) throw new Error("Unsupported image category.");
  const body = { assetType };
  if (replaceDocumentId) {
    if (assetType !== "gallery") throw new Error("Only gallery images can be replaced.");
    body.replaceDocumentId = replaceDocumentId;
  }
  const signed = await requestSchoolBackend("media/sign-upload", { body });
  if (!signed?.parameters || !signed?.signature || !signed?.apiKey || !signed?.uploadUrl) {
    throw new Error("The school media service returned an incomplete upload authorization.");
  }
  const form = buildSignedUploadForm(file, signed);
  const response = await fetch(signed.uploadUrl, { method: "POST", body: form });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error?.message || "Cloudinary rejected the image upload.");
  // SEC-03/SEC-09: verify the Cloudinary response on the browser side before
  // the asset is accepted. The asset must be the exact authenticated image the
  // Worker signed in the expected owner folder, within size and format limits.
  const expectedPublicId = `${signed.parameters.folder}/${signed.parameters.public_id}`;
  const format = String(result.format || "").toLowerCase();
  const returnedPublicId = typeof result.public_id === "string" ? result.public_id : "";
  const folderPrefix = `${String(signed.parameters.folder).replace(/\/$/, "")}/`;
  if (returnedPublicId !== expectedPublicId
    || !returnedPublicId.startsWith(folderPrefix)
    || returnedPublicId.includes("..")
    || result.type !== "authenticated"
    || (result.resource_type && result.resource_type !== "image")
    || !ALLOWED_FORMATS.has(format)
    || !(typeof result.bytes === "number" && result.bytes > 0 && result.bytes <= MAX_IMAGE_BYTES)) {
    throw new Error("The uploaded image did not match the authorized school media upload. The image was not saved.");
  }
  return { public_id: returnedPublicId, asset_id: result.asset_id, format, bytes: result.bytes, type: result.type, resource_type: result.resource_type };
}

export async function deleteSchoolImage(documentId, publicId) {
  await requireRole(...MEDIA_ROLES);
  if (!documentId || !publicId) throw new Error("The image record is missing its identifiers.");
  return requestSchoolBackend("media/delete", { body: { documentId, publicId } });
}

export async function replaceSchoolImage(documentId, oldPublicId, newUpload) {
  const { role } = await requireRole(...MEDIA_ROLES);
  if (!documentId || !oldPublicId || !newUpload?.public_id || !newUpload?.format) {
    throw new Error("The existing image and completed replacement upload are required.");
  }
  return requestSchoolBackend("media/replace", {
    body: { documentId, oldPublicId, newPublicId: newUpload.public_id, newAssetId: newUpload.asset_id || "", newFormat: newUpload.format, role }
  });
}

export async function cleanupSchoolImages() {
  await requireRole(...ADMIN_ROLES);
  return requestSchoolBackend("media/cleanup", { body: {} });
}

export async function imageDeliveryUrl(documentId) {
  const { config } = await getFirebaseServices();
  if (!config.workerUrl) throw new Error("The school backend URL is not configured.");
  return new URL(`/media/public/${encodeURIComponent(documentId)}`, config.workerUrl).toString();
}

// Private drafts are fetched as an authenticated blob: the Worker proxies the
// private bytes and never exposes a shareable signed Cloudinary URL (SEC-04).
export async function previewImageObjectUrl(documentId) {
  const { auth, config } = await getFirebaseServices();
  if (!config.workerUrl) throw new Error("The school backend URL is not configured.");
  const user = auth.currentUser;
  if (!user) throw new Error("Sign in before previewing private images.");
  const response = await fetch(new URL(`/media/preview/${encodeURIComponent(documentId)}`, config.workerUrl).toString(), {
    headers: { Authorization: `Bearer ${await user.getIdToken()}` },
    cache: "no-store"
  });
  if (!response.ok) throw new Error("This image preview is not available.");
  return URL.createObjectURL(await response.blob());
}
