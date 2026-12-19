import { adminAuthRequest, googleAccessToken } from "../cloudflare/worker.mjs";

const required = ["FIREBASE_PROJECT_ID", "FIREBASE_API_KEY", "BOOTSTRAP_ADMIN_EMAIL", "BOOTSTRAP_ADMIN_NAME", "BOOTSTRAP_SERVICE_ACCOUNT_EMAIL", "BOOTSTRAP_SERVICE_ACCOUNT_PRIVATE_KEY"];
const missing = required.filter((key) => !process.env[key]);
if (missing.length) throw new Error(`Set these local bootstrap variables before running: ${missing.join(", ")}`);

const email = process.env.BOOTSTRAP_ADMIN_EMAIL.trim().toLowerCase();
const displayName = process.env.BOOTSTRAP_ADMIN_NAME.trim();
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || displayName.length < 2 || displayName.length > 100) {
  throw new Error("Enter a valid first administrator email and display name.");
}

const project = {
  FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID,
  FIREBASE_API_KEY: process.env.FIREBASE_API_KEY,
  FIREBASE_SERVICE_ACCOUNT_EMAIL: process.env.BOOTSTRAP_SERVICE_ACCOUNT_EMAIL,
  FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY: process.env.BOOTSTRAP_SERVICE_ACCOUNT_PRIVATE_KEY
};
const accessToken = await googleAccessToken(project);
const password = `${Array.from(crypto.getRandomValues(new Uint8Array(40)), (byte) => byte.toString(16).padStart(2, "0")).join("")}aA1!`;
let userId;
let profileUrl;
let profileCreated = false;

try {
  const created = await adminAuthRequest(project, "create", { email, password, displayName, disabled: false }, accessToken);
  userId = created.localId;
  await adminAuthRequest(project, "update", { localId: userId, customAttributes: JSON.stringify({ role: "admin" }) }, accessToken);

  profileUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(project.FIREBASE_PROJECT_ID)}/databases/(default)/documents/teachers/${encodeURIComponent(userId)}?key=${encodeURIComponent(project.FIREBASE_API_KEY)}`;
  const now = new Date().toISOString();
  const profile = await fetch(profileUrl, {
    method: "PATCH", headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ fields: {
      uid: { stringValue: userId }, email: { stringValue: email }, display_name: { stringValue: displayName },
      role: { stringValue: "admin" }, is_active: { booleanValue: true },
      created_at: { timestampValue: now }, updated_at: { timestampValue: now }
    } })
  });
  if (!profile.ok) throw new Error("The teacher profile could not be created in Firestore.");
  profileCreated = true;
  // The random password is never shown. Fail closed if the reset email cannot
  // be sent so no account with an unknown password is left behind.
  await adminAuthRequest(project, "sendOobCode", { requestType: "PASSWORD_RESET", email }, accessToken);
  console.log(JSON.stringify({ ok: true, uid: userId, email, resetEmailSent: true }));
} catch (error) {
  if (profileCreated && profileUrl) {
    try {
      const removedProfile = await fetch(profileUrl, { method: "DELETE", headers: { Authorization: `Bearer ${accessToken}` } });
      if (!removedProfile.ok) console.error("Profile cleanup failed; remove the partial teacher profile from Firestore.");
    } catch {
      console.error("Profile cleanup failed; remove the partial teacher profile from Firestore.");
    }
  }
  if (userId) {
    try { await adminAuthRequest(project, "delete", { localId: userId }, accessToken); }
    catch { console.error("Auth cleanup failed; remove the partial bootstrap user from Firebase Authentication."); }
  }
  throw error;
}
