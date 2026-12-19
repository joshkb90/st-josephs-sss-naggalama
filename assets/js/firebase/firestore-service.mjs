import { getFirebaseServices } from "./firebase-app.mjs";
import { requireRole } from "./auth-service.mjs";

export const COLLECTIONS = Object.freeze({
  articles: "articles", gallery: "gallery", galleryAlbums: "gallery_albums",
  teachers: "teachers", enquiries: "enquiries", announcements: "announcements",
  siteSettings: "site_settings", auditLogs: "audit_logs",
  articleRevisions: "article_revisions", approvalComments: "approval_comments",
  notifications: "notifications"
});

function cleanText(value, max, label) {
  const text = String(value || "").trim();
  if (!text || text.length > max) throw new Error(`${label} must be between 1 and ${max} characters.`);
  return text;
}

function optionalTimestamp(firestoreSdk, value, label) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error(`${label} must be a valid date.`);
  return firestoreSdk.Timestamp.fromDate(date);
}

function millisOf(value) {
  if (!value) return null;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (typeof value.seconds === "number") return value.seconds * 1000;
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : null;
}

export async function listPublished(collectionName, limitCount = 100) {
  const { db, firestoreSdk } = await getFirebaseServices();
  const cap = Math.min(Math.max(Number(limitCount) || 1, 1), 200);
  // Equality-only queries avoid deploying extra composite indexes, and sorting
  // happens client-side on the small published set.
  const filters = {
    [COLLECTIONS.articles]: [firestoreSdk.where("status", "==", "published")],
    [COLLECTIONS.gallery]: [firestoreSdk.where("status", "==", "published")],
    [COLLECTIONS.announcements]: [firestoreSdk.where("is_published", "==", true)]
  }[collectionName];
  if (!filters) throw new Error("This collection is not available for public listing.");
  const q = firestoreSdk.query(firestoreSdk.collection(db, collectionName), ...filters, firestoreSdk.limit(cap));
  const snapshot = await firestoreSdk.getDocs(q);
  let records = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
  if (collectionName === COLLECTIONS.gallery) {
    records = records.filter((record) => record.is_published === true)
      .sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0));
  } else if (collectionName === COLLECTIONS.articles) {
    records.sort((a, b) => (millisOf(b.published_at || b.created_at) || 0) - (millisOf(a.published_at || a.created_at) || 0));
  } else {
    const now = Date.now();
    records = records.filter((record) => {
      const starts = millisOf(record.starts_at);
      const expires = millisOf(record.expires_at);
      return (starts == null || starts <= now) && (expires == null || expires > now);
    });
    records.sort((a, b) => (millisOf(b.created_at) || 0) - (millisOf(a.created_at) || 0));
  }
  return records;
}

export async function writeAuditLog(action, entity = "", entityId = "", details = {}) {
  const { user } = await requireRole("teacher", "admin");
  const { db, firestoreSdk } = await getFirebaseServices();
  try {
    await firestoreSdk.addDoc(firestoreSdk.collection(db, COLLECTIONS.auditLogs), {
      actor_uid: user.uid,
      action: String(action || "unknown").slice(0, 80),
      entity: String(entity || "").slice(0, 80),
      entity_id: String(entityId || "").slice(0, 200),
      details: details && typeof details === "object" && !Array.isArray(details) ? details : {},
      created_at: firestoreSdk.serverTimestamp()
    });
  } catch { /* audit logging is best-effort */ }
}

export async function listTeachers() {
  await requireRole("admin");
  const { db, firestoreSdk } = await getFirebaseServices();
  const snapshot = await firestoreSdk.getDocs(firestoreSdk.query(
    firestoreSdk.collection(db, COLLECTIONS.teachers), firestoreSdk.limit(300)));
  return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
}

