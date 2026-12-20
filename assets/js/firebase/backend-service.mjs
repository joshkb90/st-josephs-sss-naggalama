import { getFirebaseServices } from "./firebase-app.mjs";
import { requireRole } from "./auth-service.mjs";

export async function requestSchoolBackend(path, { method = "POST", body, authenticated = true } = {}) {
  const { auth, config } = await getFirebaseServices();
  if (!config.workerUrl) throw new Error("The school backend URL is not configured.");
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (authenticated) {
    const user = auth.currentUser;
    if (!user) throw new Error("Sign in before using this school service.");
    headers.Authorization = `Bearer ${await user.getIdToken()}`;
  }
  const response = await fetch(new URL(path.replace(/^\//, ""), `${config.workerUrl.replace(/\/$/, "")}/`), {
    method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "The school backend request failed.");
  return result;
}

export async function submitSchoolEnquiry(fields) {
  const result = await requestSchoolBackend("enquiries", {
    authenticated: false,
    body: {
      name: String(fields.name || "").trim(),
      email: String(fields.email || "").trim(),
      phone: String(fields.phone || "").trim(),
      topic: String(fields.topic || "").trim(),
      message: String(fields.message || "").trim(),
      website: String(fields.website || "").trim()
    }
  });
  return result.ok === true;
}

export async function inviteStaffMember({ email, displayName, role = "editor" }) {
  await requireRole("owner", "admin");
  return requestSchoolBackend("staff/invite", { body: { email, displayName, role } });
}

export async function updateStaffMember({ uid, role, isActive }) {
  await requireRole("owner", "admin");
  const body = { uid };
  if (role !== undefined) body.role = role;
  if (isActive !== undefined) body.isActive = isActive === true;
  return requestSchoolBackend("staff/update", { body });
}

export async function initiateOwnershipTransfer({ recipientUid, confirmation }) {
  await requireRole("owner");
  return requestSchoolBackend("ownership/transfer/initiate", {
    body: { recipientUid, confirmation }
  });
}

export async function completeOwnershipTransfer({ transferId, confirmation }) {
  await requireRole("owner");
  return requestSchoolBackend("ownership/transfer/complete", {
    body: { transferId, confirmation }
  });
}

export async function getOwnershipTransferStatus() {
  await requireRole("owner");
  return requestSchoolBackend("ownership/transfer/status", { method: "GET" });
}

export async function reconcileOwnershipTransfer({ transferId, confirmation }) {
  await requireRole("owner");
  return requestSchoolBackend("ownership/transfer/reconcile", {
    body: { transferId, confirmation }
  });
}
