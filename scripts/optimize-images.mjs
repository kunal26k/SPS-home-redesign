// Writes right-sized WebP versions of the built pages' images, for visitors. Run by build-and-deploy.sh
// after build.mjs.
//
//   SHARP_DIR=/path/containing/node_modules/sharp node scripts/optimize-images.mjs <distDir>
//
// Every local <img> with a `sizes` attribute in <distDir>/*.html gets a srcset of
// opt/<path without extension>-<width>.webp files; `src` stays the original, and the page's structure does not
// change. The banner video's poster gets one WebP version. The Events & Gallery viewer is told, in
// <script id="eg-webp">, which photos have versions. An image that cannot be read keeps its original.
//
// OPT_CACHE (default: a folder in the system temp dir, never inside the repository) keeps finished versions,
// named by a hash of the source and the encoder settings. Output is the same for the same input.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const WIDTHS = [320, 480, 640, 800, 1080, 1280, 1600, 2000]; // events-gallery.js has the same list
const POSTER_WIDTH = 1600;
const WEBP = { quality: 78, alphaQuality: 90, effort: 5 };
const PARALLEL = 4;

const fail = (message) => {
  console.error(`optimize-images: ${message}`);
  process.exit(1);
};

const dist = process.argv[2] ? resolve(process.argv[2]) : fail("usage: optimize-images.mjs <distDir>");
const cacheDir = resolve(process.env.OPT_CACHE || join(tmpdir(), "sps-opt-cache"));
if (cacheDir === root || cacheDir.startsWith(root + sep)) fail("OPT_CACHE must be outside the repository (prepare-content commits everything in it)");
if (!process.env.SHARP_DIR) fail("SHARP_DIR is not set. Install sharp (npm install --prefix <dir> sharp) and set SHARP_DIR=<dir>.");
let sharp;
try {
  sharp = createRequire(join(process.env.SHARP_DIR, "node_modules/"))("sharp");
} catch (e) {
  fail(`cannot load sharp from ${process.env.SHARP_DIR}/node_modules (${e.message})`);
}
sharp.cache(false);
sharp.concurrency(1); // images are encoded side by side instead

const settings = JSON.stringify([WEBP, sharp.versions]);
mkdirSync(cacheDir, { recursive: true });
const used = new Set();
let fromCache = 0;

// ---- One image ----------------------------------------------------------------------------------------------

/** The WebP at `width`, from the cache or freshly made. */
async function webp(buffer, hash, width) {
  const name = `${hash}-${width}.webp`;
  const file = join(cacheDir, name);
  used.add(name);
  if (existsSync(file) && statSync(file).size) {
    fromCache++;
    return readFileSync(file);
  }
  const out = await sharp(buffer).rotate().resize({ width, withoutEnlargement: true }).webp(WEBP).toBuffer();
  writeFileSync(`${file}.tmp`, out);
  renameSync(`${file}.tmp`, file);
  return out;
}

