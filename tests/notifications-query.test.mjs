import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildOwnNotificationsQuery } from "../assets/js/firebase/firestore-service.mjs";

const root = new URL("../", import.meta.url);
const firestoreService = await readFile(new URL("assets/js/firebase/firestore-service.mjs", root), "utf8");
const indexes = JSON.parse(await readFile(new URL("firestore.indexes.json", root), "utf8"));

function fakeSdk() {
  return {
    collection: (db, name) => ({ kind: "collection", name }),
    where: (field, op, value) => ({ kind: "where", field, op, value }),
    orderBy: (field, direction) => ({ kind: "orderBy", field, direction }),
    limit: (count) => ({ kind: "limit", count }),
    query: (collection, ...constraints) => ({ kind: "query", collection, constraints })
  };
}

function fakeData() {
  const rows = [];
  for (let i = 0; i < 250; i++) {
    const created = new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString();
    rows.push({ id: `a-${i}`, recipient_id: "user-a", created_at: created, message: `A ${i}` });
    rows.push({ id: `b-${i}`, recipient_id: "user-b", created_at: created, message: `B ${i}` });
  }
  return rows;
}

function runQuery(rows, query) {
  const where = query.constraints.find((item) => item.kind === "where");
  const order = query.constraints.find((item) => item.kind === "orderBy");
  const limit = query.constraints.find((item) => item.kind === "limit");
  let result = rows.filter((row) => row[where.field] === where.value);
  result.sort((a, b) => (order.direction === "desc" ? -1 : 1) * a[order.field].localeCompare(b[order.field]));
  return result.slice(0, limit.count).map((row) => ({ id: row.id, data: () => row }));
}

test("notification query filters recipient, orders newest-first, and limits on the server", () => {
  const sdk = fakeSdk();
  const query = buildOwnNotificationsQuery(sdk, {}, "user-a", 5);
  const where = query.constraints.find((item) => item.kind === "where");
  const order = query.constraints.find((item) => item.kind === "orderBy");
  const limit = query.constraints.find((item) => item.kind === "limit");
  assert.equal(query.collection.name, "notifications");
  assert.deepEqual(where, { kind: "where", field: "recipient_id", op: "==", value: "user-a" });
  assert.deepEqual(order, { kind: "orderBy", field: "created_at", direction: "desc" });
  assert.equal(limit.count, 5);
});

test("notification limit is capped and invalid values fall back safely", () => {
  const sdk = fakeSdk();
  const countOf = (value) => buildOwnNotificationsQuery(sdk, {}, "user-a", value)
    .constraints.find((item) => item.kind === "limit").count;
  assert.equal(countOf(10000), 200);
  assert.equal(countOf(0), 1);
  assert.equal(countOf(-5), 1);
  assert.equal(countOf("bad"), 1);
});

test("notification query cannot return another user's records", () => {
  const rows = fakeData();
  const query = buildOwnNotificationsQuery(fakeSdk(), {}, "user-a", 10);
  const snapshotDocs = runQuery(rows, query);
  const returned = snapshotDocs.map((doc) => ({ id: doc.id, ...doc.data() }));
  assert.equal(returned.length, 10);
  assert.equal(returned.every((item) => item.recipient_id === "user-a"), true);
  assert.equal(returned.some((item) => item.recipient_id === "user-b"), false);
  const times = returned.map((item) => Date.parse(item.created_at));
  assert.deepEqual(times, [...times].sort((a, b) => b - a));
});

test("listOwnNotifications uses the bounded query and the required composite index exists", () => {
  const start = firestoreService.indexOf("export async function listOwnNotifications");
  assert.ok(start > -1);
  const body = firestoreService.slice(start, firestoreService.indexOf("export async function markNotificationRead", start));
  assert.match(body, /buildOwnNotificationsQuery\(firestoreSdk, db, user\.uid, limitCount\)/);
  assert.doesNotMatch(body, /\.sort\(|\.slice\(/,
    "sorting and limiting must happen in the Firestore query, not after retrieval");
  const index = indexes.indexes.find((item) => item.collectionGroup === "notifications");
  assert.ok(index, "notifications composite index must be declared");
  assert.deepEqual(index.fields, [
    { fieldPath: "recipient_id", order: "ASCENDING" },
    { fieldPath: "created_at", order: "DESCENDING" }
  ]);
});
