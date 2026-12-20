// SEC-05 hardening tests for the Cloudflare Worker staff-management and
// cleanup routes. All Google/Firestore/Cloudinary calls are mocked.
import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { handleRequest } from "../cloudflare/worker.mjs";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const SERVICE_KEY = privateKey.export({ type: "pkcs8", format: "pem" });

const baseEnv = {
  ALLOWED_ORIGINS: "https://school.example",
  FIREBASE_PROJECT_ID: "demo-naggalama",
  FIREBASE_API_KEY: "public-test-key",
  CLOUDINARY_CLOUD_NAME: "school-demo",
  CLOUDINARY_API_KEY: "public-cloudinary-key",
  CLOUDINARY_API_SECRET: "local-test-secret"
};

function envFor(name) {
  return {
    ...baseEnv,
    FIREBASE_SERVICE_ACCOUNT_EMAIL: `${name}@demo-naggalama.iam.gserviceaccount.com`,
    FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY: SERVICE_KEY
  };
}

function request(path, body) {
  return new Request(`https://api.example${path}`, {
    method: "POST",
    headers: { Origin: "https://school.example", Authorization: "Bearer admin-token", "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
}

const asAdmin = { verifyToken: async () => ({ sub: "admin1", role: "admin" }) };
const asOwner = { verifyToken: async () => ({ sub: "admin1", role: "owner", auth_time: Math.floor(Date.now() / 1000) }) };
const profile = (role, active = true) => Response.json({ fields: {
  role: { stringValue: role }, is_active: { booleanValue: active }
} });
const ownerMarker = () => Response.json({ fields: { owner_uid: { stringValue: "admin1" } } });

test("staff update rejects a non-boolean active flag before any write", async () => {
  let writes = 0;
  const fetch = async (url, options = {}) => {
    const path = new URL(url).pathname;
    if (path.endsWith("/teachers/admin1")) return profile("admin");
    if (path.endsWith("/platform_state/ownership")) return ownerMarker();
    writes++;
    throw new Error(`Unexpected request ${options.method || "GET"} ${path}`);
  };
  const response = await handleRequest(request("/staff/update", { uid: "teacher-2", isActive: "false" }), envFor("typecheck"), { ...asAdmin, fetch });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /true or false/i);
  assert.equal(writes, 0);
});

test("staff update refuses to deactivate the last active administrator", async () => {
  const fetch = async (url, options = {}) => {
    const path = new URL(url).pathname;
    if (path === "/token") return Response.json({ access_token: "sa-token", expires_in: 3600 });
    if (path.endsWith("/teachers/admin2")) return Response.json({
      ...{ fields: { role: { stringValue: "admin" }, is_active: { booleanValue: true }, uid: { stringValue: "admin2" } } },
      updateTime: "admin2-v1"
    });
    if (path.endsWith("/teachers/admin1")) return profile("owner");
    if (path.endsWith("/platform_state/ownership")) return ownerMarker();
    if (path.endsWith("/accounts:lookup")) return Response.json({
      users: [{ localId: "admin2", customAttributes: JSON.stringify({ role: "admin" }), disabled: false }]
    });
    if (path.endsWith("/documents:beginTransaction")) return Response.json({ transaction: "last-admin-tx" });
    if (path.endsWith("/platform_state/ownership_transfer")) return new Response("missing", { status: 404 });
    if (path.endsWith("/documents:runQuery")) return Response.json([{
        name: "projects/demo/databases/(default)/documents/teachers/admin2",
        fields: { uid: { stringValue: "admin2" }, role: { stringValue: "admin" }, is_active: { booleanValue: true } }
      }]);
    throw new Error(`Unexpected request ${options.method || "GET"} ${path}`);
  };
  const response = await handleRequest(request("/staff/update", { uid: "admin2", isActive: false }), envFor("lastadmin"), { ...asOwner, fetch });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /at least one active administrator/i);
});

test("concurrent Admin deactivations cannot commit the final-admin removal", async () => {
  let commits = 0;
  let queries = 0;
  let transactions = 0;
  let activeAdmins = 2;
  let authUpdates = 0;
  let releaseQueries;
  const bothQueries = new Promise((resolve) => { releaseQueries = resolve; });
  const activeAdminDocuments = ["admin-a", "admin-b"].map((uid) => ({
    name: `projects/demo/databases/(default)/documents/teachers/${uid}`,
    fields: {
      uid: { stringValue: uid }, role: { stringValue: "admin" },
      is_active: { booleanValue: true }
    }
  }));
  const fetch = async (url, options = {}) => {
    const text = String(url);
    const path = new URL(url).pathname;
    if (text.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "sa-token-concurrent", expires_in: 3600 });
    if (path.endsWith("/teachers/admin1")) return profile("owner");
    if (path.endsWith("/platform_state/ownership")) return ownerMarker();
    if (path.endsWith("/teachers/admin-a") || path.endsWith("/teachers/admin-b")) return Response.json({
      fields: { role: { stringValue: "admin" }, is_active: { booleanValue: true }, uid: { stringValue: path.endsWith("admin-a") ? "admin-a" : "admin-b" } },
      updateTime: path.endsWith("admin-a") ? "admin-a-v1" : "admin-b-v1"
    });
    if (path.endsWith("/accounts:lookup")) {
      const uid = JSON.parse(options.body).localId[0];
      return Response.json({ users: [{ localId: uid, customAttributes: JSON.stringify({ role: "admin" }), disabled: false }] });
    }
    if (path.endsWith("/documents:beginTransaction")) return Response.json({ transaction: `tx-${++transactions}` });
    if (path.endsWith("/platform_state/ownership_transfer")) return new Response("missing", { status: 404 });
    if (path.endsWith("/documents:runQuery")) {
      queries++;
      if (queries === 2) releaseQueries();
      await bothQueries;
      return Response.json(activeAdminDocuments.map((document) => ({ document })));
    }
    if (path.endsWith("/documents:commit")) {
      commits++;
      if (commits === 1) {
        activeAdmins--;
        return Response.json({ writeResults: [{ updateTime: "after-first-commit" }] });
      }
      return Response.json({ error: { status: "ABORTED" } }, { status: 409 });
    }
    if (path.includes("/accounts:update")) {
      authUpdates++;
      return Response.json({ localId: "admin-a" });
    }
    if (path.includes("/audit_logs")) return Response.json({});
    throw new Error(`Unexpected request ${options.method || "GET"} ${path}`);
  };
  const run = (uid, name) => handleRequest(request("/staff/update", { uid, isActive: false }), envFor(name), { ...asOwner, fetch });
  const results = await Promise.all([run("admin-a", "concurrent-admin-a"), run("admin-b", "concurrent-admin-b")]);
  assert.deepEqual(results.map((result) => result.status).sort(), [200, 409],
    JSON.stringify(await Promise.all(results.map((result) => result.clone().json()))));
  assert.equal(activeAdmins, 1);
  assert.equal(commits, 2);
  assert.equal(authUpdates, 1, "the aborted request must not disable its Firebase account");
});

