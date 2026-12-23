// Processes photos uploaded through Pages CMS. Run by .github/workflows/site.yml on every push.
//
//   SHARP_DIR=/path/containing/node_modules/sharp node scripts/process-photos.mjs
//
// a) Album uploads: every item in an album's `newPhotos` list ({ photo: "/uploads/inbox/X.jpg", caption })
//    becomes NN.jpg (long edge <= 1280, JPEG q82 mozjpeg, metadata stripped, EXIF rotation applied)
//    and NN-t.jpg (long edge 480, the rule the existing thumbnails follow), is appended to the album's
//    `photos`, and the inbox original is deleted. `newPhotos` is then emptied.
// b) Page images: any /uploads/... or /photos/... image (not photos/events/) referenced from
//    content/**/*.json whose long edge is over 2000 px is resized in place to 2000 px.
//
// Idempotent: a second run finds nothing to do and changes no file. A missing or unreadable file
// stops the run with a non-zero exit before anything is written.
// sharp is not a dependency of the site; the workflow installs it outside the repo.

import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = root; // the repository folder is the public folder
const albumsPath = join(root, "content/albums.json");
const contentDir = join(root, "content");

const FULL_EDGE = 1280;
const THUMB_EDGE = 480;
const PAGE_EDGE = 2000;
const QUALITY = 82;
const THUMB_QUALITY = 78;
const INBOX = "uploads/inbox/";

const fail = (message) => {
  console.error(`process-photos: ${message}`);
  process.exit(1);
};

if (!process.env.SHARP_DIR) fail("SHARP_DIR is not set. Install sharp (npm install --prefix <dir> sharp) and set SHARP_DIR=<dir>.");
let sharp;
try {
  sharp = createRequire(join(process.env.SHARP_DIR, "node_modules/"))("sharp");
} catch (e) {
  fail(`cannot load sharp from ${process.env.SHARP_DIR}/node_modules (${e.message})`);
}

const rel = (p) => String(p).replace(/^\/+/, "");
const slugify = (s) =>
  String(s)
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "album";
const pad = (n) => String(n).padStart(2, "0");

function readInput(photoPath, where) {
  const p = rel(photoPath);
  if (!p.startsWith(INBOX)) fail(`${where}: "${photoPath}" is not in the photo inbox (/${INBOX}...)`);
  for (const candidate of new Set([p, safeDecode(p)])) {
    const full = join(publicDir, candidate);
    if (existsSync(full) && statSync(full).isFile()) return { full, buf: readFileSync(full) };
  }
  fail(`${where}: file not found: ${p}`);
}
function safeDecode(p) {
  try {
    return decodeURIComponent(p);
  } catch {
    return p;
  }
}

// ------------------------------------------------------------------------------------ a) albums
const albumsText = readFileSync(albumsPath, "utf8");
const data = JSON.parse(albumsText);
const albums = data.albums;
const summary = [];

// Validate and read every upload first, so a bad file stops the run before anything is written.
const queue = [];
for (const album of albums) {
  const items = Array.isArray(album.newPhotos) ? album.newPhotos : [];
  items.forEach((item, i) => {
    const where = `album "${album.title ?? album.id}" newPhotos[${i}]`;
    if (!item || typeof item.photo !== "string" || !item.photo) fail(`${where}: no photo`);
    const input = readInput(item.photo, where);
    queue.push({ album, item, where, ...input });
  });
}
const decoded = new Map();
for (const q of queue) {
  try {
    decoded.set(q.full, await sharp(q.buf).metadata());
  } catch (e) {
    fail(`${q.where}: cannot read image ${q.item.photo} (${e.message})`);
  }
}

const usedIds = new Set(albums.map((a) => a.id).filter(Boolean));
const written = [];
const consumed = new Set();

