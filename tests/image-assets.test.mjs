import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

const root = process.cwd();

async function bytes(file) {
  const info = await stat(path.join(root, file));
  return info.size;
}

function jpegSize(buffer) {
  assert.equal(buffer[0], 0xff, "JPEG SOI");
  assert.equal(buffer[1], 0xd8, "JPEG SOI");
  let i = 2;
  while (i < buffer.length) {
    if (buffer[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = buffer[i + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    const length = buffer.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: buffer.readUInt16BE(i + 5), width: buffer.readUInt16BE(i + 7) };
    }
    i += 2 + length;
  }
  throw new Error("No JPEG size marker");
}

async function imageSize(file) {
  return jpegSize(await readFile(path.join(root, file)));
}

function assertAspectPreserved(before, after) {
  const ratioBefore = before.width / before.height;
  const ratioAfter = after.width / after.height;
  assert.ok(Math.abs(ratioBefore - ratioAfter) / ratioBefore < 0.01,
    `aspect ratio changed: ${ratioBefore} -> ${ratioAfter}`);
}

test("legacy external article images are replaced with verified local images", async () => {
  const academic = await readFile(path.join(root, "articles/academic-excellence-at-naggalama.html"), "utf8");
  const africanUnion = await readFile(path.join(root, "articles/the-african-union-summit-mock-debate-2025.html"), "utf8");
  const nairobi = await readFile(path.join(root, "articles/the-school-debate-team-shines-in-nairobi.html"), "utf8");

  assert.match(academic, /src="\.\.\/assets\/img\/web\/61-In-another-view\.jpg" alt="" width="600" height="338" loading="lazy"/);
  assert.match(academic, /src="\.\.\/assets\/img\/web\/64-New-Girls-Dormitory\.jpg" alt="" width="600" height="338" loading="lazy"/);
  assert.match(africanUnion, /src="\.\.\/assets\/img\/web\/258-image\.jpg" alt="" width="600" height="400" loading="lazy"/);
  assert.match(nairobi, /src="\.\.\/assets\/img\/web\/345-image\.jpg" alt="" width="227" height="340" loading="lazy"/);
  for (const html of [academic, africanUnion, nairobi]) {
    assert.doesNotMatch(html, /i0\.wp\.com|stjoseph-naggalama\.sc\.ug\/wp-content/);
  }
});

test("local image references in changed public pages resolve to files", async () => {
  const pages = [
    "index.html",
    "projects.html",
    "news.html",
    "gallery.html",
    "articles/academic-excellence-at-naggalama.html",
    "articles/the-african-union-summit-mock-debate-2025.html",
    "articles/the-school-debate-team-shines-in-nairobi.html",
    "articles/new-curriculum-takes-centre-stage.html"
  ];
  for (const page of pages) {
    const html = await readFile(path.join(root, page), "utf8");
    const refs = [...html.matchAll(/\b(?:src|data-full)="([^"]+)"/g)].map((m) => m[1])
      .filter((ref) => /^(?:\.\.\/)?assets\/img\//.test(ref) && /\.(?:jpe?g|png|webp|gif)$/i.test(ref));
    assert.ok(refs.length > 0, `${page} has local image references`);
    const base = path.dirname(path.join(root, page));
    for (const ref of refs) {
      const file = page.startsWith("articles/") ? path.join(root, ref.replace(/^\.\.\//, "")) : path.resolve(base, ref);
      await assert.doesNotReject(stat(file), `${page}: missing ${ref}`);
    }
  }
});

test("optimised derivatives keep aspect ratios and reduce sizes", async () => {
  const checks = [
    ["assets/img/DSC_0142-scaled.jpg", "assets/img/thumb/DSC_0142-scaled.jpg", 100 * 1024],
    ["assets/img/s4-2024-scaled.jpg", "assets/img/thumb/s4-2024-scaled.jpg", 70 * 1024],
    ["assets/img/fixtures.jpeg", "assets/img/thumb/fixtures.jpg", 120 * 1024],
    ["assets/img/s4-2024-scaled.jpg", "assets/img/web/s4-2024-scaled.jpg", 180 * 1024],
    ["assets/img/bodybg.jpg", "assets/img/web/bodybg-960.jpg", 110 * 1024],
    ["assets/img/web/DSC_0129-scaled.jpg", "assets/img/web/DSC_0129-scaled-960.jpg", 115 * 1024]
  ];
  for (const [beforeFile, afterFile, maxBytes] of checks) {
    const before = await imageSize(beforeFile);
    const after = await imageSize(afterFile);
    assertAspectPreserved(before, after);
    assert.ok(await bytes(afterFile) < maxBytes, `${afterFile} should be under ${maxBytes} bytes`);
  }
  assert.ok(await bytes("assets/img/thumb/DSC_0142-scaled.jpg") < 800 * 1024, "original source remains present");
});

test("updated image references include matching width and height attributes", async () => {
  const index = await readFile(path.join(root, "index.html"), "utf8");
  const projects = await readFile(path.join(root, "projects.html"), "utf8");
  const bodybg = await imageSize("assets/img/web/bodybg-960.jpg");
  const projectsImg = await imageSize("assets/img/web/DSC_0129-scaled-960.jpg");
  assert.match(index, new RegExp(`src="assets/img/web/bodybg-960\\.jpg"[^>]*width="${bodybg.width}" height="${bodybg.height}"`));
  assert.match(projects, new RegExp(`src="assets/img/web/DSC_0129-scaled-960\\.jpg"[^>]*width="${projectsImg.width}" height="${projectsImg.height}"`));
  const s4Article = await readFile(path.join(root, "articles/new-curriculum-takes-centre-stage.html"), "utf8");
  const s4 = await imageSize("assets/img/web/s4-2024-scaled.jpg");
  assert.match(s4Article, new RegExp(`src="\\.\\./assets/img/web/s4-2024-scaled\\.jpg"[^>]*width="${s4.width}" height="${s4.height}"`));
});
