import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const loginHtml = await readFile(new URL("admin/login.html", root), "utf8");
const adminJs = await readFile(new URL("admin/assets/admin.js", root), "utf8");
const authService = await readFile(new URL("assets/js/firebase/auth-service.mjs", root), "utf8");

function loginFormMarkup() {
  const match = loginHtml.match(/<form\b[^>]*id="loginForm"[^>]*>[\s\S]*?<\/form>/i);
  assert.ok(match, "login form markup must exist");
  return match[0];
}

function inputById(form, id) {
  const match = form.match(new RegExp(`<input\\b(?=[^>]*\\bid="${id}")[^>]*>`, "i"));
  assert.ok(match, `${id} input must exist`);
  return match[0];
}

test("login form cannot serialize email or password into a URL", () => {
  const form = loginFormMarkup();
  assert.match(form, /\bmethod="post"/i);
  assert.doesNotMatch(inputById(form, "loginEmail"), /\bname\s*=/i);
  assert.doesNotMatch(inputById(form, "loginPass"), /\bname\s*=/i);
});

test("login submission is prevented before Firebase modules initialize", () => {
  const prepareIndex = adminJs.indexOf("function prepareLoginPage()");
  const callIndex = adminJs.indexOf("prepareLoginPage();");
  const bootInvocationIndex = adminJs.indexOf('if (document.readyState === "loading")');
  assert.ok(prepareIndex >= 0 && callIndex > prepareIndex && callIndex < bootInvocationIndex);
  assert.match(
    adminJs.slice(prepareIndex, callIndex),
    /form\.addEventListener\("submit",\s*function\s*\(event\)\s*\{\s*event\.preventDefault\(\);/
  );
  assert.match(adminJs, /form\.addEventListener\("submit",\s*function\s*\(e\)\s*\{\s*e\.preventDefault\(\);[\s\S]*?authApi\.signIn\(email,\s*pass,\s*function\s*\(stage\)/);
});

test("login URL query and fragment are cleared without logging their contents", () => {
  assert.match(adminJs, /window\.location\.search\s*\|\|\s*window\.location\.hash/);
  assert.match(adminJs, /window\.history\.replaceState\(null,\s*document\.title,\s*window\.location\.pathname\)/);
  assert.doesNotMatch(adminJs, /console\.(?:log|error)\([^)]*(?:email|password|location\.href)/i);
  const logger = adminJs.match(/function reportAuthFailure\(operation, error\) \{[\s\S]*?\n  \}/);
  assert.ok(logger);
  assert.match(logger[0], /error\.code/);
  assert.match(logger[0], /error\.name/);
  assert.doesNotMatch(logger[0], /error\.message|console\.error\([^)]*error\s*\)/);
});

test("file URLs fail closed with an HTTP development instruction", () => {
  assert.match(adminJs, /window\.location\.protocol\s*===\s*"file:"/);
  assert.match(adminJs, /Do not open this page directly as a file/);
  assert.match(adminJs, /http:\/\/localhost:8000\/admin\/login\.html/);
});

test("authentication service uses Firebase email/password sign-in", () => {
  assert.match(authService, /authSdk\.signInWithEmailAndPassword\(auth,\s*email\.trim\(\),\s*password\)/);
});
