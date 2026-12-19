import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, sep } from "node:path";
import { cloudinaryDeliverySignature } from "../cloudflare/worker.mjs";
import { containsPath, resolveBackupOutput } from "./backup-paths.mjs";

const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
const apiKey = process.env.CLOUDINARY_API_KEY;
const apiSecret = process.env.CLOUDINARY_API_SECRET;
const outputFlag = process.argv.find((argument) => argument.startsWith("--out="));
if (!cloudName || !apiKey || !apiSecret || !outputFlag) {
  throw new Error("Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET and pass --out=backups/<folder>.");
}
// SEC-07: originals and manifest must stay inside <project>/backups.
const output = resolveBackupOutput(outputFlag.slice("--out=".length), { label: "Cloudinary backup folder" });
const originalsRoot = join(output, "originals");
const authorization = `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString("base64")}`;
const manifest = { schemaVersion: 1, sourceCloudName: cloudName, exportedAt: new Date().toISOString(), assets: [] };
let nextCursor = "";

do {
  const query = new URLSearchParams({ max_results: "100" });
  if (nextCursor) query.set("next_cursor", nextCursor);
  const response = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/resources/image/authenticated?${query}`, { headers: { Authorization: authorization } });
  const page = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Cloudinary asset listing failed: ${page.error?.message || response.statusText}`);
  for (const item of page.resources || []) {
    const publicId = String(item.public_id || "");
    const format = String(item.format || "");
    if (!publicId || publicId.includes("..") || publicId.startsWith("/") || !/^[a-z0-9]+$/i.test(format)) {
      throw new Error("Cloudinary returned an unsupported asset record.");
    }
    const tail = `${publicId}.${format}`;
    const signature = await cloudinaryDeliverySignature(tail, apiSecret);
    const encodedId = publicId.split("/").map(encodeURIComponent).join("/");
    const downloadUrl = `https://res.cloudinary.com/${encodeURIComponent(cloudName)}/image/authenticated/s--${signature}--/${encodedId}.${encodeURIComponent(format)}`;
    const imageResponse = await fetch(downloadUrl);
    if (!imageResponse.ok) throw new Error(`Could not download Cloudinary original ${publicId}: ${imageResponse.statusText}`);
    const bytes = Buffer.from(await imageResponse.arrayBuffer());
    const relativePath = `${publicId}.${format}`.split("/").map((part) => part.replace(/[^a-zA-Z0-9._-]/g, "_")).join(sep);
    const filePath = join(originalsRoot, relativePath);
    if (!containsPath(originalsRoot, filePath)) throw new Error(`Refusing unsafe Cloudinary backup path for ${publicId}.`);
    await mkdir(dirname(filePath), { recursive: true });
    await writeFile(filePath, bytes, { flag: "wx" });
    manifest.assets.push({
      public_id: publicId, asset_id: item.asset_id || "", resource_type: item.resource_type || "image",
      delivery_type: item.type || "authenticated", format, version: item.version || null,
      bytes: item.bytes || bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"),
      original_file: relativePath
    });
    console.log(`Saved ${publicId}`);
  }
  nextCursor = page.next_cursor || "";
} while (nextCursor);

await mkdir(output, { recursive: true });
await writeFile(join(output, "cloudinary-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
console.log(`Saved ${manifest.assets.length} Cloudinary originals and manifest in ${output}`);
