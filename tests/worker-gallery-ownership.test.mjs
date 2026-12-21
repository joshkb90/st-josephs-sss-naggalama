// Worker-side gallery ownership tests (SEC-01): preview, public delivery,
// replacement and deletion must refuse records whose stored Cloudinary asset
// does not live in the record owner's folder, even if the Firestore record
// itself was manipulated (e.g. written before the rules hardening).
import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { handleRequest } from "../cloudflare/worker.mjs";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const SERVICE_KEY = privateKey.export({ type: "pkcs8", format: "pem" });

const env = {
  ALLOWED_ORIGINS: "https://school.example,http://localhost:8000",
  FIREBASE_PROJECT_ID: "demo-naggalama",
  FIREBASE_API_KEY: "public-test-key",
  CLOUDINARY_CLOUD_NAME: "school-demo",
  CLOUDINARY_API_KEY: "public-cloudinary-key",
  CLOUDINARY_API_SECRET: "local-test-secret"
};

function envWithServiceAccount(name) {
  return {
    ...env,
    FIREBASE_SERVICE_ACCOUNT_EMAIL: `${name}@demo-naggalama.iam.gserviceaccount.com`,
    FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY: SERVICE_KEY
  };
}

const VICTIM_ASSET = "school/gallery/teacher-2/teacher-2-stolen-1";
const OWN_ASSET = "school/gallery/teacher-1/teacher-1-photo-1";

function request(path, options = {}) {
  return new Request(`https://api.example${path}`, {
    ...options,
    headers: { Origin: "https://school.example", ...(options.headers || {}) }
  });
}

function firestoreStub(docFields) {
  return async (url, options = {}) => {
    const path = new URL(url).pathname;
    if (path.includes("/teachers/")) {
      const expectedRole = path.includes("admin1") ? "admin" : "editor";
      return Response.json({ fields: { role: { stringValue: expectedRole }, is_active: { booleanValue: true } } });
    }
    if (path.includes("/gallery/") && !options.method) {
      return Response.json({ fields: docFields });
    }
    if (path.includes("/gallery/")) return Response.json({ ok: true });
    throw new Error(`Unexpected Firestore request: ${options.method || "GET"} ${path}`);
  };
}

function doc({ publicId, owner, status = "draft", published = false }) {
  return {
    public_id: { stringValue: publicId },
    format: { stringValue: "jpg" },
    uploaded_by: { stringValue: owner },
    status: { stringValue: status },
    is_published: { booleanValue: published }
  };
}

const asTeacher1 = { verifyToken: async () => ({ sub: "teacher-1", role: "editor" }) };
const asAdmin = { verifyToken: async () => ({ sub: "admin1", role: "admin" }) };
const asOwner = { verifyToken: async () => ({ sub: "owner-1", role: "owner" }) };
const authHeaders = { Authorization: "Bearer test-token", "Content-Type": "application/json" };

function imageCloudFetch() {
  return async () => new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { "content-type": "image/jpeg" } });
}

test("preview proxies the private image only when the asset sits in the record owner's folder", async () => {
  const good = await handleRequest(request("/media/preview/photo-1", { headers: authHeaders }), env, {
    ...asTeacher1, fetch: firestoreStub(doc({ publicId: OWN_ASSET, owner: "teacher-1" })), cloudFetch: imageCloudFetch()
  });
  assert.equal(good.status, 200);
  assert.equal(good.headers.get("content-type"), "image/jpeg");
  assert.equal(good.headers.get("cache-control"), "private, no-store");
  assert.equal(good.headers.get("location"), null, "preview must not expose a Cloudinary bearer URL (SEC-04)");
  assert.equal((await good.arrayBuffer()).byteLength, 4);
});

test("preview refuses a record poisoned to point at another teacher's asset", async () => {
  const response = await handleRequest(request("/media/preview/photo-1", { headers: authHeaders }), env, {
    ...asTeacher1, fetch: firestoreStub(doc({ publicId: VICTIM_ASSET, owner: "teacher-1" }))
  });
  assert.equal(response.status, 403);
});

test("editors can preview another staff member's gallery record", async () => {
  const response = await handleRequest(request("/media/preview/photo-1", { headers: authHeaders }), env, {
    ...asTeacher1, fetch: firestoreStub(doc({ publicId: "school/gallery/teacher-2/teacher-2-photo-9", owner: "teacher-2" })),
    cloudFetch: imageCloudFetch()
  });
  assert.equal(response.status, 200);
});