test("administrators cannot promote editors, while the Owner can appoint an Administrator", async () => {
  let serviceTokenRequested = false;
  const adminFetch = async (url) => {
    const path = new URL(url).pathname;
    if (path.endsWith("/teachers/admin1")) return profile("admin");
    if (path.endsWith("/teachers/editor-1")) return profile("editor");
    serviceTokenRequested = path === "/token";
    return new Response("unexpected", { status: 404 });
  };
  const denied = await handleRequest(
    request("/staff/update", { uid: "editor-1", role: "admin" }),
    envFor("admin-no-promote"), { ...asAdmin, fetch: adminFetch }
  );
  assert.equal(denied.status, 403);
  assert.equal(serviceTokenRequested, false);

  const calls = [];
  const ownerFetch = async (url, options = {}) => {
    const path = new URL(url).pathname;
    calls.push({ path, options });
    if (path === "/token") return Response.json({ access_token: "sa-token", expires_in: 3600 });
    if (path.endsWith("/teachers/admin1")) return profile("owner");
    if (path.endsWith("/platform_state/ownership")) return ownerMarker();
    if (path.endsWith("/accounts") && options.method === "POST") return Response.json({ localId: "new-admin" });
    if (path.includes("/accounts:update")) return Response.json({ localId: "new-admin" });
    if (path.endsWith("/teachers/new-admin") && options.method === "PATCH") return Response.json({});
    if (path.includes("/accounts:sendOobCode")) return Response.json({ email: "new@school.example" });
    if (path.includes("/audit_logs")) return Response.json({});
    throw new Error(`Unexpected request ${options.method || "GET"} ${path}`);
  };
  const appointed = await handleRequest(
    request("/staff/invite", { email: "new@school.example", displayName: "New Admin", role: "admin" }),
    envFor("owner-appoint"), { ...asOwner, fetch: ownerFetch }
  );
  assert.equal(appointed.status, 201);
  assert.equal((await appointed.json()).role, "admin");
  const authUpdate = calls.find(({ path }) => path.includes("/accounts:update"));
  assert.equal(JSON.parse(JSON.parse(authUpdate.options.body).customAttributes).role, "admin");
});

