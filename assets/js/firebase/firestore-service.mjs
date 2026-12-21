import { getFirebaseServices } from "./firebase-app.mjs";
import { requireRole } from "./auth-service.mjs";
import { requestSchoolBackend } from "./backend-service.mjs";

const ADMIN_ROLES = ["owner", "admin"];
const EDITOR_ROLES = ["editor", ...ADMIN_ROLES];
const CONTENT_ROLES = [...EDITOR_ROLES];
const ACTIVE_ROLES = [...CONTENT_ROLES];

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

export async function listTeachers() {
  await requireRole(...ADMIN_ROLES);
  const { db, firestoreSdk } = await getFirebaseServices();
  const snapshot = await firestoreSdk.getDocs(firestoreSdk.query(
    firestoreSdk.collection(db, COLLECTIONS.teachers), firestoreSdk.limit(300)));
  return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
}

export async function listRecentApprovalComments(limitCount = 15) {
  const { user, role } = await requireRole(...CONTENT_ROLES);
  const { db, firestoreSdk } = await getFirebaseServices();
  const cap = Math.min(Math.max(Number(limitCount) || 1, 1), 100);
  const clauses = EDITOR_ROLES.includes(role) ? [] : [firestoreSdk.where("actor_id", "==", user.uid)];
  const snapshot = await firestoreSdk.getDocs(firestoreSdk.query(
    firestoreSdk.collection(db, COLLECTIONS.approvalComments), ...clauses, firestoreSdk.limit(cap)));
  return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }))
    .sort((a, b) => (millisOf(b.created_at) || 0) - (millisOf(a.created_at) || 0));
}

export async function listAuditLogs(limitCount = 150) {
  await requireRole(...ADMIN_ROLES);
  const { db, firestoreSdk } = await getFirebaseServices();
  const snapshot = await firestoreSdk.getDocs(firestoreSdk.query(
    firestoreSdk.collection(db, COLLECTIONS.auditLogs),
    firestoreSdk.orderBy("created_at", "desc"),
    firestoreSdk.limit(Math.min(Math.max(Number(limitCount) || 1, 1), 300))));
  return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
}

export async function deleteEnquiry(id) {
  await requireRole(...ADMIN_ROLES);
  const { db, firestoreSdk } = await getFirebaseServices();
  await firestoreSdk.deleteDoc(firestoreSdk.doc(db, COLLECTIONS.enquiries, id));
}

export async function deleteGalleryAlbum(id) {
  const { user, role } = await requireRole(...CONTENT_ROLES);
  const { db, firestoreSdk } = await getFirebaseServices();
  // Unfile photos first so no gallery record keeps a dangling album_id.
  const photos = await firestoreSdk.getDocs(firestoreSdk.query(
    firestoreSdk.collection(db, COLLECTIONS.gallery),
    firestoreSdk.where("album_id", "==", id),
    firestoreSdk.limit(300)));
  const editable = photos.docs.filter((item) => {
    if (ADMIN_ROLES.includes(role)) return true;
    const data = item.data();
    return (data.managed_by === user.uid || data.uploaded_by === user.uid) && data.is_published === false
      && ["draft", "changes_requested", "rejected", "archived"].includes(data.status);
  });
  for (const item of editable) {
    await firestoreSdk.updateDoc(firestoreSdk.doc(db, COLLECTIONS.gallery, item.id), {
      album_id: null, updated_at: firestoreSdk.serverTimestamp()
    });
  }
  await firestoreSdk.deleteDoc(firestoreSdk.doc(db, COLLECTIONS.galleryAlbums, id));
}

export async function deleteAnnouncement(id) {
  await requireRole(...CONTENT_ROLES);
  const { db, firestoreSdk } = await getFirebaseServices();
  await firestoreSdk.deleteDoc(firestoreSdk.doc(db, COLLECTIONS.announcements, id));
}

export async function setGallerySortOrder(id, sortOrder) {
  await requireRole(...CONTENT_ROLES);
  const { db, firestoreSdk } = await getFirebaseServices();
  await firestoreSdk.updateDoc(firestoreSdk.doc(db, COLLECTIONS.gallery, id), {
    sort_order: Number(sortOrder) || 0, updated_at: firestoreSdk.serverTimestamp()
  });
}

