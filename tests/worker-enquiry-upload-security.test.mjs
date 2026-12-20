// Stage 2 (SEC-02 / SEC-03) Worker tests. All external services are mocked:
// Firestore, Google token endpoint, Cloudinary Admin API, and D1. These tests
// prove Worker logic and header/signature construction — they do NOT prove
// real-service behaviour (see emulator suite for real rules enforcement).
import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { cloudinaryUploadSignature, handleRequest, scheduled } from "../cloudflare/worker.mjs";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const SERVICE_KEY = privateKey.export({ type: "pkcs8", format: "pem" });

const baseEnv = {
  ALLOWED_ORIGINS: "https://school.example,http://localhost:8000",
  FIREBASE_PROJECT_ID: "demo-naggalama",
  FIREBASE_API_KEY: "public-test-key",
  CLOUDINARY_CLOUD_NAME: "school-demo",
  CLOUDINARY_API_KEY: "public-cloudinary-key",
  CLOUDINARY_API_SECRET: "local-test-secret"
};

function serviceEnv(extra = {}) {
  return {
    ...baseEnv,
    FIREBASE_SERVICE_ACCOUNT_EMAIL: "worker@demo-naggalama.iam.gserviceaccount.com",
    FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY: SERVICE_KEY,
    ...extra
  };
}

function withTokenFetch(firestoreFetch) {
  return async (url, options = {}) => {
    if (String(url).includes("oauth2.googleapis.com/token")) {
      return Response.json({ access_token: "service-account-token", expires_in: 3600 });
    }
    return firestoreFetch(url, options);
  };
}

function request(path, options = {}) {
  return new Request(`https://api.example${path}`, {
    ...options,
    headers: { Origin: "https://school.example", ...(options.headers || {}) }
  });
}

function enquiryRequest(ip, body) {
  return request("/enquiries", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip },
    body: JSON.stringify(body)
  });
}

const validBody = {
  name: "A Parent", email: "parent@example.org", phone: "",
  topic: "Admissions", message: "Please share admission details."
};

function firestoreRecorder() {
  const calls = [];
  const fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    return Response.json({ name: "projects/demo/databases/(default)/documents/enquiries/id" });
  };
  return { fetch, calls };
}

// In-memory stand-in for the D1 binding: implements the exact prepare/bind/
// first/run surface the Worker uses, backed by a shared Map so counters
// persist across calls exactly as a durable store would.
function mockD1() {
  const rows = new Map();
  const queries = [];
  return {
    rows,
    queries,
    prepare(sql) {
      let binds = [];
      const stmt = {
        bind(...args) { binds = args; return stmt; },
        async first() {
          queries.push({ sql, binds });
          if (sql.startsWith("SELECT")) {
            const row = rows.get(binds[0]);
            return row ? { hits: row.hits } : null;
          }
          if (sql.includes("INSERT")) {
            const [bucket, windowStart] = binds;
            const row = rows.get(bucket) || { hits: 0, window_start: windowStart };
            row.hits += 1;
            rows.set(bucket, row);
            return { hits: row.hits };
          }
          return null;
        },
        async run() {
          queries.push({ sql, binds });
          if (sql.startsWith("DELETE")) {
            for (const [key, row] of rows) if (row.window_start < binds[0]) rows.delete(key);
          }
          return { success: true };
        }
      };
      return stmt;
    }
  };
}

test("legitimate enquiry is stored via service-account-authenticated write", async () => {
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  const env = {
    ...baseEnv,
    FIREBASE_SERVICE_ACCOUNT_EMAIL: "fresh-worker@demo-naggalama.iam.gserviceaccount.com",
    FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY: pem
  };
  const seen = [];
  const fetch = async (url, options = {}) => {
    seen.push({ url: String(url), headers: options.headers || {} });
    if (String(url).includes("oauth2.googleapis.com/token")) {
      return Response.json({ access_token: "service-account-token", expires_in: 3600 });
    }
    return Response.json({ name: "projects/demo/databases/(default)/documents/enquiries/id" });
  };
  const response = await handleRequest(enquiryRequest("203.0.113.10", validBody), env, { fetch });
  assert.equal(response.status, 201);
  const write = seen.find((c) => c.url.includes("/enquiries"));
  assert.equal(write.headers.Authorization, "Bearer service-account-token",
    "Worker must write with the service-account token, never anonymously");
});