test("initial Owner bootstrap has no public Worker route", async () => {
  const response = await handleRequest(request("/bootstrap/owner", {}), envFor("no-bootstrap-route"), {
    verifyToken: async () => { throw new Error("Sign in is required."); },
    fetch: async () => { throw new Error("Unauthenticated bootstrap must not make service calls."); }
  });
  assert.equal(response.status, 401);
});

test("staff update reports a completed change when its audit write is unavailable", async () => {
  const fetch = async (url, options = {}) => {
    const text = String(url);
    const path = new URL(url).pathname;
    if (text.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "sa-token", expires_in: 3600 });
    if (path.endsWith("/teachers/admin1")) return profile("admin");
    if (path.endsWith("/teachers/teacher-2")) return Response.json({
      fields: { uid: { stringValue: "teacher-2" }, role: { stringValue: "editor" }, is_active: { booleanValue: true } },
      updateTime: "teacher-v1"
    });
    if (path.endsWith("/accounts:lookup")) return Response.json({
      users: [{ localId: "teacher-2", customAttributes: JSON.stringify({ role: "editor" }), disabled: false }]
    });
    if (path.endsWith("/documents:beginTransaction")) return Response.json({ transaction: "audit-tx" });
    if (path.endsWith("/platform_state/ownership_transfer")) return new Response("missing", { status: 404 });
    if (path.endsWith("/documents:runQuery")) return Response.json([]);
    if (path.endsWith("/documents:commit")) return Response.json({ writeResults: [{ updateTime: "teacher-v2" }] });
    if (path.includes("/accounts:update")) return Response.json({ localId: "teacher-2" });
    if (path.includes("/audit_logs")) return new Response("denied", { status: 403 });
    throw new Error(`Unexpected request ${options.method || "GET"} ${path}`);
  };
  const response = await handleRequest(request("/staff/update", { uid: "teacher-2", isActive: false }), envFor("audit-failure"), { ...asAdmin, fetch });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.ok, true);
  assert.equal(result.auditLogged, false);
  assert.equal(result.is_active, false);
});

test("staff update rolls back authentication changes when the profile update fails", async () => {
  const authUpdates = [];
  let profileRole = "editor";
  let profileVersion = "teacher-v1";
  let commits = 0;
  let transactions = 0;
  const fetch = async (url, options = {}) => {
    const text = String(url);
    const path = new URL(url).pathname;
    if (text.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "sa-token", expires_in: 3600 });
    if (path.endsWith("/teachers/admin1")) return profile("owner");
    if (path.endsWith("/platform_state/ownership")) return ownerMarker();
    if (path.endsWith("/platform_state/ownership_transfer")) return new Response("missing", { status: 404 });
    if (path.endsWith("/teachers/teacher-2")) return Response.json({
      fields: { uid: { stringValue: "teacher-2" }, role: { stringValue: profileRole }, is_active: { booleanValue: true } },
      updateTime: profileVersion
    });
    if (path.endsWith("/accounts:lookup")) return Response.json({
      users: [{ localId: "teacher-2", customAttributes: JSON.stringify({ role: "editor" }), disabled: false }]
    });
    if (path.endsWith("/documents:beginTransaction")) return Response.json({ transaction: `rollback-tx-${++transactions}` });
    if (path.endsWith("/documents:runQuery")) return Response.json([]);
    if (path.endsWith("/documents:commit")) {
      commits++;
      const body = JSON.parse(options.body);
      const fields = body.writes[0].update.fields;
      profileRole = fields.role?.stringValue || profileRole;
      profileVersion = commits === 1 ? "teacher-v2" : "teacher-v3";
      return Response.json({ writeResults: [{ updateTime: profileVersion }] });
    }
    if (path.includes("/accounts:update")) {
      authUpdates.push(JSON.parse(options.body));
      if (authUpdates.length === 1) return new Response("Auth unavailable", { status: 500 });
      return Response.json({ localId: "teacher-2" });
    }
    throw new Error(`Unexpected request ${options.method || "GET"} ${path}`);
  };
  const response = await handleRequest(request("/staff/update", { uid: "teacher-2", role: "admin" }), envFor("rollback"), { ...asOwner, fetch });
  assert.equal(response.status, 502);
  assert.equal(authUpdates.length, 2, "the original Auth update and one rollback must run");
  const rollback = authUpdates[1];
  assert.equal(rollback.localId, "teacher-2");
  assert.deepEqual(JSON.parse(rollback.customAttributes), { role: "editor" });
  assert.equal(rollback.disabled, false);
});