export async function listStaffRecords(collectionName, limitCount = 200) {
  const { user, role } = await requireRole(...ACTIVE_ROLES);
  if (!Object.values(COLLECTIONS).includes(collectionName)) throw new Error("This record list is not supported.");
  const editorialCollections = [
    COLLECTIONS.articles, COLLECTIONS.gallery, COLLECTIONS.galleryAlbums,
    COLLECTIONS.announcements, COLLECTIONS.articleRevisions,
    COLLECTIONS.approvalComments
  ];
  if (role === "editor" && !editorialCollections.includes(collectionName)
    && collectionName !== COLLECTIONS.notifications) {
    throw new Error("This record list is restricted to administrators.");
  }
  const { db, firestoreSdk } = await getFirebaseServices();
  const clauses = [];
  if (collectionName === COLLECTIONS.notifications) {
    clauses.push(firestoreSdk.where("recipient_id", "==", user.uid));
  }
  clauses.push(firestoreSdk.limit(Math.min(Math.max(Number(limitCount) || 1, 1), 300)));
  const snapshot = await firestoreSdk.getDocs(firestoreSdk.query(firestoreSdk.collection(db, collectionName), ...clauses));
  return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
}

export async function saveArticle(input, existingId = null) {
  const { user, role } = await requireRole(...CONTENT_ROLES);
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
    const profileSnapshot = await firestoreSdk.getDoc(firestoreSdk.doc(db, COLLECTIONS.teachers, user.uid));
    const authorName = profileSnapshot.exists() ? String(profileSnapshot.data().display_name || "").trim() : "";
    if (!authorName) throw new Error("Your staff profile needs a display name before you can create an article.");
    data.author_id = user.uid;
    data.author_name = authorName;
    // Only the Owner may assign management ownership. Creator attribution stays separate.
    if (role === "owner") data.managed_by = user.uid;
    data.status = "draft";
    data.created_at = firestoreSdk.serverTimestamp();
    const ref = await firestoreSdk.addDoc(firestoreSdk.collection(db, COLLECTIONS.articles), data);
    return { id: ref.id, ...data };
  }
  await firestoreSdk.updateDoc(firestoreSdk.doc(db, COLLECTIONS.articles, existingId), data);
  return { id: existingId, ...data };
}

export async function submitArticle(id) {
  await requireRole(...CONTENT_ROLES);
  const { db, firestoreSdk } = await getFirebaseServices();
  await firestoreSdk.updateDoc(firestoreSdk.doc(db, COLLECTIONS.articles, id), {
    status: "submitted", submitted_at: firestoreSdk.serverTimestamp(), updated_at: firestoreSdk.serverTimestamp()
  });
}

export async function deleteArticle(id) {
  const { role } = await requireRole(...CONTENT_ROLES);
  const { db, firestoreSdk } = await getFirebaseServices();
  await firestoreSdk.deleteDoc(firestoreSdk.doc(db, COLLECTIONS.articles, id));
  if (!ADMIN_ROLES.includes(role)) return;
  // Best-effort cleanup of related revisions and approval notes. Rules allow
  // only Administrators/Owners to delete these records.
  const cleanup = async (collectionName) => {
    try {
      const snapshot = await firestoreSdk.getDocs(firestoreSdk.query(
        firestoreSdk.collection(db, collectionName),
        firestoreSdk.where("article_id", "==", id),
        firestoreSdk.limit(300)));
      await Promise.allSettled(snapshot.docs.map((item) =>
        firestoreSdk.deleteDoc(firestoreSdk.doc(db, collectionName, item.id))));
    } catch {
      // The article is already deleted; leftover records are not fatal.
    }
  };
  await cleanup(COLLECTIONS.articleRevisions);
  await cleanup(COLLECTIONS.approvalComments);
}

export async function moderateArticle(id, decision, note = "") {
  const allowed = {
    under_review: "under_review", approve: "approved", publish: "published",
    request_changes: "changes_requested", reject: "rejected", unpublish: "approved",
    archive: "archived", restore: "draft"
  };
  if (!allowed[decision]) throw new Error("Unsupported moderation action.");
  const moderatorActions = ["under_review", "approve", "publish", "request_changes", "reject", "unpublish"];
  const { user, role } = await requireRole(...(moderatorActions.includes(decision) ? ADMIN_ROLES : CONTENT_ROLES));
  const { db, firestoreSdk } = await getFirebaseServices();
  const ref = firestoreSdk.doc(db, COLLECTIONS.articles, id);
  await firestoreSdk.runTransaction(db, async (tx) => {
    const current = await tx.get(ref);
    if (!current.exists()) throw new Error("Article not found.");
    const previous = current.data();
    if (decision === "publish" && previous.status !== "approved" && role !== "owner") {
      throw new Error("Approve the article before publishing it.");
    }
    tx.update(ref, { status: allowed[decision], is_published: decision === "publish", published_at: decision === "publish" ? firestoreSdk.serverTimestamp() : null, updated_at: firestoreSdk.serverTimestamp() });
    const comment = firestoreSdk.doc(firestoreSdk.collection(db, COLLECTIONS.approvalComments));
    tx.set(comment, { article_id: id, actor_id: user.uid, action: decision, note: String(note).slice(0, 1000), created_at: firestoreSdk.serverTimestamp(), previous_status: previous.status || "draft" });
  });
}

