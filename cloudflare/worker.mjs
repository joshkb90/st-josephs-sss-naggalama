import {
  CONTENT_COLLECTIONS,
  EXPECTED_PROJECT_ID,
  booleanValue,
  classifyOwnerAttribution,
  planOwnerAttribution,
  stringValue
} from "./content-migration-planner.mjs";

const CERT_URL = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
// Least privilege: Firestore datastore access, Identity Toolkit staff management,
// and userinfo.email for the service account assertion. No full cloud-platform
// scope is needed for the operations this Worker performs.
const AUTH_SCOPE = "https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/identitytoolkit https://www.googleapis.com/auth/userinfo.email";
const MAX_BODY_BYTES = 16 * 1024;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const ALLOWED_FORMATS = ["jpg", "jpeg", "png", "webp"];
const STAFF_ROLES = new Set(["owner", "admin", "editor"]);
const OWNER_ROLES = new Set(["owner"]);
const ADMIN_ROLES = new Set(["owner", "admin"]);
const EDITORIAL_ROLES = new Set(["owner", "admin", "editor"]);
const LEGACY_ROLES = new Set(["super_admin", "teacher", "viewer"]);
const OWNERSHIP_TRANSFER_TTL_MS = 10 * 60 * 1000;
const AUDIT_POLICIES = Object.freeze({
  staff_invite: { entity: "teacher", roles: ADMIN_ROLES, details: ["role"] },
  staff_update: { entity: "teacher", roles: ADMIN_ROLES, details: ["role", "is_active"] },
  gallery_register: { entity: "gallery", roles: EDITORIAL_ROLES, details: ["role"] },
  gallery_delete: { entity: "gallery", roles: EDITORIAL_ROLES, details: ["role"] },
  gallery_replace: { entity: "gallery", roles: EDITORIAL_ROLES, details: ["ownerFolder", "oldAssetRemoved"] },
  gallery_cleanup: { entity: "gallery", roles: ADMIN_ROLES, details: ["processed", "remaining"] },
  content_owner_migration: {
    entity: "content_ownership",
    roles: OWNER_ROLES,
    details: ["articles_updated", "gallery_updated", "albums_updated", "skipped", "failed"]
  }
});
const RATE = new Map();
let certCache = null;
let certCacheUntil = 0;
const googleTokenCache = new Map();

function bytesToBase64Url(bytes) {
  let binary = "";
  for (const value of bytes) binary += String.fromCharCode(value);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function base64UrlToBytes(value) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - base64.length % 4) % 4));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function base64UrlJson(value) {
  return JSON.parse(new TextDecoder().decode(base64UrlToBytes(value)));
}

function pemCertificateToSpki(pem) {
  const encoded = pem.replace(/-----[^-]+-----/g, "").replace(/\s/g, "");
  const binary = atob(encoded);
  const der = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  const read = (offset) => {
    const tag = der[offset];
    let length = der[offset + 1];
    let header = 2;
    if (length & 0x80) {
      const width = length & 0x7f;
      length = 0;
      for (let i = 0; i < width; i++) length = length * 256 + der[offset + 2 + i];
      header += width;
    }
    return { tag, start: offset, content: offset + header, end: offset + header + length };
  };
  const certificate = read(0);
  const tbs = read(certificate.content);
  let cursor = tbs.content;
  let field = read(cursor);
  if (field.tag === 0xa0) { cursor = field.end; field = read(cursor); }
  // TBSCertificate fields before SubjectPublicKeyInfo: serial, signature,
  // issuer, validity, and subject. Use DER sequence boundaries, not text scans.
  for (let i = 0; i < 5; i++) { cursor = field.end; field = read(cursor); }
  if (field.tag !== 0x30 || field.end > tbs.end) throw new Error("Invalid Firebase signing certificate.");
  return der.slice(field.start, field.end);
}

async function getFirebaseCertificates(fetcher = fetch) {
  if (certCache && Date.now() < certCacheUntil) return certCache;
  const response = await fetcher(CERT_URL);
  if (!response.ok) throw new Error("Firebase token certificates are unavailable.");
  const certificates = await response.json();
  const cacheSeconds = Number((response.headers.get("cache-control") || "").match(/max-age=(\d+)/)?.[1] || 300);
  certCache = certificates;
  certCacheUntil = Date.now() + Math.max(60, Math.min(cacheSeconds, 3600)) * 1000;
  return certificates;
}

export async function verifyFirebaseIdToken(token, env, fetcher = fetch) {
  if (!env.FIREBASE_PROJECT_ID || !token) throw new Error("Firebase authentication is not configured.");
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Invalid Firebase ID token.");
  let header;
  let claims;
  try { header = base64UrlJson(parts[0]); claims = base64UrlJson(parts[1]); }
  catch { throw new Error("Invalid Firebase ID token."); }
  const now = Math.floor(Date.now() / 1000);
  if (header.alg !== "RS256" || typeof header.kid !== "string" || !header.kid
    || typeof claims.sub !== "string" || claims.sub.length < 1 || claims.sub.length > 128
    || claims.aud !== env.FIREBASE_PROJECT_ID
    || claims.iss !== `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`
    || !Number.isInteger(claims.iat) || !Number.isInteger(claims.exp) || !Number.isInteger(claims.auth_time)
    || claims.iat > now + 60 || claims.auth_time > now + 60 || claims.exp <= now) {
    throw new Error("Invalid or expired Firebase ID token.");
  }
  const certificates = await getFirebaseCertificates(fetcher);
  const pem = certificates[header.kid];
  if (!pem) { certCache = null; throw new Error("Unknown Firebase signing key."); }
  const key = await crypto.subtle.importKey("spki", pemCertificateToSpki(pem), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, base64UrlToBytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!valid) throw new Error("Invalid Firebase ID token signature.");
  if (claims.auth_time && claims.auth_time > Math.floor(Date.now() / 1000) + 60) throw new Error("Invalid Firebase authentication time.");
  return claims;
}

export async function cloudinaryUploadSignature(parameters, apiSecret) {
  const serialized = Object.keys(parameters).filter((key) => parameters[key] !== "" && parameters[key] != null)
    .sort().map((key) => `${key}=${parameters[key]}`).join("&");
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(serialized + apiSecret));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function cloudinaryDeliverySignature(pathAfterType, apiSecret) {
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(pathAfterType + apiSecret));
  return bytesToBase64Url(new Uint8Array(digest)).slice(0, 8);
}

function corsFor(request, env) {
  const origin = request.headers.get("Origin");
  const allowed = String(env.ALLOWED_ORIGINS || "").split(",").map((item) => item.trim()).filter(Boolean);
  if (origin && !allowed.includes(origin)) return null;
  const headers = { "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": "Authorization,Content-Type", "Vary": "Origin" };
  if (origin) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

function responseJson(status, data, cors = {}) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors } });
}

function withCors(response, cors) {
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers: { ...Object.fromEntries(response.headers), ...cors } });
}

async function requestBody(request) {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > MAX_BODY_BYTES) { const error = new Error("Request is too large."); error.status = 413; throw error; }
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) { const error = new Error("Request is too large."); error.status = 413; throw error; }
  let value;
  try { value = JSON.parse(text); }
  catch { const error = new Error("Request body must be valid JSON."); error.status = 400; throw error; }
  if (!value || typeof value !== "object" || Array.isArray(value)) { const error = new Error("Request body must be a JSON object."); error.status = 400; throw error; }
  return value;
}

async function authenticate(request, env, verifier, fetcher = fetch) {
  const match = (request.headers.get("Authorization") || "").match(/^Bearer\s+(.+)$/i);
  if (!match) throw new Error("Sign in is required.");
  const claims = await verifier(match[1], env);
  if (!STAFF_ROLES.has(claims.role) || claims.disabled === true) throw new Error("This account has no active staff role.");
  requiredEnv(env, ["FIREBASE_PROJECT_ID", "FIREBASE_API_KEY"]);
  const profileUrl = `${fireStoreDocumentUrl(env, `teachers/${encodeURIComponent(claims.sub)}`)}?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`;
  const profileResponse = await firestoreRequest(profileUrl, match[1], {}, fetcher);
  if (!profileResponse.ok) throw new Error("This staff profile is inactive or unavailable.");
  const profile = await profileResponse.json();
  if (valueOf(profile, "is_active") !== true || valueOf(profile, "role") !== claims.role) throw new Error("This staff role is inactive or outdated.");
  if (claims.role === "owner") {
    const ownershipUrl = `${fireStoreDocumentUrl(env, "platform_state/ownership")}?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`;
    const ownershipResponse = await firestoreRequest(ownershipUrl, match[1], {}, fetcher);
    if (!ownershipResponse.ok || valueOf(await ownershipResponse.json(), "owner_uid") !== claims.sub) {
      throw new Error("This Owner authorization is inactive or outdated.");
    }
  }
  return claims;
}

function requireRole(claims, ...roles) {
  if (!roles.includes(claims.role)) throw new Error("You are not authorized to perform this action.");
}

function isAdminRole(role) { return ADMIN_ROLES.has(role); }
function isEditorialRole(role) { return EDITORIAL_ROLES.has(role); }

function requiredEnv(env, names) {
  const missing = names.filter((name) => !env[name]);
  if (missing.length) throw new Error(`Backend configuration is missing: ${missing.join(", ")}.`);
}

function cloudinaryUrl(env, path) {
  return `https://api.cloudinary.com/v1_1/${encodeURIComponent(env.CLOUDINARY_CLOUD_NAME)}/${path}`;
}

function fireStoreDocumentUrl(env, documentPath) {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(env.FIREBASE_PROJECT_ID)}/databases/(default)/documents/${documentPath}`;
}

function fireStoreApiUrl(env, method) {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(env.FIREBASE_PROJECT_ID)}/databases/(default)/documents:${method}?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`;
}

function fireStoreDocumentName(env, documentPath) {
  return `projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/${documentPath}`;
}

async function firestoreRequest(url, token, init = {}, fetcher = fetch) {
  return fetcher(url, { ...init, headers: { ...(init.headers || {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
}

function valueOf(document, field) {
  const value = document?.fields?.[field];
  if (!value) return undefined;
  return value.stringValue ?? value.booleanValue ?? value.integerValue ?? value.timestampValue;
}

function firestoreString(value) { return { stringValue: String(value) }; }
function firestoreBool(value) { return { booleanValue: Boolean(value) }; }
function firestoreInteger(value) { return { integerValue: String(Math.trunc(value)) }; }
function firestoreMap(fields) { return { mapValue: { fields } }; }

function ownershipError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

async function beginFirestoreTransaction(env, accessToken, fetcher) {
  const response = await firestoreRequest(fireStoreApiUrl(env, "beginTransaction"), accessToken, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ options: { readWrite: {} } })
  }, fetcher);
  if (!response.ok) throw ownershipError(503, "The ownership service could not start a transaction.");
  const result = await response.json();
  if (!result.transaction) throw ownershipError(503, "The ownership service returned no transaction.");
  return result.transaction;
}

async function readFirestoreTransactionDocument(env, path, transaction, accessToken, fetcher) {
  const query = new URLSearchParams({ key: env.FIREBASE_API_KEY });
  if (transaction) query.set("transaction", transaction);
  const response = await firestoreRequest(`${fireStoreDocumentUrl(env, path)}?${query}`, accessToken, {}, fetcher);
  if (response.status === 404) return null;
  if (!response.ok) throw ownershipError(503, "A required ownership record could not be read.");
  return response.json();
}

async function queryFirestoreTransaction(env, collectionId, field, value, transaction, accessToken, fetcher) {
  const response = await firestoreRequest(fireStoreApiUrl(env, "runQuery"), accessToken, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId }],
        where: { fieldFilter: { field: { fieldPath: field }, op: "EQUAL", value: firestoreString(value) } }
      },
      transaction
    })
  }, fetcher);
  if (!response.ok) throw ownershipError(503, "Owner records could not be verified.");
  const results = await response.json();
  return results.map((item) => item.document).filter(Boolean);
}