test("missing service account fails closed with 502 and no Firestore write", async () => {
  const { fetch, calls } = firestoreRecorder();
  const response = await handleRequest(enquiryRequest("203.0.113.11", validBody), baseEnv, { fetch });
  assert.equal(response.status, 502);
  assert.equal(calls.length, 0, "no anonymous Firestore write may be attempted");
});

test("invalid email, oversized message, unknown keys and honeypot fills are rejected without any write", async () => {
  const cases = [
    ["203.0.113.21", { ...validBody, email: "not-an-email" }],
    ["203.0.113.22", { ...validBody, message: "x".repeat(5001) }],
    ["203.0.113.23", { ...validBody, is_admin: true }],
    ["203.0.113.24", { ...validBody, website: "https://spam.example" }]
  ];
  for (const [ip, body] of cases) {
    const { fetch, calls } = firestoreRecorder();
    const response = await handleRequest(enquiryRequest(ip, body), serviceEnv(), { fetch });
    assert.equal(response.status, 400, `expected 400 for ${ip}`);
    assert.equal(calls.length, 0, `no Firestore write may happen for rejected enquiry (${ip})`);
  }
});

test("durable D1 rate limit rejects the 6th hourly submission per IP with no further write", async () => {
  const db = mockD1();
  const env = serviceEnv({ ENQUIRY_RATE_DB: db, FIREBASE_SERVICE_ACCOUNT_EMAIL: "d1@demo-naggalama.iam.gserviceaccount.com" });
  const { fetch, calls } = firestoreRecorder();
  const tokenAwareFetch = withTokenFetch(fetch);
  const ip = "203.0.113.30";
  for (let i = 0; i < 5; i++) {
    const response = await handleRequest(enquiryRequest(ip, validBody), env, { fetch: tokenAwareFetch });
    assert.equal(response.status, 201, `submission ${i + 1} should be accepted`);
  }
  const sixth = await handleRequest(enquiryRequest(ip, validBody), env, { fetch: tokenAwareFetch });
  assert.equal(sixth.status, 429);
  assert.equal(calls.length, 5, "rejected attempts must not reach Firestore");
  const buckets = [...db.rows.values()];
  assert.equal(buckets.length, 1);
  assert.equal(buckets[0].hits, 5, "counter lives in the durable store, keyed by hashed IP + window");
  const otherIp = await handleRequest(enquiryRequest("203.0.113.31", validBody), env, { fetch: tokenAwareFetch });
  assert.equal(otherIp.status, 201, "a different visitor is unaffected");
});

test("isolate-local fallback limiter still caps repeated submissions when D1 is unbound", async () => {
  const { fetch, calls } = firestoreRecorder();
  const env = serviceEnv({ FIREBASE_SERVICE_ACCOUNT_EMAIL: "fallback@demo-naggalama.iam.gserviceaccount.com" });
  const ip = "203.0.113.40";
  for (let i = 0; i < 5; i++) {
    const response = await handleRequest(enquiryRequest(ip, validBody), env, { fetch: withTokenFetch(fetch) });
    assert.equal(response.status, 201);
  }
  const sixth = await handleRequest(enquiryRequest(ip, validBody), env, { fetch: withTokenFetch(fetch) });
  assert.equal(sixth.status, 429);
  assert.equal(calls.length, 5);
});

test("production enquiry requests fail closed when D1 is unbound", async () => {
  const { fetch, calls } = firestoreRecorder();
  const env = serviceEnv({
    ENQUIRY_RATE_MODE: "production",
    FIREBASE_SERVICE_ACCOUNT_EMAIL: "production@demo-naggalama.iam.gserviceaccount.com"
  });
  const response = await handleRequest(enquiryRequest("203.0.113.41", validBody), env, { fetch: withTokenFetch(fetch) });
  assert.equal(response.status, 503);
  assert.equal(calls.length, 0, "a missing D1 binding must not fall through to memory in production");
});