export async function saveGalleryRecord(upload, metadata = {}, existingId = null) {
  const { user } = await requireRole(...CONTENT_ROLES);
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
    if (!upload?.public_id || !upload?.asset_id || !upload?.format) throw new Error("A verified signed Cloudinary upload is required.");
    const result = await requestSchoolBackend("media/register", {
      body: {
        publicId: upload.public_id, assetId: upload.asset_id, format: upload.format,
        title: data.title, caption: data.caption, description: data.description,
        albumId: data.album_id
      }
    });
    return { id: result.id, auditLogged: result.auditLogged, ...data, public_id: upload.public_id, format: upload.format,
      asset_id: upload.asset_id, uploaded_by: user.uid, status: "draft", is_published: false };
  }
  return data;
}

export async function submitGalleryRecord(id) {
  const { user } = await requireRole(...CONTENT_ROLES);
  const { db, firestoreSdk } = await getFirebaseServices();
  const photo = firestoreSdk.doc(db, COLLECTIONS.gallery, id);
  await firestoreSdk.runTransaction(db, async (tx) => {
    tx.update(photo, { status: "submitted", updated_at: firestoreSdk.serverTimestamp() });
    const comment = firestoreSdk.doc(firestoreSdk.collection(db, COLLECTIONS.approvalComments));
    tx.set(comment, { photo_id: id, actor_id: user.uid, action: "submitted", note: "", created_at: firestoreSdk.serverTimestamp() });
  });
}

export async function publishGalleryRecord(id, consentConfirmed) {
  const { user, role } = await requireRole(...ADMIN_ROLES);
  if (consentConfirmed !== true) throw new Error("Confirm school permission and student consent before publishing.");
  const { db, firestoreSdk } = await getFirebaseServices();
  const photo = firestoreSdk.doc(db, COLLECTIONS.gallery, id);
  await firestoreSdk.runTransaction(db, async (tx) => {
    const current = await tx.get(photo);
    if (!current.exists()) throw new Error("Gallery image not found.");
    if (current.data().status !== "approved" && role !== "owner") throw new Error("Approve the gallery image before publishing it.");
    tx.update(photo, {
      status: "published", is_published: true, published_at: firestoreSdk.serverTimestamp(),
      consent_confirmed_at: firestoreSdk.serverTimestamp(), consent_confirmed_by: user.uid,
      updated_at: firestoreSdk.serverTimestamp()
    });
    const comment = firestoreSdk.doc(firestoreSdk.collection(db, COLLECTIONS.approvalComments));
    tx.set(comment, { photo_id: id, actor_id: user.uid, action: "published", note: "", created_at: firestoreSdk.serverTimestamp() });
  });
}

export async function reviewGalleryRecord(id, action, note = "") {
  const { user } = await requireRole(...ADMIN_ROLES);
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
  const { user, role } = await requireRole(...CONTENT_ROLES);
  const { db, firestoreSdk } = await getFirebaseServices();
  const now = firestoreSdk.serverTimestamp();
  const data = {
    title: cleanText(input.title, 180, "Title"), body: cleanText(input.body, 3000, "Announcement"),
    kind: String(input.kind || "general").slice(0, 40),
    starts_at: optionalTimestamp(firestoreSdk, input.starts_at, "Announcement start time"),
    expires_at: optionalTimestamp(firestoreSdk, input.expires_at, "Announcement expiry time"),
    status: "draft", updated_by: user.uid, updated_at: now, is_published: false
  };
  if (data.starts_at && data.expires_at && data.expires_at.toMillis() <= data.starts_at.toMillis()) {
    throw new Error("Announcement expiry must be later than its start time.");
  }
  if (!id) {
    data.created_by = user.uid;
    data.created_at = now;
    const ref = await firestoreSdk.addDoc(firestoreSdk.collection(db, COLLECTIONS.announcements), data);
    return { id: ref.id, ...data };
  }
  const ref = firestoreSdk.doc(db, COLLECTIONS.announcements, id);
  await firestoreSdk.runTransaction(db, async (tx) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists()) throw new Error("Announcement not found.");
    const current = snapshot.data();
    const status = current.status || (current.is_published ? "published" : "draft");
    if (role === "editor" && !["draft", "changes_requested", "rejected"].includes(status)) {
      throw new Error("Editors may edit only their eligible unpublished drafts.");
    }
    tx.update(ref, {
      ...data, status, created_by: current.created_by,
      is_published: status === "published",
      published_at: status === "published" ? (current.published_at || now) : null,
      created_at: current.created_at
    });
  });
  return { id, ...data };
}