test("staff invitation is cancelled (account and profile deleted) when the invitation email fails", async () => {
  let profileDeleted = false;
  let accountDeleted = false;
  const fetch = async (url, options = {}) => {
    const text = String(url);
    const path = new URL(url).pathname;
    if (text.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "sa-token", expires_in: 3600 });
    if (path.endsWith("/teachers/admin1")) return profile("admin");
    if (path.endsWith("/accounts") && options.method === "POST") return Response.json({ localId: "new1" });
    if (path.includes("/accounts:update")) return Response.json({ localId: "new1" });
    if (path.endsWith("/teachers/new1") && options.method === "PATCH") return Response.json({});
    if (path.endsWith("/teachers/new1") && options.method === "DELETE") { profileDeleted = true; return Response.json({}); }
    if (path.includes("/accounts:sendOobCode")) return Response.json({ error: { message: "email disabled" } }, { status: 400 });
    if (path.includes("/accounts:delete")) { accountDeleted = true; return Response.json({}); }
    if (path.includes("/audit_logs")) return Response.json({});
    throw new Error(`Unexpected request ${options.method || "GET"} ${path}`);
  };
  const response = await handleRequest(request("/staff/invite", { email: "new@school.example", displayName: "New Staff", role: "editor" }), envFor("invite-fail"), { ...asAdmin, fetch });
  assert.equal(response.status, 502);
  assert.equal(profileDeleted, true, "the Firestore profile must be removed on rollback");
  assert.equal(accountDeleted, true, "the Firebase Authentication account must be removed on rollback");
});

test("admin cleanup route retries Cloudinary deletion for deletion_failed records", async () => {
  let recordDeleted = false;
  const fetch = async (url, options = {}) => {
    const text = String(url);
    const path = new URL(url).pathname;
    if (text.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "sa-token", expires_in: 3600 });
    if (path.endsWith("/teachers/admin1")) return profile("admin");
    if (path.endsWith("/documents:runQuery")) {
      const body = JSON.parse(options.body);
      const collection = body.structuredQuery.from[0].collectionId;
      const field = body.structuredQuery.where.fieldFilter.field.fieldPath;
      if (collection === "gallery_asset_registry" && field === "status") return Response.json([]);
      if (collection === "gallery_asset_registry") return Response.json([{
        document: {
          name: "projects/demo/databases/(default)/documents/gallery_asset_registry/asset-fail",
          fields: {
            asset_id: { stringValue: "asset-fail" },
            public_id: { stringValue: "school/gallery/teacher-1/teacher-1-old-1" },
            owner_uid: { stringValue: "teacher-1" },
            status: { stringValue: "deleting" }
          },
          updateTime: "registry-v1"
        }
      }]);
      assert.equal(collection, "gallery");
      assert.equal(field, "public_id");
      return Response.json([{
        document: {
          name: "projects/demo/databases/(default)/documents/gallery/photo-fail",
          fields: {
            public_id: { stringValue: "school/gallery/teacher-1/teacher-1-old-1" },
            uploaded_by: { stringValue: "teacher-1" },
            status: { stringValue: "deletion_failed" },
            asset_id: { stringValue: "asset-fail" }
          },
          updateTime: "gallery-v1"
        }
      }]);
    }
    if (path.endsWith("/documents:beginTransaction")) return Response.json({ transaction: "cleanup-tx" });
    if (path.endsWith("/gallery") && !options.method) {
      return Response.json({ documents: [{
        name: "projects/demo/databases/(default)/documents/gallery/photo-fail",
        fields: {
          public_id: { stringValue: "school/gallery/teacher-1/teacher-1-old-1" },
          uploaded_by: { stringValue: "teacher-1" },
          status: { stringValue: "deletion_failed" },
          asset_id: { stringValue: "asset-fail" }
        }
      }] });
    }
    if (path.endsWith("/gallery/photo-fail")) return Response.json({
      fields: {
        public_id: { stringValue: "school/gallery/teacher-1/teacher-1-old-1" },
        uploaded_by: { stringValue: "teacher-1" },
        status: { stringValue: "deletion_failed" },
        asset_id: { stringValue: "asset-fail" }
      },
      updateTime: "gallery-v1"
    });
    if (path.endsWith("/gallery_asset_registry/asset-fail")) return Response.json({
      fields: {
        asset_id: { stringValue: "asset-fail" },
        public_id: { stringValue: "school/gallery/teacher-1/teacher-1-old-1" },
        owner_uid: { stringValue: "teacher-1" },
        status: { stringValue: "deleting" }
      },
      updateTime: "registry-v1"
    });
    if (path.endsWith("/documents:commit")) {
      const body = JSON.parse(options.body);
      recordDeleted = body.writes.some((write) => write.delete?.endsWith("/gallery/photo-fail"));
      return Response.json({});
    }
    if (path.includes("/audit_logs")) return Response.json({});
    throw new Error(`Unexpected request ${options.method || "GET"} ${path}`);
  };
  const cloudFetch = async (url, options = {}) => {
    assert.match(String(url), /resources\/image\/authenticated/);
    assert.equal(options.method, "DELETE");
    return Response.json({ deleted: { "school/gallery/teacher-1/teacher-1-old-1": "deleted" } });
  };
  const response = await handleRequest(request("/media/cleanup", {}), envFor("cleanup"), { ...asAdmin, fetch, cloudFetch });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.processed, 1);
  assert.equal(result.remaining, 0);
  assert.equal(recordDeleted, true);
});

