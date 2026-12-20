import test from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { cloudinaryDeliverySignature, cloudinaryUploadSignature, handleRequest, verifyFirebaseIdToken } from "../cloudflare/worker.mjs";

const { privateKey: TEST_SERVICE_KEY } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const SERVICE_PEM = TEST_SERVICE_KEY.export({ type: "pkcs8", format: "pem" });
const serviceEnv = (email = "security-tests@demo-naggalama.iam.gserviceaccount.com") => ({
  ...env,
  FIREBASE_SERVICE_ACCOUNT_EMAIL: email,
  FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY: SERVICE_PEM
});
const env = {
  ALLOWED_ORIGINS: "https://school.example,http://localhost:8000",
  FIREBASE_PROJECT_ID: "demo-naggalama",
  FIREBASE_API_KEY: "public-test-key",
  CLOUDINARY_CLOUD_NAME: "school-demo",
  CLOUDINARY_API_KEY: "public-cloudinary-key",
  CLOUDINARY_API_SECRET: "local-test-secret"
};

function request(path, options = {}) {
  return new Request(`https://api.example${path}`, {
    ...options,
    headers: { Origin: "https://school.example", ...(options.headers || {}) }
  });
}

test("Cloudinary signed-upload signature follows the sorted SHA-1 protocol", async () => {
  const parameters = {
    allowed_formats: "jpg,png,webp", eager: "w_1600,c_limit,q_auto", folder: "school/gallery/teacher-1",
    overwrite: "false", public_id: "teacher-1/photo-1", timestamp: 1700000000, type: "authenticated"
  };
  const serialized = "allowed_formats=jpg,png,webp&eager=w_1600,c_limit,q_auto&folder=school/gallery/teacher-1&overwrite=false&public_id=teacher-1/photo-1&timestamp=1700000000&type=authenticated";
  const expected = createHash("sha1").update(serialized + env.CLOUDINARY_API_SECRET).digest("hex");
  assert.equal(await cloudinaryUploadSignature(parameters, env.CLOUDINARY_API_SECRET), expected);
});

test("authenticated Cloudinary delivery signs the final path", async () => {
  const path = "w_1600,c_limit,q_auto/school/gallery/photo-1.jpg";
  const expected = createHash("sha1").update(path + env.CLOUDINARY_API_SECRET).digest("base64url").slice(0, 8);
  assert.equal(await cloudinaryDeliverySignature(path, env.CLOUDINARY_API_SECRET), expected);
});

test("Worker rejects an unapproved browser origin", async () => {
  const response = await handleRequest(new Request("https://api.example/health", { headers: { Origin: "https://attacker.example" } }), env);
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "This website origin is not allowed.");
});

test("health route is public and returns no configuration", async () => {
  const response = await handleRequest(request("/health"), env);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
});

test("protected routes reject missing credentials", async () => {
  const response = await handleRequest(request("/media/sign-upload", { method: "POST", body: JSON.stringify({ assetType: "gallery" }) }), env);
  assert.equal(response.status, 401);
});

test("an editor receives a signed authenticated image upload", async () => {
  const fetch = async (url, options) => {
    assert.match(String(url), /teachers\/teacher-1/);
    assert.equal(options.headers.Authorization, "Bearer emulator-token");
    return Response.json({ fields: { role: { stringValue: "editor" }, is_active: { booleanValue: true } } });
  };
  const response = await handleRequest(request("/media/sign-upload", {
    method: "POST", headers: { Authorization: "Bearer emulator-token", "Content-Type": "application/json" },
    body: JSON.stringify({ assetType: "gallery" })
  }), env, { verifyToken: async () => ({ sub: "teacher-1", role: "editor" }), fetch });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.parameters.type, "authenticated");
  assert.equal(result.parameters.allowed_formats, "jpg,png,webp");
  assert.equal(result.parameters.folder, "school/gallery/teacher-1");
  assert.equal(result.parameters.eager, "w_1600,c_limit,q_auto");
  assert.equal(result.parameters.overwrite, "false");
  assert.equal("max_file_size" in result.parameters, false,
    "sign-upload must not send a parameter Cloudinary does not accept");
  assert.deepEqual(Object.keys(result.parameters).sort(), [
    "allowed_formats", "eager", "folder", "overwrite", "public_id", "timestamp", "type"
  ]);
  assert.equal(result.apiKey, env.CLOUDINARY_API_KEY);
  assert.equal(result.signature, await cloudinaryUploadSignature(result.parameters, env.CLOUDINARY_API_SECRET));
  assert.equal(JSON.stringify(result).includes(env.CLOUDINARY_API_SECRET), false);
  assert.equal(JSON.stringify(result).includes("max_file_size"), false);
});