export async function listRecentApprovalComments(limitCount = 15) {
  const { user, role } = await requireRole("teacher", "admin");
  const { db, firestoreSdk } = await getFirebaseServices();
  const cap = Math.min(Math.max(Number(limitCount) || 1, 1), 100);
  const clauses = role === "admin" ? [] : [firestoreSdk.where("actor_id", "==", user.uid)];
  const snapshot = await firestoreSdk.getDocs(firestoreSdk.query(
    firestoreSdk.collection(db, COLLECTIONS.approvalComments), ...clauses, firestoreSdk.limit(cap)));
  return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }))
    .sort((a, b) => (millisOf(b.created_at) || 0) - (millisOf(a.created_at) || 0));
}

export async function listAuditLogs(limitCount = 150) {
  await requireRole("admin");
  const { db, firestoreSdk } = await getFirebaseServices();
  const snapshot = await firestoreSdk.getDocs(firestoreSdk.query(
    firestoreSdk.collection(db, COLLECTIONS.auditLogs),
    firestoreSdk.orderBy("created_at", "desc"),
    firestoreSdk.limit(Math.min(Math.max(Number(limitCount) || 1, 1), 300))));
  return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
}

export async function deleteEnquiry(id) {
  await requireRole("admin");
  const { db, firestoreSdk } = await getFirebaseServices();
  await firestoreSdk.deleteDoc(firestoreSdk.doc(db, COLLECTIONS.enquiries, id));
}

export async function deleteGalleryAlbum(id) {
  await requireRole("teacher", "admin");
  const { db, firestoreSdk } = await getFirebaseServices();
  await firestoreSdk.deleteDoc(firestoreSdk.doc(db, COLLECTIONS.galleryAlbums, id));
}

export async function deleteAnnouncement(id) {
  await requireRole("teacher", "admin");
  const { db, firestoreSdk } = await getFirebaseServices();
  await firestoreSdk.deleteDoc(firestoreSdk.doc(db, COLLECTIONS.announcements, id));
}

export async function setGallerySortOrder(id, sortOrder) {
  await requireRole("teacher", "admin");
  const { db, firestoreSdk } = await getFirebaseServices();
  await firestoreSdk.updateDoc(firestoreSdk.doc(db, COLLECTIONS.gallery, id), {
    sort_order: Number(sortOrder) || 0, updated_at: firestoreSdk.serverTimestamp()
  });
}

export async function listStaffRecords(collectionName, limitCount = 200) {
  const { user, role } = await requireRole("teacher", "admin");
  if (!Object.values(COLLECTIONS).includes(collectionName)) throw new Error("This record list is not supported.");
  const { db, firestoreSdk } = await getFirebaseServices();
  const clauses = [];
  if (role !== "admin") {
    const ownerField = {
      [COLLECTIONS.articles]: "author_id",
      [COLLECTIONS.gallery]: "uploaded_by",
      [COLLECTIONS.galleryAlbums]: "created_by",
      [COLLECTIONS.announcements]: "created_by",
      [COLLECTIONS.articleRevisions]: "edited_by",
      [COLLECTIONS.approvalComments]: "actor_id",
      [COLLECTIONS.notifications]: "recipient_id"
    }[collectionName];
    if (!ownerField) throw new Error("This record list is restricted to administrators.");
    clauses.push(firestoreSdk.where(ownerField, "==", user.uid));
  }
  clauses.push(firestoreSdk.limit(Math.min(Math.max(Number(limitCount) || 1, 1), 300)));
  const snapshot = await firestoreSdk.getDocs(firestoreSdk.query(firestoreSdk.collection(db, collectionName), ...clauses));
  return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
}

export async function saveArticle(input, existingId = null) {
  const { user } = await requireRole("teacher", "admin");
  const { db, firestoreSdk } = await getFirebaseServices();
  const data = {
    title: cleanText(input.title, 180, "Title"),
    slug: cleanText(input.slug, 180, "Slug").toLowerCase().replace(/[^a-z0-9-]/g, "-"),
    excerpt: String(input.excerpt || "").trim().slice(0, 500),
    content: cleanText(input.content, 100000, "Article content"),
    category: cleanText(input.category || "School News", 80, "Category"),
    featured_image_url: String(input.featured_image_url || "").slice(0, 2048),
    updated_at: firestoreSdk.serverTimestamp()
  };
  if (!existingId) {
    data.author_id = user.uid;
    data.author_name = user.displayName || user.email || "School Staff";
    data.status = "draft";
    data.created_at = firestoreSdk.serverTimestamp();
    const ref = await firestoreSdk.addDoc(firestoreSdk.collection(db, COLLECTIONS.articles), data);
    return { id: ref.id, ...data };
  }
  await firestoreSdk.updateDoc(firestoreSdk.doc(db, COLLECTIONS.articles, existingId), data);
  return { id: existingId, ...data };
}

