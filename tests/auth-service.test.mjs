import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { getSessionFailureReason, getVerifiedClientSession } from "../assets/js/firebase/auth-service.mjs";

const authService = await readFile(new URL("../assets/js/firebase/auth-service.mjs", import.meta.url), "utf8");
const firebaseApp = await readFile(new URL("../assets/js/firebase/firebase-app.mjs", import.meta.url), "utf8");
const adminJs = await readFile(new URL("../admin/assets/admin.js", import.meta.url), "utf8");

test("session diagnostic reasons identify only the failed verification stage", () => {
  assert.equal(getSessionFailureReason({ hasUser: false }), "SESSION_MISSING");
  assert.equal(getSessionFailureReason({ role: "unknown" }), "ROLE_MISSING");
  assert.equal(getSessionFailureReason({ role: "owner", profile: null }), "PROFILE_MISSING");
  assert.equal(getSessionFailureReason({ role: "owner", profile: { is_active: false, role: "owner" } }), "PROFILE_INACTIVE");
  assert.equal(getSessionFailureReason({ role: "owner", profile: { is_active: true, role: "admin" } }), "PROFILE_ROLE_MISMATCH");
  assert.equal(getSessionFailureReason({
    role: "owner", profile: { is_active: true, role: "owner" }, ownerMatches: false
  }), "OWNER_OWNERSHIP_MISMATCH");
  assert.equal(getSessionFailureReason({
    role: "owner", profile: { is_active: true, role: "owner" }, ownerMatches: true
  }), null);
});

test("getSession waits for Firebase Auth restoration before reading currentUser", () => {
  const sessionFunction = authService.match(/export async function getSession\([^)]*\) \{([\s\S]*?)\n\}/)?.[1];
  assert.ok(sessionFunction, "getSession must be defined");

  const readinessCall = sessionFunction.indexOf("await auth.authStateReady();");
  const currentUserRead = sessionFunction.indexOf("auth.currentUser");
  assert.notEqual(readinessCall, -1, "getSession must await auth.authStateReady()");
  assert.notEqual(currentUserRead, -1, "getSession must read auth.currentUser");
  assert.ok(readinessCall < currentUserRead, "Auth restoration must complete before currentUser is read");
  assert.doesNotMatch(sessionFunction, /authSdk\.authStateReady/);
});

test("signIn marks Auth, token, profile, and ownership operations before awaiting them", () => {
  const signInFunction = authService.match(/export async function signIn\([^)]*\) \{([\s\S]*?)\n\}/)?.[1];
  assert.ok(signInFunction, "signIn must be defined");
  const operations = [
    ['"firebase-services"', "await getFirebaseServices()"],
    ['"firebase-authentication"', "await authSdk.signInWithEmailAndPassword"],
    ['"forced-id-token-refresh"', "await authSdk.getIdTokenResult(credential.user, true)"],
    ['"verification-services"', "await getFirebaseServices()"],
    ['"role-rejection-signout"', "await authSdk.signOut(auth)"]
  ];
  for (const [stage, operation] of operations) {
    const stageIndex = signInFunction.indexOf(stage);
    const operationIndex = signInFunction.indexOf(operation, stageIndex);
    assert.notEqual(stageIndex, -1, `${stage} diagnostic stage must exist`);
    assert.notEqual(operationIndex, -1, `${operation} must exist`);
    assert.ok(stageIndex < operationIndex, `${stage} must be reported before ${operation}`);
  }
  assert.match(authService, /setDiagnosticStage\(onStage, "token-claims"\)/);
  assert.match(authService, /setDiagnosticStage\(onStage, "staff-profile-read"\)/);
  assert.match(authService, /setDiagnosticStage\(onStage, "owner-ownership-read"\)/);
});

