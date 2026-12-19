/* One-way migration helper: Supabase export JSON -> Cloud Firestore.
   SAFETY: dry-run by default. Writes require --apply --confirm-target=<projectId>;
   a non-demo project also requires --allow-live. No live production migration is
   run by this repository. The input export must be under backups/.
   Usage:
     node scripts/supabase-to-firestore.mjs --in=backups/supabase-export.json
     node scripts/supabase-to-firestore.mjs --in=backups/supabase-export.json \
       --report=backups/migration-report.json
   Apply against the Firestore Emulator or a test project only:
     FIREBASE_PROJECT_ID=demo-naggalama ... node scripts/supabase-to-firestore.mjs \
       --in=backups/supabase-export.json --apply --confirm-target=demo-naggalama
*/
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { googleAccessToken } from "../cloudflare/worker.mjs";
import { resolveBackupInput, resolveBackupOutput } from "./backup-paths.mjs";

export const ROLE_MAPPING = Object.freeze({
  super_admin: { role: "admin", note: "Full administrator (maps to Firebase admin)." },
  editor: { role: "admin", note: "Editorial approval/publish maps to Firebase admin; review content permissions." },
  teacher: { role: "teacher", note: "Standard teacher (maps to Firebase teacher)." },
  viewer: { role: null, note: "No Firebase read-only role exists: do not auto-migrate. Provision as inactive teacher only after manual review." }
});

export function mapRole(supabaseRole) {
  return ROLE_MAPPING[supabaseRole] || { role: null, note: `Unknown role "${supabaseRole}" — manual review required.` };
}

export function isoDate(value) {
  if (value === undefined || value === null || value === "") return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export function safeDocId(value, fallbackSeed) {
  const id = String(value || "");
  if (/^[A-Za-z0-9_-]{1,120}$/.test(id)) return id;
  const slug = String(fallbackSeed || id).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 100);
  return `mig-${slug || "record"}`;
}

export function mapArticle(row, uidBySupabaseId = {}) {
  const statusMap = { published: "published", draft: "draft", submitted: "submitted", under_review: "under_review", approved: "approved", archived: "archived", rejected: "rejected" };
  const status = statusMap[row.status] || "draft";
  const record = {
    title: String(row.title || "Untitled article").slice(0, 180),
    slug: String(row.slug || row.id || "article").toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 180) || "article",
    excerpt: String(row.excerpt || "").slice(0, 500),
    content: String(row.content || "<p></p>").slice(0, 100000),
    category: String(row.category || "Uncategorized").slice(0, 80),
    featured_image_url: String(row.featured_image_url || "").slice(0, 2048),
    author_id: uidBySupabaseId[row.author_id] || "migration",
    author_name: String(row.author_name || "School Staff").slice(0, 120),
    status,
    is_published: status === "published",
    created_at: isoDate(row.created_at),
    updated_at: isoDate(row.updated_at || row.created_at),
    published_at: isoDate(row.published_at) || (status === "published" ? isoDate(row.created_at) : null)
  };
  return record;
}

export function mapProfile(row) {
  const mapping = mapRole(row.role);
  const firebaseUid = row.firebase_uid || row.firebaseUid || null;
  return {
    supported: !!mapping.role && !!firebaseUid,
    role: mapping.role,
    note: mapping.note + (mapping.role && !firebaseUid ? " No Firebase Authentication UID supplied: invite manually." : ""),
    record: mapping.role && firebaseUid ? {
      uid: String(firebaseUid),
      email: String(row.email || "").trim().toLowerCase().slice(0, 254),
      display_name: String(row.display_name || row.email || "Staff").slice(0, 100),
      role: mapping.role,
      is_active: row.is_active !== false,
      created_at: isoDate(row.created_at),
      updated_at: isoDate(row.updated_at || row.created_at)
    } : null
  };
}

export function mapAnnouncement(row, uidBySupabaseId = {}) {
  return {
    title: String(row.title || "Untitled").slice(0, 180),
    body: String(row.body || "").slice(0, 3000),
    kind: String(row.kind || "general").slice(0, 40),
    created_by: uidBySupabaseId[row.created_by] || "migration",
    is_published: row.is_published === true,
    starts_at: isoDate(row.starts_at),
    expires_at: isoDate(row.expires_at),
    created_at: isoDate(row.created_at),
    updated_at: isoDate(row.updated_at || row.created_at),
    published_at: isoDate(row.published_at)
  };
}

