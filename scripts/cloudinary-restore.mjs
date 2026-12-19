import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { cloudinaryUploadSignature } from "../cloudflare/worker.mjs";
import { containsPath, resolveBackupInput } from "./backup-paths.mjs";

export function validateAssetEntry(asset) {
  if (!asset || typeof asset !== "object"
    || !asset.public_id || typeof asset.public_id !== "string" || !/^[A-Za-z0-9_./-]+$/.test(asset.public_id)
    || asset.public_id.split("/").some((part) => part === ".." || part === "" || part === ".")
    || !asset.format || typeof asset.format !== "string" || !/^[a-z0-9]+$/i.test(asset.format)
    || !asset.original_file || typeof asset.original_file !== "string"
    || asset.original_file.startsWith("/") || asset.original_file.startsWith("\\")
    || asset.original_file.split(/[\\/]/).some((part) => part === ".." || part === "" || part === ".")
    || typeof asset.sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(asset.sha256)) {
    throw new Error("Invalid Cloudinary asset entry.");
  }
  return asset;
}

export function resolveRestoreFile(root, asset) {
  validateAssetEntry(asset);
  const originalsRoot = join(root, "originals");
  const filePath = join(originalsRoot, asset.original_file);
  if (!containsPath(originalsRoot, filePath)) throw new Error("Invalid Cloudinary asset path.");
  return filePath;
}

async function main() {
  const backupFolder = process.argv[2];
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;
  if (!backupFolder || !cloudName || !apiKey || !apiSecret) {
    throw new Error("Pass the backup folder (inside backups/) and set the target Cloudinary account variables.");
  }
  const root = resolveBackupInput(backupFolder, { label: "Cloudinary restore folder" });
  const manifest = JSON.parse(await readFile(join(root, "cloudinary-manifest.json"), "utf8"));
  if (!manifest || manifest.schemaVersion !== 1 || !Array.isArray(manifest.assets)) throw new Error("Unsupported Cloudinary backup manifest.");
  const targetCloudName = cloudName;
  const confirmation = `--confirm-target=${targetCloudName}`;
  if (!process.argv.includes("--apply") || !process.argv.includes(confirmation)) {
    // Validate asset entries during dry-run too so a corrupt/traversal manifest
    // is caught before any upload.
    manifest.assets.forEach((asset) => validateAssetEntry(asset));
    console.log(JSON.stringify({ dryRun: true, sourceCloudName: manifest.sourceCloudName, targetCloudName, assets: manifest.assets.length }));
    console.log(`Dry run only. To upload these assets, rerun with --apply ${confirmation}`);
    return;
  }

  const results = [];
  for (const asset of manifest.assets) {
    const filePath = resolveRestoreFile(root, asset);
    const bytes = await readFile(filePath);
    const digest = createHash("sha256").update(bytes).digest("hex");
    if (digest !== asset.sha256) throw new Error(`Checksum mismatch for ${asset.public_id}; upload stopped.`);
    const timestamp = Math.floor(Date.now() / 1000);
    const parameters = {
      allowed_formats: "jpg,png,webp", eager: "w_1600,c_limit,q_auto",
      overwrite: "false", public_id: asset.public_id, timestamp, type: "authenticated"
    };
    const signature = await cloudinaryUploadSignature(parameters, apiSecret);
    const form = new FormData();
    form.append("file", new Blob([bytes], { type: `image/${asset.format === "jpg" ? "jpeg" : asset.format}` }), `${asset.public_id.split("/").at(-1)}.${asset.format}`);
    for (const [key, value] of Object.entries(parameters)) form.append(key, String(value));
    form.append("api_key", apiKey);
    form.append("signature", signature);
    const response = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`, { method: "POST", body: form });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.public_id !== asset.public_id) throw new Error(`Cloudinary restore failed for ${asset.public_id}: ${result.error?.message || response.statusText}`);
    results.push({
      source_public_id: asset.public_id, target_public_id: result.public_id,
      source_asset_id: asset.asset_id, target_asset_id: result.asset_id, format: result.format
    });
    console.log(`Restored ${asset.public_id}`);
  }

  await writeFile(join(root, `cloudinary-restore-map-${targetCloudName}.json`), `${JSON.stringify({ targetCloudName, restoredAt: new Date().toISOString(), assets: results }, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
  console.log(`Restored ${results.length} images. Update Firestore asset IDs from the restore map before enabling the new site.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