test("admin cleanup retries retired orphan assets without deleting a referenced gallery record", async () => {
  let cleanupComplete = false;
  const assetPublicId = "school/gallery/teacher-1/teacher-1-orphan-1";
  const assetRegistry = {
    name: "projects/demo/databases/(default)/documents/gallery_asset_registry/asset-orphan",
    fields: {
      asset_id: { stringValue: "asset-orphan" },
      public_id: { stringValue: assetPublicId },
      owner_uid: { stringValue: "teacher-1" },
      gallery_id: { stringValue: "photo-replaced" },
      status: { stringValue: "retired" },
      cleanup_complete: { booleanValue: false }
    },
    updateTime: "registry-orphan-v1"
  };
  const fetch = async (url, options = {}) => {
    const parsed = new URL(url);
    const path = parsed.pathname;
    if (String(url).includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "sa-orphan-cleanup", expires_in: 3600 });
    if (path.endsWith("/teachers/admin1")) return profile("admin");
    if (path.endsWith("/gallery") && !options.method) return Response.json({ documents: [] });
    if (path.endsWith("/documents:runQuery")) {
      const body = JSON.parse(options.body);
      const collection = body.structuredQuery.from[0].collectionId;
      if (collection === "gallery_asset_registry") {
        return Response.json(body.transaction ? [] : [{ document: assetRegistry }]);
      }
      assert.equal(collection, "gallery");
      return Response.json([]);
    }
    if (path.endsWith("/documents:beginTransaction")) return Response.json({ transaction: "orphan-cleanup-tx" });
    if (path.endsWith("/gallery_asset_registry/asset-orphan")) return Response.json(assetRegistry);
    if (path.endsWith("/documents:commit")) {
      const body = JSON.parse(options.body);
      cleanupComplete = body.writes[0].update.fields.cleanup_complete.booleanValue;
      assert.ok(body.writes.every((write) => write.update?.name.endsWith("/gallery_asset_registry/asset-orphan")));
      return Response.json({});
    }
    if (path.includes("/audit_logs")) return Response.json({});
    throw new Error(`Unexpected request ${options.method || "GET"} ${path}`);
  };
  const cloudFetch = async (url, options = {}) => {
    assert.equal(options.method, "DELETE");
    assert.ok(String(url).includes(encodeURIComponent(assetPublicId)) || String(url).includes(assetPublicId));
    return Response.json({ deleted: { [assetPublicId]: "deleted" } });
  };
  const response = await handleRequest(request("/media/cleanup", {}), envFor("orphan-cleanup"), {
    ...asAdmin, fetch, cloudFetch
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.processed, 1);
  assert.equal(result.remaining, 0);
  assert.equal(cleanupComplete, true);
});
