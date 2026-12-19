const CERT_URL = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
// Least privilege: Firestore datastore access, Identity Toolkit staff management,
// and userinfo.email for the service account assertion. No full cloud-platform
// scope is needed for the operations this Worker performs.
const AUTH_SCOPE = "https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/identitytoolkit https://www.googleapis.com/auth/userinfo.email";
const MAX_BODY_BYTES = 16 * 1024;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const ALLOWED_FORMATS = ["jpg", "jpeg", "png", "webp"];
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
  if (!["teacher", "admin"].includes(claims.role) || claims.disabled === true) throw new Error("This account has no active staff role.");
  requiredEnv(env, ["FIREBASE_PROJECT_ID", "FIREBASE_API_KEY"]);
  const profileUrl = `${fireStoreDocumentUrl(env, `teachers/${encodeURIComponent(claims.sub)}`)}?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`;
  const profileResponse = await firestoreRequest(profileUrl, match[1], {}, fetcher);
  if (!profileResponse.ok) throw new Error("This staff profile is inactive or unavailable.");
  const profile = await profileResponse.json();
  if (valueOf(profile, "is_active") !== true || valueOf(profile, "role") !== claims.role) throw new Error("This staff role is inactive or outdated.");
  return claims;
}

function requireRole(claims, ...roles) {
  if (!roles.includes(claims.role)) throw new Error("You are not authorized to perform this action.");
}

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

async function writeAuditLog(env, accessToken, entry, fetcher = fetch) {
  if (!env.FIREBASE_PROJECT_ID || !env.FIREBASE_API_KEY || !accessToken) return;
  try {
    const fields = {
      actor_uid: firestoreString(entry.actorUid || "system"),
      action: firestoreString(String(entry.action || "unknown").slice(0, 80)),
      entity: firestoreString(String(entry.entity || "").slice(0, 80)),
      entity_id: firestoreString(String(entry.entityId || "").slice(0, 200)),
      details: { mapValue: { fields: Object.fromEntries(Object.entries(entry.details || {})
        .filter(([, value]) => ["string", "boolean"].includes(typeof value) || (typeof value === "number" && Number.isFinite(value)))
        .slice(0, 12)
        .map(([key, value]) => [String(key).slice(0, 40), typeof value === "boolean" ? { booleanValue: value }
          : typeof value === "number" ? { integerValue: String(Math.trunc(value)) } : { stringValue: String(value).slice(0, 500) }])) } },
      created_at: { timestampValue: new Date().toISOString() }
    };
    await firestoreRequest(`${fireStoreDocumentUrl(env, "audit_logs")}?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`, accessToken, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fields })
    }, fetcher);
  } catch { /* audit logging is best-effort and must not leak data or block requests */ }
}

