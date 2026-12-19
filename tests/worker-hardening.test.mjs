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
const profile = (role, active = true) => Response.json({ fields: {
  role: { stringValue: role }, is_active: { booleanValue: active }
} });

test("staff update rejects a non-boolean active flag before any write", async () => {
  let writes = 0;
  const fetch = async (url, options = {}) => {
    const path = new URL(url).pathname;
    if (path.endsWith("/teachers/admin1")) return profile("admin");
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
    if (path.endsWith("/teachers/admin1")) return profile("admin");
    if (path.endsWith("/teachers/admin2") && !options.method) return profile("admin");
    if (path.endsWith("/teachers") && !options.method) {
      return Response.json({ documents: [{
        name: "projects/demo/databases/(default)/documents/teachers/admin2",
        fields: { uid: { stringValue: "admin2" }, role: { stringValue: "admin" }, is_active: { booleanValue: true } }
      }] });
    }
    throw new Error(`Unexpected request ${options.method || "GET"} ${path}`);
  };
  const response = await handleRequest(request("/staff/update", { uid: "admin2", isActive: false }), envFor("lastadmin"), { ...asAdmin, fetch });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /at least one active administrator/i);
});

test("staff update rolls back authentication changes when the profile update fails", async () => {
  const authUpdates = [];
  const fetch = async (url, options = {}) => {
    const text = String(url);
    const path = new URL(url).pathname;
    if (text.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "sa-token", expires_in: 3600 });
    if (path.endsWith("/teachers/admin1")) return profile("admin");
    if (path.endsWith("/teachers/teacher-2") && !options.method) return profile("teacher");
    if (path.endsWith("/teachers/teacher-2") && options.method === "PATCH") return new Response("fail", { status: 500 });
    if (path.includes("/accounts:update")) { authUpdates.push(JSON.parse(options.body)); return Response.json({ localId: "teacher-2" }); }
    throw new Error(`Unexpected request ${options.method || "GET"} ${path}`);
  };
  const response = await handleRequest(request("/staff/update", { uid: "teacher-2", role: "admin" }), envFor("rollback"), { ...asAdmin, fetch });
  assert.equal(response.status, 502);
  assert.equal(authUpdates.length, 2, "the original Auth update and one rollback must run");
  const rollback = authUpdates[1];
  assert.equal(rollback.localId, "teacher-2");
  assert.deepEqual(JSON.parse(rollback.customAttributes), { role: "teacher" });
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
  const response = await handleRequest(request("/staff/invite", { email: "new@school.example", displayName: "New Teacher", role: "teacher" }), envFor("invite-fail"), { ...asAdmin, fetch });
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
    if (path.endsWith("/gallery") && !options.method) {
      return Response.json({ documents: [{
        name: "projects/demo/databases/(default)/documents/gallery/photo-fail",
        fields: {
          public_id: { stringValue: "school/gallery/teacher-1/teacher-1-old-1" },
          uploaded_by: { stringValue: "teacher-1" },
          status: { stringValue: "deletion_failed" }
        }
      }] });
    }
    if (path.endsWith("/gallery/photo-fail") && options.method === "DELETE") { recordDeleted = true; return Response.json({}); }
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
