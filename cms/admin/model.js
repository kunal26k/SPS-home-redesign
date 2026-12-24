// Pure helpers for the SPS admin portal: schema tree, defaults, diffing, three-way merge, file names.
// No DOM and no network, so the same file is exercised by Node tests and by the browser.

export const IMAGE_EXT = /\.(jpe?g|png|webp|gif|avif|svg)$/i;
// Listing the types (not image/*) makes iPhones hand over JPEG instead of HEIC, which the site cannot use.
export const UPLOAD_ACCEPT = "image/jpeg,image/png,image/webp,image/gif,image/avif,image/svg+xml";
export const WARN_BYTES = 20 * 1024 * 1024;
export const MAX_BYTES = 45 * 1024 * 1024; // what may be saved
export const MAX_ORIGINAL_BYTES = 100 * 1024 * 1024; // a photo before it is made smaller
export const VIDEO_EXT = /\.(mp4|mov|m4v)$/i;
export const VIDEO_ACCEPT = "video/mp4,video/quicktime,.mp4,.mov,.m4v";

export const isVideoFile = (file) => VIDEO_EXT.test(file.name) || /^video\/(mp4|quicktime|x-m4v)$/i.test(file.type);

/** Does an MP4 or MOV hold a picture track? (A track handler of type "vide", whatever the codec.) */
export function hasVideoTrack(b) {
  const is = (i, word) => word.split("").every((c, k) => b[i + k] === c.charCodeAt(0));
  for (let i = b.indexOf(0x68); i >= 0; i = b.indexOf(0x68, i + 1)) if (is(i, "hdlr") && is(i + 12, "vide")) return true;
  return false;
}

/** "2 photos and 1 video" for the waiting uploads ([{ path }]). */
export function uploadSummary(uploads) {
  const videos = uploads.filter((u) => VIDEO_EXT.test(u.path)).length;
  const n = (count, word) => (count ? `${count} ${word}${count === 1 ? "" : "s"}` : "");
  return [n(uploads.length - videos, "photo"), n(videos, "video")].filter(Boolean).join(" and ");
}

export const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
export const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
export const serialize = (data) => JSON.stringify(data, null, 2) + "\n";

// ---- Config ------------------------------------------------------------------------------------

/** Turn the parsed .pages.yml into { media: Map<name, media>, nav: [...], entries: [...] }. */
export function buildSchema(yml) {
  const media = new Map();
  for (const m of yml.media || []) {
    media.set(m.name, { name: m.name, label: m.label || m.name, input: trimSlash(m.input), output: "/" + trimSlash(m.output) });
  }
  const entries = [];
  const walk = (items) =>
    (items || []).map((it) => {
      if (it.type === "group") return { type: "group", name: it.name, label: it.label || it.name, items: walk(it.items) };
      if (it.type === "file") {
        const e = { type: "file", name: it.name, label: it.label || it.name, path: it.path, fields: it.fields || [] };
        entries.push(e);
        return e;
      }
      return null; // collections and other types are not used by this site
    }).filter(Boolean);
  const nav = walk(yml.content);
  return { media, nav, entries };
}

const trimSlash = (s) => String(s || "").replace(/^\/+|\/+$/g, "");

// ---- File names ----------------------------------------------------------------------------------

/** lowercase, spaces to dashes, odd characters removed, extension kept (and lowercased). */
export function safeName(name) {
  const dot = name.lastIndexOf(".");
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot + 1) : "";
  const clean = (s) =>
    s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
      .replace(/\s+/g, "-").replace(/[^a-z0-9._-]/g, "").replace(/[-_.]{2,}/g, "-").replace(/^[-_.]+|[-_.]+$/g, "");
  const b = clean(base) || "photo";
  const e = clean(ext);
  return e ? `${b}.${e}` : b;
}

/** dir + safe name, adding -2, -3 … until the path is not in `taken` (a Set of lowercase paths). */
export function uniquePath(dir, name, taken, prefix = "") {
  const safe = safeName(prefix + name);
  const dot = safe.lastIndexOf(".");
  const base = dot > 0 ? safe.slice(0, dot) : safe;
  const ext = dot > 0 ? safe.slice(dot) : "";
  let path = `${dir}/${base}${ext}`;
  for (let n = 2; taken.has(path.toLowerCase()); n++) path = `${dir}/${base}-${n}${ext}`;
  return path;
}

export function slug(text) {
  return safeName(String(text)).replace(/\./g, "-").replace(/-{2,}/g, "-").replace(/^-|-$/g, "");
}

export function todayIso(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// ---- Fields -------------------------------------------------------------------------------------------

export const isList = (f) => !!f.list;
export const isObjectList = (f) => isList(f) && f.type === "object";

/** Plain text of a value for titles and the review list. */
export function plain(v, max = 70) {
  if (v === undefined || v === null) return "";
  let s = Array.isArray(v) ? v.map((x) => plain(x, 1e9)).join(", ") : isObj(v) ? "" : String(v);
  s = s.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s;
}

/** Title of a list item from list.collapsible.summary ({index}, {field} or {fields.field}), else first string field. */
export function itemTitle(field, item, index) {
  const n = index + 1;
  const tpl = field.list && field.list.collapsible && field.list.collapsible.summary;
  const fields = field.fields || [];
  if (tpl && isObj(item)) {
    let used = false;
    const text = String(tpl).replace(/\{([^}]+)\}/g, (_, key) => {
      if (key === "index") return String(n);
      const name = key.replace(/^fields\./, "");
      const v = plain(item[name], 60);
      if (v) used = true;
      return v;
    });
    if (used) return plain(text, 80);
  } else if (isObj(item)) {
    const first = fields.find((f) => (f.type === "string" || f.type === "text") && plain(item[f.name]));
    if (first) return `${n}. ${plain(item[first.name], 60)}`;
  }
  return `Item ${n}`;
}

