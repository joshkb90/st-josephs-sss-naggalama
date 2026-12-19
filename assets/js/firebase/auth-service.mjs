import { getFirebaseServices } from "./firebase-app.mjs";

async function getVerifiedClientSession(user, services) {
  const token = await services.authSdk.getIdTokenResult(user);
  const role = token.claims.role;
  if (!["teacher", "admin"].includes(role)) return { user, claims: token.claims, role: null, idToken: token.token };
  const profileRef = services.firestoreSdk.doc(services.db, "teachers", user.uid);
  const profileSnapshot = await services.firestoreSdk.getDoc(profileRef);
  const profile = profileSnapshot.exists() ? profileSnapshot.data() : null;
  const activeRole = profile?.is_active === true && profile?.role === role ? role : null;
  return { user, claims: token.claims, role: activeRole, idToken: token.token };
}

export async function signIn(email, password) {
  const { auth, authSdk } = await getFirebaseServices();
  if (!String(email || "").trim() || !password) throw new Error("Enter your school email and password.");
  const credential = await authSdk.signInWithEmailAndPassword(auth, email.trim(), password);
  await authSdk.getIdTokenResult(credential.user, true);
  const session = await getVerifiedClientSession(credential.user, await getFirebaseServices());
  if (!session.role) {
    await authSdk.signOut(auth);
    throw new Error("This account has no active school staff role.");
  }
  return credential.user;
}

export async function signOut() {
  const { auth, authSdk } = await getFirebaseServices();
  return authSdk.signOut(auth);
}

export async function getSession() {
  const services = await getFirebaseServices();
  const { auth, authSdk } = services;
  // Wait for Firebase Auth to restore a saved session before reading currentUser.
  if (typeof authSdk.authStateReady === "function") await authSdk.authStateReady(auth);
  const user = auth.currentUser;
  if (!user) return null;
  return getVerifiedClientSession(user, services);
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

// There is intentionally no create-user or public registration method here.
