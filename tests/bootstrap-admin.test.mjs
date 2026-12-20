import test from "node:test";
import assert from "node:assert/strict";
import { bootstrapOwner } from "../scripts/bootstrap-admin.mjs";

const env = {
  FIREBASE_PROJECT_ID: "demo-naggalama",
  BOOTSTRAP_CONFIRM_PROJECT_ID: "demo-naggalama",
  FIREBASE_API_KEY: "test-api-key",
  FIREBASE_SERVICE_ACCOUNT_EMAIL: "bootstrap@example.iam.gserviceaccount.com",
  FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY: "test-key"
};

function firestoreField(value) {
  if (typeof value === "boolean") return { booleanValue: value };
  if (typeof value === "number") return { integerValue: String(value) };
  if (typeof value === "string") return { stringValue: value };
  return value;
}

function mockServices({ existingOwner = false, user = {}, commitMode = "ok", markerReadUnavailable = false } = {}) {
  const documents = new Map();
  const calls = [];
  const updates = [];
  if (existingOwner) {
    documents.set("platform_state/ownership", {
      name: "projects/demo-naggalama/databases/(default)/documents/platform_state/ownership",
      fields: { owner_uid: firestoreField("existing-owner"), version: firestoreField(1) },
      updateTime: "2026-01-01T00:00:00Z"
    });
    documents.set("teachers/existing-owner", {
      name: "projects/demo-naggalama/databases/(default)/documents/teachers/existing-owner",
      fields: { uid: firestoreField("existing-owner"), role: firestoreField("owner"), is_active: firestoreField(true) }
    });
  }
  const fetcher = async (url, options = {}) => {
    const parsed = new URL(url);
    const path = parsed.pathname.split("/documents/")[1] || "";
    calls.push({ path, method: options.method || "GET", body: options.body ? JSON.parse(options.body) : null });
    if (markerReadUnavailable && path === "platform_state/owner_bootstrap" && !parsed.searchParams.has("transaction")) {
      return Response.json({ error: "temporarily unavailable" }, { status: 503 });
    }
    if (parsed.pathname.endsWith(":beginTransaction")) return Response.json({ transaction: "tx" });
    if (parsed.pathname.endsWith(":runQuery")) {
      const ownerDocs = [...documents.entries()]
        .filter(([name, document]) => name.startsWith("teachers/") && document.fields.role.stringValue === "owner")
        .map(([, document]) => ({ document }));
      return Response.json(ownerDocs);
    }
    if (parsed.pathname.endsWith(":commit")) {
      if (commitMode === "rejected") {
        return Response.json({ error: { status: "ABORTED" } }, { status: 409 });
      }
      const body = JSON.parse(options.body);
      for (const write of body.writes) {
        const name = write.update.name.split("/documents/")[1];
        if (write.currentDocument?.exists === false && documents.has(name)) {
          return Response.json({ error: { status: "ALREADY_EXISTS" } }, { status: 409 });
        }
      }
      for (const write of body.writes) {
        const name = write.update.name.split("/documents/")[1];
        documents.set(name, { name: write.update.name, fields: write.update.fields, updateTime: "2026-02-01T00:00:00Z" });
      }
      if (commitMode === "ambiguous") {
        return Response.json({ error: "commit response lost" }, { status: 503 });
      }
      return Response.json({ writeResults: [] });
    }
    if (documents.has(path)) return Response.json(documents.get(path));
    return new Response("Not found", { status: 404 });
  };
  const authRequest = async (_env, method, body) => {
    if (method === "lookup") {
      if (user.missing) return { users: [] };
      return { users: [{
        localId: body.localId[0], email: "owner@school.example",
        displayName: "Initial Owner", disabled: user.disabled === true,
        customAttributes: user.customAttributes || ""
      }] };
    }
    if (method === "update") { updates.push(body); return { localId: body.localId }; }
    throw new Error(`Unexpected Auth method ${method}`);
  };
  return { documents, calls, updates, fetcher, authRequest };
}

test("first Owner bootstrap assigns the claim and commits profile, singleton and audit record once", async () => {
  const mocks = mockServices();
  const result = await bootstrapOwner("initial-owner", {
    env, fetcher: mocks.fetcher, authRequest: mocks.authRequest,
    getAccessToken: async () => "service-token"
  });
  assert.deepEqual(result, { ok: true, uid: "initial-owner", role: "owner", bootstrapCompleted: true });
  assert.equal(JSON.parse(mocks.updates[0].customAttributes).role, "owner");
  assert.equal(mocks.documents.get("teachers/initial-owner").fields.role.stringValue, "owner");
  assert.equal(mocks.documents.get("platform_state/ownership").fields.owner_uid.stringValue, "initial-owner");
  assert.equal(mocks.documents.get("platform_state/owner_bootstrap").fields.completed.booleanValue, true);
  assert.equal([...mocks.documents.keys()].filter((path) => path.startsWith("audit_logs/")).length, 1);
});

