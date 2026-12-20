import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const backendService = await readFile(new URL("../assets/js/firebase/backend-service.mjs", import.meta.url), "utf8");
const worker = await readFile(new URL("../cloudflare/worker.mjs", import.meta.url), "utf8");

test("ownership transfer status uses GET to match the Worker route", () => {
  const statusFunction = backendService.match(/export async function getOwnershipTransferStatus\(\) \{([\s\S]*?)\n\}/)?.[1];
  assert.ok(statusFunction, "getOwnershipTransferStatus must be defined");
  assert.match(
    statusFunction,
    /return requestSchoolBackend\("ownership\/transfer\/status",\s*\{\s*method:\s*"GET"\s*\}\);/,
    "ownership status must call the Worker with GET"
  );
  assert.match(
    worker,
    /request\.method === "GET" && url\.pathname === "\/ownership\/transfer\/status"/,
    "Worker must accept GET on /ownership/transfer/status"
  );
});
