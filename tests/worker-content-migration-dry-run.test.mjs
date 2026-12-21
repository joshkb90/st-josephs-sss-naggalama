import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { handleRequest } from "../cloudflare/worker.mjs";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const SERVICE_KEY = privateKey.export({ type: "pkcs8", format: "pem" });
const projectId = "st-josephs-sss-naggalama";
const ownerUid = "owner-1";
const env = {
  ALLOWED_ORIGINS: "https://school.example",
  FIREBASE_PROJECT_ID: projectId,
  FIREBASE_API_KEY: "test-api-key",
  FIREBASE_SERVICE_ACCOUNT_EMAIL: "migration-dry-run@st-josephs-sss-naggalama.iam.gserviceaccount.com",
  FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY: SERVICE_KEY
};

const stringField = (value) => ({ stringValue: value });
const boolField = (value) => ({ booleanValue: value });
const doc = (path, fields) => ({
  name: `projects/${projectId}/databases/(default)/documents/${path}`,
  fields,
  updateTime: "2026-01-01T00:00:00.000Z"
});
const ownerProfile = {
  uid: stringField(ownerUid),
  role: stringField("owner"),
  is_active: boolField(true)
};
const defaultProfiles = {
  [ownerUid]: ownerProfile,
  "editor-1": { uid: stringField("editor-1"), role: stringField("editor"), is_active: boolField(true) },
  "admin-1": { uid: stringField("admin-1"), role: stringField("admin"), is_active: boolField(true) }
};
const defaultCollections = {
  articles: [
    doc("articles/eligible", { author_name: stringField("PRIVATE ARTICLE TITLE") }),
    doc("articles/skip", { managed_by: stringField("existing-staff") }),
    doc("articles/ambiguous", { managed_by: { integerValue: "7" } })
  ],
  gallery: [
    doc("gallery/eligible", { public_id: stringField(`school/gallery/${ownerUid}/photo-1`) }),
    doc("gallery/already-owner", {
      managed_by: stringField(ownerUid),
      public_id: stringField(`school/gallery/${ownerUid}/photo-2`)
    }),
    doc("gallery/wrong-folder", {
      managed_by: stringField("migration"),
      public_id: stringField("school/gallery/other/photo-3")
    }),
    doc("gallery/bad-public-id", {
      managed_by: stringField("migration"),
      public_id: { nullValue: null }
    })
  ],
  gallery_albums: [
    doc("gallery_albums/eligible", { managed_by: stringField("migration") }),
    doc("gallery_albums/skip", { managed_by: stringField("existing-staff") })
  ]
};

function fixture({
  profiles = defaultProfiles,
  bootstrap = { owner_uid: stringField(ownerUid), completed: boolField(true) },
  authUser = { localId: ownerUid, customAttributes: JSON.stringify({ role: "owner" }), disabled: false },
  collections = defaultCollections
} = {}) {
  const calls = [];
  const firestoreWrites = [];
  const fetcher = async (url, options = {}) => {
    const parsed = new URL(url);
    const path = parsed.pathname;
    const method = options.method || "GET";
    calls.push({ host: parsed.hostname, path, method, url: parsed });
    if (parsed.hostname === "oauth2.googleapis.com" && path === "/token") {
      return Response.json({ access_token: "service-token", expires_in: 3600 });
    }
    if (parsed.hostname === "identitytoolkit.googleapis.com" && path.endsWith("/accounts:lookup")) {
      const body = JSON.parse(options.body);
      return Response.json({ users: (body.localId || []).includes(authUser.localId) ? [authUser] : [] });
    }
    if (parsed.hostname === "firestore.googleapis.com") {
      if (method !== "GET" || path.includes(":commit") || path.includes(":beginTransaction") || path.includes("audit_logs")) {
        firestoreWrites.push({ method, path });
      }
      const documentsPath = `/v1/projects/${projectId}/databases/(default)/documents/`;
      if (path.endsWith("/documents/teachers/owner-1")) {
        return profiles[ownerUid] ? Response.json({ fields: profiles[ownerUid] }) : new Response("missing", { status: 404 });
      }
      if (path.endsWith("/documents/teachers/editor-1")) {
        return profiles["editor-1"] ? Response.json({ fields: profiles["editor-1"] }) : new Response("missing", { status: 404 });
      }
      if (path.endsWith("/documents/teachers/admin-1")) {
        return profiles["admin-1"] ? Response.json({ fields: profiles["admin-1"] }) : new Response("missing", { status: 404 });
      }
      if (path.endsWith("/documents/platform_state/ownership")) {
        return Response.json({ fields: { owner_uid: stringField(ownerUid) } });
      }
      if (path.endsWith("/documents/platform_state/owner_bootstrap")) {
        return bootstrap ? Response.json({ fields: bootstrap }) : new Response("missing", { status: 404 });
      }
      for (const [collection, documents] of Object.entries(collections)) {
        if (path === `${documentsPath}${collection}`) {
          return Response.json({ documents });
        }
      }
      throw new Error(`Unexpected Firestore request: ${method} ${path}`);
    }
    throw new Error(`Unexpected request: ${method} ${url}`);
  };
  return { calls, firestoreWrites, fetcher };
}

function request(options = {}) {
  return new Request("https://api.example/ownership/content-migration/dry-run", {
    method: "GET",
    ...options,
    headers: {
      Origin: "https://school.example",
      Authorization: "Bearer owner-token",
      ...(options.headers || {})
    }
  });
}