export async function submitArticle(id) {
  await requireRole("teacher", "admin");
  const { db, firestoreSdk } = await getFirebaseServices();
  await firestoreSdk.updateDoc(firestoreSdk.doc(db, COLLECTIONS.articles, id), {
    status: "submitted", submitted_at: firestoreSdk.serverTimestamp(), updated_at: firestoreSdk.serverTimestamp()
  });
}

export async function deleteArticle(id) {
  await requireRole("teacher", "admin");
  const { db, firestoreSdk } = await getFirebaseServices();
  await firestoreSdk.deleteDoc(firestoreSdk.doc(db, COLLECTIONS.articles, id));
}

export async function moderateArticle(id, decision, note = "") {
  const { user } = await requireRole("admin");
  const allowed = {
    under_review: "under_review", approve: "approved", publish: "published",
    request_changes: "changes_requested", reject: "rejected", unpublish: "approved",
    archive: "archived", restore: "draft"
  };
  if (!allowed[decision]) throw new Error("Unsupported moderation action.");
  const { db, firestoreSdk } = await getFirebaseServices();
  const ref = firestoreSdk.doc(db, COLLECTIONS.articles, id);
  await firestoreSdk.runTransaction(db, async (tx) => {
    const current = await tx.get(ref);
    if (!current.exists()) throw new Error("Article not found.");
    const previous = current.data();
    if (decision === "publish" && previous.status !== "approved") {
      throw new Error("Approve the article before publishing it.");
    }
    tx.update(ref, { status: allowed[decision], is_published: decision === "publish", published_at: decision === "publish" ? firestoreSdk.serverTimestamp() : null, updated_at: firestoreSdk.serverTimestamp() });
    const comment = firestoreSdk.doc(firestoreSdk.collection(db, COLLECTIONS.approvalComments));
    tx.set(comment, { article_id: id, actor_id: user.uid, action: decision, note: String(note).slice(0, 1000), created_at: firestoreSdk.serverTimestamp(), previous_status: previous.status || "draft" });
  });
}

export async function saveGalleryRecord(upload, metadata = {}, existingId = null) {
  const { user } = await requireRole("teacher", "admin");
  const { db, firestoreSdk } = await getFirebaseServices();
  const now = firestoreSdk.serverTimestamp();
  const data = {
    title: String(metadata.title || "School photograph").trim().slice(0, 180),
    caption: String(metadata.caption || "").trim().slice(0, 300),
    description: String(metadata.description || "").trim().slice(0, 1000),
    album_id: metadata.album_id || null, updated_at: now
  };
  if (existingId) {
    await firestoreSdk.updateDoc(firestoreSdk.doc(db, COLLECTIONS.gallery, existingId), data);
  } else {
    if (!upload?.public_id || !upload?.format) throw new Error("A completed signed Cloudinary upload is required.");
    Object.assign(data, {
      public_id: upload.public_id, format: upload.format, asset_id: upload.asset_id || "",
      uploaded_by: user.uid, created_at: now, status: "draft", is_published: false
    });
    const ref = await firestoreSdk.addDoc(firestoreSdk.collection(db, COLLECTIONS.gallery), data);
    data.id = ref.id;
  }
  return data;
}

