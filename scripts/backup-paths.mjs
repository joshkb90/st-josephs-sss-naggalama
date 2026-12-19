import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const PROJECT_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
export const BACKUP_ROOT = resolve(PROJECT_ROOT, "backups");
// Directories that are served publicly or hold project/user content. Backups
// must never be written inside these trees.
export const PROTECTED_DIRS = ["assets", "admin", "articles", "content", "supabase", "cloudflare", "scripts", "tests", "docs", ".git", "node_modules"]
  .map((name) => resolve(PROJECT_ROOT, name));

export function containsPath(parent, child) {
  const base = resolve(parent);
  const target = resolve(child);
  return target === base || target.startsWith(base + sep);
}

function rejectProtected(target, label) {
  if (PROTECTED_DIRS.some((dir) => containsPath(dir, target))) {
    throw new Error(`${label} must not point inside a public or project source directory.`);
  }
  if (target === PROJECT_ROOT) throw new Error(`${label} must be a file or folder, not the project root.`);
}

// SEC-07: backup outputs must stay inside <project>/backups (which is ignored
// by Git) so backups are never published with the website and path traversal
// (e.g. --out=../../public/...) is rejected.
export function resolveBackupOutput(rawPath, { label = "Backup output path" } = {}) {
  if (typeof rawPath !== "string" || !rawPath.trim() || rawPath.includes("\0")) {
    throw new Error(`${label} is required.`);
  }
  const target = resolve(PROJECT_ROOT, rawPath);
  if (!containsPath(BACKUP_ROOT, target)) throw new Error(`${label} must be inside the project backups/ folder.`);
  rejectProtected(target, label);
  return target;
}

// Restore/import inputs must also come from the project backups/ folder.
export function resolveBackupInput(rawPath, { label = "Backup input path" } = {}) {
  if (typeof rawPath !== "string" || !rawPath.trim() || rawPath.includes("\0")) {
    throw new Error(`${label} is required.`);
  }
  const target = resolve(PROJECT_ROOT, rawPath);
  if (!containsPath(BACKUP_ROOT, target)) throw new Error(`${label} must be inside the project backups/ folder.`);
  rejectProtected(target, label);
  return target;
}