async function queryFirestoreByField(env, collectionId, field, value, accessToken, fetcher, transaction) {
  const body = {
    structuredQuery: {
      from: [{ collectionId }],
      where: { fieldFilter: { field: { fieldPath: field }, op: "EQUAL", value: firestoreString(value) } }
    }
  };
  if (transaction) body.transaction = transaction;
  const response = await firestoreRequest(fireStoreApiUrl(env, "runQuery"), accessToken, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
  }, fetcher);
  if (!response.ok) throw ownershipError(503, "The gallery asset references could not be verified.");
  return (await response.json()).map((item) => item.document).filter(Boolean);
}

function firestoreUpdateWrite(env, path, fields, currentDocument) {
  return {
    update: { name: fireStoreDocumentName(env, path), fields },
    updateMask: { fieldPaths: Object.keys(fields) },
    currentDocument
  };
}

function firestoreDeleteWrite(env, path, currentDocument) {
  return { delete: fireStoreDocumentName(env, path), currentDocument };
}

async function commitFirestoreTransaction(env, transaction, writes, accessToken, fetcher) {
  const response = await firestoreRequest(fireStoreApiUrl(env, "commit"), accessToken, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ writes, transaction })
  }, fetcher);
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    if (response.status === 409 || error.error?.status === "ABORTED" || error.error?.status === "FAILED_PRECONDITION") {
      throw ownershipError(409, "Ownership records changed concurrently. Reload and retry.");
    }
    throw ownershipError(503, "The ownership change could not be committed.");
  }
  return response.json().catch(() => ({}));
}

async function lookupAuthUser(env, uid, accessToken, fetcher, { allowDisabled = false } = {}) {
  const result = await adminAuthRequest(env, "lookup", { localId: [uid] }, accessToken, fetcher);
  const user = (result.users || []).find((item) => item.localId === uid);
  if (!user || (!allowDisabled && user.disabled === true)) throw ownershipError(409, "The selected account is missing or disabled.");
  let claims = {};
  if (user.customAttributes) {
    try { claims = JSON.parse(user.customAttributes); }
    catch { throw ownershipError(409, "The selected account has invalid custom claims; repair it before continuing."); }
    if (!claims || typeof claims !== "object" || Array.isArray(claims)) {
      throw ownershipError(409, "The selected account has invalid custom claims; repair it before continuing.");
    }
  }
  return { user, claims };
}

async function setAuthRole(env, uid, role, accessToken, fetcher, { allowDisabled = false } = {}) {
  const { user, claims } = await lookupAuthUser(env, uid, accessToken, fetcher, { allowDisabled });
  await adminAuthRequest(env, "update", {
    localId: uid,
    customAttributes: JSON.stringify({ ...claims, role })
  }, accessToken, fetcher);
  return { user, previousClaims: claims };
}

function ownershipAuditWrite(env, { actorUid, action, transferId, recipientUid, outcome, timestamp }) {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(actorUid || "")
    || !["ownership_transfer_initiated", "ownership_transfer_completed", "ownership_previous_claim_synchronized"].includes(action)
    || !/^[A-Za-z0-9_-]{1,128}$/.test(recipientUid || "")
    || !Number.isFinite(Date.parse(timestamp))) {
    throw ownershipError(500, "The ownership audit entry is invalid.");
  }
  const id = `ownership-${crypto.randomUUID()}`;
  const fields = {
    actor_uid: firestoreString(actorUid),
    actor_role: firestoreString("owner"),
    action: firestoreString(action),
    entity: firestoreString("ownership"),
    entity_id: firestoreString(transferId),
    details: firestoreMap({
      initiating_owner_uid: firestoreString(actorUid),
      receiving_account_uid: firestoreString(recipientUid),
      outcome: firestoreString(outcome)
    }),
    created_at: { timestampValue: timestamp }
  };
  return {
    update: { name: fireStoreDocumentName(env, `audit_logs/${id}`), fields },
    currentDocument: { exists: false }
  };
}

async function requireRecentOwnerReauthentication(claims) {
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isInteger(claims.auth_time) || claims.auth_time > now + 30 || now - claims.auth_time > 300) {
    throw ownershipError(401, "Reauthenticate within the last five minutes before changing ownership.");
  }
}

function mimeForFormat(format) {
  if (format === "png") return "image/png";
  if (format === "webp") return "image/webp";
  return "image/jpeg";
}

// SEC-01/SEC-03 defense in depth: a gallery record may only reference assets
// that were uploaded into the record owner's own Cloudinary folder
// (school/gallery/<ownerUid>/<ownerUid>-...), however the record was written.
function galleryAssetInOwnerFolder(publicId, ownerUid) {
  if (typeof publicId !== "string" || typeof ownerUid !== "string") return false;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(ownerUid)) return false;
  if (publicId.length > 500 || publicId.includes("..")) return false;
  const prefix = `school/gallery/${ownerUid}/`;
  if (!publicId.startsWith(prefix)) return false;
  const tail = publicId.slice(prefix.length);
  return /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(tail);
}

function galleryAssetRegistryPath(assetId) {
  if (typeof assetId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(assetId)) {
    throw ownershipError(400, "The Cloudinary asset identifier is invalid.");
  }
  return `gallery_asset_registry/${encodeURIComponent(assetId)}`;
}

async function verifiedCloudinaryAsset(publicId, expectedAssetId, expectedFormat, ownerUid, env, cloudFetch, requireRecent = false) {
  if (!galleryAssetInOwnerFolder(publicId, ownerUid)) throw ownershipError(403, "The uploaded asset is not in the authorized staff folder.");
  const authorization = `Basic ${btoa(`${env.CLOUDINARY_API_KEY}:${env.CLOUDINARY_API_SECRET}`)}`;
  const resourceUrl = cloudinaryUrl(env, `resources/image/authenticated/${publicId.split("/").map(encodeURIComponent).join("/")}`);
  const response = await cloudFetch(resourceUrl, { headers: { Authorization: authorization } });
  if (!response.ok) throw ownershipError(400, "The Cloudinary asset could not be verified.");
  const resource = await response.json();
  const format = String(resource.format || "").toLowerCase();
  const createdAt = Date.parse(resource.created_at || "");
  const age = Date.now() - createdAt;
  if (resource.public_id !== publicId || resource.type !== "authenticated"
    || resource.resource_type !== "image" || !ALLOWED_FORMATS.includes(format)
    || format !== String(expectedFormat || "").toLowerCase()
    || typeof resource.asset_id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(resource.asset_id)
    || (expectedAssetId && resource.asset_id !== expectedAssetId)
    || !Number.isInteger(resource.bytes) || resource.bytes < 1 || resource.bytes > MAX_IMAGE_BYTES
    || !Number.isFinite(createdAt) || (requireRecent && (age < -120000 || age > 60 * 60 * 1000))) {
    throw ownershipError(400, "The Cloudinary asset details do not match a recent authorized upload.");
  }
  return { ...resource, format, authorization };
}

async function signCloudinaryUrl(publicId, format, env, transformation = "w_1600,c_limit,q_auto") {
  const tail = `${transformation}/${publicId}.${format}`;
  const signature = await cloudinaryDeliverySignature(tail, env.CLOUDINARY_API_SECRET);
  const encodedId = publicId.split("/").map(encodeURIComponent).join("/");
  return `https://res.cloudinary.com/${encodeURIComponent(env.CLOUDINARY_CLOUD_NAME)}/image/authenticated/s--${signature}--/${transformation}/${encodedId}.${encodeURIComponent(format)}`;
}

export async function googleAccessToken(env, fetcher = fetch) {
  requiredEnv(env, ["FIREBASE_SERVICE_ACCOUNT_EMAIL", "FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY"]);
  const cacheKey = `${env.FIREBASE_SERVICE_ACCOUNT_EMAIL}:${String(env.FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY).slice(-32)}`;
  const cached = googleTokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 30000) return cached.token;
  const now = Math.floor(Date.now() / 1000);
  const header = bytesToBase64Url(new TextEncoder().encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const payload = bytesToBase64Url(new TextEncoder().encode(JSON.stringify({
    iss: env.FIREBASE_SERVICE_ACCOUNT_EMAIL, scope: AUTH_SCOPE, aud: GOOGLE_TOKEN_URL, iat: now, exp: now + 3500
  })));
  const privatePem = env.FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY.replace(/\\n/g, "\n");
  const keyBinary = atob(privatePem.replace(/-----[^-]+-----/g, "").replace(/\s/g, ""));
  const keyBytes = Uint8Array.from(keyBinary, (character) => character.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", keyBytes, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const data = new TextEncoder().encode(`${header}.${payload}`);
  const signature = bytesToBase64Url(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, data)));
  const assertion = `${header}.${payload}.${signature}`;
  const response = await fetcher(GOOGLE_TOKEN_URL, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.access_token) throw new Error("Firebase server authorization failed.");
  const ttlSeconds = Math.max(60, Number(result.expires_in) || 3600);
  googleTokenCache.set(cacheKey, { token: result.access_token, expiresAt: Date.now() + ttlSeconds * 1000 });
  return result.access_token;
}

async function serviceAccessToken(env, fetcher = fetch) {
  if (!env.FIREBASE_SERVICE_ACCOUNT_EMAIL || !env.FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY) {
    const error = new Error("The school backend service account is not configured.");
    error.status = 503;
    throw error;
  }
  try { return await googleAccessToken(env, fetcher); }
  catch {
    const error = new Error("The school backend service account is unavailable.");
    error.status = 503;
    throw error;
  }
}

async function writeAuditLog(env, accessToken, claims, entry, fetcher = fetch) {
  const policy = AUDIT_POLICIES[entry?.action];
  if (!policy || !claims || !/^[A-Za-z0-9_-]{1,128}$/.test(claims.sub || "")
    || !policy.roles.has(claims.role) || entry.actorUid !== claims.sub
    || entry.entity !== policy.entity
    || typeof entry.entityId !== "string" || entry.entityId.length > 200) {
    throw ownershipError(500, "The Worker audit entry failed validation.");
  }
  const detailFields = {};
  for (const key of policy.details) {
    const value = entry.details?.[key];
    if (value === undefined) continue;
    if (typeof value === "string" && value.length <= 500) detailFields[key] = firestoreString(value);
    else if (typeof value === "boolean") detailFields[key] = { booleanValue: value };
    else if (Number.isInteger(value)) detailFields[key] = firestoreInteger(value);
    else throw ownershipError(500, "The Worker audit details failed validation.");
  }
  const fields = {
    actor_uid: firestoreString(claims.sub),
    actor_role: firestoreString(claims.role),
    action: firestoreString(entry.action),
    entity: firestoreString(policy.entity),
    entity_id: firestoreString(entry.entityId),
    details: firestoreMap(detailFields),
    created_at: { timestampValue: new Date().toISOString() }
  };
  let response;
  try {
    response = await firestoreRequest(`${fireStoreDocumentUrl(env, "audit_logs")}?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`, accessToken, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fields })
    }, fetcher);
  } catch (error) {
    console.error(`[Worker audit] Write failed (${error && error.name || "network error"}).`);
    return false;
  }
  if (!response.ok) {
    console.error(`[Worker audit] Firestore returned HTTP ${response.status}.`);
    return false;
  }
  return true;
}

