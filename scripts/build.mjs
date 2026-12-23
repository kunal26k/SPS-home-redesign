// Builds the website into dist/ from templates/ and content/. No dependencies.
//
//   node scripts/build.mjs [--out <dir>] [--live]
//
// --out    output folder (default dist). It is emptied first.
// --live   also publish the content portal (dist/admin/) and the compare page (dist/compare/).
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parse, render } from "./lib/render.mjs";
import { imageSize } from "./lib/image-size.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const out = resolve(root, args.includes("--out") ? args[args.indexOf("--out") + 1] : "dist");
if (root === out || root.startsWith(out + sep)) throw new Error("build: --out must not contain the repository");

const PAGES = [
  ["index", "index.html", "home"],
  ["about", "about.html", "about"],
  ["academics", "academics.html", "academics"],
  ["admissions", "admissions.html", "admissions"],
  ["events-gallery", "events-gallery.html", "events-gallery"],
  ["404", "404.html", "404"],
];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const PUBLIC_DIRS = ["assets", "photos", "video", "vendor", "uploads"];

const read = (p) => readFileSync(join(root, p), "utf8");
const json = (p) => JSON.parse(read(p));
const list = (v) => (Array.isArray(v) ? v : []);
const text = (v) => (typeof v === "string" ? v : "");
const rel = (v) => text(v).replace(/^\/+/, "");

const sizes = new Map();
function size(value) {
  const p = rel(value);
  if (!sizes.has(p)) {
    const full = join(root, p);
    if (existsSync(full)) sizes.set(p, imageSize(readFileSync(full)));
    else {
      console.warn(`build: warning: ${p} is used by the content but does not exist`);
      sizes.set(p, null);
    }
  }
  return sizes.get(p);
}

