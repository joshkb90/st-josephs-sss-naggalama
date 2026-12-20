import { getFirebaseServices } from "./firebase-app.mjs";

const STAFF_ROLES = new Set(["owner", "admin", "editor"]);

export function getSessionFailureReason({ hasUser = true, role, profile, ownerMatches } = {}) {
  if (!hasUser) return "SESSION_MISSING";
  if (!STAFF_ROLES.has(role)) return "ROLE_MISSING";
  if (!profile) return "PROFILE_MISSING";
  if (profile.is_active !== true) return "PROFILE_INACTIVE";
  if (profile.role !== role) return "PROFILE_ROLE_MISMATCH";
  if (role === "owner" && ownerMatches === false) return "OWNER_OWNERSHIP_MISMATCH";
  return null;
}

function setDiagnosticStage(onStage, stage) {
  if (typeof onStage === "function") onStage(stage);
}

function reportOwnerProfileReadDiagnostic(services, user, profileRef, snapshot, readCompletedSuccessfully) {
  const currentUser = services.auth.currentUser;
  const projectId = services.app && services.app.options ? services.app.options.projectId : null;
  console.error("[Naggalama portal] Temporary Owner profile read diagnostic.", {
    stage: "owner-profile-read",
    projectId,
    databaseId: services.firestoreDatabaseId,
    credentialUidMatchesAuthCurrentUserUid: Boolean(currentUser && currentUser.uid === user.uid),
    profileReferenceIdMatchesCredentialUid: profileRef.id === user.uid,
    snapshotExists: snapshot ? snapshot.exists() : null,
    snapshotFromCache: snapshot && snapshot.metadata ? snapshot.metadata.fromCache : null,
    readCompletedSuccessfully
  });
}

export async function getVerifiedClientSession(user, services, onStage, diagnoseOwnerProfileRead = false, forcedRefreshRole) {
  setDiagnosticStage(onStage, "token-claims");
  const token = await services.authSdk.getIdTokenResult(user);
  const role = token.claims.role;
  if (diagnoseOwnerProfileRead) {
    console.error("[Naggalama portal] Temporary verifier role diagnostic.", {
      roleClaimExists: Object.prototype.hasOwnProperty.call(token.claims, "role"),
      role: STAFF_ROLES.has(role) ? role : "unknown",
      matchesForcedRefreshRole: role === forcedRefreshRole,
      profileDiagnosticWillExecute: diagnoseOwnerProfileRead && role === "owner"
    });
  }
  // Only the role claim is checked here. The staff profile is read next and
  // validated with getSessionFailureReason({ role, profile }).
  if (!STAFF_ROLES.has(role)) {
    return { user, claims: token.claims, role: null, idToken: token.token, diagnosticReason: "ROLE_MISSING" };
  }
  let diagnosticReason;
  setDiagnosticStage(onStage, "staff-profile-read");
  const profileRef = services.firestoreSdk.doc(services.db, "teachers", user.uid);
  let profileSnapshot;
  try {
    profileSnapshot = await services.firestoreSdk.getDoc(profileRef);
  } catch (error) {
    if (diagnoseOwnerProfileRead && role === "owner") {
      console.error("[Naggalama portal] Owner profile-read boundary.", {
        stage: "owner-profile-read-failed",
        readCompletedSuccessfully: false,
        snapshotExists: null,
        snapshotFromCache: null
      });
      reportOwnerProfileReadDiagnostic(services, user, profileRef, null, false);
    }
    throw error;
  }
  if (diagnoseOwnerProfileRead && role === "owner") {
    console.error("[Naggalama portal] Owner profile-read boundary.", {
      stage: "owner-profile-read-completed",
      readCompletedSuccessfully: true,
      snapshotExists: profileSnapshot.exists(),
      snapshotFromCache: profileSnapshot.metadata ? profileSnapshot.metadata.fromCache : null
    });
    reportOwnerProfileReadDiagnostic(services, user, profileRef, profileSnapshot, true);
  }
  const profile = profileSnapshot.exists() ? profileSnapshot.data() : null;
  diagnosticReason = getSessionFailureReason({ role, profile });
  if (!diagnosticReason && role === "owner") {
    setDiagnosticStage(onStage, "owner-ownership-read");
    const ownershipRef = services.firestoreSdk.doc(services.db, "platform_state", "ownership");
    const ownershipSnapshot = await services.firestoreSdk.getDoc(ownershipRef);
    const ownerMatches = ownershipSnapshot.exists() && ownershipSnapshot.data().owner_uid === user.uid;
    diagnosticReason = getSessionFailureReason({ role, profile, ownerMatches });
  }
  return { user, claims: token.claims, role: diagnosticReason ? null : role, idToken: token.token, diagnosticReason };
}