export async function adminAuthRequest(env, method, body, accessToken, fetcher = fetch) {
  const action = method === "create" ? "accounts" : `accounts:${method}`;
  const url = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(env.FIREBASE_PROJECT_ID)}/${action}?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`;
  const response = await fetcher(url, { method: "POST", headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error?.message || "Firebase staff management request failed.");
  return result;
}

function assertOneCurrentOwner(ownerDocuments, ownerUid) {
  const owners = ownerDocuments.map((document) => valueOf(document, "uid")
    || document.name?.split("/").pop()).filter(Boolean);
  if (owners.length !== 1 || owners[0] !== ownerUid) {
    throw ownershipError(409, "Ownership records are inconsistent. Stop and reconcile them before continuing.");
  }
}

async function initiateOwnershipTransfer(request, env, claims, accessToken, fetcher) {
  requireRole(claims, "owner");
  await requireRecentOwnerReauthentication(claims);
  const body = await requestBody(request);
  const recipientUid = String(body.recipientUid || "");
  if (body.confirmation !== "INITIATE OWNERSHIP TRANSFER") {
    return responseJson(400, { error: "Explicit ownership-transfer confirmation is required." });
  }
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(recipientUid) || recipientUid === claims.sub) {
    return responseJson(400, { error: "Choose an eligible Administrator account." });
  }

  const transaction = await beginFirestoreTransaction(env, accessToken, fetcher);
  const ownership = await readFirestoreTransactionDocument(env, "platform_state/ownership", transaction, accessToken, fetcher);
  const currentOwner = await readFirestoreTransactionDocument(env, `teachers/${encodeURIComponent(claims.sub)}`, transaction, accessToken, fetcher);
  const recipient = await readFirestoreTransactionDocument(env, `teachers/${encodeURIComponent(recipientUid)}`, transaction, accessToken, fetcher);
  const transfer = await readFirestoreTransactionDocument(env, "platform_state/ownership_transfer", transaction, accessToken, fetcher);
  if (valueOf(ownership, "owner_uid") !== claims.sub
    || valueOf(currentOwner, "role") !== "owner" || valueOf(currentOwner, "is_active") !== true) {
    throw ownershipError(403, "Only the active Owner may initiate a handover.");
  }
  if (valueOf(recipient, "role") !== "admin" || valueOf(recipient, "is_active") !== true) {
    throw ownershipError(400, "The recipient must be an existing active Administrator.");
  }
  const { claims: recipientClaims } = await lookupAuthUser(env, recipientUid, accessToken, fetcher);
  if (recipientClaims.role !== "admin") {
    throw ownershipError(409, "The recipient's Authentication role is not Administrator.");
  }
  if (valueOf(transfer, "status") === "pending"
    && Date.parse(valueOf(transfer, "expires_at")) > Date.now()) {
    throw ownershipError(409, "A handover is already pending.");
  }
  if (valueOf(transfer, "status") === "completed" && valueOf(transfer, "previous_claim_synced") !== true) {
    throw ownershipError(409, "Reconcile the previous Owner's claims before starting another handover.");
  }
  const owners = await queryFirestoreTransaction(env, "teachers", "role", "owner", transaction, accessToken, fetcher);
  assertOneCurrentOwner(owners, claims.sub);

  const now = new Date();
  const expiresAt = new Date(now.getTime() + OWNERSHIP_TRANSFER_TTL_MS);
  const transferId = crypto.randomUUID();
  const transferFields = {
    transfer_id: firestoreString(transferId),
    status: firestoreString("pending"),
    initiating_owner_uid: firestoreString(claims.sub),
    recipient_uid: firestoreString(recipientUid),
    initiated_at: { timestampValue: now.toISOString() },
    expires_at: { timestampValue: expiresAt.toISOString() },
    previous_claim_synced: firestoreBool(false)
  };
  const transferWrite = firestoreUpdateWrite(
    env, "platform_state/ownership_transfer", transferFields,
    transfer ? { updateTime: transfer.updateTime } : { exists: false }
  );
  const audit = ownershipAuditWrite(env, {
    actorUid: claims.sub, action: "ownership_transfer_initiated",
    transferId, recipientUid, outcome: "pending", timestamp: now.toISOString()
  });
  await commitFirestoreTransaction(env, transaction, [transferWrite, audit], accessToken, fetcher);
  return responseJson(201, {
    ok: true, transferId, recipientUid, expiresAt: expiresAt.toISOString()
  });
}

async function reconcilePreviousOwnerClaim(env, transfer, currentOwnerUid, accessToken, fetcher) {
  const previousOwnerUid = valueOf(transfer, "initiating_owner_uid");
  if (!previousOwnerUid || previousOwnerUid === currentOwnerUid) {
    throw ownershipError(409, "The completed handover has invalid ownership records.");
  }
  const previousProfile = await readFirestoreTransactionDocument(
    env, `teachers/${encodeURIComponent(previousOwnerUid)}`, "", accessToken, fetcher
  );
  if (valueOf(previousProfile, "role") !== "admin") {
    throw ownershipError(409, "The previous Owner's profile is not an Administrator.");
  }
  await setAuthRole(env, previousOwnerUid, "admin", accessToken, fetcher, { allowDisabled: true });
  return previousOwnerUid;
}

async function markTransferClaimsSynchronized(env, transfer, accessToken, fetcher) {
  const transaction = await beginFirestoreTransaction(env, accessToken, fetcher);
  const current = await readFirestoreTransactionDocument(
    env, "platform_state/ownership_transfer", transaction, accessToken, fetcher
  );
  if (valueOf(current, "transfer_id") !== valueOf(transfer, "transfer_id")
    || valueOf(current, "status") !== "completed") {
    throw ownershipError(409, "The completed handover record changed before claim synchronization finished.");
  }
  const now = new Date().toISOString();
  await commitFirestoreTransaction(env, transaction, [
    firestoreUpdateWrite(env, "platform_state/ownership_transfer", {
      previous_claim_synced: firestoreBool(true),
      previous_claim_synced_at: { timestampValue: now }
    }, { updateTime: current.updateTime }),
    ownershipAuditWrite(env, {
      actorUid: valueOf(current, "recipient_uid"),
      action: "ownership_previous_claim_synchronized",
      transferId: valueOf(current, "transfer_id"),
      recipientUid: valueOf(current, "recipient_uid"),
      outcome: "previous_owner_demoted",
      timestamp: now
    })
  ], accessToken, fetcher);
}

async function completeOwnershipTransfer(request, env, claims, accessToken, fetcher) {
  requireRole(claims, "owner");
  await requireRecentOwnerReauthentication(claims);
  const body = await requestBody(request);
  const transferId = String(body.transferId || "");
  if (body.confirmation !== "COMPLETE OWNERSHIP TRANSFER") {
    return responseJson(400, { error: "Explicit completion confirmation is required." });
  }
  if (!/^[0-9a-f-]{36}$/i.test(transferId)) return responseJson(400, { error: "The handover reference is invalid." });

  requiredEnv(env, ["FIREBASE_PROJECT_ID", "FIREBASE_API_KEY"]);
  const transaction = await beginFirestoreTransaction(env, accessToken, fetcher);
  const ownership = await readFirestoreTransactionDocument(env, "platform_state/ownership", transaction, accessToken, fetcher);
  const transfer = await readFirestoreTransactionDocument(env, "platform_state/ownership_transfer", transaction, accessToken, fetcher);
  if (valueOf(transfer, "transfer_id") !== transferId) throw ownershipError(409, "This handover is no longer current.");
  if (valueOf(transfer, "status") === "completed"
    && valueOf(ownership, "owner_uid") === claims.sub) {
    if (valueOf(transfer, "previous_claim_synced") === true) {
      return responseJson(200, { ok: true, completed: true, claimsSynced: true });
    }
    try {
      await reconcilePreviousOwnerClaim(env, transfer, claims.sub, accessToken, fetcher);
      await markTransferClaimsSynchronized(env, transfer, accessToken, fetcher);
      return responseJson(200, { ok: true, completed: true, claimsSynced: true });
    } catch (error) {
      console.error(`[Worker ownership] Claim reconciliation failed (${error && error.name || "unknown error"}).`);
      return responseJson(200, { ok: true, completed: true, claimsSynced: false });
    }
  }
  const recipientUid = valueOf(transfer, "recipient_uid");
  const ownerProfile = await readFirestoreTransactionDocument(env, `teachers/${encodeURIComponent(claims.sub)}`, transaction, accessToken, fetcher);
  const recipientProfile = await readFirestoreTransactionDocument(env, `teachers/${encodeURIComponent(recipientUid || "")}`, transaction, accessToken, fetcher);
  const transferExpiresAt = Date.parse(valueOf(transfer, "expires_at"));
  if (valueOf(ownership, "owner_uid") !== claims.sub || valueOf(transfer, "status") !== "pending"
    || valueOf(transfer, "initiating_owner_uid") !== claims.sub
    || !Number.isFinite(transferExpiresAt) || transferExpiresAt <= Date.now()) {
    throw ownershipError(409, "This handover is expired or no longer authorized.");
  }
  if (valueOf(ownerProfile, "role") !== "owner" || valueOf(ownerProfile, "is_active") !== true
    || valueOf(recipientProfile, "role") !== "admin" || valueOf(recipientProfile, "is_active") !== true) {
    throw ownershipError(409, "The Owner or recipient is no longer eligible for this handover.");
  }
  const owners = await queryFirestoreTransaction(env, "teachers", "role", "owner", transaction, accessToken, fetcher);
  assertOneCurrentOwner(owners, claims.sub);

  const { claims: recipientClaims } = await lookupAuthUser(env, recipientUid, accessToken, fetcher);
  if (recipientClaims.role !== "admin" && recipientClaims.role !== "owner") {
    throw ownershipError(409, "The recipient's Authentication role is not Administrator.");
  }
  const rollbackClaims = { ...recipientClaims, role: "admin" };
  await adminAuthRequest(env, "update", {
    localId: recipientUid,
    customAttributes: JSON.stringify({ ...recipientClaims, role: "owner" })
  }, accessToken, fetcher);

  const now = new Date().toISOString();
  const stateVersion = Number(valueOf(ownership, "version") || 0);
  const writes = [
    firestoreUpdateWrite(env, `teachers/${encodeURIComponent(claims.sub)}`, {
      role: firestoreString("admin"), updated_at: { timestampValue: now }
    }, { updateTime: ownerProfile.updateTime }),
    firestoreUpdateWrite(env, `teachers/${encodeURIComponent(recipientUid)}`, {
      role: firestoreString("owner"), updated_at: { timestampValue: now }
    }, { updateTime: recipientProfile.updateTime }),
    firestoreUpdateWrite(env, "platform_state/ownership", {
      owner_uid: firestoreString(recipientUid),
      version: firestoreInteger(stateVersion + 1),
      updated_at: { timestampValue: now },
      last_transfer_id: firestoreString(transferId)
    }, { updateTime: ownership.updateTime }),
    firestoreUpdateWrite(env, "platform_state/ownership_transfer", {
      status: firestoreString("completed"),
      completed_at: { timestampValue: now },
      previous_claim_synced: firestoreBool(false),
      outcome: firestoreString("ownership_transferred")
    }, { updateTime: transfer.updateTime }),
    ownershipAuditWrite(env, {
      actorUid: claims.sub, action: "ownership_transfer_completed",
      transferId, recipientUid, outcome: "completed", timestamp: now
    })
  ];
  try {
    await commitFirestoreTransaction(env, transaction, writes, accessToken, fetcher);
  } catch (error) {
    let ownershipStillUnchanged = false;
    try {
      const currentOwnershipUrl = `${fireStoreDocumentUrl(env, "platform_state/ownership")}?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`;
      const currentTransferUrl = `${fireStoreDocumentUrl(env, "platform_state/ownership_transfer")}?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`;
      const [currentOwnershipResponse, currentTransferResponse] = await Promise.all([
        firestoreRequest(currentOwnershipUrl, accessToken, {}, fetcher),
        firestoreRequest(currentTransferUrl, accessToken, {}, fetcher)
      ]);
      if (currentOwnershipResponse.ok && currentTransferResponse.ok) {
        const [currentOwnership, currentTransfer] = await Promise.all([
          currentOwnershipResponse.json(), currentTransferResponse.json()
        ]);
        ownershipStillUnchanged = valueOf(currentOwnership, "owner_uid") === claims.sub
          && valueOf(currentTransfer, "transfer_id") === transferId
          && valueOf(currentTransfer, "status") === "pending";
      }
    } catch { /* Leave claims fail-closed if the commit outcome cannot be established. */ }
    if (ownershipStillUnchanged) {
      try {
        await adminAuthRequest(env, "update", {
          localId: recipientUid, customAttributes: JSON.stringify(rollbackClaims)
        }, accessToken, fetcher);
      } catch {
        throw ownershipError(503, "The transfer did not commit; recipient claim cleanup needs owner reconciliation.");
      }
    }
    throw error;
  }

  let claimsSynced = false;
  try {
    await setAuthRole(env, claims.sub, "admin", accessToken, fetcher);
    await markTransferClaimsSynchronized(env, {
      ...transfer,
      fields: { ...(transfer.fields || {}), transfer_id: firestoreString(transferId), recipient_uid: firestoreString(recipientUid) }
    }, accessToken, fetcher);
    claimsSynced = true;
  } catch (error) {
    console.error(`[Worker ownership] Previous Owner claim sync failed (${error && error.name || "unknown error"}).`);
  }
  return responseJson(200, { ok: true, completed: true, claimsSynced });
}

async function ownershipTransferStatus(env, claims, accessToken, fetcher) {
  requireRole(claims, "owner");
  const ownership = await readFirestoreTransactionDocument(env, "platform_state/ownership", "", accessToken, fetcher);
  if (valueOf(ownership, "owner_uid") !== claims.sub) throw ownershipError(403, "This Owner authorization is inactive or outdated.");
  const transfer = await readFirestoreTransactionDocument(env, "platform_state/ownership_transfer", "", accessToken, fetcher);
  const expiresAt = valueOf(transfer, "expires_at");
  return responseJson(200, {
    ok: true,
    pending: valueOf(transfer, "status") === "pending" && Date.parse(expiresAt) > Date.now(),
    transferId: valueOf(transfer, "transfer_id") || "",
    recipientUid: valueOf(transfer, "recipient_uid") || "",
    expiresAt: expiresAt || "",
    claimSyncPending: valueOf(transfer, "status") === "completed"
      && valueOf(transfer, "previous_claim_synced") !== true
      && valueOf(ownership, "owner_uid") === claims.sub,
    previousOwnerUid: valueOf(transfer, "initiating_owner_uid") || ""
  });
}

async function reconcileOwnershipTransfer(request, env, claims, accessToken, fetcher) {
  requireRole(claims, "owner");
  await requireRecentOwnerReauthentication(claims);
  const body = await requestBody(request);
  if (body.confirmation !== "REPAIR OWNERSHIP CLAIMS") {
    return responseJson(400, { error: "Explicit claim-repair confirmation is required." });
  }
  const transfer = await readFirestoreTransactionDocument(env, "platform_state/ownership_transfer", "", accessToken, fetcher);
  const ownership = await readFirestoreTransactionDocument(env, "platform_state/ownership", "", accessToken, fetcher);
  if (valueOf(transfer, "status") !== "completed"
    || valueOf(transfer, "transfer_id") !== body.transferId
    || valueOf(ownership, "owner_uid") !== claims.sub
    || valueOf(transfer, "recipient_uid") !== claims.sub) {
    throw ownershipError(409, "There is no matching completed handover requiring repair.");
  }
  if (valueOf(transfer, "previous_claim_synced") === true) {
    return responseJson(200, { ok: true, claimsSynced: true });
  }
  await reconcilePreviousOwnerClaim(env, transfer, claims.sub, accessToken, fetcher);
  await markTransferClaimsSynchronized(env, transfer, accessToken, fetcher);
  return responseJson(200, { ok: true, claimsSynced: true });
}

async function inviteStaff(request, env, claims, token, fetcher = fetch) {
  requireRole(claims, "owner", "admin");
  requiredEnv(env, ["FIREBASE_PROJECT_ID", "FIREBASE_API_KEY"]);
  const body = await requestBody(request);
  const email = String(body.email || "").trim().toLowerCase();
  const displayName = String(body.displayName || "").trim();
  const role = body.role;
  const allowedRoles = claims.role === "owner" ? new Set(["admin", "editor"]) : new Set(["editor"]);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || displayName.length < 2 || displayName.length > 100 || !allowedRoles.has(role)) {
    return responseJson(400, { error: "Enter a valid email, name, and staff role." });
  }
  const accessToken = await serviceAccessToken(env, fetcher);
  const temporaryPassword = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(36)));
  let created;
  try {
    created = await adminAuthRequest(env, "create", { email, password: `${temporaryPassword}aA1!`, displayName, disabled: false }, accessToken, fetcher);
  } catch (error) {
    if (/EMAIL_EXISTS/i.test(error.message || "")) return responseJson(409, { error: "A staff account with this email already exists." });
    throw error;
  }
  const userId = created.localId;
  const profileUrl = `${fireStoreDocumentUrl(env, `teachers/${encodeURIComponent(userId)}`)}?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`;
  let profileCreated = false;
  try {
    await adminAuthRequest(env, "update", { localId: userId, customAttributes: JSON.stringify({ role }) }, accessToken, fetcher);
    const profileResponse = await firestoreRequest(profileUrl, accessToken, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields: { uid: firestoreString(userId), email: firestoreString(email), display_name: firestoreString(displayName), role: firestoreString(role), is_active: firestoreBool(true), created_at: { timestampValue: new Date().toISOString() }, updated_at: { timestampValue: new Date().toISOString() } } })
    }, fetcher);
    if (!profileResponse.ok) throw new Error("The staff profile could not be created.");
    profileCreated = true;
    // SEC-05: never leave an active account with an unknown password. If the
    // invitation/reset email cannot be sent, roll the whole invite back.
    await adminAuthRequest(env, "sendOobCode", { requestType: "PASSWORD_RESET", email }, accessToken, fetcher);
    const auditLogged = await writeAuditLog(env, accessToken, claims, { actorUid: claims.sub, action: "staff_invite", entity: "teacher", entityId: userId, details: { role } }, fetcher);
    return responseJson(201, { ok: true, uid: userId, email, role, invitationEmailSent: true, auditLogged });
  } catch (error) {
    if (profileCreated) {
      try { await firestoreRequest(profileUrl, accessToken, { method: "DELETE" }, fetcher); } catch { /* needs admin reconciliation */ }
    }
    try { await adminAuthRequest(env, "delete", { localId: userId }, accessToken, fetcher); } catch { /* needs admin reconciliation */ }
    if (/could not be created/i.test(error.message)) throw error;
    return responseJson(502, { error: "The staff member could not be invited. The invitation was cancelled and no account was kept." });
  }
}

async function updateStaff(request, env, claims, token, fetcher = fetch) {
  requireRole(claims, "owner", "admin");
  requiredEnv(env, ["FIREBASE_PROJECT_ID", "FIREBASE_API_KEY"]);
  const body = await requestBody(request);
  const uid = String(body.uid || "");
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid) || uid === claims.sub) return responseJson(400, { error: "Choose another staff member; you cannot change your own role or status here." });
  if (body.role !== undefined && !STAFF_ROLES.has(body.role)) return responseJson(400, { error: "Choose a supported staff role." });
  if (body.isActive !== undefined && typeof body.isActive !== "boolean") return responseJson(400, { error: "Active status must be true or false." });
  if (body.role === undefined && body.isActive === undefined) return responseJson(400, { error: "Choose a role or active status to update." });
  const profileUrl = `${fireStoreDocumentUrl(env, `teachers/${encodeURIComponent(uid)}`)}?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`;
  const preflight = await firestoreRequest(profileUrl, token, {}, fetcher);
  if (!preflight.ok) return responseJson(404, { error: "Staff member not found." });
  const preflightProfile = await preflight.json();
  const preflightRole = valueOf(preflightProfile, "role");
  const preflightLegacy = LEGACY_ROLES.has(preflightRole);
  if (!STAFF_ROLES.has(preflightRole) && !preflightLegacy) return responseJson(409, { error: "The staff profile has an unsupported role. Repair it before updating." });
  if (preflightLegacy && body.role === undefined) return responseJson(400, { error: "Choose an explicit three-role reassignment for this legacy account." });
  if (preflightRole === "owner") return responseJson(403, { error: "Owner privileges can only be changed through ownership transfer." });
  if (claims.role === "admin" && ((preflightRole !== "editor" && !preflightLegacy)
    || (body.role !== undefined && body.role !== "editor"))) {
    return responseJson(403, { error: "Administrators can manage editors only." });
  }
  if (body.role === "owner") return responseJson(403, { error: "Owner privileges can only be assigned through ownership transfer." });
  const accessToken = await serviceAccessToken(env, fetcher);
  const { claims: originalClaims, user: authUser } = await lookupAuthUser(env, uid, accessToken, fetcher, { allowDisabled: true });
  const transaction = await beginFirestoreTransaction(env, accessToken, fetcher);
  const currentDoc = await readFirestoreTransactionDocument(env, `teachers/${encodeURIComponent(uid)}`, transaction, accessToken, fetcher);
  if (!currentDoc) return responseJson(404, { error: "Staff member not found." });
  const currentRole = valueOf(currentDoc, "role");
  const currentActive = valueOf(currentDoc, "is_active") === true;
  const isLegacyRole = LEGACY_ROLES.has(currentRole);
  if (!STAFF_ROLES.has(currentRole) && !isLegacyRole) return responseJson(409, { error: "The staff profile has an unsupported role. Repair it before updating." });
  if (isLegacyRole && body.role === undefined) return responseJson(400, { error: "Choose an explicit three-role reassignment for this legacy account." });
  if (currentRole === "owner") return responseJson(403, { error: "Owner privileges can only be changed through ownership transfer." });
  if (claims.role === "admin" && ((currentRole !== "editor" && !isLegacyRole)
    || (body.role !== undefined && body.role !== "editor"))) {
    return responseJson(403, { error: "Administrators can manage editors only." });
  }
  if (body.role === "owner") return responseJson(403, { error: "Owner privileges can only be assigned through ownership transfer." });
  const nextRole = body.role !== undefined ? body.role : currentRole;
  const nextActive = body.isActive !== undefined ? body.isActive : currentActive;
  const transfer = await readFirestoreTransactionDocument(env, "platform_state/ownership_transfer", transaction, accessToken, fetcher);
  if (transfer) {
    const activeStatus = valueOf(transfer, "status");
    const isPendingRecipient = activeStatus === "pending"
      && Date.parse(valueOf(transfer, "expires_at")) > Date.now()
      && valueOf(transfer, "recipient_uid") === uid;
    const hasPendingClaimRepair = activeStatus === "completed"
      && valueOf(transfer, "previous_claim_synced") !== true
      && [valueOf(transfer, "initiating_owner_uid"), valueOf(transfer, "recipient_uid")].includes(uid);
    if (isPendingRecipient || hasPendingClaimRepair) {
      return responseJson(409, { error: "This account is part of an unresolved ownership transfer." });
    }
  }
  const activeAdmins = await queryFirestoreTransaction(env, "teachers", "role", "admin", transaction, accessToken, fetcher);
  const currentActiveAdmin = currentRole === "admin" && currentActive;
  if (currentActiveAdmin && (nextRole !== "admin" || !nextActive)
    && activeAdmins.filter((document) => valueOf(document, "is_active") === true
      && (valueOf(document, "uid") || document.name?.split("/").pop()) !== uid).length === 0) {
    return responseJson(400, { error: "At least one active administrator must remain." });
  }
  const profileFields = { updated_at: { timestampValue: new Date().toISOString() } };
  if (nextRole !== currentRole) profileFields.role = firestoreString(nextRole);
  if (nextActive !== currentActive) profileFields.is_active = firestoreBool(nextActive);
  const commit = await commitFirestoreTransaction(env, transaction, [
    firestoreUpdateWrite(env, `teachers/${encodeURIComponent(uid)}`, profileFields, { updateTime: currentDoc.updateTime })
  ], accessToken, fetcher);
  const committedUpdateTime = commit.writeResults?.[0]?.updateTime;
  const authUpdate = { localId: uid, disabled: !nextActive };
  if (body.role !== undefined) authUpdate.customAttributes = JSON.stringify({ ...originalClaims, role: nextRole });
  try {
    await adminAuthRequest(env, "update", authUpdate, accessToken, fetcher);
  } catch {
    let profileRestored = false;
    try {
      const rollbackTransaction = await beginFirestoreTransaction(env, accessToken, fetcher);
      const latest = await readFirestoreTransactionDocument(env, `teachers/${encodeURIComponent(uid)}`, rollbackTransaction, accessToken, fetcher);
      if (latest && (!committedUpdateTime || latest.updateTime === committedUpdateTime)
        && valueOf(latest, "role") === nextRole && valueOf(latest, "is_active") === nextActive) {
        const rollbackFields = {
          role: firestoreString(currentRole), is_active: firestoreBool(currentActive),
          updated_at: { timestampValue: new Date().toISOString() }
        };
        await commitFirestoreTransaction(env, rollbackTransaction, [
          firestoreUpdateWrite(env, `teachers/${encodeURIComponent(uid)}`, rollbackFields, { updateTime: latest.updateTime })
        ], accessToken, fetcher);
        profileRestored = true;
      }
    } catch { profileRestored = false; }
    let authRestored = false;
    try {
      await adminAuthRequest(env, "update", {
        localId: uid, customAttributes: JSON.stringify(originalClaims), disabled: authUser.disabled === true
      }, accessToken, fetcher);
      authRestored = true;
    } catch { authRestored = false; }
    return responseJson(502, { error: profileRestored && authRestored
      ? "The staff update failed and was rolled back."
      : "The staff update failed and requires administrator reconciliation." });
  }
  const auditLogged = await writeAuditLog(env, accessToken, claims, { actorUid: claims.sub, action: "staff_update", entity: "teacher", entityId: uid, details: { role: nextRole, is_active: nextActive } }, fetcher);
  return responseJson(200, { ok: true, uid, role: nextRole, is_active: nextActive, auditLogged });
}

async function publicImage(documentId, env, token = null, fetcher = fetch) {
  requiredEnv(env, ["FIREBASE_PROJECT_ID", "FIREBASE_API_KEY", "CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_SECRET"]);
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(documentId)) return null;
  const url = `${fireStoreDocumentUrl(env, `gallery/${encodeURIComponent(documentId)}`)}?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`;
  const response = await firestoreRequest(url, token, {}, fetcher);
  if (!response.ok) return null;
  const document = await response.json();
  if (valueOf(document, "is_published") !== true || valueOf(document, "status") !== "published") return null;
  const publicId = valueOf(document, "public_id");
  const format = valueOf(document, "format");
  const owner = valueOf(document, "uploaded_by");
  if (!publicId || !format || !ALLOWED_FORMATS.includes(String(format).toLowerCase()) || !galleryAssetInOwnerFolder(publicId, owner)) return null;
  return signCloudinaryUrl(publicId, format, env);
}

async function previewGalleryImage(id, env, claims, token, fetcher, cloudFetch) {
  requiredEnv(env, ["FIREBASE_PROJECT_ID", "FIREBASE_API_KEY", "CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_SECRET"]);
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) return responseJson(404, { error: "Gallery image not found." });
  const url = `${fireStoreDocumentUrl(env, `gallery/${encodeURIComponent(id)}`)}?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`;
  const record = await firestoreRequest(url, token, {}, fetcher);
  if (!record.ok) return responseJson(404, { error: "Gallery image not found." });
  const document = await record.json();
  const owner = valueOf(document, "uploaded_by");
  if (!isEditorialRole(claims.role) && owner !== claims.sub) return responseJson(403, { error: "You cannot preview another teacher's draft." });
  const publicId = valueOf(document, "public_id");
  const format = String(valueOf(document, "format") || "").toLowerCase();
  if (!galleryAssetInOwnerFolder(publicId, owner) || !ALLOWED_FORMATS.includes(format)) {
    return responseJson(403, { error: "The gallery record references an image outside the owner's media folder. An administrator must review it." });
  }
  // SEC-04: proxy the private bytes. The signed Cloudinary URL stays server-side
  // and is never returned to the browser, so preview access cannot be shared or
  // bookmarked as a long-lived bearer link.
  const delivery = await signCloudinaryUrl(publicId, format, env);
  let upstream;
  try { upstream = await cloudFetch(delivery); }
  catch { return responseJson(404, { error: "Gallery image not available." }); }
  if (!upstream.ok || !upstream.body) return responseJson(404, { error: "Gallery image not available." });
  const upstreamType = upstream.headers.get("content-type") || "";
  return new Response(upstream.body, {
    status: 200,
    headers: {
      "Content-Type": upstreamType.startsWith("image/") ? upstreamType : mimeForFormat(format),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

async function registerGalleryRecord(request, env, claims, cloudFetch = fetch, fetcher = fetch) {
  requireRole(claims, "editor", "admin", "owner");
  requiredEnv(env, ["FIREBASE_PROJECT_ID", "FIREBASE_API_KEY", "CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"]);
  const body = await requestBody(request);
  const publicId = String(body.publicId || "");
  const title = String(body.title || "School photograph").trim();
  const caption = String(body.caption || "").trim();
  const description = String(body.description || "").trim();
  const albumId = body.albumId ? String(body.albumId) : "";
  if (!title || title.length > 180 || caption.length > 300 || description.length > 1000
    || (albumId && !/^[A-Za-z0-9_-]{1,128}$/.test(albumId))) {
    return responseJson(400, { error: "Gallery details are invalid." });
  }
  const asset = await verifiedCloudinaryAsset(publicId, String(body.assetId || ""), body.format, claims.sub, env, cloudFetch, true);
  const accessToken = await serviceAccessToken(env, fetcher);
  const transaction = await beginFirestoreTransaction(env, accessToken, fetcher);
  const registryPath = galleryAssetRegistryPath(asset.asset_id);
  const existingRegistry = await readFirestoreTransactionDocument(env, registryPath, transaction, accessToken, fetcher);
  if (existingRegistry) return responseJson(409, { error: "This Cloudinary asset is already registered or retired." });
  const existingByAsset = await queryFirestoreTransaction(env, "gallery", "asset_id", asset.asset_id, transaction, accessToken, fetcher);
  const existingByPublicId = await queryFirestoreTransaction(env, "gallery", "public_id", publicId, transaction, accessToken, fetcher);
  if (existingByAsset.length || existingByPublicId.length) {
    return responseJson(409, { error: "This Cloudinary asset is already referenced by a gallery record." });
  }
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const galleryFields = {
    public_id: firestoreString(publicId), asset_id: firestoreString(asset.asset_id),
    format: firestoreString(asset.format), title: firestoreString(title),
    caption: firestoreString(caption), description: firestoreString(description),
    album_id: albumId ? firestoreString(albumId) : { nullValue: null },
    uploaded_by: firestoreString(claims.sub), status: firestoreString("draft"),
    is_published: firestoreBool(false), created_at: { timestampValue: now },
    updated_at: { timestampValue: now }
  };
  // Only the Owner may assign management ownership. Creator attribution stays separate.
  if (claims.role === "owner") galleryFields.managed_by = firestoreString(claims.sub);
  const registryFields = {
    asset_id: firestoreString(asset.asset_id), public_id: firestoreString(publicId),
    owner_uid: firestoreString(claims.sub), gallery_id: firestoreString(id),
    status: firestoreString("active"), cleanup_complete: firestoreBool(false),
    created_at: { timestampValue: now }
  };
  await commitFirestoreTransaction(env, transaction, [
    firestoreUpdateWrite(env, `gallery/${id}`, galleryFields, { exists: false }),
    firestoreUpdateWrite(env, registryPath, registryFields, { exists: false })
  ], accessToken, fetcher);
  const auditLogged = await writeAuditLog(env, accessToken, claims, {
    actorUid: claims.sub, action: "gallery_register", entity: "gallery", entityId: id,
    details: { role: claims.role }
  }, fetcher);
  return responseJson(201, { ok: true, id, auditLogged });
}

async function deleteGalleryImage(request, env, claims, token, cloudFetch = fetch, fetcher = fetch) {
  requireRole(claims, "editor", "admin", "owner");
  requiredEnv(env, ["FIREBASE_PROJECT_ID", "FIREBASE_API_KEY", "CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"]);
  const body = await requestBody(request);
  const id = String(body.documentId || "");
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) return responseJson(400, { error: "Invalid gallery record." });
  const firestoreUrl = `${fireStoreDocumentUrl(env, `gallery/${encodeURIComponent(id)}`)}?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`;
  const existingResponse = await firestoreRequest(firestoreUrl, token, {}, fetcher);
  if (!existingResponse.ok) return responseJson(404, { error: "Gallery record not found or unavailable." });
  const document = await existingResponse.json();
  const publicId = valueOf(document, "public_id");
  const owner = valueOf(document, "uploaded_by");
  const status = valueOf(document, "status");
  if (!publicId || (body.publicId && body.publicId !== publicId)) return responseJson(400, { error: "Gallery asset reference does not match." });
  const teacherDeleteStatuses = ["draft", "changes_requested", "rejected", "archived", "deletion_failed"];
  if (!isAdminRole(claims.role) && (owner !== claims.sub || !teacherDeleteStatuses.includes(status))) return responseJson(403, { error: "Staff can delete only their own unpublished images in an allowed workflow state." });
  if (!galleryAssetInOwnerFolder(publicId, owner)) return responseJson(403, { error: "The gallery record references an image outside the owner's media folder. An administrator must review it." });
  const asset = await verifiedCloudinaryAsset(publicId, valueOf(document, "asset_id") || "", valueOf(document, "format"), owner, env, cloudFetch);
  const accessToken = await serviceAccessToken(env, fetcher);
  const transaction = await beginFirestoreTransaction(env, accessToken, fetcher);
  const current = await readFirestoreTransactionDocument(env, `gallery/${encodeURIComponent(id)}`, transaction, accessToken, fetcher);
  if (!current || current.updateTime !== document.updateTime || valueOf(current, "public_id") !== publicId) {
    return responseJson(409, { error: "The gallery record changed. Reload and retry deletion." });
  }
  const registryPath = galleryAssetRegistryPath(asset.asset_id);
  const registry = await readFirestoreTransactionDocument(env, registryPath, transaction, accessToken, fetcher);
  if (registry && (valueOf(registry, "public_id") !== publicId
    || valueOf(registry, "owner_uid") !== owner
    || valueOf(registry, "status") === "retired"
    || (valueOf(registry, "gallery_id") !== id && valueOf(registry, "status") !== "shared"))) {
    return responseJson(409, { error: "The Cloudinary asset registry does not match this gallery record." });
  }
  const referencingRecords = await queryFirestoreTransaction(env, "gallery", "public_id", publicId, transaction, accessToken, fetcher);
  if (referencingRecords.some((item) => item.name?.split("/").pop() !== id)) {
    return responseJson(409, { error: "This Cloudinary asset is still referenced by another gallery record." });
  }
  const originalStatus = status === "deletion_pending"
    ? (valueOf(registry, "previous_status") || "draft")
    : (status || "draft");
  if (status === "deletion_pending" && valueOf(registry, "status") !== "deleting") {
    return responseJson(409, { error: "The pending deletion state is inconsistent and needs administrator review." });
  }
  const now = new Date().toISOString();
  const pendingFields = { status: firestoreString("deletion_pending"), updated_at: { timestampValue: now } };
  const registryFields = {
    asset_id: firestoreString(asset.asset_id), public_id: firestoreString(publicId),
    owner_uid: firestoreString(owner), gallery_id: firestoreString(id),
    status: firestoreString("deleting"), previous_status: firestoreString(originalStatus),
    cleanup_complete: firestoreBool(false),
    updated_at: { timestampValue: now }
  };
  await commitFirestoreTransaction(env, transaction, [
    firestoreUpdateWrite(env, `gallery/${encodeURIComponent(id)}`, pendingFields, { updateTime: current.updateTime }),
    firestoreUpdateWrite(env, registryPath, registryFields, registry ? { updateTime: registry.updateTime } : { exists: false })
  ], accessToken, fetcher);
  const deleteUrl = cloudinaryUrl(env, "resources/image/authenticated");
  const query = new URLSearchParams(); query.append("public_ids[]", publicId);
  const authorization = btoa(`${env.CLOUDINARY_API_KEY}:${env.CLOUDINARY_API_SECRET}`);
  let cloudResponse;
  try {
    cloudResponse = await cloudFetch(`${deleteUrl}?${query}`, { method: "DELETE", headers: { Authorization: `Basic ${authorization}` } });
  } catch {
    cloudResponse = null;
  }
  if (!cloudResponse) return responseJson(502, { error: "The image deletion result is unknown. Its record is locked for administrator recovery." });
  const cloudResult = await cloudResponse.json().catch(() => ({}));
  const deleteStatus = cloudResult.deleted?.[publicId];
  if (!cloudResponse.ok || !["deleted", "not found"].includes(deleteStatus)) {
    return responseJson(502, { error: "The image deletion result was not confirmed. Its record remains locked for administrator recovery." });
  }
  try {
    const finalizeTx = await beginFirestoreTransaction(env, accessToken, fetcher);
    const latest = await readFirestoreTransactionDocument(env, `gallery/${encodeURIComponent(id)}`, finalizeTx, accessToken, fetcher);
    const latestRegistry = await readFirestoreTransactionDocument(env, registryPath, finalizeTx, accessToken, fetcher);
    if (!latest || valueOf(latest, "status") !== "deletion_pending" || valueOf(latest, "public_id") !== publicId
      || !latestRegistry || valueOf(latestRegistry, "status") !== "deleting") {
      throw ownershipError(409, "The deletion state changed after Cloudinary cleanup.");
    }
    const retiredAt = new Date().toISOString();
    await commitFirestoreTransaction(env, finalizeTx, [
      firestoreDeleteWrite(env, `gallery/${encodeURIComponent(id)}`, { updateTime: latest.updateTime }),
      firestoreUpdateWrite(env, registryPath, {
        status: firestoreString("retired"), cleanup_complete: firestoreBool(true),
        updated_at: { timestampValue: retiredAt }
      }, { updateTime: latestRegistry.updateTime })
    ], accessToken, fetcher);
  } catch {
    return responseJson(502, { error: "The image asset was deleted, but its gallery record needs administrator recovery." });
  }
  const auditLogged = await writeAuditLog(env, accessToken, claims, { actorUid: claims.sub, action: "gallery_delete", entity: "gallery", entityId: id, details: { role: claims.role } }, fetcher);
  return responseJson(200, { ok: true, deleted: id, auditLogged });
}

async function replaceGalleryImage(request, env, claims, token, cloudFetch = fetch, fetcher = fetch) {
  requireRole(claims, "editor", "admin", "owner");
  requiredEnv(env, ["FIREBASE_PROJECT_ID", "FIREBASE_API_KEY", "CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"]);
  const body = await requestBody(request);
  const id = String(body.documentId || "");
  const oldPublicId = String(body.oldPublicId || "");
  const newPublicId = String(body.newPublicId || "");
  const format = String(body.newFormat || "").toLowerCase();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id) || !oldPublicId || oldPublicId.length > 500 || !ALLOWED_FORMATS.includes(format)) {
    return responseJson(400, { error: "Invalid gallery image replacement." });
  }
  const documentUrl = `${fireStoreDocumentUrl(env, `gallery/${encodeURIComponent(id)}`)}?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`;
  const currentResponse = await firestoreRequest(documentUrl, token, {}, fetcher);
  if (!currentResponse.ok) return responseJson(404, { error: "Gallery record not found or unavailable." });
  const current = await currentResponse.json();
  const priorPublicId = valueOf(current, "public_id");
  const currentOwner = valueOf(current, "uploaded_by");
  const currentStatus = valueOf(current, "status");
  const isPublished = valueOf(current, "is_published") === true || currentStatus === "published";
  if (priorPublicId !== oldPublicId || oldPublicId === newPublicId) return responseJson(409, { error: "The gallery record changed or the replacement asset is invalid. Reload and retry." });
  if (valueOf(current, "cleanup_public_id")) return responseJson(409, { error: "Resolve the pending asset cleanup before replacing this image." });
  if (!galleryAssetInOwnerFolder(priorPublicId, currentOwner)) return responseJson(409, { error: "The gallery record references an image outside the owner's media folder. An administrator must review it before replacement." });
  const teacherReplaceStatuses = ["draft", "changes_requested", "rejected"];
  if (!isAdminRole(claims.role) && (currentOwner !== claims.sub || isPublished || !teacherReplaceStatuses.includes(currentStatus))) {
    return responseJson(403, { error: "Teachers can replace only their own unpublished images." });
  }
  // SEC-03: the replacement must live in the RECORD OWNER's folder, not the
  // caller's folder. An administrator replacing a teacher's photo uploads into
  // the teacher's folder (see /media/sign-upload with replaceDocumentId), so
  // ownership metadata and the Cloudinary folder stay consistent.
  if (!galleryAssetInOwnerFolder(newPublicId, currentOwner)) {
    return responseJson(403, { error: "The replacement image was not uploaded to the record owner's school media folder." });
  }
  const resource = await verifiedCloudinaryAsset(newPublicId, String(body.newAssetId || ""), format, currentOwner, env, cloudFetch, true);
  const previousAsset = await verifiedCloudinaryAsset(priorPublicId, valueOf(current, "asset_id") || "", valueOf(current, "format"), currentOwner, env, cloudFetch);
  const accessToken = await serviceAccessToken(env, fetcher);
  const transaction = await beginFirestoreTransaction(env, accessToken, fetcher);
  const fresh = await readFirestoreTransactionDocument(env, `gallery/${encodeURIComponent(id)}`, transaction, accessToken, fetcher);
  if (!fresh || fresh.updateTime !== current.updateTime || valueOf(fresh, "public_id") !== oldPublicId
    || valueOf(fresh, "status") === "deletion_pending" || valueOf(fresh, "cleanup_public_id")) {
    return responseJson(409, { error: "The gallery record changed while the replacement was being verified. Reload and retry." });
  }
  const newRegistryPath = galleryAssetRegistryPath(resource.asset_id);
  const oldRegistryPath = galleryAssetRegistryPath(previousAsset.asset_id);
  const newRegistry = await readFirestoreTransactionDocument(env, newRegistryPath, transaction, accessToken, fetcher);
  if (newRegistry) return responseJson(409, { error: "The replacement Cloudinary asset is already registered or retired." });
  const oldRegistry = await readFirestoreTransactionDocument(env, oldRegistryPath, transaction, accessToken, fetcher);
  if (oldRegistry && (valueOf(oldRegistry, "public_id") !== oldPublicId
    || valueOf(oldRegistry, "owner_uid") !== currentOwner
    || valueOf(oldRegistry, "status") === "deleting"
    || valueOf(oldRegistry, "status") === "retired")) {
    return responseJson(409, { error: "The existing Cloudinary asset registry is inconsistent." });
  }
  const newAssetReferences = await queryFirestoreTransaction(env, "gallery", "asset_id", resource.asset_id, transaction, accessToken, fetcher);
  const newPublicIdReferences = await queryFirestoreTransaction(env, "gallery", "public_id", newPublicId, transaction, accessToken, fetcher);
  if (newAssetReferences.length || newPublicIdReferences.length) {
    return responseJson(409, { error: "The replacement Cloudinary asset is already referenced by a gallery record." });
  }
  const oldReferences = await queryFirestoreTransaction(env, "gallery", "public_id", oldPublicId, transaction, accessToken, fetcher);
  const oldAssetShared = oldReferences.some((item) => item.name?.split("/").pop() !== id);
  const now = new Date().toISOString();
  const patchFields = {
    public_id: firestoreString(resource.public_id), asset_id: firestoreString(resource.asset_id),
    format: firestoreString(resource.format), updated_at: { timestampValue: now }
  };
  const oldRegistryFields = {
    asset_id: firestoreString(previousAsset.asset_id), public_id: firestoreString(oldPublicId),
    owner_uid: firestoreString(currentOwner), gallery_id: firestoreString(oldAssetShared ? "shared" : id),
    status: firestoreString(oldAssetShared ? "shared" : "retired"),
    cleanup_complete: firestoreBool(oldAssetShared), updated_at: { timestampValue: now }
  };
  const newRegistryFields = {
    asset_id: firestoreString(resource.asset_id), public_id: firestoreString(newPublicId),
    owner_uid: firestoreString(currentOwner), gallery_id: firestoreString(id),
    status: firestoreString("active"), created_at: { timestampValue: now }
  };
  const commit = await commitFirestoreTransaction(env, transaction, [
    firestoreUpdateWrite(env, `gallery/${encodeURIComponent(id)}`, patchFields, { updateTime: fresh.updateTime }),
    firestoreUpdateWrite(env, oldRegistryPath, oldRegistryFields, oldRegistry ? { updateTime: oldRegistry.updateTime } : { exists: false }),
    firestoreUpdateWrite(env, newRegistryPath, newRegistryFields, { exists: false })
  ], accessToken, fetcher);
  let oldAssetRemoved = false;
  let cleanupRequired = false;
  let cleanupRecorded = false;
  if (!oldAssetShared) {
    const removalQuery = new URLSearchParams(); removalQuery.append("public_ids[]", oldPublicId);
    try {
      const removalResponse = await cloudFetch(`${cloudinaryUrl(env, "resources/image/authenticated")}?${removalQuery}`, {
        method: "DELETE", headers: { Authorization: resource.authorization }
      });
      const removalResult = await removalResponse.json().catch(() => ({}));
      const removalStatus = removalResult.deleted?.[oldPublicId];
      oldAssetRemoved = removalResponse.ok && ["deleted", "not found"].includes(removalStatus);
    } catch { oldAssetRemoved = false; }
    if (!oldAssetRemoved) {
      cleanupRequired = true;
      const latest = await readFirestoreTransactionDocument(env, `gallery/${encodeURIComponent(id)}`, "", accessToken, fetcher);
      if (latest) {
        const cleanupUrl = `${documentUrl}&updateMask.fieldPaths=cleanup_public_id&currentDocument.updateTime=${encodeURIComponent(latest.updateTime)}`;
        const cleanupResponse = await firestoreRequest(cleanupUrl, accessToken, {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fields: { cleanup_public_id: firestoreString(oldPublicId) } })
        }, fetcher);
        cleanupRecorded = cleanupResponse.ok;
      }
    } else {
      const oldRegistryUpdateTime = commit.writeResults?.[1]?.updateTime;
      if (oldRegistryUpdateTime) {
        const registryUrl = `${fireStoreDocumentUrl(env, oldRegistryPath)}?key=${encodeURIComponent(env.FIREBASE_API_KEY)}&updateMask.fieldPaths=cleanup_complete&currentDocument.updateTime=${encodeURIComponent(oldRegistryUpdateTime)}`;
        await firestoreRequest(registryUrl, accessToken, {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fields: { cleanup_complete: firestoreBool(true) } })
        }, fetcher).catch(() => ({ ok: false }));
      }
    }
  }
  const auditLogged = await writeAuditLog(env, accessToken, claims, { actorUid: claims.sub, action: "gallery_replace", entity: "gallery", entityId: id, details: { ownerFolder: currentOwner, oldAssetRemoved } }, fetcher);
  return responseJson(200, { ok: true, replaced: id, oldAssetRemoved, cleanupRequired, cleanupRecorded, oldAssetRetained: oldAssetShared, auditLogged });
}

async function cleanupGalleryImages(request, env, claims, token, cloudFetch = fetch, fetcher = fetch) {
  requireRole(claims, "owner", "admin");
  requiredEnv(env, ["FIREBASE_PROJECT_ID", "FIREBASE_API_KEY", "CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"]);
  const accessToken = await serviceAccessToken(env, fetcher);
  const galleryDocuments = [];
  let pageToken = "";
  do {
    const query = new URLSearchParams({ pageSize: "300" });
    if (pageToken) query.set("pageToken", pageToken);
    const listResponse = await firestoreRequest(`${fireStoreDocumentUrl(env, "gallery")}?${query}&key=${encodeURIComponent(env.FIREBASE_API_KEY)}`, token, {}, fetcher);
    if (!listResponse.ok) return responseJson(502, { error: "Gallery records are unavailable for cleanup." });
    const listing = await listResponse.json().catch(() => ({}));
    galleryDocuments.push(...(listing.documents || []));
    pageToken = listing.nextPageToken || "";
  } while (pageToken);
  const authorization = `Basic ${btoa(`${env.CLOUDINARY_API_KEY}:${env.CLOUDINARY_API_SECRET}`)}`;
  let processed = 0;
  let remaining = 0;
  for (const document of galleryDocuments) {
    const docId = String(document.name || "").split("/").at(-1);
    const status = valueOf(document, "status");
    const cleanupId = valueOf(document, "cleanup_public_id");
    const deletionPending = status === "deletion_pending" || status === "deletion_failed";
    if (!deletionPending && !cleanupId) continue;
    const owner = valueOf(document, "uploaded_by");
    const target = cleanupId || valueOf(document, "public_id");
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(docId) || !galleryAssetInOwnerFolder(target, owner)) { remaining++; continue; }
    let assetRegistries;
    let assetReferences;
    try {
      assetRegistries = await queryFirestoreByField(env, "gallery_asset_registry", "public_id", target, accessToken, fetcher);
      assetReferences = await queryFirestoreByField(env, "gallery", "public_id", target, accessToken, fetcher);
    } catch { remaining++; continue; }
    const registry = assetRegistries.find((entry) => valueOf(entry, "owner_uid") === owner);
    const otherReferences = assetReferences.filter((entry) => entry.name?.split("/").pop() !== docId);
    if (!registry || (deletionPending
      ? valueOf(registry, "status") !== "deleting" || otherReferences.length
      : valueOf(registry, "status") !== "retired" || assetReferences.length)) {
      remaining++;
      continue;
    }
    const query = new URLSearchParams(); query.append("public_ids[]", target);
    let removed = false;
    try {
      const cloudResponse = await cloudFetch(`${cloudinaryUrl(env, "resources/image/authenticated")}?${query}`, { method: "DELETE", headers: { Authorization: authorization } });
      const cloudResult = await cloudResponse.json().catch(() => ({}));
      removed = cloudResponse.ok && ["deleted", "not found"].includes(cloudResult.deleted?.[target]);
    } catch { removed = false; }
    if (!removed) { remaining++; continue; }
    const docUrl = `${fireStoreDocumentUrl(env, `gallery/${encodeURIComponent(docId)}`)}?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`;
    try {
      const transaction = await beginFirestoreTransaction(env, accessToken, fetcher);
      const latest = await readFirestoreTransactionDocument(env, `gallery/${encodeURIComponent(docId)}`, transaction, accessToken, fetcher);
      const latestRegistry = await readFirestoreTransactionDocument(env, galleryAssetRegistryPath(valueOf(registry, "asset_id")), transaction, accessToken, fetcher);
      if (!latest || !latestRegistry || valueOf(latestRegistry, "public_id") !== target) throw ownershipError(409, "The cleanup record changed.");
      if (deletionPending) {
        if (!["deletion_pending", "deletion_failed"].includes(valueOf(latest, "status"))
          || valueOf(latest, "public_id") !== target || valueOf(latestRegistry, "status") !== valueOf(registry, "status")) {
          throw ownershipError(409, "The deletion state changed.");
        }
        await commitFirestoreTransaction(env, transaction, [
          firestoreDeleteWrite(env, `gallery/${encodeURIComponent(docId)}`, { updateTime: latest.updateTime }),
          firestoreUpdateWrite(env, galleryAssetRegistryPath(valueOf(registry, "asset_id")), {
            status: firestoreString("retired"), cleanup_complete: firestoreBool(true),
            updated_at: { timestampValue: new Date().toISOString() }
          }, { updateTime: latestRegistry.updateTime })
        ], accessToken, fetcher);
      } else {
        if (valueOf(latest, "cleanup_public_id") !== target || assetReferences.length) {
          throw ownershipError(409, "The cleanup asset is still referenced or the record changed.");
        }
        await commitFirestoreTransaction(env, transaction, [
          firestoreUpdateWrite(env, `gallery/${encodeURIComponent(docId)}`, {
            cleanup_public_id: { nullValue: null }
          }, { updateTime: latest.updateTime }),
          firestoreUpdateWrite(env, galleryAssetRegistryPath(valueOf(registry, "asset_id")), {
            cleanup_complete: firestoreBool(true), updated_at: { timestampValue: new Date().toISOString() }
          }, { updateTime: latestRegistry.updateTime })
        ], accessToken, fetcher);
      }
      processed++;
    } catch {
      remaining++;
    }
  }
  let retiredAssetDocuments = [];
  try {
    retiredAssetDocuments = await queryFirestoreByField(env, "gallery_asset_registry", "status", "retired", accessToken, fetcher);
  } catch { remaining++; }
  for (const registry of retiredAssetDocuments) {
    if (valueOf(registry, "cleanup_complete") === true) continue;
    const target = valueOf(registry, "public_id");
    const owner = valueOf(registry, "owner_uid");
    const assetId = valueOf(registry, "asset_id");
    if (!galleryAssetInOwnerFolder(target, owner) || !/^[A-Za-z0-9_-]{1,128}$/.test(assetId || "")
      || galleryDocuments.some((document) => valueOf(document, "cleanup_public_id") === target)) continue;
    let references;
    try { references = await queryFirestoreByField(env, "gallery", "public_id", target, accessToken, fetcher); }
    catch { remaining++; continue; }
    if (references.length) { remaining++; continue; }
    const query = new URLSearchParams(); query.append("public_ids[]", target);
    let removed = false;
    try {
      const cloudResponse = await cloudFetch(`${cloudinaryUrl(env, "resources/image/authenticated")}?${query}`, {
        method: "DELETE", headers: { Authorization: authorization }
      });
      const cloudResult = await cloudResponse.json().catch(() => ({}));
      removed = cloudResponse.ok && ["deleted", "not found"].includes(cloudResult.deleted?.[target]);
    } catch { removed = false; }
    if (!removed) { remaining++; continue; }
    try {
      const transaction = await beginFirestoreTransaction(env, accessToken, fetcher);
      const latestRegistry = await readFirestoreTransactionDocument(env, galleryAssetRegistryPath(assetId), transaction, accessToken, fetcher);
      const latestReferences = await queryFirestoreTransaction(env, "gallery", "public_id", target, transaction, accessToken, fetcher);
      if (!latestRegistry || valueOf(latestRegistry, "status") !== "retired"
        || valueOf(latestRegistry, "public_id") !== target
        || valueOf(latestRegistry, "cleanup_complete") === true || latestReferences.length) {
        throw ownershipError(409, "The retired asset became referenced or changed.");
      }
      await commitFirestoreTransaction(env, transaction, [
        firestoreUpdateWrite(env, galleryAssetRegistryPath(assetId), {
          cleanup_complete: firestoreBool(true), updated_at: { timestampValue: new Date().toISOString() }
        }, { updateTime: latestRegistry.updateTime })
      ], accessToken, fetcher);
      processed++;
    } catch { remaining++; }
  }
  const auditLogged = await writeAuditLog(env, accessToken, claims, { actorUid: claims.sub, action: "gallery_cleanup", entity: "gallery", entityId: "batch", details: { processed, remaining } }, fetcher);
  return responseJson(200, { ok: true, processed, remaining, auditLogged });
}

const ENQUIRY_RATE_LIMIT = 5;
const ENQUIRY_RATE_WINDOW_SECONDS = 3600;

async function enquiryRateBucketKey(ip, windowStart) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${ip}|${windowStart}`));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