test("admin preview still works for a legitimately owned teacher asset", async () => {
  const response = await handleRequest(request("/media/preview/photo-1", { headers: authHeaders }), env, {
    ...asAdmin, fetch: firestoreStub(doc({ publicId: "school/gallery/teacher-2/teacher-2-photo-9", owner: "teacher-2" })), cloudFetch: imageCloudFetch()
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("location"), null);
});

test("public delivery refuses a published record pointing outside the owner's folder", async () => {
  const poisoned = await handleRequest(request("/media/public/photo-1"), env, {
    fetch: firestoreStub(doc({ publicId: VICTIM_ASSET, owner: "teacher-1", status: "published", published: true }))
  });
  assert.equal(poisoned.status, 404);
  const legit = await handleRequest(request("/media/public/photo-1"), env, {
    fetch: firestoreStub(doc({ publicId: OWN_ASSET, owner: "teacher-1", status: "published", published: true }))
  });
  assert.equal(legit.status, 302);
});

test("deletion refuses to delete an asset outside the record owner's folder and never calls Cloudinary", async () => {
  const cloudCalls = [];
  const cloudFetch = async (url, options = {}) => {
    cloudCalls.push({ url: String(url), method: options.method || "GET" });
    return Response.json({ deleted: { [VICTIM_ASSET]: "deleted" } });
  };
  const response = await handleRequest(request("/media/delete", {
    method: "POST", headers: authHeaders,
    body: JSON.stringify({ documentId: "photo-1", publicId: VICTIM_ASSET })
  }), env, {
    ...asTeacher1,
    fetch: firestoreStub(doc({ publicId: VICTIM_ASSET, owner: "teacher-1" })),
    cloudFetch
  });
  assert.equal(response.status, 403);
  assert.equal(cloudCalls.length, 0, "Cloudinary delete must not be attempted for a foreign asset");
});

test("teacher cannot delete another teacher's record", async () => {
  const response = await handleRequest(request("/media/delete", {
    method: "POST", headers: authHeaders,
    body: JSON.stringify({ documentId: "photo-1" })
  }), env, {
    ...asTeacher1,
    fetch: firestoreStub(doc({ publicId: "school/gallery/teacher-2/teacher-2-photo-9", owner: "teacher-2" })),
    cloudFetch: async () => { throw new Error("Cloudinary must not be called"); }
  });
  assert.equal(response.status, 403);
});

test("replacement refuses when the existing asset reference is outside the owner's folder (old asset is never deleted)", async () => {
  const cloudCalls = [];
  const cloudFetch = async (url, options = {}) => {
    cloudCalls.push({ url: String(url), method: options.method || "GET" });
    return Response.json({ public_id: "school/gallery/teacher-1/teacher-1-new-1", type: "authenticated", format: "jpg", asset_id: "a-new" });
  };
  const response = await handleRequest(request("/media/replace", {
    method: "POST", headers: authHeaders,
    body: JSON.stringify({
      documentId: "photo-1", oldPublicId: VICTIM_ASSET,
      newPublicId: "school/gallery/teacher-1/teacher-1-new-1", newFormat: "jpg"
    })
  }), env, {
    ...asTeacher1,
    fetch: firestoreStub(doc({ publicId: VICTIM_ASSET, owner: "teacher-1" })),
    cloudFetch
  });
  assert.equal(response.status, 409);
  assert.equal(cloudCalls.some((c) => c.method === "DELETE"), false, "replacement must not delete the foreign old asset");
});

test("gallery registration rejects fake or stale Cloudinary assets before any Firestore write", async () => {
  let firestoreWrites = 0;
  const response = await handleRequest(request("/media/register", {
    method: "POST", headers: authHeaders,
    body: JSON.stringify({
      publicId: OWN_ASSET, assetId: "asset-forged", format: "jpg", title: "Not verified"
    })
  }), env, {
    ...asTeacher1,
    fetch: async (url, options = {}) => {
      if (new URL(url).pathname.endsWith("/teachers/teacher-1")) return Response.json({
        fields: { role: { stringValue: "editor" }, is_active: { booleanValue: true } }
      });
      firestoreWrites++;
      throw new Error(`Unexpected Firestore write ${options.method || "GET"}.`);
    },
    cloudFetch: async () => Response.json({
      public_id: OWN_ASSET, type: "authenticated", resource_type: "image",
      format: "jpg", asset_id: "asset-real", bytes: 4, created_at: new Date().toISOString()
    })
  });
  assert.equal(response.status, 400);
  assert.equal(firestoreWrites, 0);
});

test("gallery registration atomically creates a draft and private asset-registry entry", async () => {
  const assetId = "asset-register-valid";
  const createdAt = new Date().toISOString();
  let committedWrites = [];
  let auditFields;
  const fetch = async (url, options = {}) => {
    const parsed = new URL(url);
    const path = parsed.pathname;
    if (path.endsWith("/teachers/teacher-1")) return Response.json({
      fields: { role: { stringValue: "editor" }, is_active: { booleanValue: true } }
    });
    if (String(url).includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "service-token", expires_in: 3600 });
    if (path.endsWith("/documents:beginTransaction")) return Response.json({ transaction: "register-tx" });
    if (path.endsWith(`/gallery_asset_registry/${assetId}`)) return new Response("missing", { status: 404 });
    if (path.endsWith("/documents:runQuery")) return Response.json([]);
    if (path.endsWith("/documents:commit")) {
      committedWrites = JSON.parse(options.body).writes;
      return Response.json({});
    }
    if (path.endsWith("/audit_logs")) {
      auditFields = JSON.parse(options.body).fields;
      return Response.json({});
    }
    throw new Error(`Unexpected Firestore request ${options.method || "GET"} ${path}`);
  };
  const cloudFetch = async () => Response.json({
    public_id: OWN_ASSET, type: "authenticated", resource_type: "image",
    format: "jpg", asset_id: assetId, bytes: 4, created_at: createdAt
  });
  const response = await handleRequest(request("/media/register", {
    method: "POST", headers: authHeaders,
    body: JSON.stringify({
      publicId: OWN_ASSET, assetId, format: "jpg", title: "Verified school photo",
      caption: "Event photograph"
    })
  }), envWithServiceAccount("valid-gallery-registration"), { ...asTeacher1, fetch, cloudFetch });
  assert.equal(response.status, 201);
  const result = await response.json();
  assert.equal(result.auditLogged, true);
  assert.equal(committedWrites.length, 2, "record and registry are committed together");
  const galleryWrite = committedWrites.find((write) => write.update?.name.endsWith("/gallery/" + result.id));
  const registryWrite = committedWrites.find((write) => write.update?.name.endsWith("/gallery_asset_registry/" + assetId));
  assert.equal(galleryWrite.update.fields.status.stringValue, "draft");
  assert.equal(galleryWrite.update.fields.uploaded_by.stringValue, "teacher-1");
  assert.equal(galleryWrite.update.fields.managed_by, undefined, "non-Owner registration must not assign managed_by");
  assert.equal(registryWrite.update.fields.status.stringValue, "active");
  assert.equal(registryWrite.update.fields.cleanup_complete.booleanValue, false);
  assert.equal(auditFields.actor_uid.stringValue, "teacher-1");
  assert.equal(auditFields.actor_role.stringValue, "editor");
});