test("bootstrap fails without changing claims when an Owner already exists", async () => {
  const mocks = mockServices({ existingOwner: true });
  await assert.rejects(() => bootstrapOwner("second-owner", {
    env, fetcher: mocks.fetcher, authRequest: mocks.authRequest,
    getAccessToken: async () => "service-token"
  }), /permanently closed/i);
  assert.equal(mocks.updates.length, 0);
});

test("a successful bootstrap cannot be run a second time", async () => {
  const mocks = mockServices();
  const dependencies = {
    env, fetcher: mocks.fetcher, authRequest: mocks.authRequest,
    getAccessToken: async () => "service-token"
  };
  await bootstrapOwner("initial-owner", dependencies);
  await assert.rejects(() => bootstrapOwner("different-owner", dependencies), /permanently closed/i);
  assert.equal(mocks.documents.get("platform_state/ownership").fields.owner_uid.stringValue, "initial-owner");
});

test("concurrent first-Owner bootstraps cannot both win the permanent marker", async () => {
  const mocks = mockServices();
  const dependencies = {
    env, fetcher: mocks.fetcher, authRequest: mocks.authRequest,
    getAccessToken: async () => "service-token"
  };
  const results = await Promise.allSettled([
    bootstrapOwner("first-owner", dependencies),
    bootstrapOwner("second-owner", dependencies)
  ]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(results.filter((result) => result.status === "rejected").length, 1);
  const ownerUid = mocks.documents.get("platform_state/ownership").fields.owner_uid.stringValue;
  assert.equal(ownerUid, mocks.documents.get("platform_state/owner_bootstrap").fields.owner_uid.stringValue);
  assert.equal([...mocks.documents.values()].filter((item) => item.fields.role?.stringValue === "owner").length, 1);
});

test("bootstrap rejects missing authorized server-side credentials and invalid accounts", async () => {
  await assert.rejects(() => bootstrapOwner("initial-owner", {
    env: { FIREBASE_PROJECT_ID: env.FIREBASE_PROJECT_ID },
    getAccessToken: async () => "service-token"
  }), /Missing secure local bootstrap configuration/);

  const mocks = mockServices({ user: { missing: true } });
  await assert.rejects(() => bootstrapOwner("missing-user", {
    env, fetcher: mocks.fetcher, authRequest: mocks.authRequest,
    getAccessToken: async () => "service-token"
  }), /missing or disabled/i);
  assert.equal(mocks.updates.length, 0);
});

test("bootstrap refuses to proceed unless the intended Firebase project is explicitly confirmed", async () => {
  const mocks = mockServices();
  await assert.rejects(() => bootstrapOwner("initial-owner", {
    env: { ...env, BOOTSTRAP_CONFIRM_PROJECT_ID: "another-project" },
    fetcher: mocks.fetcher, authRequest: mocks.authRequest,
    getAccessToken: async () => "service-token"
  }), /confirmation must exactly match/i);
  assert.equal(mocks.calls.length, 0);
  assert.equal(mocks.updates.length, 0);
});

test("bootstrap restores prior claims when a failed transaction is confirmed not committed", async () => {
  const mocks = mockServices({ commitMode: "rejected" });
  await assert.rejects(() => bootstrapOwner("initial-owner", {
    env, fetcher: mocks.fetcher, authRequest: mocks.authRequest,
    getAccessToken: async () => "service-token"
  }), /could not be committed/i);
  assert.equal(mocks.updates.length, 2);
  assert.deepEqual(JSON.parse(mocks.updates[1].customAttributes), {});
  assert.equal(mocks.documents.has("teachers/initial-owner"), false);
});

test("bootstrap leaves staged claims in place when the commit outcome cannot be verified", async () => {
  const mocks = mockServices({ commitMode: "rejected", markerReadUnavailable: true });
  await assert.rejects(() => bootstrapOwner("initial-owner", {
    env, fetcher: mocks.fetcher, authRequest: mocks.authRequest,
    getAccessToken: async () => "service-token"
  }), /could not be committed/i);
  assert.equal(mocks.updates.length, 1);
  assert.equal(mocks.documents.has("teachers/initial-owner"), false);
});