// SEC-02: production rate limiting is durable and fails closed if D1 is
// missing or unavailable. The isolate-local map is development-only.
async function enquiryRateAllowed(env, ip, nowMs) {
  const windowStart = Math.floor(nowMs / 1000 / ENQUIRY_RATE_WINDOW_SECONDS) * ENQUIRY_RATE_WINDOW_SECONDS;
  const db = env.ENQUIRY_RATE_DB;
  const production = env.ENQUIRY_RATE_MODE === "production";
  if (!db || typeof db.prepare !== "function") {
    if (production) {
      const error = new Error("Durable enquiry rate limiting is not configured.");
      error.status = 503;
      throw error;
    }
  } else {
    try {
      const bucket = await enquiryRateBucketKey(ip, windowStart);
      const existing = await db.prepare("SELECT hits FROM enquiry_rate_limits WHERE bucket = ?1").bind(bucket).first();
      if (existing && existing.hits >= ENQUIRY_RATE_LIMIT) return false;
      const updated = await db.prepare(
        "INSERT INTO enquiry_rate_limits (bucket, hits, window_start) VALUES (?1, 1, ?2) " +
        "ON CONFLICT(bucket) DO UPDATE SET hits = hits + 1 RETURNING hits"
      ).bind(bucket, windowStart).first();
      if (!updated || !Number.isInteger(updated.hits)) throw new Error("D1 returned no rate-limit counter.");
      return updated.hits <= ENQUIRY_RATE_LIMIT;
    } catch (error) {
      console.error(`[Worker D1] Enquiry rate limit failed (${error && error.name || "unknown error"}).`);
      if (production) {
        const unavailable = new Error("Durable enquiry rate limiting is unavailable.");
        unavailable.status = 503;
        throw unavailable;
      }
    }
  }
  if (production) {
    const error = new Error("Durable enquiry rate limiting is unavailable.");
    error.status = 503;
    throw error;
  }
  const bucket = RATE.get(ip);
  if (bucket && bucket.expires > nowMs && bucket.count >= ENQUIRY_RATE_LIMIT) return false;
  if (!bucket && RATE.size >= 5000) RATE.delete(RATE.keys().next().value);
  RATE.set(ip, { count: bucket && bucket.expires > nowMs ? bucket.count + 1 : 1, expires: nowMs + ENQUIRY_RATE_WINDOW_SECONDS * 1000 });
  return true;
}

