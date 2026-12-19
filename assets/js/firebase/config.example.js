/* Copy config.example.js to config.js and fill in the school's Firebase web
   app settings plus the Cloudflare Worker URL. Firebase web config is public;
   never put service-account keys or Cloudinary secrets here.
   For local Emulator work set useEmulators: true and workerUrl to the local
   Worker URL (for example http://127.0.0.1:8787). */
window.NAG_BK_FIREBASE_CONFIG = {
  apiKey: "YOUR_FIREBASE_WEB_API_KEY",
  authDomain: "YOUR_PROJECT_ID.firebaseapp.com",
  projectId: "YOUR_PROJECT_ID",
  storageBucket: "YOUR_PROJECT_ID.firebasestorage.app",
  messagingSenderId: "YOUR_MESSAGING_SENDER_ID",
  appId: "YOUR_FIREBASE_APP_ID",
  workerUrl: "https://YOUR_WORKER.workers.dev",
  useEmulators: false
};