export function defaultValue(field, ctx = {}) {
  if (field.list) return [];
  switch (field.type) {
    case "boolean": return field.default === undefined ? false : !!field.default;
    case "number": return field.default === undefined ? 0 : field.default;
    case "date": return ctx.today || todayIso();
    case "select": {
      const vals = field.options && field.options.values;
      return field.default !== undefined ? field.default : vals && vals.length ? vals[0] : "";
    }
    case "object": return newObject(field.fields || [], ctx);
    default: return field.default === undefined ? "" : field.default;
  }
}

/** A new object with every field defaulted, in field order. */
export function newObject(fields, ctx) {
  const o = {};
  for (const f of fields) o[f.name] = defaultValue(f, ctx);
  return o;
}

/** Every string in a JSON value (used to see which uploads are still referenced). */
export function allStrings(v, out = new Set()) {
  if (typeof v === "string") out.add(v);
  else if (Array.isArray(v)) v.forEach((x) => allStrings(x, out));
  else if (isObj(v)) Object.values(v).forEach((x) => allStrings(x, out));
  return out;
}

/** Visit every field/value pair the form shows. Returns counts, never changes data. */
export function walkFields(fields, obj, visit, path = []) {
  for (const f of fields) {
    const v = isObj(obj) ? obj[f.name] : undefined;
    const p = [...path, f.name];
    if (f.list) {
      visit({ field: f, value: v, path: p, kind: "list" });
      if (Array.isArray(v) && f.type === "object") v.forEach((it, i) => walkFields(f.fields || [], it, visit, [...p, i]));
      else if (Array.isArray(v)) v.forEach((it, i) => visit({ field: f, value: it, path: [...p, i], kind: "leaf" }));
    } else if (f.type === "object" && f.fields) {
      visit({ field: f, value: v, path: p, kind: "object" });
      walkFields(f.fields, v, visit, p);
    } else visit({ field: f, value: v, path: p, kind: "leaf" });
  }
}

// ---- Diff for the review dialog --------------------------------------------------------------------------

/** List of { path:[labels], before, after, type, note?, removed? } for everything the schema covers. */
export function diffFields(fields, before, after, path = [], out = []) {
  const b = isObj(before) ? before : {};
  const a = isObj(after) ? after : {};
  for (const f of fields) {
    const lp = [...path, f.label || f.name];
    const bv = b[f.name], av = a[f.name];
    if (eq(bv, av)) continue;
    if (f.list) diffList(f, bv, av, lp, out);
    else if (f.type === "object" && f.fields) diffFields(f.fields, bv, av, lp, out);
    else out.push({ path: lp, before: bv, after: av, type: f.type });
  }
  return out;
}

function diffList(f, bv, av, lp, out) {
  const ba = Array.isArray(bv) ? bv : [];
  const aa = Array.isArray(av) ? av : [];
  const objects = f.type === "object";
  for (let i = 0; i < Math.max(ba.length, aa.length); i++) {
    if (i < ba.length && i < aa.length) {
      if (eq(ba[i], aa[i])) continue;
      if (objects) diffFields(f.fields || [], ba[i], aa[i], [...lp, itemTitle(f, aa[i], i)], out);
      else out.push({ path: [...lp, `Item ${i + 1}`], before: ba[i], after: aa[i], type: f.type });
    } else if (i < aa.length) {
      const title = objects ? itemTitle(f, aa[i], i) : `Item ${i + 1}`;
      const before = out.length;
      if (objects) leavesOf(f.fields || [], aa[i], [...lp, `${title} (new)`], out);
      else out.push({ path: [...lp, `${title} (new)`], before: undefined, after: aa[i], type: f.type });
      if (out.length === before) out.push({ path: [...lp, `${title} (new)`], before: undefined, after: undefined, note: "empty item" });
    } else {
      out.push({ path: [...lp, objects ? itemTitle(f, ba[i], i) : `Item ${i + 1}`], before: objects ? undefined : ba[i], after: undefined, removed: true, type: f.type });
    }
  }
}

function leavesOf(fields, obj, path, out) {
  for (const f of fields) {
    const v = obj && obj[f.name];
    const lp = [...path, f.label || f.name];
    if (f.list) { if (Array.isArray(v) && v.length) diffList(f, [], v, lp, out); }
    else if (f.type === "object" && f.fields) leavesOf(f.fields, v, lp, out);
    else if (v !== "" && v !== undefined && v !== null && !(f.type === "boolean" && v === (f.default === undefined ? false : f.default)))
      out.push({ path: lp, before: undefined, after: v, type: f.type });
  }
}

// ---- Three-way merge (re-applying a user's edits after someone else saved) ----------------------------------------------

/** merge3(base, mine, theirs): keeps their changes and mine; where both changed the same value, mine wins and the path is listed. */
export function merge3(base, mine, theirs, path = [], conflicts = []) {
  if (eq(mine, base)) return theirs;
  if (eq(theirs, base) || eq(theirs, mine)) return mine;
  if (isObj(base) && isObj(mine) && isObj(theirs)) {
    const out = {};
    const keys = [...Object.keys(theirs), ...Object.keys(mine).filter((k) => !(k in theirs))];
    for (const k of keys) {
      if (!(k in mine) && k in base) { if (eq(theirs[k], base[k])) continue; } // I removed it, they did not touch it
      const r = merge3(base[k], k in mine ? mine[k] : undefined, theirs[k], [...path, k], conflicts);
      if (r !== undefined) out[k] = r;
    }
    return out;
  }
  conflicts.push(path.join("."));
  return mine;
}