test("Owner gallery registration records managed_by while keeping uploaded_by creator attribution", async () => {
  const ownerAsset = "school/gallery/owner-1/owner-1-photo-1";
  const assetId = "asset-owner-register";
  const createdAt = new Date().toISOString();
  let committedWrites = [];
  const fetch = async (url, options = {}) => {
    const path = new URL(url).pathname;
    if (path.endsWith("/teachers/owner-1")) return Response.json({
      fields: { role: { stringValue: "owner" }, is_active: { booleanValue: true } }
    });
    if (path.endsWith("/platform_state/ownership")) return Response.json({
      fields: { owner_uid: { stringValue: "owner-1" } }
    });
    if (String(url).includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "service-token", expires_in: 3600 });
    if (path.endsWith("/documents:beginTransaction")) return Response.json({ transaction: "owner-register-tx" });
    if (path.endsWith(`/gallery_asset_registry/${assetId}`)) return new Response("missing", { status: 404 });
    if (path.endsWith("/documents:runQuery")) return Response.json([]);
    if (path.endsWith("/documents:commit")) {
      committedWrites = JSON.parse(options.body).writes;
      return Response.json({});
    }
    if (path.endsWith("/audit_logs")) return Response.json({});
    throw new Error(`Unexpected Firestore request ${options.method || "GET"} ${path}`);
  };
  const cloudFetch = async () => Response.json({
    public_id: ownerAsset, type: "authenticated", resource_type: "image",
    format: "jpg", asset_id: assetId, bytes: 4, created_at: createdAt
  });
  const response = await handleRequest(request("/media/register", {
    method: "POST", headers: authHeaders,
    body: JSON.stringify({ publicId: ownerAsset, assetId, format: "jpg", title: "Owner photo" })
  }), envWithServiceAccount("owner-gallery-registration"), { ...asOwner, fetch, cloudFetch });
  assert.equal(response.status, 201);
  const result = await response.json();
  const galleryWrite = committedWrites.find((write) => write.update?.name.endsWith("/gallery/" + result.id));
  assert.equal(galleryWrite.update.fields.uploaded_by.stringValue, "owner-1");
  assert.equal(galleryWrite.update.fields.managed_by.stringValue, "owner-1");
});

