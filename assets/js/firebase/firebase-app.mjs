const SDK_VERSION = "13.5.1";
const CDN = `https://www.gstatic.com/firebasejs/${SDK_VERSION}`;
const FIRESTORE_DATABASE_ID = "(default)";
let servicesPromise;

export function readFirebaseConfig(config = globalThis.NAG_BK_FIREBASE_CONFIG || {}) {
  const required = ["apiKey", "authDomain", "projectId", "appId"];
  if (!required.every((key) => typeof config[key] === "string" && config[key].trim())) {
    throw new Error("Firebase is not configured. Fill in assets/js/firebase/config.js.");
  }
  return config;
}

export function isFirebaseConfigured(config = globalThis.NAG_BK_FIREBASE_CONFIG || {}) {
  try { readFirebaseConfig(config); return true; } catch { return false; }
}

export function getFirebaseServices(config = globalThis.NAG_BK_FIREBASE_CONFIG || {}) {
  if (!servicesPromise) {
    servicesPromise = (async () => {
      const cfg = readFirebaseConfig(config);
      const [appSdk, authSdk, firestoreSdk] = await Promise.all([
        import(`${CDN}/firebase-app.js`),
        import(`${CDN}/firebase-auth.js`),
        import(`${CDN}/firebase-firestore.js`)
      ]);
      const app = appSdk.getApps().find((item) => item.name === "naggalama") ||
        appSdk.initializeApp({
          apiKey: cfg.apiKey,
          authDomain: cfg.authDomain,
          projectId: cfg.projectId,
          appId: cfg.appId
        }, "naggalama");
      const auth = authSdk.getAuth(app);
      const db = firestoreSdk.getFirestore(app, FIRESTORE_DATABASE_ID);
      if (cfg.useEmulators) {
        authSdk.connectAuthEmulator(auth, cfg.authEmulatorUrl || "http://127.0.0.1:9099", { disableWarnings: true });
        firestoreSdk.connectFirestoreEmulator(db, cfg.firestoreEmulatorHost || "127.0.0.1", cfg.firestoreEmulatorPort || 8080);
      }
      return { app, auth, db, authSdk, firestoreSdk, config: cfg, firestoreDatabaseId: FIRESTORE_DATABASE_ID };
    })().catch((error) => { servicesPromise = null; throw error; });
  }
  return servicesPromise;
}
