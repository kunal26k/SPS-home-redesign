// Puts back the keys Pages CMS deletes on save. Pages CMS drops every key whose value is an empty
// string (and reformats the JSON), which breaks the TypeScript readers and the .pages.yml check.
//
//   node scripts/fill-empty-fields.mjs [--check] [--root <dir>] [--yaml <file>]
//
// The COMMITTED .pages.yml is the schema (it is never regenerated here). For every file entry it
// walks the fields and restores each missing key: string/text/image/date/select -> "", list -> [],
// object -> {} (filled recursively), boolean -> the field's `default` (a boolean without a default
// is left missing and reported as a warning). Objects are rebuilt in the config's key order, unknown
// keys follow. A file is rewritten (JSON.stringify(data, null, 2) + "\n") only when a key was restored
// or the key order changed. One line is printed per restored key.
//
// --check   write nothing; exit 1 when anything would change.
// --root    resolve content paths from this folder instead of the repo.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseYaml } from "./lib/pages-yml.mjs";

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};
const check = args.includes("--check");
const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = flag("--root") ? resolve(flag("--root")) : repo;
const yamlPath = flag("--yaml") ? resolve(flag("--yaml")) : join(root, ".pages.yml");

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isList = (f) => f.list !== undefined && f.list !== false;

function collectFiles(items, out = []) {
  for (const it of items ?? []) {
    if (it.type === "group") collectFiles(it.items, out);
    else if (it.type === "file" && typeof it.path === "string" && it.path.endsWith(".json")) out.push(it);
  }
  return out;
}

const restored = [];
const warnings = [];

// Returns a new object with the config's keys first (in config order), unknown keys after.
function fillObject(obj, fields, path, file) {
  const out = {};
  for (const f of fields ?? []) {
    const p = path ? `${path}.${f.name}` : f.name;
    if (Object.prototype.hasOwnProperty.call(obj, f.name)) {
      out[f.name] = fillValue(obj[f.name], f, p, file);
      continue;
    }
    if (isList(f)) {
      restored.push(`${file}  ${p} = []`);
      out[f.name] = [];
    } else if (f.type === "object") {
      restored.push(`${file}  ${p} = {}`);
      out[f.name] = fillObject({}, f.fields, p, file);
    } else if (f.type === "boolean") {
      if (typeof f.default === "boolean") {
        restored.push(`${file}  ${p} = ${f.default}`);
        out[f.name] = f.default;
      } else warnings.push(`${file}  ${p} is a boolean with no default in .pages.yml; left missing`);
    } else if (f.type === "number") {
      warnings.push(`${file}  ${p} is a number with no value; left missing`);
    } else {
      restored.push(`${file}  ${p} = ""`);
      out[f.name] = "";
    }
  }
  for (const k of Object.keys(obj)) if (!Object.prototype.hasOwnProperty.call(out, k)) out[k] = obj[k];
  return out;
}

function fillValue(value, f, path, file) {
  if (f.type !== "object" || !f.fields) return value;
  if (isList(f)) {
    if (!Array.isArray(value)) return value;
    return value.map((item, i) => (isObject(item) ? fillObject(item, f.fields, `${path}[${i}]`, file) : item));
  }
  return isObject(value) ? fillObject(value, f.fields, path, file) : value;
}

const config = parseYaml(readFileSync(yamlPath, "utf8"));
let changedFiles = 0;
for (const entry of collectFiles(config.content)) {
  const full = join(root, entry.path);
  if (!existsSync(full)) {
    console.error(`fill-empty-fields: ${entry.path} does not exist`);
    process.exit(2);
  }
  const data = JSON.parse(readFileSync(full, "utf8"));
  const before = restored.length;
  const filled = fillObject(data, entry.fields, "", entry.path);
  const restoredHere = restored.length - before;
  const reordered = JSON.stringify(filled) !== JSON.stringify(data);
  if (!restoredHere && !reordered) continue;
  changedFiles++;
  if (!restoredHere) restored.push(`${entry.path}  (key order restored)`);
  if (!check) writeFileSync(full, JSON.stringify(filled, null, 2) + "\n");
}

for (const r of restored) console.log(`${check ? "would restore" : "restored"}  ${r}`);
for (const w of warnings) console.log(`WARN  ${w}`);
if (!changedFiles) console.log("fill-empty-fields: nothing missing");
else console.log(`fill-empty-fields: ${check ? "would change" : "changed"} ${changedFiles} file(s)`);
process.exit(check && changedFiles ? 1 : 0);