export async function submitAnnouncement(id) {
  const { user } = await requireRole(...CONTENT_ROLES);
  const { db, firestoreSdk } = await getFirebaseServices();
  const ref = firestoreSdk.doc(db, COLLECTIONS.announcements, id);
  await firestoreSdk.runTransaction(db, async (tx) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists()) throw new Error("Announcement not found.");
    const current = snapshot.data();
    const status = current.status || (current.is_published ? "published" : "draft");
    if (!["draft", "changes_requested", "rejected"].includes(status)) throw new Error("This announcement is not eligible for submission.");
    tx.update(ref, {
      status: "submitted", is_published: false, published_at: null,
      submitted_at: firestoreSdk.serverTimestamp(), updated_by: user.uid, updated_at: firestoreSdk.serverTimestamp()
    });
  });
}

export async function reviewAnnouncement(id, action) {
  const { user } = await requireRole(...ADMIN_ROLES);
  const decisions = {
    under_review: "under_review", approve: "approved", request_changes: "changes_requested",
    reject: "rejected", archive: "archived", restore: "draft", unpublish: "approved"
  };
  if (!decisions[action]) throw new Error("Unsupported announcement review action.");
  const { db, firestoreSdk } = await getFirebaseServices();
  const ref = firestoreSdk.doc(db, COLLECTIONS.announcements, id);
  await firestoreSdk.runTransaction(db, async (tx) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists()) throw new Error("Announcement not found.");
    const current = snapshot.data();
    const status = current.status || (current.is_published ? "published" : "draft");
    if (action === "approve" && !["submitted", "under_review"].includes(status)) {
      throw new Error("Only submitted announcements can be approved.");
    }
    tx.update(ref, {
      status: decisions[action], is_published: false, published_at: null,
      updated_by: user.uid, updated_at: firestoreSdk.serverTimestamp()
    });
  });
}

export async function publishAnnouncement(id) {
  const { user, role } = await requireRole(...ADMIN_ROLES);
  const { db, firestoreSdk } = await getFirebaseServices();
  const ref = firestoreSdk.doc(db, COLLECTIONS.announcements, id);
  await firestoreSdk.runTransaction(db, async (tx) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists()) throw new Error("Announcement not found.");
    const current = snapshot.data();
    const status = current.status || (current.is_published ? "published" : "draft");
    if (status !== "approved" && role !== "owner") throw new Error("Approve the announcement before publishing it.");
    tx.update(ref, {
      status: "published", is_published: true, published_at: firestoreSdk.serverTimestamp(),
      updated_by: user.uid, updated_at: firestoreSdk.serverTimestamp()
    });
  });
}

export async function setAnnouncementPublished(id, publish) {
  if (publish === true) return publishAnnouncement(id);
  return reviewAnnouncement(id, "unpublish");
}

export async function updateOwnStaffProfile(displayName) {
  const { user } = await requireRole(...ACTIVE_ROLES);
  const name = cleanText(displayName, 100, "Display name");
  const { db, firestoreSdk } = await getFirebaseServices();
  await firestoreSdk.updateDoc(firestoreSdk.doc(db, COLLECTIONS.teachers, user.uid), {
    display_name: name, updated_at: firestoreSdk.serverTimestamp()
  });
}

export async function listEnquiries() {
  await requireRole(...ADMIN_ROLES);
  const { db, firestoreSdk } = await getFirebaseServices();
  const result = await firestoreSdk.getDocs(firestoreSdk.query(firestoreSdk.collection(db, COLLECTIONS.enquiries), firestoreSdk.orderBy("created_at", "desc"), firestoreSdk.limit(200)));
  return result.docs.map((item) => ({ id: item.id, ...item.data() }));
}

