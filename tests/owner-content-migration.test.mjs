import assert from "node:assert/strict";
import test from "node:test";
import {
  buildContentOwnerMigrationAuditFields,
  isInOwnerGalleryFolder,
  planOwnerAttribution,
  runOwnerContentMigration
} from "../scripts/owner-content-migration.mjs";

const projectId = "st-josephs-sss-naggalama";
const ownerUid = "owner-test-uid";
const env = {
  FIREBASE_PROJECT_ID: projectId,
  BOOTSTRAP_CONFIRM_PROJECT_ID: projectId,
  OWNER_FIREBASE_UID: ownerUid,
  FIREBASE_API_KEY: "test-api-key",
  FIREBASE_SERVICE_ACCOUNT_EMAIL: "test@example.invalid",
  FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY: "test-private-key"
};
const stringField = (value) => ({ stringValue: value });
const document = (id, fields, updateTime = "2026-01-01T00:00:00.000Z") => ({
  name: `projects/${projectId}/databases/(default)/documents/${id}`,
  fields,
  updateTime
});
const response = (status, body = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body
});

test("migration plans only managed_by and preserves creator attribution fields", () => {
  assert.deepEqual(planOwnerAttribution("articles", document("articles/a", {
    author_id: stringField("existing-staff"),
    author_name: stringField("Staff Author")
  }), ownerUid), {
    action: "update", field: "managed_by", reason: "missing-management"
  });
  assert.deepEqual(planOwnerAttribution("articles", document("articles/a", {
    author_id: stringField("migration"),
    managed_by: stringField("migration")
  }), ownerUid), {
    action: "update", field: "managed_by", reason: "legacy-placeholder"
  });
  assert.deepEqual(planOwnerAttribution("gallery_albums", document("gallery_albums/a", {
    created_by: stringField("migration"),
    managed_by: stringField("")
  }), ownerUid), {
    action: "update", field: "managed_by", reason: "empty-legacy-management"
  });
  assert.deepEqual(planOwnerAttribution("articles", document("articles/a", {
    author_id: stringField("another-staff-uid"),
    managed_by: stringField("existing-staff")
  }), ownerUid), { action: "skip", reason: "existing-management" });
  assert.deepEqual(planOwnerAttribution("articles", document("articles/a", {
    managed_by: stringField(ownerUid)
  }), ownerUid), { action: "skip", reason: "already-owner" });
});

test("malformed management ownership values are skipped and never planned for update", () => {
  const malformedValues = [
    { nullValue: null },
    { integerValue: "12" },
    { booleanValue: true },
    { mapValue: { fields: {} } },
    { arrayValue: { values: [] } },
    { stringValue: 12 },
    "migration",
    null
  ];
  for (const value of malformedValues) {
    for (const collection of ["articles", "gallery", "gallery_albums"]) {
      const fields = {
        managed_by: value,
        author_id: stringField("existing-staff"),
        uploaded_by: stringField("existing-staff"),
        created_by: stringField("existing-staff"),
        public_id: stringField(`school/gallery/${ownerUid}/photo-1`)
      };
      assert.deepEqual(planOwnerAttribution(collection, document(`${collection}/a`, fields), ownerUid), {
        action: "skip", reason: "malformed-management"
      });
    }
  }
});

test("gallery folder evidence is conservative and only supports management ownership", () => {
  assert.equal(isInOwnerGalleryFolder(`school/gallery/${ownerUid}/photo-1`, ownerUid), true);
  assert.equal(isInOwnerGalleryFolder("school/gallery/another-user/photo-1", ownerUid), false);
  assert.equal(isInOwnerGalleryFolder(`school/gallery/${ownerUid}/../photo-1`, ownerUid), false);
  assert.deepEqual(planOwnerAttribution("gallery", document("gallery/p", {
    uploaded_by: stringField("migration"),
    managed_by: stringField("migration"),
    public_id: stringField(`school/gallery/${ownerUid}/photo-1`)
  }), ownerUid), { action: "update", field: "managed_by", reason: "legacy-placeholder" });
  assert.deepEqual(planOwnerAttribution("gallery", document("gallery/p", {
    uploaded_by: stringField("existing-staff"),
    public_id: stringField(`school/gallery/${ownerUid}/photo-1`)
  }), ownerUid), { action: "update", field: "managed_by", reason: "missing-management" });
  assert.deepEqual(planOwnerAttribution("gallery", document("gallery/p", {
    uploaded_by: stringField("migration"),
    managed_by: stringField("migration"),
    public_id: stringField("school/gallery/another-user/photo-1")
  }), ownerUid), { action: "skip", reason: "cloudinary-folder-does-not-match-owner" });
});