export async function submitGalleryRecord(id) {
  const { user } = await requireRole("teacher", "admin");
  const { db, firestoreSdk } = await getFirebaseServices();
  const photo = firestoreSdk.doc(db, COLLECTIONS.gallery, id);
  await firestoreSdk.runTransaction(db, async (tx) => {
    tx.update(photo, { status: "submitted", updated_at: firestoreSdk.serverTimestamp() });
    const comment = firestoreSdk.doc(firestoreSdk.collection(db, COLLECTIONS.approvalComments));
    tx.set(comment, { photo_id: id, actor_id: user.uid, action: "submitted", note: "", created_at: firestoreSdk.serverTimestamp() });
  });
}

export async function publishGalleryRecord(id, consentConfirmed) {
  const { user } = await requireRole("admin");
  if (consentConfirmed !== true) throw new Error("Confirm school permission and student consent before publishing.");
  const { db, firestoreSdk } = await getFirebaseServices();
  const photo = firestoreSdk.doc(db, COLLECTIONS.gallery, id);
  await firestoreSdk.runTransaction(db, async (tx) => {
    const current = await tx.get(photo);
    if (!current.exists()) throw new Error("Gallery image not found.");
    if (current.data().status !== "approved") throw new Error("Approve the gallery image before publishing it.");
    tx.update(photo, {
      status: "published", is_published: true, published_at: firestoreSdk.serverTimestamp(),
      consent_confirmed_at: firestoreSdk.serverTimestamp(), consent_confirmed_by: user.uid
    });
    const comment = firestoreSdk.doc(firestoreSdk.collection(db, COLLECTIONS.approvalComments));
    tx.set(comment, { photo_id: id, actor_id: user.uid, action: "published", note: "", created_at: firestoreSdk.serverTimestamp() });
  });
}

export async function reviewGalleryRecord(id, action, note = "") {
  const { user } = await requireRole("admin");
  const statuses = { under_review: "under_review", approve: "approved", request_changes: "changes_requested", reject: "rejected", archive: "archived", restore: "draft", unpublish: "approved" };
  if (!statuses[action]) throw new Error("Unsupported gallery review action.");
  const { db, firestoreSdk } = await getFirebaseServices();
  const photo = firestoreSdk.doc(db, COLLECTIONS.gallery, id);
  await firestoreSdk.runTransaction(db, async (tx) => {
    const current = await tx.get(photo);
    if (!current.exists()) throw new Error("Gallery image not found.");
    const previous = current.data();
    tx.update(photo, {
      status: statuses[action], is_published: false,
      published_at: null, updated_at: firestoreSdk.serverTimestamp()
    });
    const comment = firestoreSdk.doc(firestoreSdk.collection(db, COLLECTIONS.approvalComments));
    tx.set(comment, {
      photo_id: id, actor_id: user.uid, action: action === "under_review" ? "comment" : action,
      note: String(note || "").trim().slice(0, 1000), created_at: firestoreSdk.serverTimestamp(), previous_status: previous.status || "draft"
    });
  });
}

export async function saveAnnouncement(input, id = null) {
  const { user } = await requireRole("teacher", "admin");
  const { db, firestoreSdk } = await getFirebaseServices();
  const now = firestoreSdk.serverTimestamp();
  const data = {
    title: cleanText(input.title, 180, "Title"), body: cleanText(input.body, 3000, "Announcement"),
    kind: String(input.kind || "general").slice(0, 40),
    starts_at: optionalTimestamp(firestoreSdk, input.starts_at, "Announcement start time"),
    expires_at: optionalTimestamp(firestoreSdk, input.expires_at, "Announcement expiry time"),
    created_by: user.uid, updated_at: now, is_published: false
  };
  if (data.starts_at && data.expires_at && data.expires_at.toMillis() <= data.starts_at.toMillis()) {
    throw new Error("Announcement expiry must be later than its start time.");
  }
  if (id) {
    // Editing an already published notice must not silently unpublish it.
    delete data.is_published;
    delete data.created_by;
    data.updated_by = user.uid;
    await firestoreSdk.updateDoc(firestoreSdk.doc(db, COLLECTIONS.announcements, id), data);
  }
  else { data.created_at = now; const ref = await firestoreSdk.addDoc(firestoreSdk.collection(db, COLLECTIONS.announcements), data); return { id: ref.id, ...data }; }
  return { id, ...data };
}