test("sign-in role diagnostic is privacy-safe and follows the forced token refresh", () => {
  const signInFunction = authService.match(/export async function signIn\([^)]*\) \{([\s\S]*?)\n\}/)?.[1];
  assert.ok(signInFunction, "signIn must be defined");

  const refreshIndex = signInFunction.indexOf("const refreshedToken = await authSdk.getIdTokenResult(credential.user, true)");
  const diagnosticIndex = signInFunction.indexOf('console.error("[Naggalama portal] Temporary sign-in role diagnostic."');
  const profileVerificationIndex = signInFunction.indexOf("getVerifiedClientSession(credential.user");
  assert.ok(refreshIndex >= 0 && diagnosticIndex > refreshIndex, "role diagnostic must follow forced token refresh");
  assert.ok(profileVerificationIndex > diagnosticIndex, "role diagnostic must precede profile verification");

  const diagnostic = signInFunction.slice(diagnosticIndex, profileVerificationIndex);
  assert.match(diagnostic, /roleClaimExists:\s*Object\.prototype\.hasOwnProperty\.call\(refreshedClaims,\s*"role"\)/);
  assert.match(diagnostic, /role:\s*STAFF_ROLES\.has\(rawRole\)\s*\?\s*rawRole\s*:\s*"unknown"/);
  assert.match(diagnostic, /userAuthenticated:\s*Boolean\(auth\.currentUser\)/);
  assert.match(diagnostic, /expectedSignInCall:\s*typeof onStage === "function"/);
  assert.doesNotMatch(diagnostic, /(?:uid|email|token|password|document|credential|claims):/i);
});

test("verifier role diagnostic compares its claim with the forced-refresh role before profile lookup", () => {
  const verifier = authService.match(/async function getVerifiedClientSession\([^)]*\) \{([\s\S]*?)\n\}/)?.[1];
  assert.ok(verifier, "getVerifiedClientSession must be defined");

  const tokenReadIndex = verifier.indexOf("const token = await services.authSdk.getIdTokenResult(user)");
  const diagnosticIndex = verifier.indexOf('console.error("[Naggalama portal] Temporary verifier role diagnostic."');
  const profileReadIndex = verifier.indexOf('setDiagnosticStage(onStage, "staff-profile-read")');
  assert.ok(tokenReadIndex >= 0 && diagnosticIndex > tokenReadIndex, "diagnostic must follow the verifier token read");
  assert.ok(profileReadIndex > diagnosticIndex, "diagnostic must precede profile lookup");

  const diagnosticEndIndex = verifier.indexOf("\n    });", diagnosticIndex) + "\n    });".length;
  const diagnostic = verifier.slice(diagnosticIndex, diagnosticEndIndex);
  assert.match(diagnostic, /roleClaimExists:\s*Object\.prototype\.hasOwnProperty\.call\(token\.claims,\s*"role"\)/);
  assert.match(diagnostic, /role:\s*STAFF_ROLES\.has\(role\)\s*\?\s*role\s*:\s*"unknown"/);
  assert.match(diagnostic, /matchesForcedRefreshRole:\s*role === forcedRefreshRole/);
  assert.match(diagnostic, /profileDiagnosticWillExecute:\s*diagnoseOwnerProfileRead && role === "owner"/);
  assert.doesNotMatch(diagnostic, /(?:uid|email|token|password|document|credential|claims):/i);

  const signInFunction = authService.match(/export async function signIn\([^)]*\) \{([\s\S]*?)\n\}/)?.[1];
  assert.match(signInFunction, /getVerifiedClientSession\(credential\.user,\s*services,\s*onStage,\s*true,\s*refreshedClaims\.role\)/);
});