test("gallery records with malformed or missing public_id values are never eligible", () => {
  const malformedPublicIds = [
    undefined,
    { nullValue: null },
    { integerValue: "1" },
    stringField(""),
    stringField(`school/gallery/${ownerUid}/../photo`),
    stringField(`school/gallery/${ownerUid}/bad id`)
  ];
  for (const publicId of malformedPublicIds) {
    const fields = { managed_by: stringField("migration") };
    if (publicId !== undefined) fields.public_id = publicId;
    assert.deepEqual(planOwnerAttribution("gallery", document("gallery/p", fields), ownerUid), {
      action: "skip", reason: "malformed-public-id"
    });
    const missingManagementFields = { public_id: publicId };
    if (publicId === undefined) missingManagementFields.public_id = undefined;
    assert.deepEqual(planOwnerAttribution("gallery", document("gallery/p", missingManagementFields), ownerUid), {
      action: "skip", reason: "malformed-public-id"
    });
  }
});

test("migration audit fields keep the established audit_logs structure and validate details", () => {
  const summary = {
    updated: { articles: 1, gallery: 2, gallery_albums: 3 },
    skipped: 4,
    failed: 5
  };
  const fields = buildContentOwnerMigrationAuditFields({
    ownerUid,
    summary,
    timestamp: "2026-01-02T03:04:05.000Z"
  });
  assert.deepEqual(Object.keys(fields).sort(), [
    "action", "actor_role", "actor_uid", "created_at", "details", "entity", "entity_id"
  ]);
  assert.equal(fields.actor_uid.stringValue, ownerUid);
  assert.equal(fields.actor_role.stringValue, "owner");
  assert.equal(fields.action.stringValue, "content_owner_migration");
  assert.equal(fields.entity.stringValue, "content_ownership");
  assert.equal(fields.entity_id.stringValue, "initial-owner-management");
  assert.equal(fields.created_at.timestampValue, "2026-01-02T03:04:05.000Z");
  assert.deepEqual(fields.details.mapValue.fields, {
    articles_updated: { integerValue: "1" },
    gallery_updated: { integerValue: "2" },
    albums_updated: { integerValue: "3" },
    skipped: { integerValue: "4" },
    failed: { integerValue: "5" }
  });
  assert.throws(() => buildContentOwnerMigrationAuditFields({ ownerUid: "bad uid", summary }), /invalid for audit/);
  assert.throws(() => buildContentOwnerMigrationAuditFields({
    ownerUid,
    summary: { ...summary, failed: -1 }
  }), /audit detail failed is invalid/);
  assert.throws(() => buildContentOwnerMigrationAuditFields({
    ownerUid,
    summary: { ...summary, skipped: "4" }
  }), /audit detail skipped is invalid/);
  assert.throws(() => buildContentOwnerMigrationAuditFields({ ownerUid }), /audit detail articles_updated is invalid/);
});

function migrationFixture({ auditStatus = 200 } = {}) {
  const writes = [];
  const documents = {
    articles: [
      document("articles/legacy", {
        author_id: stringField("migration"), author_name: stringField("School"),
        managed_by: stringField("migration")
      }),
      document("articles/assigned", {
        author_id: stringField("existing-staff"), author_name: stringField("Existing Staff"),
        managed_by: stringField("existing-staff")
      }),
      document("articles/missing-creator", {
        author_name: stringField("School")
      })
    ],
    gallery: [
      document("gallery/legacy", {
        uploaded_by: stringField("migration"), managed_by: stringField(""),
        public_id: stringField(`school/gallery/${ownerUid}/existing-photo`)
      }),
      document("gallery/other-folder", {
        uploaded_by: stringField("migration"), managed_by: stringField("migration"),
        public_id: stringField("school/gallery/existing-staff/photo")
      }),
      document("gallery/missing-creator", {
        managed_by: stringField("migration"),
        public_id: stringField(`school/gallery/${ownerUid}/second-photo`)
      })
    ],
    gallery_albums: [
      document("gallery_albums/legacy", {
        created_by: stringField("migration"), managed_by: stringField("migration")
      }),
      document("gallery_albums/assigned", {
        created_by: stringField("existing-staff"), managed_by: stringField("existing-staff")
      })
    ]
  };
  const fetcher = async (input, options = {}) => {
    const url = new URL(input);
    const path = decodeURIComponent(url.pathname);
    if (options.method === "PATCH" || options.method === "POST") {
      writes.push({ url, options });
      if (options.method === "POST" && path.endsWith("/documents/audit_logs")) {
        return response(auditStatus, {});
      }
      return response(200, {});
    }
    if (path.endsWith("/documents/teachers/owner-test-uid")) {
      return response(200, { fields: {
        uid: stringField(ownerUid), role: stringField("owner"), is_active: { booleanValue: true }
      } });
    }
    if (path.endsWith("/documents/platform_state/ownership")) {
      return response(200, { fields: { owner_uid: stringField(ownerUid) } });
    }
    if (path.endsWith("/documents/platform_state/owner_bootstrap")) {
      return response(200, { fields: {
        owner_uid: stringField(ownerUid), completed: { booleanValue: true }
      } });
    }
    for (const collection of Object.keys(documents)) {
      if (path.endsWith(`/documents/${collection}`)) {
        return response(200, { documents: documents[collection] });
      }
    }
    throw new Error(`Unexpected mock request: ${options.method || "GET"} ${path}`);
  };
  const authRequest = async (requestEnv, method, body) => {
    assert.equal(requestEnv.FIREBASE_API_KEY, env.FIREBASE_API_KEY);
    assert.equal(method, "lookup");
    assert.deepEqual(body, { localId: [ownerUid] });
    return { users: [{ localId: ownerUid, customAttributes: '{"role":"owner"}' }] };
  };
  return { fetcher, authRequest, writes, documents };
}