export async function setAnnouncementPublished(id, publish) {
  await requireRole("admin");
  const { db, firestoreSdk } = await getFirebaseServices();
  await firestoreSdk.updateDoc(firestoreSdk.doc(db, COLLECTIONS.announcements, id), {
    is_published: publish === true, published_at: publish ? firestoreSdk.serverTimestamp() : null,
    updated_at: firestoreSdk.serverTimestamp()
  });
}

export async function updateOwnStaffProfile(displayName) {
  const { user } = await requireRole("teacher", "admin");
  const name = cleanText(displayName, 100, "Display name");
  const { db, firestoreSdk } = await getFirebaseServices();
  await firestoreSdk.updateDoc(firestoreSdk.doc(db, COLLECTIONS.teachers, user.uid), {
    display_name: name, updated_at: firestoreSdk.serverTimestamp()
  });
}

export async function listEnquiries() {
  await requireRole("admin");
  const { db, firestoreSdk } = await getFirebaseServices();
  const result = await firestoreSdk.getDocs(firestoreSdk.query(firestoreSdk.collection(db, COLLECTIONS.enquiries), firestoreSdk.orderBy("created_at", "desc"), firestoreSdk.limit(200)));
  return result.docs.map((item) => ({ id: item.id, ...item.data() }));
}

export async function listOwnNotifications(limitCount = 100) {
  const { user } = await requireRole("teacher", "admin");
  const { db, firestoreSdk } = await getFirebaseServices();
  const query = firestoreSdk.query(
    firestoreSdk.collection(db, COLLECTIONS.notifications),
    firestoreSdk.where("recipient_id", "==", user.uid),
    firestoreSdk.orderBy("created_at", "desc"),
    firestoreSdk.limit(Math.min(Math.max(Number(limitCount) || 1, 1), 200))
  );
  const result = await firestoreSdk.getDocs(query);
  return result.docs.map((item) => ({ id: item.id, ...item.data() }));
}

export async function markNotificationRead(id) {
  await requireRole("teacher", "admin");
  const { db, firestoreSdk } = await getFirebaseServices();
  await firestoreSdk.updateDoc(firestoreSdk.doc(db, COLLECTIONS.notifications, id), { read_at: firestoreSdk.serverTimestamp() });
}

export async function setEnquiryStatus(id, status) {
  await requireRole("admin");
  if (!["pending", "resolved", "archived"].includes(status)) throw new Error("Choose a supported enquiry status.");
  const { db, firestoreSdk } = await getFirebaseServices();
  await firestoreSdk.updateDoc(firestoreSdk.doc(db, COLLECTIONS.enquiries, id), {
    status, updated_at: firestoreSdk.serverTimestamp()
  });
}

export async function updateEnquiry(id, updates = {}) {
  await requireRole("admin");
  const data = {};
  if (updates.status !== undefined) {
    if (!["pending", "resolved", "archived"].includes(updates.status)) throw new Error("Choose a supported enquiry status.");
    data.status = updates.status;
  }
  if (updates.assigned_to !== undefined) data.assigned_to = updates.assigned_to || null;
  if (updates.internal_notes !== undefined) {
    const notes = String(updates.internal_notes || "").trim();
    if (notes.length > 5000) throw new Error("Enquiry notes are too long.");
    data.internal_notes = notes || null;
  }
  if (!Object.keys(data).length) return;
  const { db, firestoreSdk } = await getFirebaseServices();
  data.updated_at = firestoreSdk.serverTimestamp();
  await firestoreSdk.updateDoc(firestoreSdk.doc(db, COLLECTIONS.enquiries, id), data);
}

export async function addArticleRevision(articleId, article) {
  const { user } = await requireRole("teacher", "admin");
  const { db, firestoreSdk } = await getFirebaseServices();
  const record = {
    article_id: cleanText(articleId, 128, "Article ID"),
    title: cleanText(article.title, 180, "Title"),
    content: cleanText(article.content, 100000, "Article content"),
    edited_by: user.uid,
    created_at: firestoreSdk.serverTimestamp()
  };
  const ref = await firestoreSdk.addDoc(firestoreSdk.collection(db, COLLECTIONS.articleRevisions), record);
  return { id: ref.id, ...record };
}

