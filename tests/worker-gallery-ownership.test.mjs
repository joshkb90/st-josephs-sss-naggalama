// Worker-side gallery ownership tests (SEC-01): preview, public delivery,
// replacement and deletion must refuse records whose stored Cloudinary asset
// does not live in the record owner's folder, even if the Firestore record
// itself was manipulated (e.g. written before the rules hardening).
import test from "node:test";
import assert from "node:assert/strict";
import { handleRequest } from "../cloudflare/worker.mjs";

const env = {
  ALLOWED_ORIGINS: "https://school.example,http://localhost:8000",
  FIREBASE_PROJECT_ID: "demo-naggalama",
  FIREBASE_API_KEY: "public-test-key",
  CLOUDINARY_CLOUD_NAME: "school-demo",
  CLOUDINARY_API_KEY: "public-cloudinary-key",
  CLOUDINARY_API_SECRET: "local-test-secret"
};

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
      const expectedRole = path.includes("admin1") ? "admin" : "teacher";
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

const asTeacher1 = { verifyToken: async () => ({ sub: "teacher-1", role: "teacher" }) };
const asAdmin = { verifyToken: async () => ({ sub: "admin1", role: "admin" }) };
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

test("preview refuses another teacher's record entirely", async () => {
  const response = await handleRequest(request("/media/preview/photo-1", { headers: authHeaders }), env, {
    ...asTeacher1, fetch: firestoreStub(doc({ publicId: "school/gallery/teacher-2/teacher-2-photo-9", owner: "teacher-2" }))
  });
  assert.equal(response.status, 403);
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