export async function adminAuthRequest(env, method, body, accessToken, fetcher = fetch) {
  const action = method === "create" ? "accounts" : `accounts:${method}`;
  const url = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(env.FIREBASE_PROJECT_ID)}/${action}?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`;
  const response = await fetcher(url, { method: "POST", headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error?.message || "Firebase staff management request failed.");
  return result;
}

async function inviteStaff(request, env, claims, token, fetcher = fetch) {
  requireRole(claims, "admin");
  requiredEnv(env, ["FIREBASE_PROJECT_ID", "FIREBASE_API_KEY"]);
  const body = await requestBody(request);
  const email = String(body.email || "").trim().toLowerCase();
  const displayName = String(body.displayName || "").trim();
  const role = body.role;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || displayName.length < 2 || displayName.length > 100 || !["teacher", "admin"].includes(role)) {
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
    const profileResponse = await firestoreRequest(profileUrl, token, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields: { uid: firestoreString(userId), email: firestoreString(email), display_name: firestoreString(displayName), role: firestoreString(role), is_active: firestoreBool(true), created_at: { timestampValue: new Date().toISOString() }, updated_at: { timestampValue: new Date().toISOString() } } })
    }, fetcher);
    if (!profileResponse.ok) throw new Error("The staff profile could not be created.");
    profileCreated = true;
    // SEC-05: never leave an active account with an unknown password. If the
    // invitation/reset email cannot be sent, roll the whole invite back.
    await adminAuthRequest(env, "sendOobCode", { requestType: "PASSWORD_RESET", email }, accessToken, fetcher);
    await writeAuditLog(env, accessToken, { actorUid: claims.sub, action: "staff_invite", entity: "teacher", entityId: userId, details: { role } }, fetcher);
    return responseJson(201, { ok: true, uid: userId, email, role, invitationEmailSent: true });
  } catch (error) {
    if (profileCreated) {
      try { await firestoreRequest(profileUrl, token, { method: "DELETE" }, fetcher); } catch { /* needs admin reconciliation */ }
    }
    try { await adminAuthRequest(env, "delete", { localId: userId }, accessToken, fetcher); } catch { /* needs admin reconciliation */ }
    if (/could not be created/i.test(error.message)) throw error;
    return responseJson(502, { error: "The staff member could not be invited. The invitation was cancelled and no account was kept." });
  }
}

async function listActiveAdmins(env, token, fetcher) {
  const response = await firestoreRequest(`${fireStoreDocumentUrl(env, "teachers")}?pageSize=300&key=${encodeURIComponent(env.FIREBASE_API_KEY)}`, token, {}, fetcher);
  if (!response.ok) throw new Error("Staff records are unavailable.");
  const result = await response.json().catch(() => ({}));
  return (result.documents || []).map((document) => ({
    uid: valueOf(document, "uid"),
    role: valueOf(document, "role"),
    isActive: valueOf(document, "is_active") === true
  })).filter((item) => item.role === "admin" && item.isActive === true);
}

async function updateStaff(request, env, claims, token, fetcher = fetch) {
  requireRole(claims, "admin");
  requiredEnv(env, ["FIREBASE_PROJECT_ID", "FIREBASE_API_KEY"]);
  const body = await requestBody(request);
  const uid = String(body.uid || "");
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid) || uid === claims.sub) return responseJson(400, { error: "Choose another staff member; you cannot change your own role or status here." });
  if (body.role !== undefined && !["teacher", "admin"].includes(body.role)) return responseJson(400, { error: "Role must be teacher or admin." });
  if (body.isActive !== undefined && typeof body.isActive !== "boolean") return responseJson(400, { error: "Active status must be true or false." });
  if (body.role === undefined && body.isActive === undefined) return responseJson(400, { error: "Choose a role or active status to update." });
  const profileUrl = `${fireStoreDocumentUrl(env, `teachers/${encodeURIComponent(uid)}`)}?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`;
  const currentResponse = await firestoreRequest(profileUrl, token, {}, fetcher);
  if (!currentResponse.ok) return responseJson(404, { error: "Staff member not found." });
  const currentDoc = await currentResponse.json();
  const currentRole = valueOf(currentDoc, "role");
  const currentActive = valueOf(currentDoc, "is_active") === true;
  if (!["teacher", "admin"].includes(currentRole)) return responseJson(409, { error: "The staff profile has an unsupported role. Repair it before updating." });
  const nextRole = body.role !== undefined ? body.role : currentRole;
  const nextActive = body.isActive !== undefined ? body.isActive : currentActive;
  // SEC-05: never remove or deactivate the last active administrator.
  if (currentRole === "admin" && currentActive && (nextRole !== "admin" || !nextActive)) {
    const admins = await listActiveAdmins(env, token, fetcher);
    if (admins.filter((item) => item.uid !== uid).length === 0) {
      return responseJson(400, { error: "At least one active administrator must remain." });
    }
  }
  const accessToken = await serviceAccessToken(env, fetcher);
  const authUpdate = { localId: uid };
  if (nextRole !== currentRole) authUpdate.customAttributes = JSON.stringify({ role: nextRole });
  if (nextActive !== currentActive) authUpdate.disabled = !nextActive;
  if (Object.keys(authUpdate).length > 1) {
    await adminAuthRequest(env, "update", authUpdate, accessToken, fetcher);
  }
  const profileFields = {};
  if (nextRole !== currentRole) profileFields.role = firestoreString(nextRole);
  if (nextActive !== currentActive) profileFields.is_active = firestoreBool(nextActive);
  profileFields.updated_at = { timestampValue: new Date().toISOString() };
  const masks = Object.keys(profileFields).map((field) => `updateMask.fieldPaths=${encodeURIComponent(field)}`).join("&");
  const patchUrl = `${profileUrl}&${masks}`;
  const response = await firestoreRequest(patchUrl, token, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fields: profileFields }) }, fetcher);
  if (!response.ok) {
    // Compensate: restore the previous authentication state so Auth and the
    // staff profile do not stay out of sync.
    const rollback = { localId: uid, customAttributes: JSON.stringify({ role: currentRole }), disabled: !currentActive };
    try { await adminAuthRequest(env, "update", rollback, accessToken, fetcher); }
    catch { return responseJson(502, { error: "The staff update failed and could not be rolled back. Contact the school ICT administrator." }); }
    return responseJson(502, { error: "The staff profile could not be updated. Authentication changes were rolled back." });
  }
  await writeAuditLog(env, accessToken, { actorUid: claims.sub, action: "staff_update", entity: "teacher", entityId: uid, details: { role: nextRole, is_active: nextActive } }, fetcher);
  return responseJson(200, { ok: true, uid, role: nextRole, is_active: nextActive });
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
  if (claims.role !== "admin" && owner !== claims.sub) return responseJson(403, { error: "You cannot preview another teacher's draft." });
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

async function deleteGalleryImage(request, env, claims, token, cloudFetch = fetch, fetcher = fetch) {
  requireRole(claims, "teacher", "admin");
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
  const teacherDeleteStatuses = ["draft", "submitted", "changes_requested", "rejected", "archived", "deletion_failed"];
  if (claims.role !== "admin" && (owner !== claims.sub || !teacherDeleteStatuses.includes(status))) return responseJson(403, { error: "Teachers can delete only their own unpublished images in an allowed workflow state." });
  if (!galleryAssetInOwnerFolder(publicId, owner)) return responseJson(403, { error: "The gallery record references an image outside the owner's media folder. An administrator must review it." });
  const accessToken = await serviceAccessToken(env, fetcher);
  const originalStatus = status || "draft";
  const statusUrl = `${firestoreUrl}&updateMask.fieldPaths=status`;
  const pending = await firestoreRequest(statusUrl, accessToken, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fields: { status: firestoreString("deletion_pending") } }) }, fetcher);
  if (!pending.ok) return responseJson(409, { error: "The image record could not be prepared for deletion." });
  const deleteUrl = cloudinaryUrl(env, "resources/image/authenticated");
  const query = new URLSearchParams(); query.append("public_ids[]", publicId);
  const authorization = btoa(`${env.CLOUDINARY_API_KEY}:${env.CLOUDINARY_API_SECRET}`);
  const cloudResponse = await cloudFetch(`${deleteUrl}?${query}`, { method: "DELETE", headers: { Authorization: `Basic ${authorization}` } });
  const cloudResult = await cloudResponse.json().catch(() => ({}));
  const deleteStatus = cloudResult.deleted?.[publicId];
  if (!cloudResponse.ok || !["deleted", "not found"].includes(deleteStatus)) {
    await firestoreRequest(statusUrl, accessToken, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fields: { status: firestoreString(originalStatus) } }) }, fetcher).catch(() => {});
    return responseJson(502, { error: "The image asset was not deleted. The gallery record has been retained." });
  }
  const recordDelete = await firestoreRequest(firestoreUrl, accessToken, { method: "DELETE" }, fetcher);
  if (!recordDelete.ok) {
    await firestoreRequest(statusUrl, accessToken, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fields: { status: firestoreString("deletion_failed") } }) }, fetcher).catch(() => {});
    return responseJson(502, { error: "The image asset was deleted, but its record needs administrator recovery." });
  }
  await writeAuditLog(env, accessToken, { actorUid: claims.sub, action: "gallery_delete", entity: "gallery", entityId: id, details: { role: claims.role } }, fetcher);
  return responseJson(200, { ok: true, deleted: id });
}

async function replaceGalleryImage(request, env, claims, token, cloudFetch = fetch, fetcher = fetch) {
  requireRole(claims, "teacher", "admin");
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
  const isPublished = valueOf(current, "is_published") === true || valueOf(current, "status") === "published";
  if (priorPublicId !== oldPublicId) return responseJson(409, { error: "The gallery record changed. Reload it before replacing the image." });
  if (!galleryAssetInOwnerFolder(priorPublicId, currentOwner)) return responseJson(409, { error: "The gallery record references an image outside the owner's media folder. An administrator must review it before replacement." });
  const teacherReplaceStatuses = ["draft", "submitted", "changes_requested", "rejected"];
  if (claims.role !== "admin" && (currentOwner !== claims.sub || isPublished || !teacherReplaceStatuses.includes(valueOf(current, "status")))) {
    return responseJson(403, { error: "Teachers can replace only their own unpublished images." });
  }
  // SEC-03: the replacement must live in the RECORD OWNER's folder, not the
  // caller's folder. An administrator replacing a teacher's photo uploads into
  // the teacher's folder (see /media/sign-upload with replaceDocumentId), so
  // ownership metadata and the Cloudinary folder stay consistent.
  if (!galleryAssetInOwnerFolder(newPublicId, currentOwner)) {
    return responseJson(403, { error: "The replacement image was not uploaded to the record owner's school media folder." });
  }
  const authorization = `Basic ${btoa(`${env.CLOUDINARY_API_KEY}:${env.CLOUDINARY_API_SECRET}`)}`;
  const resourceUrl = cloudinaryUrl(env, `resources/image/authenticated/${newPublicId.split("/").map(encodeURIComponent).join("/")}`);
  const resourceResponse = await cloudFetch(resourceUrl, { headers: { Authorization: authorization } });
  if (!resourceResponse.ok) return responseJson(400, { error: "The replacement Cloudinary image could not be verified." });
  const resource = await resourceResponse.json();
  if (resource.public_id !== newPublicId || resource.type !== "authenticated" || resource.format !== format
    || (resource.resource_type && resource.resource_type !== "image")
    || (typeof resource.bytes === "number" && resource.bytes > MAX_IMAGE_BYTES)) {
    return responseJson(400, { error: "The replacement image details do not match the uploaded Cloudinary asset." });
  }
  const accessToken = await serviceAccessToken(env, fetcher);
  const patchFields = {
    public_id: firestoreString(resource.public_id),
    asset_id: firestoreString(String(resource.asset_id || body.newAssetId || "")),
    format: firestoreString(resource.format),
    updated_at: { timestampValue: new Date().toISOString() }
  };
  const masks = Object.keys(patchFields).map((field) => `updateMask.fieldPaths=${encodeURIComponent(field)}`).join("&");
  const updateUrl = `${documentUrl}&${masks}`;
  const updateResponse = await firestoreRequest(updateUrl, accessToken, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fields: patchFields })
  }, fetcher);
  if (!updateResponse.ok) {
    const cleanup = new URLSearchParams(); cleanup.append("public_ids[]", resource.public_id);
    await cloudFetch(`${cloudinaryUrl(env, "resources/image/authenticated")}?${cleanup}`, { method: "DELETE", headers: { Authorization: authorization } }).catch(() => {});
    return responseJson(409, { error: "The gallery record was not changed; the replacement upload was discarded." });
  }
  const removalQuery = new URLSearchParams(); removalQuery.append("public_ids[]", oldPublicId);
  const removalResponse = await cloudFetch(`${cloudinaryUrl(env, "resources/image/authenticated")}?${removalQuery}`, { method: "DELETE", headers: { Authorization: authorization } });
  const removalResult = await removalResponse.json().catch(() => ({}));
  const removalStatus = removalResult.deleted?.[oldPublicId];
  const oldAssetRemoved = removalResponse.ok && ["deleted", "not found"].includes(removalStatus);
  if (!oldAssetRemoved) {
    // Record the orphaned old asset so an administrator can retry cleanup.
    const cleanupFields = { cleanup_public_id: firestoreString(oldPublicId) };
    await firestoreRequest(`${documentUrl}&updateMask.fieldPaths=cleanup_public_id`, accessToken, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fields: cleanupFields })
    }, fetcher).catch(() => {});
  }
  await writeAuditLog(env, accessToken, { actorUid: claims.sub, action: "gallery_replace", entity: "gallery", entityId: id, details: { ownerFolder: currentOwner, oldAssetRemoved } }, fetcher);
  return responseJson(200, { ok: true, replaced: id, oldAssetRemoved, cleanupRequired: !oldAssetRemoved });
}

async function cleanupGalleryImages(request, env, claims, token, cloudFetch = fetch, fetcher = fetch) {
  requireRole(claims, "admin");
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
    if (status !== "deletion_failed" && !cleanupId) continue;
    const owner = valueOf(document, "uploaded_by");
    const target = cleanupId || valueOf(document, "public_id");
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(docId) || !galleryAssetInOwnerFolder(target, owner)) { remaining++; continue; }
    const query = new URLSearchParams(); query.append("public_ids[]", target);
    let removed = false;
    try {
      const cloudResponse = await cloudFetch(`${cloudinaryUrl(env, "resources/image/authenticated")}?${query}`, { method: "DELETE", headers: { Authorization: authorization } });
      const cloudResult = await cloudResponse.json().catch(() => ({}));
      removed = cloudResponse.ok && ["deleted", "not found"].includes(cloudResult.deleted?.[target]);
    } catch { removed = false; }
    if (!removed) { remaining++; continue; }
    const docUrl = `${fireStoreDocumentUrl(env, `gallery/${encodeURIComponent(docId)}`)}?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`;
    if (cleanupId && status !== "deletion_failed") {
      const cleared = await firestoreRequest(`${docUrl}&updateMask.fieldPaths=cleanup_public_id`, accessToken, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fields: {} })
      }, fetcher).catch(() => ({ ok: false }));
      if (cleared.ok) processed++; else remaining++;
    } else {
      const deleted = await firestoreRequest(docUrl, accessToken, { method: "DELETE" }, fetcher).catch(() => ({ ok: false }));
      if (deleted.ok) processed++; else remaining++;
    }
  }
  await writeAuditLog(env, accessToken, { actorUid: claims.sub, action: "gallery_cleanup", entity: "gallery", entityId: "batch", details: { processed, remaining } }, fetcher);
  return responseJson(200, { ok: true, processed, remaining });
}

const ENQUIRY_RATE_LIMIT = 5;
const ENQUIRY_RATE_WINDOW_SECONDS = 3600;

async function enquiryRateBucketKey(ip, windowStart) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${ip}|${windowStart}`));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

