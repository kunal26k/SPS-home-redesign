// Reader for the YAML subset scripts/gen-pages-yml.mjs writes: block maps, block lists of maps,
// plain / double-quoted scalars, and flow lists of scalars. Shared by check-pages-yml.mjs and
// fill-empty-fields.mjs.

function parseScalar(text) {
  const t = text.trim();
  if (t.startsWith('"')) return JSON.parse(t);
  if (t === "true") return true;
  if (t === "false") return false;
  if (t === "null" || t === "~") return null;
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  if (t.startsWith("[") && t.endsWith("]")) {
    const inner = t.slice(1, -1).trim();
    if (!inner) return [];
    const items = [];
    let cur = "";
    let quoted = false;
    for (let i = 0; i < inner.length; i++) {
      const c = inner[i];
      if (c === '"' && inner[i - 1] !== "\\") quoted = !quoted;
      if (c === "," && !quoted) {
        items.push(cur);
        cur = "";
      } else cur += c;
    }
    items.push(cur);
    return items.map(parseScalar);
  }
  return t;
}

export function parseYaml(src) {
  const toks = [];
  for (const raw of src.split("\n")) {
    if (!raw.trim() || raw.trim().startsWith("#")) continue;
    const indent = raw.match(/^ */)[0].length;
    const text = raw.slice(indent).trimEnd();
    if (text === "-" || text.startsWith("- ")) {
      toks.push({ indent, text: "-" });
      const rest = text.slice(2).trim();
      if (rest) toks.push({ indent: indent + 2, text: rest });
    } else toks.push({ indent, text });
  }
  let i = 0;
  const KEY = /^([A-Za-z0-9_-]+):(?: (.*))?$/;

  function node(indent) {
    return toks[i].text === "-" ? seq(indent) : map(indent);
  }
  function seq(indent) {
    const out = [];
    while (i < toks.length && toks[i].indent === indent && toks[i].text === "-") {
      i++;
      if (i < toks.length && toks[i].indent > indent) {
        if (KEY.test(toks[i].text)) out.push(map(toks[i].indent));
        else out.push(parseScalar(toks[i++].text));
      } else out.push(null);
    }
    return out;
  }
  function map(indent) {
    const out = {};
    while (i < toks.length && toks[i].indent === indent && toks[i].text !== "-") {
      const m = KEY.exec(toks[i].text);
      if (!m) throw new Error(`YAML subset: cannot read line "${toks[i].text}"`);
      i++;
      if (m[2] !== undefined && m[2] !== "") out[m[1]] = parseScalar(m[2]);
      else if (i < toks.length && toks[i].indent > indent) out[m[1]] = node(toks[i].indent);
      else out[m[1]] = null;
    }
    return out;
  }
  return node(toks[0].indent);
}
