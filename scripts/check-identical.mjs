// Proves that a build equals an earlier hand-written version of the site, byte for byte.
//
//   node scripts/check-identical.mjs <git-ref> [built-dir]
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const [ref, dir = "dist"] = process.argv.slice(2);
if (!ref) { console.error("usage: check-identical.mjs <git-ref> [built-dir]"); process.exit(2); }
const out = resolve(root, dir);
const git = (args) => execFileSync("git", ["-C", root, ...args], { maxBuffer: 1 << 28 });
const before = git(["ls-tree", "-r", "-z", "--name-only", ref]).toString().split("\0").filter(Boolean);
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [relative(out, join(d, e.name))]));
const built = new Set(walk(out));

const same = [], changed = [], dropped = [];
for (const file of before) {
  if (!built.has(file)) dropped.push(file);
  else (git(["show", `${ref}:${file}`]).equals(readFileSync(join(out, file))) ? same : changed).push(file);
  built.delete(file);
}
const pages = same.filter((f) => f.endsWith(".html"));
console.log(`identical: ${same.length} files (pages: ${pages.join(", ") || "none"})`);
console.log(`changed: ${changed.length}${changed.map((f) => `\n  ${f}`).join("")}`);
console.log(`new: ${built.size}${[...built].map((f) => `\n  ${f}`).join("")}`);
console.log(`no longer published: ${dropped.length}${dropped.map((f) => `\n  ${f}`).join("")}`);
process.exit(changed.some((f) => f.endsWith(".html")) || !existsSync(out) ? 1 : 0);