test("an editor can upload article media but a viewer cannot request a signature", async () => {
  const editorFetch = async (url) => {
    assert.match(String(url), /teachers\/editor-1/);
    return Response.json({ fields: { role: { stringValue: "editor" }, is_active: { booleanValue: true } } });
  };
  const editorResponse = await handleRequest(request("/media/sign-upload", {
    method: "POST", headers: { Authorization: "Bearer editor-token", "Content-Type": "application/json" },
    body: JSON.stringify({ assetType: "article" })
  }), env, { verifyToken: async () => ({ sub: "editor-1", role: "editor" }), fetch: editorFetch });
  assert.equal(editorResponse.status, 200);
  const signed = await editorResponse.json();
  assert.equal(signed.parameters.folder, "school/article/editor-1");

  const viewerResponse = await handleRequest(request("/media/sign-upload", {
    method: "POST", headers: { Authorization: "Bearer viewer-token", "Content-Type": "application/json" },
    body: JSON.stringify({ assetType: "article" })
  }), env, {
    verifyToken: async () => ({ sub: "viewer-1", role: "viewer" }),
    fetch: async () => Response.json({ fields: { role: { stringValue: "viewer" }, is_active: { booleanValue: true } } })
  });
  assert.equal(viewerResponse.status, 401);
});

test("an editor cannot invite staff or grant roles", async () => {
  const fetch = async () => Response.json({ fields: { role: { stringValue: "editor" }, is_active: { booleanValue: true } } });
  const response = await handleRequest(request("/staff/invite", {
    method: "POST", headers: { Authorization: "Bearer emulator-token", "Content-Type": "application/json" },
    body: JSON.stringify({ email: "new@school.example", displayName: "New Teacher", role: "admin" })
  }), env, { verifyToken: async () => ({ sub: "teacher-1", role: "editor" }), fetch });
  assert.equal(response.status, 403);
  assert.match((await response.json()).error, /not authorized/i);
});

test("an administrator cannot invite another administrator", async () => {
  let tokenRequested = false;
  const response = await handleRequest(request("/staff/invite", {
    method: "POST", headers: { Authorization: "Bearer admin-token", "Content-Type": "application/json" },
    body: JSON.stringify({ email: "new@school.example", displayName: "New Admin", role: "admin" })
  }), env, {
    verifyToken: async () => ({ sub: "admin-1", role: "admin" }),
    fetch: async (url) => {
      if (String(url).includes("/teachers/admin-1")) return Response.json({ fields: { role: { stringValue: "admin" }, is_active: { booleanValue: true } } });
      tokenRequested = String(url).includes("oauth2.googleapis.com/token");
      throw new Error("No service request should be made.");
    }
  });
  assert.equal(response.status, 400);
  assert.equal(tokenRequested, false);
});

test("Firebase verifier rejects malformed tokens before network access", async () => {
  await assert.rejects(() => verifyFirebaseIdToken("not.a.valid.token", env), /Invalid Firebase ID token/);
});

