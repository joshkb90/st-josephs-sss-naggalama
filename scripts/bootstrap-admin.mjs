import { pathToFileURL } from "node:url";
import { adminAuthRequest, googleAccessToken } from "../cloudflare/worker.mjs";

function string(value) { return { stringValue: String(value) }; }
function boolean(value) { return { booleanValue: Boolean(value) }; }
function map(fields) { return { mapValue: { fields } }; }

function firestoreUrl(env, path) {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(env.FIREBASE_PROJECT_ID)}/databases/(default)/documents/${path}`;
}

function apiUrl(env, method) {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(env.FIREBASE_PROJECT_ID)}/databases/(default)/documents:${method}?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`;
}

function documentName(env, path) {
  return `projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/${path}`;
}

function valueOf(document, field) {
  const value = document?.fields?.[field];
  return value?.stringValue ?? value?.booleanValue ?? value?.integerValue ?? value?.timestampValue;
}

async function readDocument(env, path, transaction, accessToken, fetcher) {
  const query = new URLSearchParams({ key: env.FIREBASE_API_KEY });
  if (transaction) query.set("transaction", transaction);
  const response = await fetcher(`${firestoreUrl(env, path)}?${query}`, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("A bootstrap ownership record could not be read.");
  return response.json();
}

async function runOwnerQuery(env, transaction, accessToken, fetcher) {
  const response = await fetcher(apiUrl(env, "runQuery"), {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: "teachers" }],
        where: { fieldFilter: { field: { fieldPath: "role" }, op: "EQUAL", value: string("owner") } }
      },
      transaction
    })
  });
  if (!response.ok) throw new Error("Existing Owner profiles could not be checked.");
  return (await response.json()).map((item) => item.document).filter(Boolean);
}

function createWrite(env, path, fields) {
  return {
    update: { name: documentName(env, path), fields },
    currentDocument: { exists: false }
  };
}

async function createAuditWrite(env, uid, timestamp) {
  const id = `owner-bootstrap-${crypto.randomUUID()}`;
  return createWrite(env, `audit_logs/${id}`, {
    actor_uid: string(uid),
    action: string("initial_owner_bootstrap"),
    entity: string("ownership"),
    entity_id: string(uid),
    details: map({
      receiving_account_uid: string(uid),
      outcome: string("completed"),
      bootstrap_type: string("initial_owner")
    }),
    created_at: { timestampValue: timestamp }
  });
}

async function commit(env, transaction, writes, accessToken, fetcher) {
  const response = await fetcher(apiUrl(env, "commit"), {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ transaction, writes })
  });
  if (!response.ok) throw new Error("The initial Owner records could not be committed.");
  return response.json().catch(() => ({}));
}

export async function bootstrapOwner(uid, {
  env = process.env,
  fetcher = fetch,
  getAccessToken = googleAccessToken,
  authRequest = adminAuthRequest
} = {}) {
  const required = [
    "FIREBASE_PROJECT_ID", "BOOTSTRAP_CONFIRM_PROJECT_ID", "FIREBASE_API_KEY",
    "FIREBASE_SERVICE_ACCOUNT_EMAIL", "FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY"
  ];
  const missing = required.filter((key) => !env[key]);
  if (missing.length) throw new Error(`Missing secure local bootstrap configuration: ${missing.join(", ")}`);
  if (env.BOOTSTRAP_CONFIRM_PROJECT_ID !== env.FIREBASE_PROJECT_ID) {
    throw new Error("Bootstrap project confirmation must exactly match FIREBASE_PROJECT_ID.");
  }
  if (typeof uid !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(uid)) {
    throw new Error("Provide the Firebase Authentication UID created in the Firebase Console.");
  }

  const accessToken = await getAccessToken(env, fetcher);
  const result = await authRequest(env, "lookup", { localId: [uid] }, accessToken, fetcher);
  const user = (result.users || []).find((item) => item.localId === uid);
  if (!user || user.disabled === true) throw new Error("The Firebase Authentication account is missing or disabled.");

  let priorClaims = {};
  if (user.customAttributes) {
    try { priorClaims = JSON.parse(user.customAttributes); }
    catch { throw new Error("The selected account has invalid custom claims; repair it before bootstrapping."); }
    if (!priorClaims || typeof priorClaims !== "object" || Array.isArray(priorClaims)) {
      throw new Error("The selected account has invalid custom claims; repair it before bootstrapping.");
    }
  }

  const transactionResponse = await fetcher(apiUrl(env, "beginTransaction"), {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ options: { readWrite: {} } })
  });
  if (!transactionResponse.ok) throw new Error("The bootstrap transaction could not be started.");
  const { transaction } = await transactionResponse.json();
  if (!transaction) throw new Error("The bootstrap service returned no transaction.");

  const [bootstrapMarker, ownership, profile, owners] = await Promise.all([
    readDocument(env, "platform_state/owner_bootstrap", transaction, accessToken, fetcher),
    readDocument(env, "platform_state/ownership", transaction, accessToken, fetcher),
    readDocument(env, `teachers/${encodeURIComponent(uid)}`, transaction, accessToken, fetcher),
    runOwnerQuery(env, transaction, accessToken, fetcher)
  ]);
  if (bootstrapMarker || ownership || owners.length) {
    throw new Error("Initial Owner bootstrap is permanently closed because an Owner or bootstrap marker already exists.");
  }
  if (profile) throw new Error("The selected Firebase account already has a staff profile; reconcile it manually before bootstrap.");

  const now = new Date().toISOString();
  const email = String(user.email || "").trim().toLowerCase();
  const displayName = String(user.displayName || email || "Platform Owner").trim().slice(0, 100);
  if (!email || displayName.length < 2) throw new Error("The Firebase account needs a valid email and display name.");
  await authRequest(env, "update", {
    localId: uid,
    customAttributes: JSON.stringify({ ...priorClaims, role: "owner" })
  }, accessToken, fetcher);

  const writes = [
    createWrite(env, `teachers/${encodeURIComponent(uid)}`, {
      uid: string(uid), email: string(email), display_name: string(displayName),
      role: string("owner"), is_active: boolean(true),
      created_at: { timestampValue: now }, updated_at: { timestampValue: now }
    }),
    createWrite(env, "platform_state/ownership", {
      owner_uid: string(uid), version: { integerValue: "1" },
      created_at: { timestampValue: now }, updated_at: { timestampValue: now },
      bootstrap_type: string("initial")
    }),
    createWrite(env, "platform_state/owner_bootstrap", {
      owner_uid: string(uid), completed: boolean(true), completed_at: { timestampValue: now }
    }),
    await createAuditWrite(env, uid, now)
  ];

  try {
    await commit(env, transaction, writes, accessToken, fetcher);
  } catch (error) {
    let commitOutcome = "unknown";
    try {
      const currentMarker = await readDocument(env, "platform_state/owner_bootstrap", "", accessToken, fetcher);
      commitOutcome = currentMarker
        && valueOf(currentMarker, "owner_uid") === uid
        && valueOf(currentMarker, "completed") === true
        ? "committed" : "not-committed";
    } catch { /* Keep staged claims when the transaction outcome cannot be verified. */ }
    if (commitOutcome === "not-committed") {
      await authRequest(env, "update", {
        localId: uid,
        customAttributes: JSON.stringify(priorClaims)
      }, accessToken, fetcher);
    }
    throw error;
  }

  return { ok: true, uid, role: "owner", bootstrapCompleted: true };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await bootstrapOwner(process.env.BOOTSTRAP_OWNER_UID);
  console.log(JSON.stringify(result));
}