test("a stale gallery delete cannot remove an asset after the record changes", async () => {
  const cloudCalls = [];
  const staleRecord = doc({ publicId: OWN_ASSET, owner: "teacher-1" });
  staleRecord.asset_id = { stringValue: "asset-old" };
  staleRecord.created_at = { timestampValue: new Date().toISOString() };
  staleRecord.updated_at = { timestampValue: new Date().toISOString() };
  const fetch = async (url, options = {}) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/teachers/teacher-1")) return Response.json({
      fields: { role: { stringValue: "editor" }, is_active: { booleanValue: true } }
    });
    if (String(url).includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "service-token", expires_in: 3600 });
    if (parsed.pathname.endsWith("/documents:beginTransaction")) return Response.json({ transaction: "delete-tx" });
    if (parsed.pathname.endsWith("/gallery/photo-1") && parsed.searchParams.has("transaction")) {
      return Response.json({ fields: staleRecord, updateTime: "record-v2" });
    }
    if (parsed.pathname.endsWith("/gallery/photo-1")) {
      return Response.json({ fields: staleRecord, updateTime: "record-v1" });
    }
    throw new Error(`Unexpected Firestore request ${options.method || "GET"} ${parsed.pathname}`);
  };
  const cloudFetch = async (url, options = {}) => {
    cloudCalls.push({ url: String(url), method: options.method || "GET" });
    return Response.json({
      public_id: OWN_ASSET, type: "authenticated", resource_type: "image",
      format: "jpg", asset_id: "asset-old", bytes: 4, created_at: new Date().toISOString()
    });
  };
  const response = await handleRequest(request("/media/delete", {
    method: "POST", headers: authHeaders, body: JSON.stringify({ documentId: "photo-1" })
  }), envWithServiceAccount("stale-delete"), { ...asTeacher1, fetch, cloudFetch });
  assert.equal(response.status, 409);
  assert.equal(cloudCalls.some((call) => call.method === "DELETE"), false);
});

