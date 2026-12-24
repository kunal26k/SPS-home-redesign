// "Choose from library": a dialog listing the images under a media folder, with folders, search and thumbnails.
import { h } from "./dom.js";
import { IMAGE_EXT, UPLOAD_ACCEPT } from "./model.js";

const PAGE = 60;

/**
 * ctx: { tree: Map<path, {type}>, pending: Map<repoPath, {...}>, imageUrlForPath(repoPath), uploadFile(file, media, dir) }
 * Resolves to the chosen output value ("/photos/x.jpg") or null.
 */
export function openPicker(ctx, media) {
  return new Promise((resolve) => {
    const prefix = media.input + "/";
    const images = () => {
      const out = [];
      for (const [path, e] of ctx.tree) if (e.type === "blob" && path.startsWith(prefix) && IMAGE_EXT.test(path)) out.push({ path, rel: path.slice(prefix.length), isNew: false });
      for (const [path] of ctx.pending) if (path.startsWith(prefix) && IMAGE_EXT.test(path)) out.push({ path, rel: path.slice(prefix.length), isNew: true });
      return out.sort((a, b) => a.rel.localeCompare(b.rel, undefined, { numeric: true }));
    };
    let all = images();
    let cur = "";
    let query = "";
    let shown = PAGE;

    const dlg = h("dialog", { class: "picker", "aria-labelledby": "pickerTitle" });
    const crumbs = h("nav", { class: "crumbs", "aria-label": "Folder" });
    const search = h("input", { type: "search", placeholder: "Search by file name", "aria-label": "Search images" });
    const grid = h("div", { class: "picker-grid" });
    const status = h("p", { class: "muted", role: "status" });
    const fileInput = h("input", { type: "file", accept: UPLOAD_ACCEPT, class: "sr-only", tabindex: "-1" });
    const finish = (v) => { dlg.close(); dlg.remove(); resolve(v); };

    search.addEventListener("input", () => { query = search.value.trim().toLowerCase(); shown = PAGE; paint(); });
    fileInput.addEventListener("change", async () => {
      const f = fileInput.files[0];
      fileInput.value = "";
      if (!f) return;
      uploadBtn.disabled = true;
      status.className = "muted";
      status.textContent = "Optimizing…";
      try {
        const up = await ctx.uploadFile(f, media, cur ? `${media.input}/${cur}` : media.input);
        finish(up.value);
      } catch (e) { status.className = "error"; status.textContent = e.message; }
      uploadBtn.disabled = false;
    });
    const uploadBtn = h("button", { type: "button", onclick: () => fileInput.click() }, "Upload new here");

    function paint() {
      all = images();
      crumbs.replaceChildren(h("button", { type: "button", class: "link", onclick: () => { cur = ""; paint(); } }, media.label));
      let acc = "";
      for (const seg of cur.split("/").filter(Boolean)) {
        acc = acc ? `${acc}/${seg}` : seg;
        const target = acc;
        crumbs.append(" / ", h("button", { type: "button", class: "link", onclick: () => { cur = target; paint(); } }, seg));
      }
      const items = [];
      if (query) {
        for (const im of all) if (im.rel.toLowerCase().includes(query)) items.push({ kind: "img", im });
      } else {
        const folders = new Set();
        const here = cur ? cur + "/" : "";
        for (const im of all) {
          if (!im.rel.startsWith(here)) continue;
          const rest = im.rel.slice(here.length);
          const slash = rest.indexOf("/");
          if (slash >= 0) folders.add(rest.slice(0, slash));
          else items.push({ kind: "img", im });
        }
        [...folders].sort().forEach((f) => items.unshift({ kind: "dir", name: f }));
        items.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "dir" ? -1 : 1));
      }
      grid.replaceChildren(...items.slice(0, shown).map((it) => it.kind === "dir"
        ? h("button", { type: "button", class: "tile folder", onclick: () => { cur = (cur ? cur + "/" : "") + it.name; shown = PAGE; paint(); } }, h("span", { class: "folder-icon", "aria-hidden": "true" }, "📁"), it.name)
        : h("button", { type: "button", class: "tile", title: it.im.rel, onclick: () => finish(media.output + "/" + it.im.rel) },
            h("img", { src: ctx.imageUrlForPath(it.im.path), alt: "", loading: "lazy", onerror: (e) => e.target.classList.add("broken") }),
            h("span", { class: "tile-name" }, it.im.rel.split("/").pop(), it.im.isNew ? h("span", { class: "chip" }, "new") : null))));
      status.className = "muted";
      status.textContent = items.length ? `${Math.min(shown, items.length)} of ${items.length} shown` : query ? "No images match your search." : "No images in this folder.";
      if (items.length > shown) grid.append(h("button", { type: "button", class: "more", onclick: () => { shown += PAGE; paint(); } }, "Show more"));
    }

    dlg.append(
      h("div", { class: "dlg-head" }, h("h2", { id: "pickerTitle" }, `Choose an image: ${media.label}`),
        h("button", { type: "button", onclick: () => finish(null) }, "Close")),
      h("div", { class: "picker-tools" }, crumbs, search, uploadBtn, fileInput),
      status, grid);
    dlg.addEventListener("cancel", (e) => { e.preventDefault(); finish(null); });
    document.body.append(dlg);
    paint();
    dlg.showModal();
    // On touch screens, focusing the search box would open the keyboard over the pictures.
    if (matchMedia("(pointer: coarse)").matches) dlg.querySelector(".dlg-head button").focus();
    else search.focus();
  });
}