// Notifications require the recipient_id + created_at composite index declared
// in firestore.indexes.json. The query is filtered, ordered and limited on the
// server so Firestore reads only the signed-in user's newest notifications.
export function buildOwnNotificationsQuery(firestoreSdk, db, uid, limitCount = 100) {
  const cap = Math.min(Math.max(Math.trunc(Number(limitCount)) || 1, 1), 200);
  return firestoreSdk.query(
    firestoreSdk.collection(db, COLLECTIONS.notifications),
    firestoreSdk.where("recipient_id", "==", uid),
    firestoreSdk.orderBy("created_at", "desc"),
    firestoreSdk.limit(cap)
  );
}

export async function listOwnNotifications(limitCount = 100) {
  const { user } = await requireRole(...ACTIVE_ROLES);
  const { db, firestoreSdk } = await getFirebaseServices();
  const snapshot = await firestoreSdk.getDocs(
    buildOwnNotificationsQuery(firestoreSdk, db, user.uid, limitCount)
  );
  return snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
}

export async function markNotificationRead(id) {
  await requireRole(...ACTIVE_ROLES);
  const { db, firestoreSdk } = await getFirebaseServices();
  await firestoreSdk.updateDoc(firestoreSdk.doc(db, COLLECTIONS.notifications, id), { read_at: firestoreSdk.serverTimestamp() });
}

export async function setEnquiryStatus(id, status) {
  await requireRole(...ADMIN_ROLES);
  if (!["pending", "resolved", "archived"].includes(status)) throw new Error("Choose a supported enquiry status.");
  const { db, firestoreSdk } = await getFirebaseServices();
  await firestoreSdk.updateDoc(firestoreSdk.doc(db, COLLECTIONS.enquiries, id), {
    status, updated_at: firestoreSdk.serverTimestamp()
  });
}

export async function updateEnquiry(id, updates = {}) {
  await requireRole(...ADMIN_ROLES);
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
  const { user } = await requireRole(...CONTENT_ROLES);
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

export async function listArticleRevisions(articleId, limitCount = 50) {
  await requireRole(...CONTENT_ROLES);
  if (!String(articleId || "").trim()) throw new Error("Article ID is required.");
  const { db, firestoreSdk } = await getFirebaseServices();
  const clauses = [
    firestoreSdk.where("article_id", "==", articleId),
    firestoreSdk.limit(Math.min(Math.max(Number(limitCount) || 1, 1), 100))
  ];
  const snapshot = await firestoreSdk.getDocs(firestoreSdk.query(
    firestoreSdk.collection(db, COLLECTIONS.articleRevisions), ...clauses));
  return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }))
    .sort((a, b) => (millisOf(b.created_at) || 0) - (millisOf(a.created_at) || 0));
}

export async function createGalleryAlbum(input) {
  const { user, role } = await requireRole(...CONTENT_ROLES);
  const { db, firestoreSdk } = await getFirebaseServices();
  const name = cleanText(input.name, 120, "Album name");
  const record = {
    name, slug: cleanText(input.slug, 120, "Album slug").toLowerCase().replace(/[^a-z0-9-]/g, "-"),
    description: String(input.description || "").trim().slice(0, 1000),
    created_by: user.uid, status: "draft", is_published: false, sort_order: Number(input.sort_order) || 0,
    created_at: firestoreSdk.serverTimestamp(), updated_at: firestoreSdk.serverTimestamp()
  };
  // Only the Owner may assign management ownership. Creator attribution stays separate.
  if (role === "owner") record.managed_by = user.uid;
  const ref = await firestoreSdk.addDoc(firestoreSdk.collection(db, COLLECTIONS.galleryAlbums), record);
  return { id: ref.id };
}

export async function updateGalleryAlbum(id, input) {
  const { user, role } = await requireRole(...CONTENT_ROLES);
  const { db, firestoreSdk } = await getFirebaseServices();
  const ref = firestoreSdk.doc(db, COLLECTIONS.galleryAlbums, id);
  await firestoreSdk.runTransaction(db, async (tx) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists()) throw new Error("Album not found.");
    const current = snapshot.data();
    const status = current.status || (current.is_published ? "published" : "draft");
    if (role === "editor" && !["draft", "changes_requested", "rejected"].includes(status)) {
      throw new Error("Editors may edit only their eligible unpublished drafts.");
    }
    tx.update(ref, {
      name: cleanText(input.name, 120, "Album name"),
      slug: cleanText(input.slug, 120, "Album slug").toLowerCase().replace(/[^a-z0-9-]/g, "-"),
      description: String(input.description || "").trim().slice(0, 1000),
      sort_order: Number(input.sort_order) || 0, updated_by: user.uid, status,
      is_published: status === "published",
      published_at: status === "published" ? (current.published_at || firestoreSdk.serverTimestamp()) : null,
      created_by: current.created_by, created_at: current.created_at,
      updated_at: firestoreSdk.serverTimestamp()
    });
  });
}