export async function scheduled(_controller, env) {
  const db = env.ENQUIRY_RATE_DB;
  if (!db || typeof db.prepare !== "function") {
    throw new Error("The ENQUIRY_RATE_DB binding is required for scheduled cleanup.");
  }
  const retentionSeconds = 48 * 60 * 60;
  const cutoff = Math.floor(Date.now() / 1000) - retentionSeconds;
  await db.prepare("DELETE FROM enquiry_rate_limits WHERE window_start < ?1").bind(cutoff).run();
}

async function submitEnquiry(request, env, fetcher = fetch) {
  requiredEnv(env, ["FIREBASE_PROJECT_ID", "FIREBASE_API_KEY"]);
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if (!(await enquiryRateAllowed(env, ip, Date.now()))) return responseJson(429, { error: "Too many enquiries. Please try again later." });
  const body = await requestBody(request);
  const allowedKeys = new Set(["name", "email", "phone", "topic", "message", "website"]);
  if (Object.keys(body).some((key) => !allowedKeys.has(key))) return responseJson(400, { error: "Check the enquiry fields and try again." });
  if (String(body.website || "").trim()) return responseJson(400, { error: "Check the enquiry fields and try again." });
  const name = String(body.name || "").trim();
  const email = String(body.email || "").trim();
  const phone = String(body.phone || "").trim();
  const topic = String(body.topic || "").trim();
  const message = String(body.message || "").trim();
  if (name.length < 2 || name.length > 100 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) || email.length > 254 || phone.length > 40 || topic.length > 120 || message.length < 5 || message.length > 5000) {
    return responseJson(400, { error: "Check the enquiry fields and try again." });
  }
  // SEC-02: Firestore rules deny all client-side enquiry creation, so the
  // Worker must write with its own service account. Fail closed when the
  // service account is not configured instead of attempting an anonymous write.
  if (!env.FIREBASE_SERVICE_ACCOUNT_EMAIL || !env.FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY) {
    return responseJson(502, { error: "The school enquiry service is unavailable. Please contact the school by phone or email." });
  }
  let accessToken;
  try { accessToken = await googleAccessToken(env, fetcher); }
  catch { return responseJson(502, { error: "The school enquiry service is unavailable. Please contact the school by phone or email." }); }
  const url = `${fireStoreDocumentUrl(env, "enquiries")}?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`;
  const result = await fetcher(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ fields: {
      name: firestoreString(name), email: firestoreString(email), phone: firestoreString(phone), topic: firestoreString(topic), message: firestoreString(message), status: firestoreString("pending"), created_at: { timestampValue: new Date().toISOString() }
    } })
  });
  if (!result.ok) return responseJson(502, { error: "The school enquiry service is unavailable. Please contact the school by phone or email." });
  return responseJson(201, { ok: true });
}