const asOwner = { verifyToken: async () => ({ sub: ownerUid, role: "owner" }) };

test("initial Owner receives dry-run counts, reasons, no writes, and no leaked data", async () => {
  const services = fixture();
  const response = await handleRequest(request(), env, { ...asOwner, fetch: services.fetcher });

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.mode, "dry-run");
  assert.equal(body.summary.total, 9);
  assert.deepEqual(body.summary.eligible, {
    total: 3,
    byCollection: { articles: 1, gallery: 1, gallery_albums: 1 },
    reasons: { "missing-management": 2, "legacy-placeholder": 1 }
  });
  assert.deepEqual(body.summary.skipped, {
    total: 3,
    byCollection: { articles: 1, gallery: 1, gallery_albums: 1 },
    reasons: { "existing-management": 2, "already-owner": 1 }
  });
  assert.deepEqual(body.summary.ambiguous, {
    total: 3,
    byCollection: { articles: 1, gallery: 2, gallery_albums: 0 },
    reasons: {
      "malformed-management": 1,
      "cloudinary-folder-does-not-match-owner": 1,
      "malformed-public-id": 1
    }
  });

  assert.deepEqual(services.firestoreWrites, []);
  const firestoreCalls = services.calls.filter((call) => call.host === "firestore.googleapis.com");
  assert.ok(firestoreCalls.length > 0);
  assert.ok(firestoreCalls.every((call) => call.method === "GET"));
  assert.ok(firestoreCalls.every((call) => !call.path.includes("audit_logs")));
  const listPaths = firestoreCalls
    .map((call) => call.path)
    .filter((path) => /\/documents\/(articles|gallery|gallery_albums)$/.test(path));
  assert.deepEqual(listPaths.sort(), [
    `/v1/projects/${projectId}/databases/(default)/documents/articles`,
    `/v1/projects/${projectId}/databases/(default)/documents/gallery`,
    `/v1/projects/${projectId}/databases/(default)/documents/gallery_albums`
  ].sort());

  const text = JSON.stringify(body);
  for (const hidden of [
    env.FIREBASE_SERVICE_ACCOUNT_EMAIL,
    env.FIREBASE_API_KEY,
    "service-token",
    "PRIVATE KEY",
    "PRIVATE ARTICLE TITLE",
    "existing-staff",
    "author_name",
    "managed_by",
    "public_id",
    "documents",
    "fields"
  ]) {
    assert.equal(text.includes(hidden), false, `response must not include ${hidden}`);
  }
});

test("non-Owner staff and unauthenticated callers cannot read migration data", async () => {
  for (const [uid, role] of [["editor-1", "editor"], ["admin-1", "admin"]]) {
    const services = fixture();
    const response = await handleRequest(request(), env, {
      verifyToken: async () => ({ sub: uid, role }),
      fetch: services.fetcher
    });
    assert.equal(response.status, 403);
    assert.deepEqual(services.firestoreWrites, []);
    assert.equal(services.calls.some((call) => /\/(articles|gallery|gallery_albums)$/.test(call.path)), false);
  }

  const services = fixture();
  const noAuth = await handleRequest(request({ headers: { Authorization: "" } }), env, {
    verifyToken: async () => ({ sub: ownerUid, role: "owner" }),
    fetch: services.fetcher
  });
  assert.equal(noAuth.status, 401);
  assert.deepEqual(services.firestoreWrites, []);
  assert.equal(services.calls.some((call) => /\/(articles|gallery|gallery_albums)$/.test(call.path)), false);
});

test("signed-in Owner must match the initial Owner marker and enabled Auth account", async () => {
  const wrongInitialOwner = fixture({
    bootstrap: { owner_uid: stringField("previous-owner"), completed: boolField(true) }
  });
  const wrongMarkerResponse = await handleRequest(request(), env, { ...asOwner, fetch: wrongInitialOwner.fetcher });
  assert.equal(wrongMarkerResponse.status, 403);
  assert.match((await wrongMarkerResponse.json()).error, /initial Owner/i);
  assert.deepEqual(wrongInitialOwner.firestoreWrites, []);
  assert.equal(wrongInitialOwner.calls.some((call) => /\/(articles|gallery|gallery_albums)$/.test(call.path)), false);

  const disabledAuth = fixture({
    authUser: { localId: ownerUid, customAttributes: JSON.stringify({ role: "owner" }), disabled: true }
  });
  const disabledResponse = await handleRequest(request(), env, { ...asOwner, fetch: disabledAuth.fetcher });
  assert.equal(disabledResponse.status, 409);
  assert.deepEqual(disabledAuth.firestoreWrites, []);
  assert.equal(disabledAuth.calls.some((call) => /\/(articles|gallery|gallery_albums)$/.test(call.path)), false);

  const wrongProject = fixture();
  const wrongProjectResponse = await handleRequest(request(), { ...env, FIREBASE_PROJECT_ID: "other-project" }, {
    ...asOwner,
    fetch: wrongProject.fetcher
  });
  assert.equal(wrongProjectResponse.status, 403);
  assert.deepEqual(wrongProject.firestoreWrites, []);
  assert.equal(wrongProject.calls.some((call) => /\/(articles|gallery|gallery_albums)$/.test(call.path)), false);
});