test("production enquiry requests fail closed when D1 is unavailable", async () => {
  const { fetch, calls } = firestoreRecorder();
  const db = { prepare() { return { bind() { return this; }, async first() { throw new Error("D1 unavailable"); } }; } };
  const env = serviceEnv({
    ENQUIRY_RATE_MODE: "production",
    ENQUIRY_RATE_DB: db,
    FIREBASE_SERVICE_ACCOUNT_EMAIL: "production@demo-naggalama.iam.gserviceaccount.com"
  });
  const response = await handleRequest(enquiryRequest("203.0.113.42", validBody), env, { fetch: withTokenFetch(fetch) });
  assert.equal(response.status, 503);
  assert.equal(calls.length, 0, "a D1 error must not permit an enquiry write");
});

test("scheduled cleanup removes rate-limit rows older than the retention window", async () => {
  const db = mockD1();
  db.rows.set("expired", { hits: 2, window_start: 1 });
  db.rows.set("recent", { hits: 1, window_start: Math.floor(Date.now() / 1000) });
  await scheduled({}, { ENQUIRY_RATE_DB: db });
  assert.equal(db.rows.has("expired"), false);
  assert.equal(db.rows.has("recent"), true);
  assert.ok(db.queries.some(({ sql }) => sql.startsWith("DELETE FROM enquiry_rate_limits")));
});

test("signed upload binds overwrite=false and the full accepted Cloudinary parameter set into the signature", async () => {
  const profileFetch = async () => Response.json({ fields: { role: { stringValue: "editor" }, is_active: { booleanValue: true } } });
  const sign = () => handleRequest(request("/media/sign-upload", {
    method: "POST",
    headers: { Authorization: "Bearer emulator-token", "Content-Type": "application/json" },
    body: JSON.stringify({ assetType: "gallery" })
  }), baseEnv, { verifyToken: async () => ({ sub: "teacher-1", role: "editor" }), fetch: profileFetch });

  const first = await (await sign()).json();
  assert.equal(first.parameters.overwrite, "false", "initial uploads must be signed non-overwriting (SEC-03)");
  assert.equal("max_file_size" in first.parameters, false,
    "Cloudinary does not accept max_file_size; including it invalidates the signed upload");
  assert.deepEqual(Object.keys(first.parameters).sort(), [
    "allowed_formats", "eager", "folder", "overwrite", "public_id", "timestamp", "type"
  ]);
  assert.equal(first.signature, await cloudinaryUploadSignature(first.parameters, baseEnv.CLOUDINARY_API_SECRET));

  const tamperedOverwrite = { ...first.parameters, overwrite: "true" };
  assert.notEqual(await cloudinaryUploadSignature(tamperedOverwrite, baseEnv.CLOUDINARY_API_SECRET), first.signature,
    "flipping overwrite must invalidate the signature");
  const tamperedFolder = { ...first.parameters, folder: "school/gallery/teacher-2" };
  assert.notEqual(await cloudinaryUploadSignature(tamperedFolder, baseEnv.CLOUDINARY_API_SECRET), first.signature,
    "changing the owner folder must invalidate the signature");
  const { overwrite, ...withoutOverwrite } = first.parameters;
  assert.notEqual(await cloudinaryUploadSignature(withoutOverwrite, baseEnv.CLOUDINARY_API_SECRET), first.signature,
    "dropping overwrite from the signed set must not validate");

  const second = await (await sign()).json();
  assert.notEqual(second.parameters.public_id, first.parameters.public_id,
    "each issuance must target a fresh asset id, limiting replay value");
});