function emptyMigrationBucket() {
  return { total: 0, byCollection: { articles: 0, gallery: 0, gallery_albums: 0 }, reasons: {} };
}

async function listMigrationCollection(env, collection, accessToken, fetcher = fetch) {
  const documents = [];
  let pageToken = "";
  do {
    const query = new URLSearchParams({ pageSize: "300" });
    if (pageToken) query.set("pageToken", pageToken);
    const url = `${fireStoreDocumentUrl(env, collection)}?${query}&key=${encodeURIComponent(env.FIREBASE_API_KEY)}`;
    const response = await firestoreRequest(url, accessToken, {}, fetcher);
    if (!response.ok) throw ownershipError(503, "Content records could not be read.");
    const result = await response.json().catch(() => ({}));
    for (const document of result.documents || []) {
      documents.push({
        id: String(document.name || "").split("/").pop(),
        updateTime: document.updateTime,
        fields: document.fields || {}
      });
    }
    pageToken = result.nextPageToken || "";
  } while (pageToken);
  return documents;
}

async function verifyInitialOwnerForMigration(env, claims, accessToken, fetcher = fetch) {
  const { claims: authClaims } = await lookupAuthUser(env, claims.sub, accessToken, fetcher);
  if (authClaims.role !== "owner") throw ownershipError(403, "This account does not have the Owner role.");
  const [profile, ownership, marker] = await Promise.all([
    readFirestoreTransactionDocument(env, `teachers/${encodeURIComponent(claims.sub)}`, "", accessToken, fetcher),
    readFirestoreTransactionDocument(env, "platform_state/ownership", "", accessToken, fetcher),
    readFirestoreTransactionDocument(env, "platform_state/owner_bootstrap", "", accessToken, fetcher)
  ]);
  if (!profile || stringValue(profile, "uid") !== claims.sub
    || stringValue(profile, "role") !== "owner" || !booleanValue(profile, "is_active")) {
    throw ownershipError(403, "The signed-in account is not an active Owner.");
  }
  if (!ownership || stringValue(ownership, "owner_uid") !== claims.sub) {
    throw ownershipError(403, "The signed-in account is not the current Owner.");
  }
  if (!marker || stringValue(marker, "owner_uid") !== claims.sub || !booleanValue(marker, "completed")) {
    throw ownershipError(403, "The signed-in account is not the initial Owner.");
  }
}