test("dry-run reports candidate records without issuing any writes", async () => {
  const fixture = migrationFixture();
  const summary = await runOwnerContentMigration({
    env,
    args: ["--dry-run"],
    fetcher: fixture.fetcher,
    getAccessToken: async () => "mock-access-token",
    authRequest: fixture.authRequest
  });

  assert.equal(summary.mode, "dry-run");
  assert.equal(summary.wouldUpdate, 5);
  assert.equal(summary.skipped, 3);
  assert.equal(summary.failed, 0);
  assert.equal(fixture.writes.length, 0);
  assert.ok(summary.records.every((record) => record.action !== "update" || record.field === "managed_by"));
});

test("apply conditionally changes only managed_by and leaves creator attribution unchanged", async () => {
  const fixture = migrationFixture();
  const summary = await runOwnerContentMigration({
    env,
    args: [
      "--apply",
      `--confirm-project=${projectId}`,
      `--confirm-owner=${ownerUid}`,
      "--allow-live"
    ],
    fetcher: fixture.fetcher,
    getAccessToken: async () => "mock-access-token",
    authRequest: fixture.authRequest
  });

  const patches = fixture.writes.filter((write) => write.options.method === "PATCH");
  const audit = fixture.writes.find((write) => write.options.method === "POST");
  assert.equal(summary.mode, "apply");
  assert.equal(summary.outcome, "completed");
  assert.equal(summary.updated.articles, 2);
  assert.equal(summary.updated.gallery, 2);
  assert.equal(summary.updated.gallery_albums, 1);
  assert.equal(summary.updatedTotal, 5);
  assert.equal(summary.dataUpdatesApplied, true);
  assert.equal(summary.failed, 0);
  assert.equal(summary.auditWritten, true);
  assert.equal(summary.partialSuccess, false);
  assert.equal(patches.length, 5);
  assert.ok(patches.every((write) => write.url.searchParams.get("currentDocument.updateTime")));
  const patchedFields = patches.map((write) => write.url.searchParams.get("updateMask.fieldPaths"));
  assert.deepEqual(patchedFields, [
    "managed_by", "managed_by", "managed_by", "managed_by", "managed_by"
  ]);
  for (const write of patches) {
    const body = JSON.parse(write.options.body);
    assert.deepEqual(Object.keys(body.fields), ["managed_by"]);
    assert.equal(body.fields.managed_by.stringValue, ownerUid);
    for (const creatorField of ["author_id", "author_name", "uploaded_by", "created_by"]) {
      assert.equal(Object.prototype.hasOwnProperty.call(body.fields, creatorField), false);
    }
  }
  const patchedIds = patches.map((write) => decodeURIComponent(write.url.pathname).split("/").pop()).sort();
  assert.deepEqual(patchedIds, [
    "gallery/missing-creator", "gallery/legacy", "gallery_albums/legacy",
    "articles/legacy", "articles/missing-creator"
  ].map((path) => path.split("/").pop()).sort());
  assert.ok(audit);
  assert.equal(JSON.parse(audit.options.body).fields.action.stringValue, "content_owner_migration");
  assert.equal(summary.records.filter((record) => record.action === "updated").length, 5);
  const byId = (collection, id) => fixture.documents[collection].find((item) => item.name.endsWith(`/${id}`));
  assert.deepEqual(byId("articles", "legacy").fields.author_id, stringField("migration"));
  assert.deepEqual(byId("articles", "legacy").fields.author_name, stringField("School"));
  assert.deepEqual(byId("articles", "assigned").fields.author_id, stringField("existing-staff"));
  assert.equal(Object.prototype.hasOwnProperty.call(byId("articles", "missing-creator").fields, "author_id"), false);
  assert.deepEqual(byId("gallery", "legacy").fields.uploaded_by, stringField("migration"));
  assert.deepEqual(byId("gallery", "other-folder").fields.uploaded_by, stringField("migration"));
  assert.equal(Object.prototype.hasOwnProperty.call(byId("gallery", "missing-creator").fields, "uploaded_by"), false);
  assert.deepEqual(byId("gallery_albums", "legacy").fields.created_by, stringField("migration"));
  assert.deepEqual(byId("gallery_albums", "assigned").fields.created_by, stringField("existing-staff"));
  assert.equal(summary.records.some((record) => record.id === "assigned" && record.action === "skip"), true);
});