function der(tag, content) {
  const bytes = Buffer.from(content);
  let length;
  if (bytes.length < 128) length = Buffer.from([bytes.length]);
  else {
    const parts = [];
    let n = bytes.length;
    while (n) { parts.unshift(n & 255); n >>>= 8; }
    length = Buffer.from([0x80 | parts.length, ...parts]);
  }
  return Buffer.concat([Buffer.from([tag]), length, bytes]);
}

function sequence(...parts) { return der(0x30, Buffer.concat(parts)); }

function signedTestToken(privateKey, claims, kid = "test-key") {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT", kid })).toString("base64url");
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const body = `${header}.${payload}`;
  return `${body}.${sign("RSA-SHA256", Buffer.from(body), privateKey).toString("base64url")}`;
}

test("Firebase verifier checks the signed certificate, project, and token time claims", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const signatureAlgorithm = sequence(Buffer.from("06092a864886f70d01010b0500", "hex"));
  const version = Buffer.from("a003020102", "hex");
  const serial = Buffer.from("020101", "hex");
  const name = sequence();
  const validity = sequence(Buffer.from("170d3236303130313030303030305a", "hex"), Buffer.from("170d3439303130313030303030305a", "hex"));
  const tbs = sequence(version, serial, signatureAlgorithm, name, validity, name, publicKey.export({ type: "spki", format: "der" }));
  const certificate = sequence(tbs, signatureAlgorithm, der(0x03, Buffer.from([0, 1])));
  const pem = `-----BEGIN CERTIFICATE-----\n${certificate.toString("base64")}\n-----END CERTIFICATE-----`;
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    sub: "teacher-1", aud: env.FIREBASE_PROJECT_ID,
    iss: `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`,
    iat: now, exp: now + 3600, auth_time: now, role: "editor"
  };
  const fetcher = async () => Response.json({ "test-key": pem }, { headers: { "Cache-Control": "public, max-age=300" } });
  const token = signedTestToken(privateKey, claims);
  assert.equal((await verifyFirebaseIdToken(token, env, fetcher)).role, "editor");
  const [header, , signaturePart] = token.split(".");
  const changedPayload = Buffer.from(JSON.stringify({ ...claims, role: "admin" })).toString("base64url");
  await assert.rejects(() => verifyFirebaseIdToken(`${header}.${changedPayload}.${signaturePart}`, env, fetcher), /signature/i);
});

test("claimed administrator access is denied when the Firestore staff role disagrees", async () => {
  const fetch = async () => Response.json({ fields: { role: { stringValue: "editor" }, is_active: { booleanValue: true } } });
  const response = await handleRequest(request("/staff/invite", {
    method: "POST", headers: { Authorization: "Bearer emulator-token", "Content-Type": "application/json" },
    body: JSON.stringify({ email: "new@school.example", displayName: "New Staff", role: "editor" })
  }), env, { verifyToken: async () => ({ sub: "teacher-1", role: "admin" }), fetch });
  assert.equal(response.status, 401);
});

test("public enquiry endpoint validates input and stores it as pending with the service account", async () => {
  let saved;
  let writeAuth = null;
  const fetch = async (url, options) => {
    if (String(url).includes("oauth2.googleapis.com/token")) {
      return Response.json({ access_token: "enquiry-service-token", expires_in: 3600 });
    }
    writeAuth = options.headers.Authorization;
    saved = JSON.parse(options.body);
    return Response.json({ name: "projects/demo/databases/(default)/documents/enquiries/id" }, { status: 200 });
  };
  const response = await handleRequest(request("/enquiries", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "A Parent", email: "parent@example.org", phone: "", topic: "Admissions", message: "Please share admission details." })
  }), serviceEnv(), { fetch });
  assert.equal(response.status, 201);
  assert.equal(saved.fields.status.stringValue, "pending");
  assert.equal(saved.fields.name.stringValue, "A Parent");
  assert.equal(writeAuth, "Bearer enquiry-service-token");
});