test("Owner profile-read boundary diagnostics cover both read outcomes without sensitive data", () => {
  const verifier = authService.match(/async function getVerifiedClientSession\([^)]*\) \{([\s\S]*?)\n\}/)?.[1];
  assert.ok(verifier, "getVerifiedClientSession must be defined");

  const catchBlock = verifier.match(/catch \(error\) \{([\s\S]*?)\n  \}/)?.[1];
  const failureDiagnostic = catchBlock?.match(/console\.error\("\[Naggalama portal\] Owner profile-read boundary\.", \{([\s\S]*?)\n      \}\);/)?.[1];
  assert.ok(failureDiagnostic, "failed reads must log the Owner profile-read boundary");
  assert.match(failureDiagnostic, /stage:\s*"owner-profile-read-failed"/);
  assert.match(failureDiagnostic, /readCompletedSuccessfully:\s*false/);
  assert.match(failureDiagnostic, /snapshotExists:\s*null/);
  assert.match(failureDiagnostic, /snapshotFromCache:\s*null/);

  const successDiagnostic = verifier.match(/console\.error\("\[Naggalama portal\] Owner profile-read boundary\.", \{([\s\S]*?)\n    \}\);/)?.[1];
  assert.ok(successDiagnostic, "successful reads must log the Owner profile-read boundary");
  assert.match(successDiagnostic, /stage:\s*"owner-profile-read-completed"/);
  assert.match(successDiagnostic, /readCompletedSuccessfully:\s*true/);
  assert.match(successDiagnostic, /snapshotExists:\s*profileSnapshot\.exists\(\)/);
  assert.match(successDiagnostic, /snapshotFromCache:\s*profileSnapshot\.metadata/);
  for (const diagnostic of [failureDiagnostic, successDiagnostic]) {
    assert.doesNotMatch(diagnostic, /(?:uid|email|token|password|document|credential|data):/i);
  }
});

test("dashboard profile diagnostic reports only whether the lookup returned null", () => {
  const profileLookup = adminJs.match(/fs\.getOwnTeacherProfile\(\)\.then\(function \(record\) \{([\s\S]*?)\n        \}\)/)?.[1];
  assert.ok(profileLookup, "dashboard profile lookup must exist");
  const diagnostic = profileLookup.match(/console\.error\("\[Naggalama portal\] Temporary dashboard profile lookup diagnostic\.", \{([\s\S]*?)\n          \}\);/)?.[1];
  assert.ok(diagnostic, "dashboard profile lookup diagnostic must exist");
  assert.match(diagnostic, /stage:\s*"dashboard-profile-lookup"/);
  assert.match(diagnostic, /profileIsNull:\s*record === null/);
  assert.doesNotMatch(diagnostic, /(?:uid|email|token|password|document|credential|data):/i);
});

