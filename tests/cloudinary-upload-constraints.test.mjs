import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildSignedUploadForm, validateSchoolImage } from "../assets/js/firebase/cloudinary-service.mjs";

const root = new URL("../", import.meta.url);
const cloudinaryService = await readFile(new URL("assets/js/firebase/cloudinary-service.mjs", root), "utf8");
const MAX_BYTES = 8 * 1024 * 1024;

test("browser rejects images larger than 8 MB before any upload request", () => {
  const oversized = new File([new Uint8Array(MAX_BYTES + 1)], "large.jpg", { type: "image/jpeg" });
  assert.throws(() => validateSchoolImage(oversized), /no larger than 8 MB/);
  const exactLimit = new File([new Uint8Array(MAX_BYTES)], "limit.jpg", { type: "image/jpeg" });
  assert.doesNotThrow(() => validateSchoolImage(exactLimit));
});

test("browser rejects unsupported file types and non-files", () => {
  const gif = new File([new Uint8Array(4)], "image.gif", { type: "image/gif" });
  assert.throws(() => validateSchoolImage(gif), /JPEG, PNG, or WebP/);
  assert.throws(() => validateSchoolImage({ type: "image/jpeg", size: 4 }), /JPEG, PNG, or WebP/);
});

test("upload validates the file before requesting a signature or calling Cloudinary", () => {
  const start = cloudinaryService.indexOf("export async function uploadSchoolImage");
  const body = cloudinaryService.slice(start, cloudinaryService.indexOf("export async function deleteSchoolImage", start));
  const validateAt = body.indexOf("validateSchoolImage(file)");
  const signAt = body.indexOf('requestSchoolBackend("media/sign-upload"');
  const fetchAt = body.indexOf("await fetch(signed.uploadUrl");
  assert.ok(validateAt > -1 && signAt > -1 && fetchAt > -1);
  assert.ok(validateAt < signAt, "size check must run before the signature request");
  assert.ok(signAt < fetchAt, "size check must run before sending the file to Cloudinary");
});

test("browser submits all signed parameters unchanged and adds only file, api_key and signature", () => {
  const file = new File([new Uint8Array(4)], "photo.jpg", { type: "image/jpeg" });
  const signed = {
    apiKey: "public-test-key",
    signature: "test-signature",
    uploadUrl: "https://api.cloudinary.example/upload",
    parameters: {
      allowed_formats: "jpg,png,webp",
      eager: "w_1600,c_limit,q_auto",
      folder: "school/gallery/teacher-1",
      overwrite: "false",
      public_id: "teacher-1/photo-1",
      timestamp: 1700000000,
      type: "authenticated"
    }
  };
  const form = buildSignedUploadForm(file, signed);
  const entries = [...form.entries()];
  const keys = entries.map(([key]) => key);
  assert.deepEqual(keys.sort(), [
    "file", "api_key", "signature",
    ...Object.keys(signed.parameters)
  ].sort());
  for (const [key, value] of Object.entries(signed.parameters)) {
    assert.equal(form.get(key), String(value), `signed parameter ${key} must be sent unchanged`);
  }
  assert.equal(form.get("api_key"), "public-test-key");
  assert.equal(form.get("signature"), "test-signature");
  assert.equal(form.get("file") instanceof File, true);
  assert.equal(form.get("max_file_size"), null, "unsupported max_file_size must not be added");
});