async function contentMigrationDryRun(env, claims, fetcher = fetch) {
  requireRole(claims, "owner");
  if (env.FIREBASE_PROJECT_ID !== EXPECTED_PROJECT_ID) {
    throw ownershipError(403, "Content migration is not enabled for this Firebase project.");
  }
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(claims.sub || "")) {
    throw ownershipError(403, "The Owner account identifier is invalid.");
  }
  requiredEnv(env, ["FIREBASE_PROJECT_ID", "FIREBASE_API_KEY", "FIREBASE_SERVICE_ACCOUNT_EMAIL", "FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY"]);
  const accessToken = await serviceAccessToken(env, fetcher);
  await verifyInitialOwnerForMigration(env, claims, accessToken, fetcher);
  const summary = {
    total: 0,
    eligible: emptyMigrationBucket(),
    skipped: emptyMigrationBucket(),
    ambiguous: emptyMigrationBucket()
  };
  for (const collection of CONTENT_COLLECTIONS) {
    const documents = await listMigrationCollection(env, collection, accessToken, fetcher);
    for (const document of documents) {
      const plan = planOwnerAttribution(collection, document, claims.sub);
      const category = classifyOwnerAttribution(plan);
      const bucket = summary[category];
      summary.total += 1;
      bucket.total += 1;
      bucket.byCollection[collection] += 1;
      bucket.reasons[plan.reason] = (bucket.reasons[plan.reason] || 0) + 1;
    }
  }
  return responseJson(200, { ok: true, mode: "dry-run", summary });
}