test("administrator replacement upload is signed into the record owner's folder, not the admin's folder", async () => {
  const fetch = async (url) => {
    const path = new URL(url).pathname;
    if (path.endsWith("/teachers/admin1")) {
      return Response.json({ fields: { role: { stringValue: "admin" }, is_active: { booleanValue: true } } });
    }
    if (path.endsWith("/gallery/photo-1")) {
      return Response.json({ fields: {
        public_id: { stringValue: "school/gallery/teacher-1/teacher-1-old-1" },
        uploaded_by: { stringValue: "teacher-1" },
        status: { stringValue: "draft" }, is_published: { booleanValue: false }
      } });
    }
    throw new Error(`Unexpected request ${path}`);
  };
  const response = await handleRequest(request("/media/sign-upload", {
    method: "POST",
    headers: { Authorization: "Bearer admin-token", "Content-Type": "application/json" },
    body: JSON.stringify({ assetType: "gallery", replaceDocumentId: "photo-1" })
  }), baseEnv, { verifyToken: async () => ({ sub: "admin1", role: "admin" }), fetch });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.parameters.folder, "school/gallery/teacher-1");
  assert.match(result.parameters.public_id, /^teacher-1-/);
  assert.equal(result.signature, await cloudinaryUploadSignature(result.parameters, baseEnv.CLOUDINARY_API_SECRET));
});

test("replacement is refused before any Cloudinary check when the new asset is not in the record owner's folder", async () => {
  const firestoreFetch = async (url, options = {}) => {
    const path = new URL(url).pathname;
    if (path.endsWith("/teachers/admin1")) return Response.json({ fields: { role: { stringValue: "admin" }, is_active: { booleanValue: true } } });
    if (path.endsWith("/gallery/photo-1") && !options.method) {
      return Response.json({ fields: {
        public_id: { stringValue: "school/gallery/teacher-1/teacher-1-old-1" },
        uploaded_by: { stringValue: "teacher-1" },
        status: { stringValue: "draft" }, is_published: { booleanValue: false }
      } });
    }
    throw new Error(`Unexpected Firestore request: ${options.method || "GET"} ${path}`);
  };
  let cloudCalls = 0;
  const cloudFetch = async () => { cloudCalls++; return Response.json({}); };
  const response = await handleRequest(request("/media/replace", {
    method: "POST",
    headers: { Authorization: "Bearer admin-token", "Content-Type": "application/json" },
    body: JSON.stringify({
      documentId: "photo-1",
      oldPublicId: "school/gallery/teacher-1/teacher-1-old-1",
      newPublicId: "school/gallery/admin1/admin1-new-1",
      newFormat: "jpg"
    })
  }), baseEnv, { verifyToken: async () => ({ sub: "admin1", role: "admin" }), fetch: firestoreFetch, cloudFetch });
  assert.equal(response.status, 403);
  assert.equal(cloudCalls, 0, "a record must never be repointed to an asset outside the owner's folder");
});

test("replacement is refused before any deletion when the new asset cannot be verified", async () => {
  const oldPublicId = "school/gallery/teacher-1/teacher-1-old-1";
  const newPublicId = "school/gallery/teacher-1/teacher-1-new-1";
  let firestorePatches = 0;
  const firestoreFetch = async (url, options = {}) => {
    const path = new URL(url).pathname;
    if (path.includes("/teachers/")) return Response.json({ fields: { role: { stringValue: "editor" }, is_active: { booleanValue: true } } });
    if (path.includes("/gallery/") && !options.method) return Response.json({ fields: {
      public_id: { stringValue: oldPublicId }, uploaded_by: { stringValue: "teacher-1" },
      status: { stringValue: "draft" }, is_published: { booleanValue: false }
    } });
    if (options.method === "PATCH") { firestorePatches += 1; return Response.json({ ok: true }); }
    throw new Error(`Unexpected Firestore request: ${options.method || "GET"} ${path}`);
  };
  const cloudCalls = [];
  const cloudFetch = async (url, options = {}) => {
    cloudCalls.push({ url: String(url), method: options.method || "GET" });
    return new Response("not found", { status: 400 }); // new asset verification fails
  };
  const response = await handleRequest(request("/media/replace", {
    method: "POST",
    headers: { Authorization: "Bearer emulator-token", "Content-Type": "application/json" },
    body: JSON.stringify({ documentId: "photo-1", oldPublicId, newPublicId, newFormat: "jpg" })
  }), baseEnv, { verifyToken: async () => ({ sub: "teacher-1", role: "editor" }), fetch: firestoreFetch, cloudFetch });
  assert.equal(response.status, 400);
  assert.equal(cloudCalls.some((c) => c.method === "DELETE"), false, "old asset must survive a failed replacement");
  assert.equal(firestorePatches, 0, "record must not be repointed at an unverified asset");
});