// SEC-02: rate limiting must hold across Worker isolates. When the free-tier
// D1 binding ENQUIRY_RATE_DB is present, counters live in enquiry_rate_limits
// (one atomic upsert per attempt) and are shared globally. The in-memory
// RATE map remains only as a fail-safe fallback for local development without
// D1 — production deployments must bind ENQUIRY_RATE_DB (see wrangler.toml).
async function enquiryRateAllowed(env, ip, nowMs) {
  const windowStart = Math.floor(nowMs / 1000 / ENQUIRY_RATE_WINDOW_SECONDS) * ENQUIRY_RATE_WINDOW_SECONDS;
  const db = env.ENQUIRY_RATE_DB;
  if (db && typeof db.prepare === "function") {
    try {
      const bucket = await enquiryRateBucketKey(ip, windowStart);
      const existing = await db.prepare("SELECT hits FROM enquiry_rate_limits WHERE bucket = ?1").bind(bucket).first();
      if (existing && existing.hits >= ENQUIRY_RATE_LIMIT) return false;
      const updated = await db.prepare(
        "INSERT INTO enquiry_rate_limits (bucket, hits, window_start) VALUES (?1, 1, ?2) " +
        "ON CONFLICT(bucket) DO UPDATE SET hits = hits + 1 RETURNING hits"
      ).bind(bucket, windowStart).first();
      if (updated && updated.hits === 1) {
        await db.prepare("DELETE FROM enquiry_rate_limits WHERE window_start < ?1")
          .bind(windowStart - ENQUIRY_RATE_WINDOW_SECONDS).run().catch(() => {});
      }
      return !updated || updated.hits <= ENQUIRY_RATE_LIMIT;
    } catch {
      // Durable store unavailable: fall through to the isolate-local limiter.
    }
  }
  const bucket = RATE.get(ip);
  if (bucket && bucket.expires > nowMs && bucket.count >= ENQUIRY_RATE_LIMIT) return false;
  if (!bucket && RATE.size >= 5000) RATE.delete(RATE.keys().next().value);
  RATE.set(ip, { count: bucket && bucket.expires > nowMs ? bucket.count + 1 : 1, expires: nowMs + ENQUIRY_RATE_WINDOW_SECONDS * 1000 });
  return true;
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
    if (request.method === "POST" && url.pathname === "/media/sign-upload") {
      requireRole(claims, "teacher", "admin");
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
        if (claims.role !== "admin" && (recordOwner !== claims.sub || published || !["draft", "submitted", "changes_requested", "rejected"].includes(status))) {
          return responseJson(403, { error: "Teachers can replace only their own unpublished images." }, cors);
        }
        ownerUid = recordOwner;
      }
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(ownerUid)) return responseJson(400, { error: "Invalid media owner." }, cors);
      const timestamp = Math.floor(Date.now() / 1000);
      const folder = `school/${body.assetType}/${ownerUid}`;
      const publicId = `${ownerUid}-${crypto.randomUUID()}`;
      // SEC-03/SEC-09: overwrite=false, unique public_id, folder, allowed
      // formats and maximum file size are all covered by the signature, so a
      // captured signature cannot be replayed to overwrite or upload arbitrary
      // content.
      const parameters = {
        allowed_formats: "jpg,png,webp", eager: "w_1600,c_limit,q_auto", folder,
        max_file_size: String(MAX_IMAGE_BYTES), overwrite: "false", public_id: publicId,
        timestamp, type: "authenticated"
      };
      const signature = await cloudinaryUploadSignature(parameters, env.CLOUDINARY_API_SECRET);
      return responseJson(200, { apiKey: env.CLOUDINARY_API_KEY, uploadUrl: cloudinaryUrl(env, "image/upload"), parameters, signature }, cors);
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

export default { fetch: handleRequest };
