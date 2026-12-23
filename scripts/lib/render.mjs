// The template renderer used by scripts/build.mjs.
//
//   {{path}}                 text, HTML-escaped
//   {{path|rich}}            text that may hold <em> <strong> <br> <a href> <abbr> <small> <span>
//   {{path|rich:textlink}}   same, and every link gets class="textlink"
//   {{path|href}}            a link address
//   {{path|src}}             an image or video path ("/photos/x.jpg" is written as "photos/x.jpg")
//   {{path|w}} {{path|h}}    width / height read from that image file
//   {{path|date:D MMM YYYY}} a yyyy-MM-dd date (D, DD, MMM, YYYY)
//   {{#each path}}..{{|}}..{{/each}}   repeat; the part after {{|}} goes between items
//   {{#if path}}..{{else}}..{{/if}}
//   {{@i}} {{@n}} {{@n2}}    inside a list: 0-based, 1-based, 1-based two digits
//   {{@cycle:a,b,c}}         the value for this position, repeating
//   {{@id:a,b}}              the value for this position, then item3, item4 ...
//   {{@current:path}}        aria-current="page" when the link is the page being built
//   {{@openfirst}}           " open" on the first item of a list
//   {{@raw:path}}            a value built by build.mjs, written as it is (never used for admin text)
//   {{> name}}               templates/partials/name.html
// A missing value renders as blank.

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#x27;" })[c]);

const ALLOWED = new Set(["em", "strong", "br", "a", "abbr", "small", "span", "b", "i"]);
const escapeText = (s) => s.replace(/&(?!(?:amp|lt|gt|quot|nbsp|#\d+|#x[0-9a-fA-F]+);)/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const safeHref = (u) => (/^\s*(javascript|data|vbscript):/i.test(u) ? "#" : u);

export function rich(value, linkClass) {
  const s = String(value);
  const tag = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:\s+[a-zA-Z-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*\/?>/g;
  let out = "";
  let last = 0;
  const open = [];
  for (const m of s.matchAll(tag)) {
    const name = m[2].toLowerCase();
    if (!ALLOWED.has(name)) continue;
    out += escapeText(s.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[1]) {
      const k = open.lastIndexOf(name);
      if (k < 0) continue;
      while (open.length > k) out += `</${open.pop()}>`;
      continue;
    }
    const attr = (a) => {
      const r = new RegExp(`\\s${a}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(m[3]);
      return r ? (r[1] ?? r[2] ?? r[3]) : undefined;
    };
    let extra = "";
    if (name === "a") {
      if (linkClass) extra += ` class="${linkClass}"`;
      extra += ` href="${escapeText(safeHref(attr("href") ?? "")).replace(/"/g, "&quot;")}"`;
    }
    if (name === "abbr" && attr("title") !== undefined) extra += ` title="${escapeText(attr("title")).replace(/"/g, "&quot;")}"`;
    out += `<${name}${extra}>`;
    if (name !== "br") open.push(name);
  }
  out += escapeText(s.slice(last));
  while (open.length) out += `</${open.pop()}>`;
  return out;
}

const TAG = /\{\{([^{}]*)\}\}/g;

export function parse(template) {
  const root = [];
  const stack = [];
  const target = () => (stack.length ? stack[stack.length - 1].into : root);
  let last = 0;
  for (const m of template.matchAll(TAG)) {
    if (m.index > last) target().push(template.slice(last, m.index));
    last = m.index + m[0].length;
    const inner = m[1].trim();
    const block = /^#(each|if) (.+)$/.exec(inner);
    if (block) {
      const node = { kind: block[1], path: block[2].trim(), body: [], other: [] };
      target().push(node);
      stack.push({ node, into: node.body });
    } else if (inner === "|" || inner === "else") {
      const top = stack[stack.length - 1];
      top.into = top.node.other;
    } else if (inner === "/each" || inner === "/if") {
      const top = stack.pop();
      if (!top || `/${top.node.kind}` !== inner) throw new Error(`Template error: unexpected {{${inner}}}`);
    } else target().push({ kind: "var", expr: inner });
  }
  if (stack.length) throw new Error(`Template error: unclosed {{#${stack[stack.length - 1].node.kind}}}`);
  if (last < template.length) root.push(template.slice(last));
  return root;
}

function lookup(path, env) {
  const parts = path.split(".");
  let v = env.root;
  if (parts[0] === "this") { v = env.scope; parts.shift(); }
  for (const p of parts) {
    if (v === null || typeof v !== "object" || !Object.prototype.hasOwnProperty.call(v, p)) return undefined;
    v = v[p];
  }
  return v;
}

const truthy = (v) => (Array.isArray(v) ? v.length > 0 : typeof v === "string" ? v.trim() !== "" : !!v);

export function formatDate(iso, format) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso));
  if (!m || !MONTHS[m[2] - 1]) return "";
  return format.replace(/YYYY|MMM|DD|D/g, (t) => ({ YYYY: m[1], MMM: MONTHS[m[2] - 1].slice(0, 3), DD: m[3], D: String(Number(m[3])) })[t]);
}

function variable(expr, env) {
  if (expr.startsWith("> ")) return render(env.partial(expr.slice(2).trim()), env);
  if (expr === "@openfirst") return env.index === 0 ? " open" : "";
  if (expr === "@i") return String(env.index);
  if (expr === "@n") return String(env.index + 1);
  if (expr === "@n2") return String(env.index + 1).padStart(2, "0");
  if (expr.startsWith("@cycle:")) { const a = expr.slice(7).split(","); return a[env.index % a.length]; }
  if (expr.startsWith("@id:")) { const a = expr.slice(4).split(","); return a[env.index] || `item${env.index + 1}`; }
  if (expr.startsWith("@current:")) return lookup(expr.slice(9), env) === env.root.pageFile ? ' aria-current="page"' : "";
  if (expr.startsWith("@raw:")) return String(lookup(expr.slice(5), env) ?? "");
  const bar = expr.indexOf("|");
  const path = bar < 0 ? expr : expr.slice(0, bar);
  const filter = bar < 0 ? "" : expr.slice(bar + 1);
  const v = lookup(path, env);
  if (v === undefined || v === null || v === "") return "";
  if (typeof v !== "string" && typeof v !== "number") throw new Error(`Content error: "${path}" must be text or a number`);
  const colon = filter.indexOf(":");
  const name = colon < 0 ? filter : filter.slice(0, colon);
  const arg = colon < 0 ? "" : filter.slice(colon + 1);
  switch (name) {
    case "": return escapeHtml(v);
    case "rich": return rich(v, arg);
    case "href": return escapeHtml(safeHref(String(v)));
    case "src": return escapeHtml(String(v).replace(/^\/+/, ""));
    case "w": return String(env.size(String(v))?.w ?? "");
    case "h": return String(env.size(String(v))?.h ?? "");
    case "date": return escapeHtml(formatDate(v, arg));
    default: throw new Error(`Template error: unknown filter ${name}`);
  }
}

export function render(nodes, env) {
  let out = "";
  for (const n of nodes) {
    if (typeof n === "string") out += n;
    else if (n.kind === "var") out += variable(n.expr, env);
    else if (n.kind === "if") out += render(truthy(lookup(n.path, env)) ? n.body : n.other, env);
    else {
      const list = lookup(n.path, env) ?? [];
      if (!Array.isArray(list)) throw new Error(`Content error: "${n.path}" must be a list`);
      list.forEach((item, i) => {
        const inner = { ...env, scope: item ?? {}, index: i };
        if (i) out += render(n.other, inner);
        out += render(n.body, inner);
      });
    }
  }
  return out;
}