for (const album of albums) {
  const mine = queue.filter((q) => q.album === album);
  if (!mine.length) continue;
  album.photos = Array.isArray(album.photos) ? album.photos : [];

  let folder;
  if (album.photos.length) {
    folder = dirname(rel(album.photos[0].src));
  } else {
    if (!album.date) fail(`album "${album.title}": has no date, cannot name its photo folder`);
    if (!album.id) {
      let id = slugify(album.title);
      for (let n = 2; usedIds.has(id); n++) id = `${slugify(album.title)}-${n}`;
      album.id = id;
      usedIds.add(id);
    }
    folder = `photos/events/${album.date}-${album.id}`;
  }
  mkdirSync(join(publicDir, folder), { recursive: true });

  let next =
    Math.max(0, ...album.photos.map((p) => Number(/(\d+)\.jpe?g$/i.exec(p.src)?.[1] ?? 0))) + 1;
  for (const q of mine) {
    while (existsSync(join(publicDir, folder, `${pad(next)}.jpg`))) next++;
    const name = pad(next++);
    const base = sharp(q.buf).rotate();
    const full = await base
      .clone()
      .resize({ width: FULL_EDGE, height: FULL_EDGE, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: QUALITY, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });
    const thumb = await base
      .clone()
      .resize({ width: THUMB_EDGE, height: THUMB_EDGE, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: THUMB_QUALITY, mozjpeg: true })
      .toBuffer();
    writeFileSync(join(publicDir, folder, `${name}.jpg`), full.data);
    writeFileSync(join(publicDir, folder, `${name}-t.jpg`), thumb);
    const caption = typeof q.item.caption === "string" ? q.item.caption.trim() : "";
    album.photos.push({
      src: `/${folder}/${name}.jpg`,
      thumb: `/${folder}/${name}-t.jpg`,
      alt: caption || album.title,
      w: full.info.width,
      h: full.info.height,
    });
    consumed.add(q.full);
    written.push(`${folder}/${name}.jpg (${full.info.width}x${full.info.height}, ${full.data.length} B)`);
    summary.push(`album "${album.title}": ${rel(q.item.photo)} -> ${folder}/${name}.jpg`);
  }
}

// newPhotos is always the last key and always empty after processing.
data.albums = albums.map((a) => {
  const { newPhotos, ...rest } = a;
  void newPhotos;
  return { ...rest, newPhotos: [] };
});
const newAlbumsText = JSON.stringify(data, null, 2) + "\n";
if (newAlbumsText !== albumsText) {
  writeFileSync(albumsPath, newAlbumsText);
  summary.push("content/albums.json updated");
}
for (const f of consumed) rmSync(f);

// ------------------------------------------------------------------------------------ b) page images
const walkJson = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? walkJson(join(dir, d.name)) : d.name.endsWith(".json") ? [join(dir, d.name)] : [],
  );
const IMG = /^\/?(?:uploads|photos)\/.+\.(?:jpe?g|png|webp)$/i;
const referenced = new Set();
const collect = (v) => {
  if (typeof v === "string") {
    if (IMG.test(v) && !rel(v).startsWith("photos/events/") && !rel(v).startsWith(INBOX)) referenced.add(rel(v));
  } else if (Array.isArray(v)) v.forEach(collect);
  else if (v && typeof v === "object") Object.values(v).forEach(collect);
};
for (const f of walkJson(contentDir)) collect(JSON.parse(readFileSync(f, "utf8")));

for (const p of [...referenced].sort()) {
  const full = join(publicDir, p);
  if (!existsSync(full)) {
    console.warn(`process-photos: warning: content refers to ${p}, which does not exist`);
    continue;
  }
  const buf = readFileSync(full);
  let meta;
  try {
    meta = await sharp(buf).metadata();
  } catch (e) {
    fail(`cannot read image ${p} (${e.message})`);
  }
  // Orientation 5-8 means the stored pixels are sideways; the displayed long edge is the same either way.
  const long = Math.max(meta.width ?? 0, meta.height ?? 0);
  if (long <= PAGE_EDGE) continue;
  let pipe = sharp(buf).rotate().resize({ width: PAGE_EDGE, height: PAGE_EDGE, fit: "inside", withoutEnlargement: true });
  if (meta.format === "png") pipe = pipe.png({ compressionLevel: 9 });
  else if (meta.format === "webp") pipe = pipe.webp({ quality: QUALITY });
  else pipe = pipe.jpeg({ quality: QUALITY, mozjpeg: true });
  const out = await pipe.toBuffer({ resolveWithObject: true });
  const tmp = `${full}.tmp`;
  writeFileSync(tmp, out.data);
  renameSync(tmp, full);
  summary.push(`page image ${p}: ${meta.width}x${meta.height} (${buf.length} B) -> ${out.info.width}x${out.info.height} (${out.data.length} B)`);
}

// ------------------------------------------------------------------------------------ report
if (written.length) console.log(`new album photos (${written.length}):\n  ${written.join("\n  ")}`);
console.log(summary.length ? `process-photos: ${summary.length} change(s)\n  ${summary.join("\n  ")}` : "process-photos: nothing to do");