/** "photos/a b.jpg" -> the file in dist, or null for other sites, data: and paths that leave dist. */
function localFile(url) {
  if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(url)) return null;
  const clean = url.split(/[?#]/)[0].replace(/^(\.\/|\/)+/, "");
  let decoded = clean;
  try { decoded = decodeURIComponent(clean); } catch { /* a "%" in a file name */ }
  for (const path of [clean, decoded]) {
    const full = join(dist, path);
    if (/\.(jpe?g|png|webp)$/i.test(path) && full.startsWith(dist + sep) && existsSync(full)) return { path, full };
  }
  return null;
}

const stems = new Map(); // two files that differ only in extension must not share output names
function stemFor(path) {
  const plain = path.replace(/\.[^.]+$/, "");
  const stem = stems.get(plain) === undefined || stems.get(plain) === path ? plain : `${plain}-${path.split(".").pop()}`;
  if (stem === plain) stems.set(plain, path);
  return stem;
}
const urlOf = (path) => path.split("/").map(encodeURIComponent).join("/"); // also spaces and commas, for srcset

/**
 * The versions of one image: { width (of the source), list: [[url, w]], full (bytes served at source width),
 * size (of the source), topIsOriginal }. `widths` picks which to make, from the source width.
 */
async function versions({ path, full }, stem, widths) {
  const buffer = readFileSync(full);
  const hash = createHash("sha256").update(buffer).update(settings).digest("hex").slice(0, 32);
  const meta = await sharp(buffer).metadata();
  if (meta.pages > 1) return null; // animated: left alone
  const width = meta.orientation >= 5 ? meta.height : meta.width;
  const out = { width, list: [], size: buffer.length, full: buffer.length, topIsOriginal: false, smallerThanOriginal: true };
  for (const w of widths(width)) {
    const data = await webp(buffer, hash, w);
    if (data.length >= buffer.length) {
      if (w === width) { out.topIsOriginal = true; out.list.push([urlOf(path), w]); }
      else out.smallerThanOriginal = false; // a bigger "smaller copy" is no use
      continue;
    }
    const target = `opt/${stem}-${w}.webp`;
    mkdirSync(dirname(join(dist, target)), { recursive: true });
    writeFileSync(join(dist, target), data);
    if (w === width) out.full = data.length;
    out.list.push([urlOf(target), w]);
  }
  return out;
}

const ladder = (width) => [...WIDTHS.filter((w) => w < width), width];

// ---- The pages ------------------------------------------------------------------------------------------------

const unescape = (s) => s.replace(/&(amp|lt|gt|quot|#x27);/g, (_, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#x27": "'" })[e]);
const attr = (tag, name) => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? unescape(m[1]) : undefined;
};

const pages = readdirSync(dist).filter((f) => f.endsWith(".html")).sort().map((name) => ({ name, html: readFileSync(join(dist, name), "utf8") }));
const jobs = new Map(); // path -> { file, stem, widths, result }
const want = (file, widths = ladder) => {
  if (!jobs.has(file.path)) jobs.set(file.path, { file, stem: stemFor(file.path), widths });
  return jobs.get(file.path);
};

// The browser also loads the tab icon; a WebP copy of the same picture would download it twice.
const icons = new Set(pages.flatMap((p) => [...p.html.matchAll(/<link\b[^>]*\srel="(?:shortcut )?icon"[^>]*>/g)].map((m) => localFile(attr(m[0], "href") ?? "")?.path)));

/** The file an <img> gets its versions from: the widest in its srcset (the events cards), else its src. */
function imgSource(tag) {
  if (attr(tag, "sizes") === undefined) return null;
  const set = (attr(tag, "srcset") ?? "").split(",").map((c) => c.trim().split(/\s+/)).filter((c) => c[0]);
  set.sort((a, b) => parseInt(b[1], 10) - parseInt(a[1], 10));
  const file = localFile(set[0]?.[0] ?? attr(tag, "src") ?? "");
  return file && !icons.has(file.path) ? file : null;
}
const posters = new Map(); // path -> job
for (const page of pages) {
  for (const [tag] of page.html.matchAll(/<img\b[^>]*>/g)) {
    const file = imgSource(tag);
    if (file) want(file);
  }
  for (const [tag] of page.html.matchAll(/<video\b[^>]*>/g)) {
    const file = localFile(attr(tag, "poster") ?? "");
    if (file) posters.set(file.path, { file, stem: stemFor(file.path), widths: (w) => [Math.min(w, POSTER_WIDTH)] });
  }
}

// Events & Gallery: the viewer and the bookshelf load photos by name, from the data in the page.
const gallery = pages.find((p) => p.name === "events-gallery.html");
const galleryFiles = [];
const data = gallery && /<script type="application\/json" id="eg-data">([\s\S]*?)<\/script>/.exec(gallery.html);
if (data) {
  for (const [id, album] of Object.entries(JSON.parse(data[1]))) {
    album.photos.forEach((p, i) => {
      const base = `photos/events/${id}/${String(i + 1).padStart(2, "0")}`; // as events-gallery.js names them
      for (const url of [p[3] || `${base}.jpg`, p[4] || `${base}-t.jpg`]) {
        const file = localFile(url);
        if (file) galleryFiles.push([url, want(file)]);
      }
    });
  }
}

// ---- Encode, a few at a time ------------------------------------------------------------------------------------

const queue = [...jobs.values(), ...posters.values()];
let next = 0;
await Promise.all(Array.from({ length: PARALLEL }, async () => {
  while (next < queue.length) {
    const job = queue[next++];
    try {
      job.result = await versions(job.file, job.stem, job.widths);
    } catch (e) {
      console.warn(`optimize-images: warning: ${job.file.path} keeps its original (${e.message})`);
    }
  }
}));

// ---- Point the pages at them ------------------------------------------------------------------------------------

const srcset = (r) => r.list.map(([url, w]) => `${url} ${w}w`).join(", ");
const worthIt = (r) => r && !(r.list.length === 1 && r.topIsOriginal) && r.list.length > 0;

for (const page of pages) {
  let html = page.html.replace(/<img\b[^>]*>/g, (tag) => {
    const file = imgSource(tag);
    const r = file && jobs.get(file.path)?.result;
    if (!worthIt(r)) return tag;
    const added = ` srcset="${srcset(r)}"`;
    return / srcset="/.test(tag) ? tag.replace(/ srcset="[^"]*"/, () => added) : tag.replace(/^<img/, () => `<img${added}`);
  });
  html = html.replace(/<video\b[^>]*>/g, (tag) => {
    const file = localFile(attr(tag, "poster") ?? "");
    const r = file && posters.get(file.path)?.result;
    if (!r || r.topIsOriginal || !r.list.length) return tag;
    return tag.replace(/ poster="[^"]*"/, () => ` poster="${r.list[0][0]}"`);
  });
  if (page === gallery && data) {
    // Each photo's source width; negative when its full size stays the original file.
    const map = {};
    for (const [url, job] of galleryFiles) {
      const r = job.result;
      if (worthIt(r) && r.smallerThanOriginal && job.stem === job.file.path.replace(/\.[^.]+$/, "")) map[url] = r.topIsOriginal ? -r.width : r.width;
    }
    const json = JSON.stringify(map).replace(/</g, "\\u003c");
    html = html.replace('<script type="application/json" id="eg-data">', (at) => `<script type="application/json" id="eg-webp">${json}</script>\n${at}`);
  }
  if (html !== page.html) writeFileSync(join(dist, page.name), html);
}

// ---- Tidy the cache and report -------------------------------------------------------------------------------------

// Keep what this job or the one before it used. A job may build twice (live, then preview), and each build
// must not throw away what only the other one needs.
const run = process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_RUN_ID}.${process.env.GITHUB_RUN_ATTEMPT ?? 1}` : "local";
const indexFile = join(cacheDir, "index.json");
let index = { runs: [], entries: {} };
try { index = JSON.parse(readFileSync(indexFile, "utf8")); } catch { /* first run */ }
index.runs = [...index.runs.filter((r) => r !== run), run].slice(-2);
for (const name of used) index.entries[name] = run;
for (const name of readdirSync(cacheDir)) {
  if (name === "index.json") continue;
  if (!index.runs.includes(index.entries[name])) rmSync(join(cacheDir, name), { force: true, recursive: true });
}
for (const name of Object.keys(index.entries)) if (!existsSync(join(cacheDir, name))) delete index.entries[name];
writeFileSync(indexFile, JSON.stringify(index));

const done = queue.filter((j) => j.result);
const sum = (key) => done.reduce((n, j) => n + j.result[key], 0);
const mb = (n) => `${(n / 1048576).toFixed(2)} MB`;
console.log(`optimize-images: ${done.length} images, ${mb(sum("size"))} original -> ${mb(sum("full"))} at full width (smaller widths are extra); ${fromCache} of ${used.size} versions from the cache`);