export async function handleRequest(request, env, deps = {}) {
  const cors = corsFor(request, env);
  if (!cors) return responseJson(403, { error: "This website origin is not allowed." });
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const url = new URL(request.url);
  const verifier = deps.verifyToken || verifyFirebaseIdToken;
  const fetcher = deps.fetch || fetch;
  const cloudFetch = deps.cloudFetch || fetch;
  try {
    if (request.method === "GET" && url.pathname === "/health") return responseJson(200, { ok: true }, cors);
    if (request.method === "POST" && url.pathname === "/enquiries") return withCors(await submitEnquiry(request, env, fetcher), cors);
    if (request.method === "GET" && url.pathname.startsWith("/media/public/")) {
      const id = decodeURIComponent(url.pathname.slice("/media/public/".length));
      const delivery = await publicImage(id, env, null, fetcher);
      return delivery ? Response.redirect(delivery, 302) : responseJson(404, { error: "Published image not found." }, cors);
    }
    const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    if (request.method === "GET" && url.pathname.startsWith("/media/preview/")) {
      const claims = await authenticate(request, env, verifier, fetcher);
      const id = decodeURIComponent(url.pathname.slice("/media/preview/".length));
      return withCors(await previewGalleryImage(id, env, claims, token, fetcher, cloudFetch), cors);
    }
    const claims = await authenticate(request, env, verifier, fetcher);
    if (request.method === "GET" && url.pathname === "/ownership/content-migration/dry-run") {
      return withCors(await contentMigrationDryRun(env, claims, fetcher), cors);
    }
    if (url.pathname.startsWith("/ownership/transfer/")) {
      requireRole(claims, "owner");
      requiredEnv(env, ["FIREBASE_PROJECT_ID", "FIREBASE_API_KEY"]);
      const accessToken = await serviceAccessToken(env, fetcher);
      if (request.method === "GET" && url.pathname === "/ownership/transfer/status") {
        return withCors(await ownershipTransferStatus(env, claims, accessToken, fetcher), cors);
      }
      if (request.method === "POST" && url.pathname === "/ownership/transfer/initiate") {
        return withCors(await initiateOwnershipTransfer(request, env, claims, accessToken, fetcher), cors);
      }
      if (request.method === "POST" && url.pathname === "/ownership/transfer/complete") {
        return withCors(await completeOwnershipTransfer(request, env, claims, accessToken, fetcher), cors);
      }
      if (request.method === "POST" && url.pathname === "/ownership/transfer/reconcile") {
        return withCors(await reconcileOwnershipTransfer(request, env, claims, accessToken, fetcher), cors);
      }
    }
    if (request.method === "POST" && url.pathname === "/media/sign-upload") {
      requireRole(claims, "editor", "admin", "owner");
      requiredEnv(env, ["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"]);
      const body = await requestBody(request);
      if (!["gallery", "article"].includes(body.assetType)) return responseJson(400, { error: "Choose gallery or article media." }, cors);
      let ownerUid = claims.sub;
      if (body.replaceDocumentId !== undefined && body.replaceDocumentId !== null && body.replaceDocumentId !== "") {
        if (body.assetType !== "gallery") return responseJson(400, { error: "Only gallery images can be replaced." }, cors);
        const replaceId = String(body.replaceDocumentId);
        if (!/^[A-Za-z0-9_-]{1,128}$/.test(replaceId)) return responseJson(400, { error: "Invalid gallery record." }, cors);
        const docUrl = `${fireStoreDocumentUrl(env, `gallery/${encodeURIComponent(replaceId)}`)}?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`;
        const docResponse = await firestoreRequest(docUrl, token, {}, fetcher);
        if (!docResponse.ok) return responseJson(404, { error: "Gallery record not found or unavailable." }, cors);
        const doc = await docResponse.json();
        const recordOwner = valueOf(doc, "uploaded_by");
        const status = valueOf(doc, "status");
        const published = valueOf(doc, "is_published") === true || status === "published";
        if (!recordOwner || !galleryAssetInOwnerFolder(valueOf(doc, "public_id"), recordOwner)) {
          return responseJson(409, { error: "The gallery record references an image outside the owner's media folder. An administrator must review it before replacement." }, cors);
        }
        if (!isAdminRole(claims.role) && (recordOwner !== claims.sub || published || !["draft", "changes_requested", "rejected"].includes(status))) {
          return responseJson(403, { error: "Teachers can replace only their own unpublished images." }, cors);
        }
        ownerUid = recordOwner;
      }
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(ownerUid)) return responseJson(400, { error: "Invalid media owner." }, cors);
      const timestamp = Math.floor(Date.now() / 1000);
      const folder = `school/${body.assetType}/${ownerUid}`;
      const publicId = `${ownerUid}-${crypto.randomUUID()}`;
      // SEC-03/SEC-09: overwrite=false, unique public_id, folder and allowed
      // formats are all covered by the signature, so a captured signature
      // cannot be replayed to overwrite or upload arbitrary content. The
      // 8 MiB limit is checked in the browser before upload and re-checked on
      // the stored Cloudinary asset before registration; Cloudinary's Upload
      // API does not accept a signed max_file_size parameter.
      const parameters = {
        allowed_formats: "jpg,png,webp", eager: "w_1600,c_limit,q_auto", folder,
        overwrite: "false", public_id: publicId, timestamp, type: "authenticated"
      };
      const signature = await cloudinaryUploadSignature(parameters, env.CLOUDINARY_API_SECRET);
      return responseJson(200, { apiKey: env.CLOUDINARY_API_KEY, uploadUrl: cloudinaryUrl(env, "image/upload"), parameters, signature }, cors);
    }
    if (request.method === "POST" && url.pathname === "/media/register") {
      return withCors(await registerGalleryRecord(request, env, claims, cloudFetch, fetcher), cors);
    }
    if (request.method === "POST" && url.pathname === "/media/delete") return withCors(await deleteGalleryImage(request, env, claims, token, cloudFetch, fetcher), cors);
    if (request.method === "POST" && url.pathname === "/media/replace") return withCors(await replaceGalleryImage(request, env, claims, token, cloudFetch, fetcher), cors);
    if (request.method === "POST" && url.pathname === "/media/cleanup") return withCors(await cleanupGalleryImages(request, env, claims, token, cloudFetch, fetcher), cors);
    if (request.method === "POST" && url.pathname === "/staff/invite") return withCors(await inviteStaff(request, env, claims, token, fetcher), cors);
    if (request.method === "POST" && url.pathname === "/staff/update") return withCors(await updateStaff(request, env, claims, token, fetcher), cors);
    return responseJson(404, { error: "Endpoint not found." }, cors);
  } catch (error) {
    const message = error.message || "";
    const status = error.status || (/not authorized|can delete only|can replace only|cannot preview|only gallery images/i.test(message) ? 403
      : /sign in|token|staff role|staff profile/i.test(message) ? 401 : 500);
    return responseJson(status, { error: status === 500 ? "Backend request failed." : (message || "Backend request failed.") }, cors);
  }
}

export default { fetch: handleRequest, scheduled };
