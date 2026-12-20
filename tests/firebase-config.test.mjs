import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const firebaseRc = JSON.parse(await readFile(new URL(".firebaserc", root), "utf8"));
const browserConfig = await readFile(new URL("assets/js/firebase/config.js", root), "utf8");
const workerConfig = await readFile(new URL("cloudflare/wrangler.toml", root), "utf8");

function configString(source, key) {
  const match = source.match(new RegExp(`${key}:?\\s*=?:?\\s*"([^"]+)"`));
  assert.ok(match, `${key} must be configured`);
  return match[1];
}

test("Firebase CLI, browser and Worker target the same project", () => {
  const browserProject = configString(browserConfig, "projectId");
  assert.equal(browserProject, "st-josephs-sss-naggalama");
  assert.equal(firebaseRc.projects.default, browserProject);
  assert.equal(configString(workerConfig, "FIREBASE_PROJECT_ID"), browserProject);
  assert.equal(configString(workerConfig, "FIREBASE_API_KEY"), configString(browserConfig, "apiKey"));
});

test("Worker CORS configuration includes the deployed GitHub Pages origin", () => {
  const origins = configString(workerConfig, "ALLOWED_ORIGINS").split(",");
  assert.ok(origins.includes("https://joshkb90.github.io"));
});

test("Worker targets the supplied Cloudinary cloud and persistent D1 database", () => {
  assert.equal(configString(workerConfig, "CLOUDINARY_CLOUD_NAME"), "ulrntmtx");
  assert.equal(configString(workerConfig, "ENQUIRY_RATE_MODE"), "production");
  assert.match(workerConfig, /\[\[d1_databases\]\]/);
  assert.equal(configString(workerConfig, "binding"), "ENQUIRY_RATE_DB");
  assert.equal(configString(workerConfig, "database_name"), "naggalama-enquiries");
  assert.equal(configString(workerConfig, "database_id"), "7e5f231d-969c-4767-9c71-29f969956a48");
});