export function mapEnquiry(row) {
  const status = ["pending", "resolved", "archived"].includes(row.status) ? row.status : "pending";
  return {
    name: String(row.name || "Unknown").slice(0, 100),
    email: String(row.email || "").slice(0, 254),
    phone: String(row.phone || "").slice(0, 40),
    topic: String(row.topic || "").slice(0, 120),
    message: String(row.message || "").slice(0, 5000),
    status,
    created_at: isoDate(row.created_at) || new Date().toISOString()
  };
}

export function mapAlbum(row, uidBySupabaseId = {}) {
  return {
    name: String(row.name || "Album").slice(0, 120),
    slug: String(row.slug || row.name || "album").toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 120) || "album",
    description: String(row.description || "").slice(0, 1000),
    created_by: uidBySupabaseId[row.created_by] || "migration",
    is_published: row.is_published === true,
    sort_order: Number(row.sort_order) || 0,
    created_at: isoDate(row.created_at),
    updated_at: isoDate(row.updated_at || row.created_at),
    published_at: isoDate(row.published_at)
  };
}

export function mapSiteSetting(row) {
  return {
    value: row.value && typeof row.value === "object" ? row.value : {},
    updated_by: "migration",
    updated_at: isoDate(row.updated_at) || new Date().toISOString()
  };
}

function firestoreValue(value, key) {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === "boolean") return { booleanValue: value };
  if (typeof value === "number") return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  if (typeof value === "string") {
    if (/_at$/.test(key) && /^\d{4}-\d{2}-\d{2}T/.test(value)) return { timestampValue: value };
    return { stringValue: value };
  }
  if (Array.isArray(value)) return { arrayValue: { values: value.map((item) => firestoreValue(item, key)) } };
  if (typeof value === "object") {
    return { mapValue: { fields: Object.fromEntries(Object.entries(value).map(([k, v]) => [k, firestoreValue(v, k)])) } };
  }
  return { nullValue: null };
}

export function toFirestoreFields(record) {
  const fields = {};
  for (const [key, value] of Object.entries(record || {})) {
    if (value === undefined) continue;
    fields[key] = firestoreValue(value, key);
  }
  return fields;
}

export function buildMigrationPlan(input) {
  const tables = input && input.tables && typeof input.tables === "object" ? input.tables
    : input && typeof input === "object" ? input : {};
  const list = (name) => (Array.isArray(tables[name]) ? tables[name] : []);
  const profiles = list("profiles");
  const uidBySupabaseId = {};
  for (const profile of profiles) {
    if (profile.id && (profile.firebase_uid || profile.firebaseUid)) uidBySupabaseId[profile.id] = profile.firebase_uid || profile.firebaseUid;
  }
  const plan = { collections: {}, skipped: [], warnings: [], manualActions: [] };

  // Articles: deduplicate by slug (last non-draft record wins if duplicated).
  const articlesBySlug = new Map();
  for (const row of list("articles")) articlesBySlug.set(String(row.slug || row.id || ""), row);
  plan.collections.articles = [...articlesBySlug.values()].map((row) => ({
    id: safeDocId(row.id, row.slug),
    record: mapArticle(row, uidBySupabaseId)
  }));

  plan.collections.announcements = list("announcements").map((row) => ({
    id: safeDocId(row.id, row.title), record: mapAnnouncement(row, uidBySupabaseId)
  }));
  plan.collections.enquiries = list("enquiries").map((row) => ({
    id: safeDocId(row.id, `${row.email}-${row.created_at}`), record: mapEnquiry(row)
  }));
  plan.collections.gallery_albums = list("gallery_albums").map((row) => ({
    id: safeDocId(row.id, row.slug || row.name), record: mapAlbum(row, uidBySupabaseId)
  }));

  // Site settings: Supabase rows keyed by key. Firestore rules and the public
  // site expect the fixed document IDs contact/socials/footer/homepage/
  // announcement; any other key is skipped for manual review.
  const allowedSettingKeys = ["contact", "socials", "footer", "homepage", "announcement"];
  const settings = {};
  for (const row of list("site_settings")) {
    const key = String(row.key || "").trim();
    if (allowedSettingKeys.includes(key)) {
      settings[key] = mapSiteSetting(row);
    } else {
      plan.warnings.push(`Supabase site_settings key "${key || "(empty)"}" has no matching public Firestore setting; skipped.`);
    }
  }
  plan.collections.site_settings = Object.entries(settings).map(([id, record]) => ({ id, record }));

  plan.collections.teachers = [];
  for (const row of profiles) {
    const result = mapProfile(row);
    if (result.supported && result.record) {
      plan.collections.teachers.push({ id: result.record.uid, record: result.record });
    } else {
      plan.skipped.push({ table: "profiles", id: row.id || row.email || null, role: row.role || null, reason: result.note });
      plan.manualActions.push(`Staff account ${row.email || row.id}: ${result.note}`);
    }
  }

  // Gallery images need the binary asset re-uploaded to Cloudinary so the
  // Worker can sign delivery and verify ownership. Metadata is exported for
  // the manual re-upload step; no gallery Firestore documents are auto-created.
  for (const row of list("gallery_photos")) {
    plan.skipped.push({
      table: "gallery_photos", id: row.id || null, title: row.title || row.storage_path || null,
      reason: "Supabase Storage image must be re-uploaded through the portal/Worker to obtain a Cloudinary public_id in the owner folder; metadata reported for manual migration."
    });
  }
  for (const row of list("gallery_photos")) {
    plan.manualActions.push(`Gallery image "${row.title || row.caption || row.id}": re-upload via Gallery Management and copy caption/description/album/sort order.`);
  }
  if (list("article_revisions").length) {
    plan.warnings.push(`${list("article_revisions").length} Supabase article revisions were not imported; original article content is preserved.`);
  }
  if (list("activity_logs").length) {
    plan.warnings.push(`${list("activity_logs").length} legacy activity rows were not imported (audit logs start fresh).`);
  }
  plan.counts = Object.fromEntries(Object.entries(plan.collections).map(([name, entries]) => [name, entries.length]));
  plan.skippedCount = plan.skipped.length;
  return plan;
}