test("malformed backend JSON returns a client error", async () => {
  const response = await handleRequest(request("/media/sign-upload", {
    method: "POST", headers: { Authorization: "Bearer emulator-token", "Content-Type": "application/json" }, body: "{"
  }), env, { verifyToken: async () => ({ sub: "teacher-1", role: "editor" }), fetch: async () => Response.json({ fields: { role: { stringValue: "editor" }, is_active: { booleanValue: true } } }) });
  assert.equal(response.status, 400);
});

test("teacher image replacement updates only a verified image in the teacher folder", async () => {
  const oldPublicId = "school/gallery/teacher-1/photo-old";
  const newPublicId = "school/gallery/teacher-1/photo-new";
  const currentDocument = {
    name: "projects/demo/databases/(default)/documents/gallery/photo-1",
    fields: {
      public_id: { stringValue: oldPublicId }, uploaded_by: { stringValue: "teacher-1" },
      asset_id: { stringValue: "asset-old" }, format: { stringValue: "jpg" },
      status: { stringValue: "draft" }, is_published: { booleanValue: false }
    },
    updateTime: "photo-v1"
  };
  const firestoreFetch = async (url, options = {}) => {
    if (String(url).includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "replacement-service-token", expires_in: 3600 });
    const parsed = new URL(url);
    const path = parsed.pathname;
    if (path.endsWith("/teachers/teacher-1")) return Response.json({ fields: { role: { stringValue: "editor" }, is_active: { booleanValue: true } } });
    if (path.endsWith("/documents:beginTransaction")) return Response.json({ transaction: "replacement-tx" });
    if (path.endsWith("/gallery/photo-1")) return Response.json(currentDocument);
    if (path.endsWith("/gallery_asset_registry/asset-new") || path.endsWith("/gallery_asset_registry/asset-old")) {
      if (path.endsWith("/gallery_asset_registry/asset-old") && options.method === "PATCH") return Response.json({ ok: true });
      return new Response("missing", { status: 404 });
    }
    if (path.endsWith("/documents:runQuery")) {
      const body = JSON.parse(options.body);
      const field = body.structuredQuery.where.fieldFilter.field.fieldPath;
      const value = body.structuredQuery.where.fieldFilter.value.stringValue;
      return Response.json(field === "public_id" && value === oldPublicId ? [{ document: currentDocument }] : []);
    }
    if (path.endsWith("/documents:commit")) return Response.json({
      writeResults: [{ updateTime: "photo-v2" }, { updateTime: "old-registry-v1" }, { updateTime: "new-registry-v1" }]
    });
    if (path.includes("/audit_logs")) return Response.json({});
    throw new Error(`Unexpected Firestore request: ${options.method || "GET"} ${path}`);
  };
  const cloudCalls = [];
  const cloudFetch = async (url, options = {}) => {
    cloudCalls.push({ url: String(url), method: options.method || "GET" });
    if (!options.method) {
      const isNew = decodeURIComponent(new URL(url).pathname).includes("photo-new");
      return Response.json({
        public_id: isNew ? newPublicId : oldPublicId, type: "authenticated", resource_type: "image",
        format: "jpg", asset_id: isNew ? "asset-new" : "asset-old",
        bytes: 4, created_at: new Date().toISOString()
      });
    }
    return Response.json({ deleted: { [oldPublicId]: "deleted" } });
  };
  const response = await handleRequest(request("/media/replace", {
    method: "POST", headers: { Authorization: "Bearer emulator-token", "Content-Type": "application/json" },
    body: JSON.stringify({ documentId: "photo-1", oldPublicId, newPublicId, newAssetId: "asset-new", newFormat: "jpg" })
  }), serviceEnv("replacement@demo-naggalama.iam.gserviceaccount.com"), { verifyToken: async () => ({ sub: "teacher-1", role: "editor" }), fetch: firestoreFetch, cloudFetch });
  const result = await response.json();
  assert.equal(response.status, 200, JSON.stringify(result));
  assert.equal(result.oldAssetRemoved, true);
  assert.equal(cloudCalls.length, 3);
  assert.equal(cloudCalls[2].method, "DELETE");
});