export async function createGalleryAlbum(input) {
  const { user } = await requireRole("teacher", "admin");
  const { db, firestoreSdk } = await getFirebaseServices();
  const name = cleanText(input.name, 120, "Album name");
  const ref = await firestoreSdk.addDoc(firestoreSdk.collection(db, COLLECTIONS.galleryAlbums), {
    name, slug: cleanText(input.slug, 120, "Album slug").toLowerCase().replace(/[^a-z0-9-]/g, "-"),
    description: String(input.description || "").trim().slice(0, 1000),
    created_by: user.uid, is_published: false, sort_order: Number(input.sort_order) || 0,
    created_at: firestoreSdk.serverTimestamp(), updated_at: firestoreSdk.serverTimestamp()
  });
  return { id: ref.id };
}

export async function updateGalleryAlbum(id, input) {
  const { user } = await requireRole("teacher", "admin");
  const { db, firestoreSdk } = await getFirebaseServices();
  await firestoreSdk.updateDoc(firestoreSdk.doc(db, COLLECTIONS.galleryAlbums, id), {
    name: cleanText(input.name, 120, "Album name"),
    slug: cleanText(input.slug, 120, "Album slug").toLowerCase().replace(/[^a-z0-9-]/g, "-"),
    description: String(input.description || "").trim().slice(0, 1000),
    sort_order: Number(input.sort_order) || 0, updated_by: user.uid,
    updated_at: firestoreSdk.serverTimestamp()
  });
}

export async function setGalleryAlbumPublished(id, publish) {
  const { user } = await requireRole("admin");
  const { db, firestoreSdk } = await getFirebaseServices();
  await firestoreSdk.updateDoc(firestoreSdk.doc(db, COLLECTIONS.galleryAlbums, id), {
    is_published: publish === true, published_at: publish ? firestoreSdk.serverTimestamp() : null,
    updated_by: user.uid, updated_at: firestoreSdk.serverTimestamp()
  });
}

export async function getOwnTeacherProfile() {
  const { user } = await requireRole("teacher", "admin");
  const { db, firestoreSdk } = await getFirebaseServices();
  const snap = await firestoreSdk.getDoc(firestoreSdk.doc(db, COLLECTIONS.teachers, user.uid));
  return snap.exists() ? snap.data() : null;
}

export async function setGalleryStatus(id, status) {
  await requireRole("teacher", "admin");
  if (!["draft", "submitted", "changes_requested", "rejected", "archived"].includes(status)) {
    throw new Error("Choose a supported gallery status.");
  }
  const { db, firestoreSdk } = await getFirebaseServices();
  await firestoreSdk.updateDoc(firestoreSdk.doc(db, COLLECTIONS.gallery, id), {
    status, updated_at: firestoreSdk.serverTimestamp()
  });
}

export async function getPublicSettings() {
  const { db, firestoreSdk } = await getFirebaseServices();
  const keys = ["contact", "socials", "footer", "homepage", "announcement"];
  const records = await Promise.all(keys.map((key) => firestoreSdk.getDoc(firestoreSdk.doc(db, COLLECTIONS.siteSettings, key))));
  return Object.fromEntries(records.filter((item) => item.exists()).map((item) => [item.id, item.data()]));
}

export async function updateSiteSetting(key, value) {
  const { user } = await requireRole("admin");
  if (!["contact", "socials", "footer", "homepage", "announcement"].includes(key)) throw new Error("Unsupported public setting.");
  const { db, firestoreSdk } = await getFirebaseServices();
  const serialized = JSON.stringify(value);
  if (serialized === undefined || serialized.length > 12000) throw new Error("This setting is missing or too large to save.");
  await firestoreSdk.setDoc(firestoreSdk.doc(db, COLLECTIONS.siteSettings, key), { value, updated_by: user.uid, updated_at: firestoreSdk.serverTimestamp() });
}
