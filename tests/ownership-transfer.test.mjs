import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { handleRequest } from "../cloudflare/worker.mjs";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const serviceKey = privateKey.export({ type: "pkcs8", format: "pem" });
const env = {
  ALLOWED_ORIGINS: "https://school.example",
  FIREBASE_PROJECT_ID: "demo-naggalama",
  FIREBASE_API_KEY: "test-api-key",
  FIREBASE_SERVICE_ACCOUNT_EMAIL: "ownership-tests@demo-naggalama.iam.gserviceaccount.com",
  FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY: serviceKey
};

function stringValue(value) { return { stringValue: String(value) }; }
function boolValue(value) { return { booleanValue: Boolean(value) }; }
function integerValue(value) { return { integerValue: String(value) }; }
function doc(path, fields) {
  return {
    name: `projects/demo-naggalama/databases/(default)/documents/${path}`,
    fields: Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, typeof value === "boolean"
      ? boolValue(value) : typeof value === "number" ? integerValue(value) : stringValue(value)])),
    updateTime: `2026-01-01T00:00:00.${String(Math.random()).slice(2, 5)}Z`
  };
}
function read(document, field) {
  const value = document?.fields?.[field];
  return value?.stringValue ?? value?.booleanValue ?? value?.integerValue ?? value?.timestampValue;
}

function mockServices({ recipientRole = "admin", pending = true } = {}) {
  const documents = new Map([
    ["teachers/owner-1", doc("teachers/owner-1", { uid: "owner-1", role: "owner", is_active: true })],
    ["teachers/admin-1", doc("teachers/admin-1", { uid: "admin-1", role: recipientRole, is_active: true })],
    ["platform_state/ownership", doc("platform_state/ownership", { owner_uid: "owner-1", version: 1 })]
  ]);
  if (pending) {
    documents.set("platform_state/ownership_transfer", doc("platform_state/ownership_transfer", {
      transfer_id: "8a7305b3-1258-4a43-92a1-77032d6f95ce",
      status: "pending", initiating_owner_uid: "owner-1", recipient_uid: "admin-1",
      expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
      previous_claim_synced: false
    }));
  }
  const authUsers = new Map([
    ["owner-1", { localId: "owner-1", customAttributes: JSON.stringify({ role: "owner" }), disabled: false }],
    ["admin-1", { localId: "admin-1", customAttributes: JSON.stringify({ role: "admin" }), disabled: false }]
  ]);
  let timeCounter = 0;
  let transactionCounter = 0;
  const calls = [];

  const fetcher = async (url, options = {}) => {
    const parsed = new URL(url);
    const path = parsed.pathname;
    const method = options.method || "GET";
    calls.push({ path, method, body: options.body ? JSON.parse(options.body) : null });
    if (path === "/token") return Response.json({ access_token: "service-token", expires_in: 3600 });
    if (path.includes("/accounts:lookup")) {
      const { localId } = JSON.parse(options.body);
      return Response.json({ users: (localId || []).map((uid) => authUsers.get(uid)).filter(Boolean) });
    }
    if (path.includes("/accounts:update")) {
      const update = JSON.parse(options.body);
      const account = authUsers.get(update.localId);
      if (update.customAttributes !== undefined) account.customAttributes = update.customAttributes;
      if (update.disabled !== undefined) account.disabled = update.disabled;
      return Response.json(account);
    }
    if (path.endsWith(":beginTransaction")) return Response.json({ transaction: `tx-${++transactionCounter}` });
    if (path.endsWith(":runQuery")) {
      const body = JSON.parse(options.body);
      const field = body.structuredQuery.where.fieldFilter.field.fieldPath;
      const value = body.structuredQuery.where.fieldFilter.value.stringValue;
      return Response.json([...documents.entries()]
        .filter(([, document]) => read(document, field) === value)
        .map(([, document]) => ({ document })));
    }
    if (path.endsWith(":commit")) {
      const { writes } = JSON.parse(options.body);
      for (const write of writes) {
        const key = write.update.name.split("/documents/")[1];
        const existing = documents.get(key);
        if (write.currentDocument?.exists === false && existing) {
          return Response.json({ error: { status: "ALREADY_EXISTS" } }, { status: 409 });
        }
        if (write.currentDocument?.updateTime && existing?.updateTime !== write.currentDocument.updateTime) {
          return Response.json({ error: { status: "ABORTED" } }, { status: 409 });
        }
      }
      for (const write of writes) {
        const key = write.update.name.split("/documents/")[1];
        const previous = documents.get(key);
        documents.set(key, {
          name: write.update.name,
          fields: { ...(previous?.fields || {}), ...write.update.fields },
          updateTime: `2026-02-01T00:00:00.${String(++timeCounter).padStart(3, "0")}Z`
        });
      }
      return Response.json({ writeResults: [] });
    }
    if (path.includes("/documents/")) {
      const key = path.split("/documents/")[1];
      if (documents.has(key)) return Response.json(documents.get(key));
      return new Response("Not found", { status: 404 });
    }
    throw new Error(`Unexpected request ${method} ${path}`);
  };

  const fetch = async (url, options = {}) => {
    if (String(url).startsWith("https://oauth2.googleapis.com/token")) {
      return Response.json({ access_token: "service-token", expires_in: 3600 });
    }
    return fetcher(url, options);
  };
  return { documents, authUsers, calls, fetch };
}