test("existing staff management assignments are preserved and missing creator fields stay missing", async () => {
  const fixture = migrationFixture();
  await runOwnerContentMigration({
    env,
    args: [
      "--apply",
      `--confirm-project=${projectId}`,
      `--confirm-owner=${ownerUid}`,
      "--allow-live"
    ],
    fetcher: fixture.fetcher,
    getAccessToken: async () => "mock-access-token",
    authRequest: fixture.authRequest
  });
  const patches = fixture.writes.filter((write) => write.options.method === "PATCH");
  const patchedPaths = patches.map((write) => decodeURIComponent(write.url.pathname));
  assert.equal(patchedPaths.some((path) => path.endsWith("/articles/assigned")), false);
  assert.equal(patchedPaths.some((path) => path.endsWith("/gallery_albums/assigned")), false);
  assert.equal(patchedPaths.some((path) => path.endsWith("/gallery/other-folder")), false);
  const missingCreatorPatch = patches.find((write) =>
    decodeURIComponent(write.url.pathname).endsWith("/articles/missing-creator"));
  assert.ok(missingCreatorPatch);
  assert.deepEqual(Object.keys(JSON.parse(missingCreatorPatch.options.body).fields), ["managed_by"]);
});

test("audit failure after successful updates reports partial success and does not imply rollback", async () => {
  const fixture = migrationFixture({ auditStatus: 500 });
  const summary = await runOwnerContentMigration({
    env,
    args: [
      "--apply",
      `--confirm-project=${projectId}`,
      `--confirm-owner=${ownerUid}`,
      "--allow-live"
    ],
    fetcher: fixture.fetcher,
    getAccessToken: async () => "mock-access-token",
    authRequest: fixture.authRequest
  });

  assert.equal(summary.updated.articles, 2);
  assert.equal(summary.updated.gallery, 2);
  assert.equal(summary.updated.gallery_albums, 1);
  assert.equal(summary.updatedTotal, 5);
  assert.equal(summary.dataUpdatesApplied, true);
  assert.equal(summary.auditWritten, false);
  assert.equal(summary.partialSuccess, true);
  assert.equal(summary.outcome, "updates-applied-audit-failed");
  assert.equal(summary.failed, 1);
  assert.match(summary.auditError, /HTTP 500/);
  assert.match(summary.warning, /NOT rolled back/);
  assert.equal(fixture.writes.filter((write) => write.options.method === "PATCH").length, 5);
  assert.equal(summary.records.filter((record) => record.action === "updated").length, 5);
});

test("apply is blocked without explicit project, Owner, and live-target confirmations", async () => {
  const cases = [
    ["--apply"],
    ["--apply", "--confirm-project=wrong-project", `--confirm-owner=${ownerUid}`, "--allow-live"],
    ["--apply", `--confirm-project=${projectId}`, "--confirm-owner=wrong-owner", "--allow-live"],
    ["--apply", `--confirm-project=${projectId}`, `--confirm-owner=${ownerUid}`]
  ];
  for (const args of cases) {
    const fixture = migrationFixture();
    await assert.rejects(runOwnerContentMigration({
      env,
      args,
      fetcher: fixture.fetcher,
      getAccessToken: async () => "mock-access-token",
      authRequest: fixture.authRequest
    }), /confirm-project|confirm-owner|allow-live/);
    assert.equal(fixture.writes.length, 0);
  }
  const fixture = migrationFixture();
  await assert.rejects(runOwnerContentMigration({
    env,
    args: ["--dry-run", "--apply"],
    fetcher: fixture.fetcher,
    getAccessToken: async () => "mock-access-token",
    authRequest: fixture.authRequest
  }), /either --dry-run or --apply/);
  assert.equal(fixture.writes.length, 0);
});