export async function signIn(email, password, onStage) {
  setDiagnosticStage(onStage, "firebase-services");
  const { auth, authSdk } = await getFirebaseServices();
  setDiagnosticStage(onStage, "input-validation");
  if (!String(email || "").trim() || !password) throw new Error("Enter your school email and password.");
  setDiagnosticStage(onStage, "firebase-authentication");
  const credential = await authSdk.signInWithEmailAndPassword(auth, email.trim(), password);
  setDiagnosticStage(onStage, "forced-id-token-refresh");
  const refreshedToken = await authSdk.getIdTokenResult(credential.user, true);
  const refreshedClaims = refreshedToken.claims || {};
  const rawRole = refreshedClaims.role;
  console.error("[Naggalama portal] Temporary sign-in role diagnostic.", {
    roleClaimExists: Object.prototype.hasOwnProperty.call(refreshedClaims, "role"),
    role: STAFF_ROLES.has(rawRole) ? rawRole : "unknown",
    userAuthenticated: Boolean(auth.currentUser),
    expectedSignInCall: typeof onStage === "function"
  });
  setDiagnosticStage(onStage, "verification-services");
  const services = await getFirebaseServices();
  const session = await getVerifiedClientSession(credential.user, services, onStage, true, refreshedClaims.role);
  setDiagnosticStage(onStage, "staff-role-validation");
  if (!session.role) {
    setDiagnosticStage(onStage, "role-rejection-signout");
    await authSdk.signOut(auth);
    setDiagnosticStage(onStage, session.diagnosticReason || "ROLE_MISSING");
    throw new Error("This account has no active school staff role.");
  }
  setDiagnosticStage(onStage, "sign-in-complete");
  return credential.user;
}

export async function signOut() {
  const { auth, authSdk } = await getFirebaseServices();
  return authSdk.signOut(auth);
}

export async function getSession(onStage) {
  setDiagnosticStage(onStage, "firebase-services");
  const services = await getFirebaseServices();
  const { auth } = services;
  // Wait for Firebase Auth to restore a saved session before reading currentUser.
  setDiagnosticStage(onStage, "auth-state-restoration");
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) return null;
  return getVerifiedClientSession(user, services, onStage);
}

export async function onSessionChanged(callback) {
  const { auth, authSdk } = await getFirebaseServices();
  return authSdk.onIdTokenChanged(auth, async (user) => {
    if (!user) return callback(null);
    try { callback(await getVerifiedClientSession(user, await getFirebaseServices())); }
    catch (error) { callback(null, error); }
  });
}

export async function requireRole(...roles) {
  const session = await getSession();
  if (!session || !roles.includes(session.role)) throw new Error("You are not authorized to perform this action.");
  return session;
}

export async function reauthenticateCurrentUser(password) {
  await requireRole("owner");
  const { auth, authSdk } = await getFirebaseServices();
  const user = auth.currentUser;
  if (!user || !user.email || !password) throw new Error("Enter your current password to confirm this sensitive action.");
  const credential = authSdk.EmailAuthProvider.credential(user.email, password);
  await authSdk.reauthenticateWithCredential(user, credential);
  await user.getIdToken(true);
}

// There is intentionally no create-user or public registration method here.