// ---- Albums -------------------------------------------------------------------------------------------------
const RESERVED = new Set(["albums", "main", "eg-data", "eg-viewer", "eg-panel", "eg-month-title", "page-title", "site-nav-menu"]);
function loadAlbums() {
  const used = new Set(RESERVED);
  return list(json("content/albums.json").albums).flatMap((a) => {
    const photos = list(a?.photos).filter((p) => p && rel(p.src));
    if (!photos.length || !/^\d{4}-\d{2}-\d{2}$/.test(text(a.date))) return []; // not ready: leave it off the site
    const slug = (text(a.id) || text(a.title)).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "album";
    let id = slug;
    for (let n = 2; used.has(id); n++) id = `${slug}-${n}`;
    used.add(id);
    return [{ ...a, key: text(a.id), id, photos }];
  });
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const schoolYearOf = (date) => Number(date.slice(0, 4)) - (Number(date.slice(5, 7)) >= 4 ? 0 : 1);
const full = (p) => rel(p.src);
const thumb = (p) => rel(p.thumb) || rel(p.src);

/** Everything the Events & Gallery page generates from the albums, for one school year (April to March). */
function gallery(albums, wantedYear) {
  const newest = albums.reduce((m, a) => (a.date > m ? a.date : m), "");
  const asked = /^\s*(\d{4})/.exec(text(wantedYear))?.[1];
  const start = asked ? Number(asked) : newest ? schoolYearOf(newest) : schoolYearOf(new Date().toISOString().slice(0, 10));
  const inYear = albums.filter((a) => schoolYearOf(a.date) === start).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const seen = {};
  const data = {};
  const cards = inYear.map((a) => {
    const month = Number(a.date.slice(5, 7));
    const place = (seen[month] = (seen[month] ?? -1) + 1);
    data[a.id] = {
      desc: text(a.desc),
      photos: a.photos.map((p, i) => {
        const s = size(p.src);
        const entry = [text(p.alt), s?.w ?? p.w ?? 0, s?.h ?? p.h ?? 0];
        // events-gallery.js assumes photos/events/<album>/NN.jpg; name the files only when they differ.
        const base = `photos/events/${a.id}/${String(i + 1).padStart(2, "0")}`;
        if (full(p) !== `${base}.jpg` || thumb(p) !== `${base}-t.jpg`) entry.push(full(p), thumb(p));
        return entry;
      }),
    };
    const cover = a.photos[0];
    return {
      id: a.id, month, date: a.date, title: text(a.title), cat: text(a.cat),
      thumb: thumb(cover), full: full(cover), fullWidth: size(cover.src)?.w ?? cover.w ?? 1280,
      wide: place % 5 < 2, // the first two of every five cards are the large ones
      countText: plural(a.photos.length, "photo"), photoCount: a.photos.length,
    };
  });
  const yearOf = (m) => (m >= 4 ? start : start + 1);
  const month = cards[0]?.month ?? 4;
  const inMonth = cards.filter((c) => c.month === month);
  const sum = (cs) => cs.reduce((n, c) => n + c.photoCount, 0);
  return {
    year: `${start}-${String(start + 1).slice(2)}`,
    none: !cards.length,
    cards,
    albumCount: String(cards.length),
    photoCount: String(sum(cards)),
    month: String(month),
    monthTitle: `${MONTHS[month - 1]} ${yearOf(month)}`,
    monthAlbums: plural(inMonth.length, "album"),
    monthPhotos: plural(sum(inMonth), "photo"),
    tabs: [4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3].map((m) => {
      const count = cards.filter((c) => c.month === m).length;
      return {
        month: String(m), name: MONTHS[m - 1], empty: !count, count: String(count), word: count === 1 ? "album" : "albums",
        selected: String(m === month), tabindex: m === month ? "0" : "-1",
      };
    }),
    firstFull: cards[0]?.full ?? "",
    data: JSON.stringify(data).replace(/</g, "\\u003c"),
  };
}

/** Home page: news stories and the photo collage, taken from the chosen albums. */
function homeExtras(home, albums, onPage) {
  const byId = new Map(albums.map((a) => [a.key || a.id, a]));
  const news = list(home.news?.items).flatMap((item) => {
    const a = byId.get(item?.album);
    if (!a) return [];
    const photo = a.photos[1] ?? a.photos[0];
    return [{
      title: text(a.title), date: a.date, cat: text(a.cat), text: text(a.desc), anchor: onPage.has(a.id) ? a.id : "",
      thumb: thumb(a.photos[0]), photo: full(photo), photoAlt: text(photo.alt),
    }];
  });
  const collage = list(home.news?.collage).flatMap((item) => {
    const a = byId.get(item?.album);
    return a ? [{ thumb: thumb(a.photos[(Number(item.photo) || 1) - 1] ?? a.photos[0]) }] : [];
  });
  return { "@news": news, "@collage": collage };
}

// ---- Hidden sections ------------------------------------------------------------------------------------------
/** Section ids switched off in the content, as { file, id }, read from the templates' {{#if x.visible}} blocks. */
function hiddenAnchors() {
  const hidden = [];
  for (const [template, file, content] of PAGES) {
    const data = json(`content/pages/${content}.json`);
    for (const m of read(`templates/${template}.html`).matchAll(/\{\{#if (\w+)\.visible\}\}<[^>]*?\bid="([^"]+)"/g)) {
      if (!data[m[1]]?.visible) hidden.push({ file, id: m[2] });
    }
  }
  return hidden;
}

/** Removes links that would point at a hidden section (and the list item holding only that link). */
function dropLinks(html, file, hidden) {
  for (const h of hidden) {
    const targets = [`${h.file}#${h.id}`, ...(h.file === file ? [`#${h.id}`] : [])];
    for (const t of targets) {
      const href = t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const a = `<a [^>]*href="${href}"[^>]*>(?:(?!</a>)[\\s\\S])*</a>`;
      html = html.replace(new RegExp(`[ \\t]*<li[^>]*>\\s*${a}\\s*</li>\\n?`, "g"), "").replace(new RegExp(`[ \\t]*${a}\\n?`, "g"), "");
    }
  }
  return html;
}

// ---- Build ------------------------------------------------------------------------------------------------------
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const site = json("content/site.json");
const albums = loadAlbums();
const eg = gallery(albums, json("content/pages/events-gallery.json").schoolYear?.year);
const onPage = new Set(eg.cards.map((c) => c.id));
const hidden = hiddenAnchors();
const partial = (name) => parse(read(`templates/partials/${name}.html`));

for (const [template, file, content] of PAGES) {
  const data = json(`content/pages/${content}.json`);
  const rootData = { ...data, site, pageFile: file, "@eg": eg, ...(content === "home" ? homeExtras(data, albums, onPage) : {}) };
  const env = { root: rootData, scope: rootData, index: 0, size, partial };
  writeFileSync(join(out, file), dropLinks(render(parse(read(`templates/${template}.html`)), env), file, hidden));
}

for (const name of readdirSync(root)) if (/\.(css|js)$/.test(name)) cpSync(join(root, name), join(out, name));
const inbox = join(root, "uploads", "inbox");
for (const dir of PUBLIC_DIRS) {
  if (existsSync(join(root, dir))) {
    cpSync(join(root, dir), join(out, dir), { recursive: true, filter: (src) => src !== inbox && !/(^|\/)(\.gitkeep|\.DS_Store)$/.test(src) });
  }
}
writeFileSync(join(out, ".nojekyll"), "");

if (args.includes("--live")) {
  mkdirSync(join(out, "compare"), { recursive: true });
  cpSync(join(root, "cms/compare/index.html"), join(out, "compare/index.html"));
  cpSync(join(root, "cms/admin"), join(out, "admin"), { recursive: true });
  cpSync(join(root, "scripts/lib/pages-yml.mjs"), join(out, "admin/pages-yml.js"));
}
console.log(`build: ${PAGES.length} pages -> ${out}`);