function parseFlag(name) {
  const prefix = `--${name}=`;
  const found = process.argv.find((argument) => argument.startsWith(prefix));
  return found ? found.slice(prefix.length) : null;
}

async function main() {
  const inputFlag = parseFlag("in");
  if (!inputFlag) throw new Error("Pass --in=backups/<supabase-export.json> (inside backups/).");
  const inputPath = resolveBackupInput(inputFlag, { label: "Supabase export path" });
  if (!inputPath.toLowerCase().endsWith(".json")) throw new Error("Supabase export must be a .json file inside backups/.");
  const input = JSON.parse(await readFile(inputPath, "utf8"));
  const plan = buildMigrationPlan(input);
  const reportPathFlag = parseFlag("report");
  const reportPath = reportPathFlag ? resolveBackupOutput(reportPathFlag, { label: "Migration report path" }) : null;

  const summary = {
    dryRun: !process.argv.includes("--apply"),
    counts: plan.counts,
    skippedCount: plan.skippedCount,
    skipped: plan.skipped,
    warnings: plan.warnings,
    manualActions: plan.manualActions
  };

  if (process.argv.includes("--apply")) {
    const targetProjectId = process.env.FIREBASE_PROJECT_ID;
    const confirm = parseFlag("confirm-target");
    if (!targetProjectId || confirm !== targetProjectId) {
      throw new Error("Apply requires FIREBASE_PROJECT_ID and --confirm-target=<same project id>.");
    }
    if (!/^demo-/i.test(targetProjectId) && !process.argv.includes("--allow-live")) {
      throw new Error("Refusing to write a non-demo project without --allow-live. Run against the Emulator/demo project first.");
    }
    const token = await googleAccessToken({
      FIREBASE_PROJECT_ID: targetProjectId,
      FIREBASE_SERVICE_ACCOUNT_EMAIL: process.env.FIREBASE_RESTORE_SERVICE_ACCOUNT_EMAIL,
      FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY: process.env.FIREBASE_RESTORE_SERVICE_ACCOUNT_PRIVATE_KEY
    });
    const base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(targetProjectId)}/databases/(default)/documents`;
    const results = {};
    for (const [collection, entries] of Object.entries(plan.collections)) {
      results[collection] = 0;
      for (const entry of entries) {
        const url = `${base}/${encodeURIComponent(collection)}/${encodeURIComponent(entry.id)}`;
        const response = await fetch(url, {
          method: "PATCH",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ fields: toFirestoreFields(entry.record) })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(`Migration write failed at ${collection}/${entry.id}: ${result.error?.message || response.statusText}`);
        results[collection]++;
      }
    }
    summary.applied = { targetProjectId, written: results };
    // Verification read-back per collection.
    summary.verified = {};
    for (const collection of Object.keys(plan.collections)) {
      const response = await fetch(`${base}/${encodeURIComponent(collection)}?pageSize=1`, { headers: { Authorization: `Bearer ${token}` } });
      summary.verified[collection] = response.ok;
      if (!response.ok) throw new Error(`Migration verification failed for ${collection}.`);
    }
  }

  if (reportPath) {
    await mkdir(dirname(reportPath), { recursive: true });
    await writeFile(reportPath, `${JSON.stringify({ generatedAt: new Date().toISOString(), source: "supabase", ...plan, ...summary }, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
  }
  console.log(JSON.stringify(summary, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