test("an ambiguous Cloudinary deletion keeps the record locked for safe cleanup retry", async () => {
  const recordFields = {
    ...doc({ publicId: OWN_ASSET, owner: "teacher-1" }),
    asset_id: { stringValue: "asset-lock" },
    created_at: { timestampValue: new Date().toISOString() },
    updated_at: { timestampValue: new Date().toISOString() }
  };
  let commits = 0;
  let statusAfterCommit = "";
  let registryAfterCommit = "";
  const fetch = async (url, options = {}) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/teachers/teacher-1")) return Response.json({
      fields: { role: { stringValue: "editor" }, is_active: { booleanValue: true } }
    });
    if (String(url).includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "service-token", expires_in: 3600 });
    if (parsed.pathname.endsWith("/documents:beginTransaction")) return Response.json({ transaction: "ambiguous-delete-tx" });
    if (parsed.pathname.endsWith("/gallery/photo-1") && parsed.searchParams.has("transaction")) {
      return Response.json({ fields: recordFields, updateTime: "record-v1" });
    }
    if (parsed.pathname.endsWith("/gallery/photo-1")) return Response.json({ fields: recordFields, updateTime: "record-v1" });
    if (parsed.pathname.endsWith("/gallery_asset_registry/asset-lock")) return new Response("missing", { status: 404 });
    if (parsed.pathname.endsWith("/documents:runQuery")) return Response.json([{
      document: {
        name: "projects/demo/databases/(default)/documents/gallery/photo-1",
        fields: recordFields, updateTime: "record-v1"
      }
    }]);
    if (parsed.pathname.endsWith("/documents:commit")) {
      commits++;
      const body = JSON.parse(options.body);
      statusAfterCommit = body.writes.find((write) => write.update?.name.endsWith("/gallery/photo-1")).update.fields.status.stringValue;
      registryAfterCommit = body.writes.find((write) => write.update?.name.endsWith("/gallery_asset_registry/asset-lock")).update.fields.status.stringValue;
      return Response.json({ writeResults: [{ updateTime: "record-v2" }, { updateTime: "registry-v2" }] });
    }
    throw new Error(`Unexpected Firestore request ${options.method || "GET"} ${parsed.pathname}`);
  };
  let cloudDeletes = 0;
  const cloudFetch = async (url, options = {}) => {
    if (options.method === "DELETE") {
      cloudDeletes++;
      return Response.json({ deleted: { [OWN_ASSET]: "error" } }, { status: 500 });
    }
    return Response.json({
      public_id: OWN_ASSET, type: "authenticated", resource_type: "image",
      format: "jpg", asset_id: "asset-lock", bytes: 4, created_at: new Date().toISOString()
    });
  };
  const response = await handleRequest(request("/media/delete", {
    method: "POST", headers: authHeaders, body: JSON.stringify({ documentId: "photo-1" })
  }), envWithServiceAccount("ambiguous-delete"), { ...asTeacher1, fetch, cloudFetch });
  assert.equal(response.status, 502);
  assert.equal(commits, 1, "failed deletion must not roll the record back to active");
  assert.equal(statusAfterCommit, "deletion_pending");
  assert.equal(registryAfterCommit, "deleting");
  assert.equal(cloudDeletes, 1);
});

test("a stale gallery replacement cannot overwrite a newer record version", async () => {
  const oldPublicId = OWN_ASSET;
  const newPublicId = "school/gallery/teacher-1/teacher-1-new-1";
  const currentFields = {
    ...doc({ publicId: oldPublicId, owner: "teacher-1" }),
    asset_id: { stringValue: "asset-old" },
    created_at: { timestampValue: new Date().toISOString() },
    updated_at: { timestampValue: new Date().toISOString() }
  };
  const fetch = async (url, options = {}) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/teachers/teacher-1")) return Response.json({
      fields: { role: { stringValue: "editor" }, is_active: { booleanValue: true } }
    });
    if (String(url).includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "service-token", expires_in: 3600 });
    if (parsed.pathname.endsWith("/documents:beginTransaction")) return Response.json({ transaction: "replace-tx" });
    if (parsed.pathname.endsWith("/gallery/photo-1") && parsed.searchParams.has("transaction")) {
      return Response.json({ fields: currentFields, updateTime: "record-v2" });
    }
    if (parsed.pathname.endsWith("/gallery/photo-1")) {
      return Response.json({ fields: currentFields, updateTime: "record-v1" });
    }
    throw new Error(`Unexpected Firestore request ${options.method || "GET"} ${parsed.pathname}`);
  };
  const cloudCalls = [];
  const cloudFetch = async (url, options = {}) => {
    cloudCalls.push({ url: String(url), method: options.method || "GET" });
    const isNew = String(url).includes("teacher-1-new-1");
    return Response.json({
      public_id: isNew ? newPublicId : oldPublicId, type: "authenticated", resource_type: "image",
      format: "jpg", asset_id: isNew ? "asset-new" : "asset-old",
      bytes: 4, created_at: new Date().toISOString()
    });
  };
  const response = await handleRequest(request("/media/replace", {
    method: "POST", headers: authHeaders,
    body: JSON.stringify({
      documentId: "photo-1", oldPublicId, newPublicId, newAssetId: "asset-new", newFormat: "jpg"
    })
  }), envWithServiceAccount("stale-replace"), { ...asTeacher1, fetch, cloudFetch });
  assert.equal(response.status, 409);
  assert.equal(cloudCalls.some((call) => call.method === "DELETE"), false);
});