export async function submitGalleryAlbum(id) {
  const { user } = await requireRole(...CONTENT_ROLES);
  const { db, firestoreSdk } = await getFirebaseServices();
  const ref = firestoreSdk.doc(db, COLLECTIONS.galleryAlbums, id);
  await firestoreSdk.runTransaction(db, async (tx) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists()) throw new Error("Album not found.");
    const current = snapshot.data();
    const status = current.status || (current.is_published ? "published" : "draft");
    if (!["draft", "changes_requested", "rejected"].includes(status)) throw new Error("This album is not eligible for submission.");
    tx.update(ref, {
      status: "submitted", is_published: false, published_at: null, submitted_at: firestoreSdk.serverTimestamp(),
      created_by: current.created_by, created_at: current.created_at,
      updated_by: user.uid, updated_at: firestoreSdk.serverTimestamp()
    });
  });
}

export async function reviewGalleryAlbum(id, action) {
  const { user } = await requireRole(...ADMIN_ROLES);
  const decisions = {
    under_review: "under_review", approve: "approved", request_changes: "changes_requested",
    reject: "rejected", archive: "archived", restore: "draft", unpublish: "approved"
  };
  if (!decisions[action]) throw new Error("Unsupported album review action.");
  const { db, firestoreSdk } = await getFirebaseServices();
  const ref = firestoreSdk.doc(db, COLLECTIONS.galleryAlbums, id);
  await firestoreSdk.runTransaction(db, async (tx) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists()) throw new Error("Album not found.");
    const current = snapshot.data();
    const status = current.status || (current.is_published ? "published" : "draft");
    if (action === "approve" && !["submitted", "under_review"].includes(status)) {
      throw new Error("Only submitted albums can be approved.");
    }
    tx.update(ref, {
      status: decisions[action], is_published: false, published_at: null,
      created_by: current.created_by, created_at: current.created_at,
      updated_by: user.uid, updated_at: firestoreSdk.serverTimestamp()
    });
  });
}

export async function publishGalleryAlbum(id) {
  const { user, role } = await requireRole(...ADMIN_ROLES);
  const { db, firestoreSdk } = await getFirebaseServices();
  const ref = firestoreSdk.doc(db, COLLECTIONS.galleryAlbums, id);
  await firestoreSdk.runTransaction(db, async (tx) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists()) throw new Error("Album not found.");
    const current = snapshot.data();
    const status = current.status || (current.is_published ? "published" : "draft");
    if (status !== "approved" && role !== "owner") throw new Error("Approve the album before publishing it.");
    tx.update(ref, {
      status: "published", is_published: true, published_at: firestoreSdk.serverTimestamp(),
      created_by: current.created_by, created_at: current.created_at,
      updated_by: user.uid, updated_at: firestoreSdk.serverTimestamp()
    });
  });
}

export async function setGalleryAlbumPublished(id, publish) {
  if (publish === true) return publishGalleryAlbum(id);
  return reviewGalleryAlbum(id, "unpublish");
}

export async function getOwnTeacherProfile() {
  const { user } = await requireRole(...ACTIVE_ROLES);
  const { db, firestoreSdk } = await getFirebaseServices();
  const snap = await firestoreSdk.getDoc(firestoreSdk.doc(db, COLLECTIONS.teachers, user.uid));
  return snap.exists() ? snap.data() : null;
}

export async function setGalleryStatus(id, status) {
  await requireRole(...CONTENT_ROLES);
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
  const { user } = await requireRole(...ADMIN_ROLES);
  if (!["contact", "socials", "footer", "homepage", "announcement"].includes(key)) throw new Error("Unsupported public setting.");
  const { db, firestoreSdk } = await getFirebaseServices();
  const serialized = JSON.stringify(value);
  if (serialized === undefined || serialized.length > 12000) throw new Error("This setting is missing or too large to save.");
  await firestoreSdk.setDoc(firestoreSdk.doc(db, COLLECTIONS.siteSettings, key), { value, updated_by: user.uid, updated_at: firestoreSdk.serverTimestamp() });
}