function transferRequest(path, body) {
  return new Request(`https://api.example${path}`, {
    method: "POST",
    headers: {
      Origin: "https://school.example",
      Authorization: "Bearer owner-token",
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });
}

function ownerDependencies(services, role = "owner") {
  return {
    verifyToken: async () => ({ sub: role === "owner" ? "owner-1" : "editor-1", role, auth_time: Math.floor(Date.now() / 1000) }),
    fetch: services.fetch
  };
}

test("ownership transfer changes exactly one Owner and revokes the previous Owner's claim", async () => {
  const services = mockServices();
  const response = await handleRequest(transferRequest("/ownership/transfer/complete", {
    transferId: "8a7305b3-1258-4a43-92a1-77032d6f95ce",
    confirmation: "COMPLETE OWNERSHIP TRANSFER"
  }), env, ownerDependencies(services));

  assert.equal(response.status, 200);
  assert.equal((await response.json()).claimsSynced, true);
  assert.equal(read(services.documents.get("platform_state/ownership"), "owner_uid"), "admin-1");
  assert.equal(read(services.documents.get("teachers/admin-1"), "role"), "owner");
  assert.equal(read(services.documents.get("teachers/owner-1"), "role"), "admin");
  assert.equal(JSON.parse(services.authUsers.get("admin-1").customAttributes).role, "owner");
  assert.equal(JSON.parse(services.authUsers.get("owner-1").customAttributes).role, "admin");
  assert.equal([...services.documents.values()].filter((item) => read(item, "role") === "owner").length, 1);
  assert.equal([...services.documents.keys()].filter((path) => path.startsWith("audit_logs/")).length, 2);

  const staleOwnerResponse = await handleRequest(new Request("https://api.example/ownership/transfer/status", {
    headers: { Origin: "https://school.example", Authorization: "Bearer old-owner-token" }
  }), env, {
    verifyToken: async () => ({ sub: "owner-1", role: "owner", auth_time: Math.floor(Date.now() / 1000) }),
    fetch: services.fetch
  });
  assert.equal(staleOwnerResponse.status, 401);

  const repeated = await handleRequest(transferRequest("/ownership/transfer/complete", {
    transferId: "8a7305b3-1258-4a43-92a1-77032d6f95ce",
    confirmation: "COMPLETE OWNERSHIP TRANSFER"
  }), env, {
    verifyToken: async () => ({ sub: "admin-1", role: "owner", auth_time: Math.floor(Date.now() / 1000) }),
    fetch: services.fetch
  });
  assert.equal(repeated.status, 200);
  assert.equal((await repeated.json()).claimsSynced, true);
});

test("only the current Owner can initiate a transfer, and initiation is recorded", async () => {
  const services = mockServices({ pending: false });
  const response = await handleRequest(transferRequest("/ownership/transfer/initiate", {
    recipientUid: "admin-1",
    confirmation: "INITIATE OWNERSHIP TRANSFER"
  }), env, ownerDependencies(services));
  assert.equal(response.status, 201);
  const result = await response.json();
  assert.equal(read(services.documents.get("platform_state/ownership_transfer"), "status"), "pending");
  assert.equal(read(services.documents.get("platform_state/ownership_transfer"), "recipient_uid"), "admin-1");
  assert.equal(services.documents.get("platform_state/ownership_transfer").fields.transfer_id.stringValue, result.transferId);
  assert.equal([...services.documents.keys()].filter((path) => path.startsWith("audit_logs/")).length, 1);

  const admin = mockServices({ pending: false });
  const denied = await handleRequest(transferRequest("/ownership/transfer/initiate", {
    recipientUid: "owner-1", confirmation: "INITIATE OWNERSHIP TRANSFER"
  }), env, {
    verifyToken: async () => ({ sub: "admin-1", role: "admin", auth_time: Math.floor(Date.now() / 1000) }),
    fetch: admin.fetch
  });
  assert.equal(denied.status, 403);
  assert.equal(admin.calls.some((call) => call.path.endsWith(":beginTransaction")), false);
});

test("handover rejects an ineligible recipient and stale Owner reauthentication", async () => {
  const ineligible = mockServices({ recipientRole: "editor" });
  const response = await handleRequest(transferRequest("/ownership/transfer/complete", {
    transferId: "8a7305b3-1258-4a43-92a1-77032d6f95ce",
    confirmation: "COMPLETE OWNERSHIP TRANSFER"
  }), env, ownerDependencies(ineligible));
  assert.equal(response.status, 409);
  assert.equal(read(ineligible.documents.get("platform_state/ownership"), "owner_uid"), "owner-1");

  const stale = mockServices();
  const staleResponse = await handleRequest(transferRequest("/ownership/transfer/complete", {
    transferId: "8a7305b3-1258-4a43-92a1-77032d6f95ce",
    confirmation: "COMPLETE OWNERSHIP TRANSFER"
  }), env, {
    ...ownerDependencies(stale),
    verifyToken: async () => ({ sub: "owner-1", role: "owner", auth_time: Math.floor(Date.now() / 1000) - 600 })
  });
  assert.equal(staleResponse.status, 401);
  assert.equal(read(stale.documents.get("platform_state/ownership"), "owner_uid"), "owner-1");
});

test("concurrent completions cannot create multiple Owners or leave no Owner", async () => {
  const services = mockServices();
  const makeRequest = () => transferRequest("/ownership/transfer/complete", {
    transferId: "8a7305b3-1258-4a43-92a1-77032d6f95ce",
    confirmation: "COMPLETE OWNERSHIP TRANSFER"
  });
  const [first, second] = await Promise.all([
    handleRequest(makeRequest(), env, ownerDependencies(services)),
    handleRequest(makeRequest(), env, ownerDependencies(services))
  ]);
  assert.deepEqual([first.status, second.status].sort(), [200, 409]);
  const ownerUids = [...services.documents.entries()]
    .filter(([path, item]) => path.startsWith("teachers/") && read(item, "role") === "owner")
    .map(([path]) => path.split("/")[1]);
  assert.deepEqual(ownerUids, ["admin-1"]);
  assert.equal(read(services.documents.get("platform_state/ownership"), "owner_uid"), "admin-1");
});

test("ownership routes reject unauthenticated callers and legacy roles", async () => {
  const anonymous = await handleRequest(transferRequest("/ownership/transfer/initiate", {
    recipientUid: "admin-1", confirmation: "INITIATE OWNERSHIP TRANSFER"
  }), { ...env, FIREBASE_SERVICE_ACCOUNT_EMAIL: undefined }, {
    verifyToken: async () => { throw new Error("Sign in is required."); }
  });
  assert.equal(anonymous.status, 401);

  const legacy = mockServices();
  const legacyResponse = await handleRequest(transferRequest("/ownership/transfer/status"), env, {
    ...ownerDependencies(legacy, "viewer"),
    verifyToken: async () => ({ sub: "editor-1", role: "viewer" })
  });
  assert.equal(legacyResponse.status, 401);
});

test("editors cannot manage staff or access sensitive ownership operations", async () => {
  const services = mockServices({ pending: false });
  const editorFetch = async (url, options = {}) => {
    const path = new URL(url).pathname;
    if (path.endsWith("/teachers/editor-1")) return Response.json({
      fields: { role: stringValue("editor"), is_active: boolValue(true) }
    });
    return services.fetch(url, options);
  };
  const response = await handleRequest(transferRequest("/ownership/transfer/initiate", {
    recipientUid: "admin-1", confirmation: "INITIATE OWNERSHIP TRANSFER"
  }), env, {
    verifyToken: async () => ({ sub: "editor-1", role: "editor", auth_time: Math.floor(Date.now() / 1000) }),
    fetch: editorFetch
  });
  assert.equal(response.status, 403);
  assert.equal(services.calls.some((call) => call.path.endsWith(":beginTransaction")), false);
});