test("sign-in stage diagnostics expose only allow-listed stage labels", () => {
  const reporter = adminJs.match(/function reportSignInStage\([\s\S]*?\n  \}/)?.[0];
  assert.ok(reporter, "sign-in stage reporter must exist");
  assert.match(reporter, /lastSuccessfulStage:\s*safeStage\(lastSuccessfulStage\)/);
  assert.match(reporter, /failingStage:\s*safeStage\(failingStage\)/);
  assert.doesNotMatch(reporter, /error\.message|\b(password|email|uid|claims|document)\s*:/i);
  assert.match(adminJs, /authApi\.signIn\(email,\s*pass,\s*function\s*\(stage\)/);
});

test("Owner profile diagnostics expose only approved runtime facts", () => {
  const reporter = authService.match(/function reportOwnerProfileReadDiagnostic\([\s\S]*?\n\}/)?.[0];
  assert.ok(reporter, "Owner profile diagnostic reporter must exist");
  for (const field of [
    "stage", "databaseId", "credentialUidMatchesAuthCurrentUserUid",
    "profileReferenceIdMatchesCredentialUid", "snapshotExists", "snapshotFromCache"
  ]) {
    assert.match(reporter, new RegExp(`${field}:`), `${field} must be reported`);
  }
  assert.match(reporter, /^\s+projectId,\s*$/m, "projectId must be reported");
  assert.match(reporter, /^\s+readCompletedSuccessfully\s*$/m, "read completion status must be reported");
  assert.match(reporter, /currentUser\.uid === user\.uid/);
  assert.match(reporter, /profileRef\.id === user\.uid/);
  assert.match(reporter, /snapshot\.exists\(\)/);
  assert.match(reporter, /snapshot\.metadata\.fromCache/);
  assert.match(reporter, /credentialUidMatchesAuthCurrentUserUid:\s*Boolean\(/);
  assert.match(reporter, /profileReferenceIdMatchesCredentialUid:\s*profileRef\.id === user\.uid/);
  assert.doesNotMatch(reporter, /^\s+(?:uid|email|token|document|data):/m);

  assert.match(firebaseApp, /const FIRESTORE_DATABASE_ID = "\(default\)"/);
  assert.match(firebaseApp, /getFirestore\(app,\s*FIRESTORE_DATABASE_ID\)/);
  assert.match(firebaseApp, /firestoreDatabaseId:\s*FIRESTORE_DATABASE_ID/);
});

function mockServices({ role = "owner", profile = null, ownerUid = "owner-1", readError = null } = {}) {
  const user = { uid: "owner-1", email: "owner@example.test" };
  const reads = [];
  const snapshot = (id, data, exists) => ({
    id, exists: () => exists, data: () => data,
    metadata: { fromCache: false }
  });
  const services = {
    app: { options: { projectId: "st-josephs-sss-naggalama" } },
    firestoreDatabaseId: "(default)",
    auth: { currentUser: user },
    authSdk: {
      getIdTokenResult: async () => ({ claims: role ? { role } : {}, token: "test-token" })
    },
    db: {},
    firestoreSdk: {
      doc: (_db, collection, id) => ({ collection, id }),
      getDoc: async (ref) => {
        reads.push(`${ref.collection}/${ref.id}`);
        if (readError) throw readError;
        if (ref.collection === "teachers") return snapshot(ref.id, profile, Boolean(profile));
        if (ref.collection === "platform_state" && ref.id === "ownership") {
          return snapshot(ref.id, { owner_uid: ownerUid }, Boolean(ownerUid));
        }
        throw new Error(`Unexpected read: ${ref.collection}/${ref.id}`);
      }
    }
  };
  return { user, services, reads };
}

async function quietly(run) {
  const original = console.error;
  console.error = () => {};
  try { return await run(); } finally { console.error = original; }
}

test("runtime: valid Owner claim with active Owner profile and matching ownership signs in", async () => {
  const { user, services, reads } = mockServices({
    role: "owner",
    profile: { role: "owner", is_active: true, display_name: "Owner" }
  });
  const session = await quietly(() => getVerifiedClientSession(user, services, null, true, "owner"));
  assert.equal(session.role, "owner");
  assert.equal(session.diagnosticReason, null);
  assert.deepEqual(reads, ["teachers/owner-1", "platform_state/ownership"]);
});

test("runtime: Owner profile read runs before validation and missing profile reports PROFILE_MISSING", async () => {
  const { user, services, reads } = mockServices({ role: "owner", profile: null });
  const session = await quietly(() => getVerifiedClientSession(user, services, null, true, "owner"));
  assert.equal(session.role, null);
  assert.equal(session.diagnosticReason, "PROFILE_MISSING");
  assert.ok(reads.includes("teachers/owner-1"), "the Firestore profile document must be read");
});

test("runtime: Owner profile read failure is rethrown instead of reported as PROFILE_MISSING", async () => {
  const failure = Object.assign(new Error("permission-denied"), { code: "permission-denied" });
  const { user, services } = mockServices({ role: "owner", readError: failure });
  await assert.rejects(
    quietly(() => getVerifiedClientSession(user, services, null, true, "owner")),
    (error) => error === failure
  );
});

test("runtime: invalid role claim stops before any Firestore read", async () => {
  const { user, services, reads } = mockServices({ role: "guest" });
  const session = await quietly(() => getVerifiedClientSession(user, services, null, true, "guest"));
  assert.equal(session.role, null);
  assert.equal(session.diagnosticReason, "ROLE_MISSING");
  assert.deepEqual(reads, []);
});

test("runtime: Owner with mismatched ownership document is rejected", async () => {
  const { user, services, reads } = mockServices({
    role: "owner",
    profile: { role: "owner", is_active: true },
    ownerUid: "someone-else"
  });
  const session = await quietly(() => getVerifiedClientSession(user, services, null, true, "owner"));
  assert.equal(session.role, null);
  assert.equal(session.diagnosticReason, "OWNER_OWNERSHIP_MISMATCH");
  assert.deepEqual(reads, ["teachers/owner-1", "platform_state/ownership"]);
});
