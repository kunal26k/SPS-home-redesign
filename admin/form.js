// Form generated from the .pages.yml field definitions. The form edits a JSON object in place: it only
// writes a key when the user changes that field, so keys it has no field for stay exactly as they were.
import { h, append, nextId, autosize, fmtBytes } from "./dom.js";
import { isObj, itemTitle, newObject, isObjectList, defaultValue, UPLOAD_ACCEPT, VIDEO_ACCEPT } from "./model.js";

const get = (ref, name) => {
  const o = ref.get();
  return o === undefined ? undefined : o[name];
};

export function renderFields(parent, fields, ref, ctx, depth = 0) {
  for (const f of fields) parent.append(renderField(f, ref, ctx, depth));
}

function renderField(field, ref, ctx, depth) {
  if (field.list) {
    if (ctx.entry.name === "albums" && field.name === "photos" && (field.fields || []).some((f) => f.name === "thumb")) return renderPhotoGrid(field, ref, ctx);
    if (ctx.entry.name === "albums" && field.name === "newPhotos") return renderAddPhotos(field, ref, ctx);
    return field.type === "object" ? renderObjectList(field, ref, ctx, depth) : renderScalarList(field, ref, ctx);
  }
  if (field.type === "object" && field.fields) return renderObjectCard(field, ref, ctx, depth);
  return renderLeaf(field, ref, ctx);
}

// ---- Leaves ----------------------------------------------------------------------------------------------

function help(field, id) {
  return field.description ? h("p", { class: "help", id }, field.description) : null;
}

function renderLeaf(field, ref, ctx) {
  const id = nextId("fld");
  const hid = id + "-h";
  const wrap = h("div", { class: "field" + (field.type === "boolean" ? " field-bool" : ""), "data-field": field.name });
  const set = (v) => { ref.ensure()[field.name] = v; ctx.changed(); };
  const cur = get(ref, field.name);
  if (field.type === "image") {
    append(wrap, [h("span", { class: "label", id: id + "-l" }, field.label || field.name), renderImage(field, ref, ctx, id), help(field, hid)]);
    return wrap;
  }
  if (field.type === "file") {
    append(wrap, [h("span", { class: "label", id: id + "-l" }, field.label || field.name), renderVideo(field, ref, ctx, id), help(field, hid)]);
    return wrap;
  }
  const control = makeControl(field, cur, set, ctx, id, field.description ? hid : null);
  if (field.type === "boolean") {
    append(wrap, [h("label", { class: "switch", for: id }, control, h("span", { class: "track", "aria-hidden": "true" }), h("span", { class: "label" }, field.label || field.name)), help(field, hid)]);
  } else {
    append(wrap, [h("label", { class: "label", for: id }, field.label || field.name), control, help(field, hid)]);
  }
  return wrap;
}

/** The input element for a scalar field. `set` is called with the new value. */
function makeControl(field, value, set, ctx, id, describedBy) {
  const ro = !!field.readonly;
  const common = { id, disabled: ro, "aria-describedby": describedBy };
  const str = value === undefined || value === null ? "" : String(value);
  if (field.options && field.options.source === "albums") {
    const s = h("select", common);
    const choices = ctx.albums.map((a) => [a.id, a.title]);
    if (!choices.some(([v]) => v === str)) choices.unshift([str, str === "" ? "(choose an album)" : `${str} (no such album)`]);
    for (const [v, label] of choices) s.append(h("option", { value: v }, label));
    s.value = str;
    s.addEventListener("change", () => set(s.value));
    return s;
  }
  switch (field.type) {
    case "text": {
      const t = h("textarea", { ...common, rows: 1, class: "autogrow", spellcheck: "true" });
      t.value = str;
      t.addEventListener("input", () => { autosize(t); set(t.value); });
      requestAnimationFrame(() => autosize(t));
      return t;
    }
    case "boolean": {
      const c = h("input", { ...common, type: "checkbox", role: "switch" });
      c.checked = value === undefined ? (field.default === undefined ? false : !!field.default) : !!value;
      c.addEventListener("change", () => set(c.checked));
      return c;
    }
    case "date": {
      const i = h("input", { ...common, type: "date" });
      i.value = str;
      i.addEventListener("input", () => set(i.value));
      return i;
    }
    case "number": {
      const i = h("input", { ...common, type: "number" });
      i.value = str;
      i.addEventListener("input", () => set(i.value === "" ? "" : Number(i.value)));
      return i;
    }
    case "select": {
      const vals = (field.options && field.options.values) || [];
      const s = h("select", common);
      const list = vals.includes(str) ? vals : [str, ...vals];
      for (const v of list) s.append(h("option", { value: v }, v === "" ? "(none)" : String(v)));
      s.value = str;
      s.addEventListener("change", () => set(s.value));
      return s;
    }
    default: {
      const i = h("input", { ...common, disabled: false, readonly: ro, type: "text" }); // readonly: still readable and selectable
      i.value = str;
      i.addEventListener("input", () => set(i.value));
      return i;
    }
  }
}

// ---- Images -------------------------------------------------------------------------------------------------

function renderImage(field, ref, ctx, id) {
  const media = ctx.media.get(field.options && field.options.media);
  const box = h("div", { class: "image", id, role: "group", "aria-labelledby": id + "-l" });
  const paint = () => {
    const v = get(ref, field.name);
    const value = typeof v === "string" ? v : "";
    const url = value ? ctx.imageUrl(value) : "";
    const thumb = url
      ? h("img", { class: "thumb", src: url, alt: "", loading: "lazy", onerror: (e) => e.target.classList.add("broken") })
      : h("div", { class: "thumb empty" }, "No image");
    const ro = !!field.readonly;
    const upload = h("input", { type: "file", accept: UPLOAD_ACCEPT, class: "sr-only", tabindex: "-1" });
    const status = h("p", { class: "help", role: "status" });
    let uploadBtn;
    upload.addEventListener("change", async () => {
      const file = upload.files[0];
      upload.value = "";
      if (!file) return;
      uploadBtn.disabled = true;
      status.textContent = "Optimizing…";
      try {
        const up = await ctx.uploadFile(file, media);
        ref.ensure()[field.name] = up.value;
        ctx.changed();
        paint();
      } catch (e) { ctx.notify(e.message, "error"); }
      uploadBtn.disabled = false;
      status.textContent = "";
    });
    uploadBtn = h("button", { type: "button", disabled: ro || !media, onclick: () => upload.click() }, "Upload new");
    box.replaceChildren(
      thumb,
      h("div", { class: "image-side" },
        h("code", { class: "path" }, value || "(none)"),
        h("div", { class: "row" },
          h("button", { type: "button", disabled: ro || !media, onclick: async () => {
            const picked = await ctx.pickImage(media);
            if (picked) { ref.ensure()[field.name] = picked; ctx.changed(); paint(); }
          } }, "Choose from library"),
          uploadBtn,
          h("button", { type: "button", disabled: ro || !value, onclick: () => { ref.ensure()[field.name] = ""; ctx.changed(); paint(); } }, "Clear"),
          upload),
        status));
  };
  paint();
  return box;
}

// ---- Video --------------------------------------------------------------------------------------------------

function renderVideo(field, ref, ctx, id) {
  const media = ctx.media.get(field.options && field.options.media);
  const box = h("div", { class: "video-field", id, role: "group", "aria-labelledby": id + "-l" });
  const ro = !!field.readonly;
  const paint = () => {
    const v = get(ref, field.name);
    const value = typeof v === "string" ? v : "";
    const input = h("input", { type: "file", accept: VIDEO_ACCEPT, class: "sr-only", tabindex: "-1" });
    const status = h("p", { class: "help", role: "status" });
    const upload = h("button", { type: "button", disabled: ro || !media, onclick: () => input.click() }, "Upload new");
    input.addEventListener("change", async () => {
      const file = input.files[0];
      input.value = "";
      if (!file) return;
      upload.disabled = true;
      status.textContent = "Checking the video…";
      try {
        const up = await ctx.uploadVideo(file, media);
        ref.ensure()[field.name] = up.value;
        ctx.changed();
        paint();
      } catch (e) { ctx.notify(e.message, "error"); upload.disabled = false; status.textContent = ""; }
    });
    const video = value ? h("video", { class: "video-preview", src: ctx.imageUrl(value), controls: true, playsinline: true, preload: "metadata" }) : null;
    if (video) video.muted = true; // the property: the attribute alone does nothing on an element made here
    box.replaceChildren(...[
      video,
      h("code", { class: "path" }, value || "(none)"),
      h("div", { class: "row" }, upload,
        h("button", { type: "button", disabled: ro || !value, onclick: () => { ref.ensure()[field.name] = ""; ctx.changed(); paint(); } }, "Clear"),
        input),
      status].filter(Boolean));
  };
  paint();
  return box;
}

// ---- Objects and lists -----------------------------------------------------------------------------------------

function renderObjectCard(field, ref, ctx, depth) {
  const objRef = {
    get: () => { const o = get(ref, field.name); return isObj(o) ? o : undefined; },
    ensure: () => { const p = ref.ensure(); if (!isObj(p[field.name])) p[field.name] = {}; return p[field.name]; },
  };
  const id = nextId("obj");
  const open = depth > 0 || ctx.expandTop(field);
  const body = h("div", { class: "card-body", id, hidden: !open });
  let rendered = false;
  const fill = () => { if (!rendered) { rendered = true; renderFields(body, field.fields, objRef, ctx, depth + 1); } };
  const toggle = h("button", { type: "button", class: "card-toggle", "aria-expanded": String(open), "aria-controls": id },
    h("span", { class: "chev", "aria-hidden": "true" }), field.label || field.name);
  toggle.addEventListener("click", () => {
    const show = body.hidden;
    if (show) fill();
    body.hidden = !show;
    toggle.setAttribute("aria-expanded", String(show));
    if (show) body.querySelectorAll("textarea.autogrow").forEach(autosize);
  });
  if (open) fill();
  return h("section", { class: "card", "data-field": field.name },
    h("h3", { class: "card-title" }, toggle),
    field.description ? h("p", { class: "help pad" }, field.description) : null,
    body);
}

function listRef(field, ref) {
  return {
    get: () => { const a = get(ref, field.name); return Array.isArray(a) ? a : []; },
    ensure: () => { const p = ref.ensure(); if (!Array.isArray(p[field.name])) p[field.name] = []; return p[field.name]; },
  };
}

function move(arr, i, d) {
  const j = i + d;
  if (j < 0 || j >= arr.length) return false;
  [arr[i], arr[j]] = [arr[j], arr[i]];
  return true;
}

function iconBtn(label, text, onclick, disabled) {
  return h("button", { type: "button", class: "icon", "aria-label": label, title: label, onclick, disabled }, text);
}

function renderObjectList(field, ref, ctx, depth) {
  const lr = listRef(field, ref);
  const list = h("div", { class: "items" });
  const count = h("span", { class: "muted count" });
  const collapsedByDefault = !!(field.list.collapsible && field.list.collapsible.collapsed);

  const paint = () => {
    const arr = lr.get();
    count.textContent = ` (${arr.length})`;
    list.replaceChildren(...arr.map((item, i) => renderItem(item, i, arr.length)));
    if (!arr.length) list.append(h("p", { class: "muted empty-note" }, "No items yet."));
  };

  function renderItem(item, i, n) {
    const id = nextId("item");
    const isOpen = ctx.openState.has(item) ? ctx.openState.get(item) : !collapsedByDefault;
    const title = h("span", { class: "item-title" }, itemTitle(field, item, i));
    const body = h("div", { class: "item-body", id, hidden: !isOpen });
    let rendered = false;
    const fill = () => {
      if (rendered) return;
      rendered = true;
      renderFields(body, field.fields || [], { get: () => item, ensure: () => item }, ctx, depth + 1);
    };
    const toggle = h("button", { type: "button", class: "item-toggle", "aria-expanded": String(isOpen), "aria-controls": id }, h("span", { class: "chev", "aria-hidden": "true" }), title);
    toggle.addEventListener("click", () => {
      const show = body.hidden;
      if (show) fill();
      body.hidden = !show;
      ctx.openState.set(item, show);
      toggle.setAttribute("aria-expanded", String(show));
      if (show) body.querySelectorAll("textarea.autogrow").forEach(autosize);
    });
    if (isOpen) fill();
    const retitle = () => { title.textContent = itemTitle(field, item, i); };
    body.addEventListener("input", retitle);
    body.addEventListener("change", retitle);
    const cur = () => lr.get();
    return h("div", { class: "item", "data-index": String(i) },
      h("div", { class: "item-head" }, toggle,
        iconBtn(`Move item ${i + 1} up`, "↑", () => { if (move(cur(), i, -1)) { ctx.changed(); paint(); } }, i === 0),
        iconBtn(`Move item ${i + 1} down`, "↓", () => { if (move(cur(), i, 1)) { ctx.changed(); paint(); } }, i === n - 1),
        iconBtn(`Remove item ${i + 1}`, "×", () => { cur().splice(i, 1); ctx.openState.delete(item); ctx.changed(); paint(); }, false)),
      body);
  }

  const albumList = ctx.entry.name === "albums" && field.name === "albums"; // "New album" at the top does this properly
  const add = albumList ? null : h("button", { type: "button", onclick: () => {
    const item = newObject(field.fields || []);
    lr.ensure().push(item);
    ctx.openState.set(item, true);
    ctx.changed();
    paint();
    const last = list.querySelector(".item:last-child");
    const first = last && last.querySelector("input:not([type=file]):not(:disabled), textarea:not(:disabled)");
    if (first) first.focus();
  } }, "Add item");
  paint();
  return h("section", { class: "list", "data-field": field.name },
    h("div", { class: "list-head" }, h("h3", { class: "list-title" }, field.label || field.name, count), add),
    field.description ? h("p", { class: "help" }, field.description) : null,
    list);
}

function renderScalarList(field, ref, ctx) {
  const lr = listRef(field, ref);
  const list = h("div", { class: "items scalars" });
  const paint = () => {
    const arr = lr.get();
    list.replaceChildren(...arr.map((v, i) => {
      const id = nextId("sc");
      const control = makeControl({ ...field, list: undefined }, v, (nv) => { lr.ensure()[i] = nv; ctx.changed(); }, ctx, id, null);
      return h("div", { class: "scalar" },
        h("label", { class: "sr-only", for: id }, `${field.label || field.name} ${i + 1}`),
        control,
        iconBtn(`Move item ${i + 1} up`, "↑", () => { if (move(lr.ensure(), i, -1)) { ctx.changed(); paint(); } }, i === 0),
        iconBtn(`Move item ${i + 1} down`, "↓", () => { if (move(lr.ensure(), i, 1)) { ctx.changed(); paint(); } }, i === arr.length - 1),
        iconBtn(`Remove item ${i + 1}`, "×", () => { lr.ensure().splice(i, 1); ctx.changed(); paint(); }, false));
    }));
    if (!arr.length) list.append(h("p", { class: "muted empty-note" }, "No items yet."));
  };
  paint();
  return h("section", { class: "list", "data-field": field.name },
    h("div", { class: "list-head" }, h("h3", { class: "list-title" }, field.label || field.name),
      h("button", { type: "button", onclick: () => { lr.ensure().push(defaultValue({ ...field, list: undefined })); ctx.changed(); paint(); const l = list.querySelector(".scalar:last-child input, .scalar:last-child textarea"); if (l) l.focus(); } }, "Add item")),
    field.description ? h("p", { class: "help" }, field.description) : null,
    list);
}

// ---- Albums: photo grid and "Add photos" ----------------------------------------------------------------------------------

function photoUrl(ctx, p) {
  const src = p.thumb || p.src || "";
  return src ? ctx.imageUrl(src.startsWith("/") ? src : "/" + src) : "";
}

function renderPhotoGrid(field, ref, ctx) {
  const lr = listRef(field, ref);
  const grid = h("div", { class: "photo-grid" });
  const count = h("span", { class: "muted" });
  const altField = (field.fields || []).find((f) => f.name === "alt") || { label: "Alt text", description: "" };
  const paint = () => {
    const arr = lr.get();
    count.textContent = ` (${arr.length})`;
    grid.replaceChildren(...arr.map((p, i) => {
      const id = nextId("alt");
      const url = photoUrl(ctx, p);
      const alt = h("textarea", { id, rows: 2, class: "autogrow", "aria-label": `Alt text for photo ${i + 1}` });
      alt.value = p.alt || "";
      alt.addEventListener("input", () => { autosize(alt); p.alt = alt.value; ctx.changed(); });
      return h("figure", { class: "photo" },
        url ? h("img", { src: url, alt: "", loading: "lazy", onerror: (e) => e.target.classList.add("broken") }) : h("div", { class: "thumb empty" }, "No image"),
        h("figcaption", {}, h("span", { class: "muted dims" }, p.w && p.h ? `${p.w} × ${p.h}` : ""),
          alt,
          h("div", { class: "row" },
            iconBtn(`Move photo ${i + 1} earlier`, "←", () => { if (move(lr.ensure(), i, -1)) { ctx.changed(); paint(); } }, i === 0),
            iconBtn(`Move photo ${i + 1} later`, "→", () => { if (move(lr.ensure(), i, 1)) { ctx.changed(); paint(); } }, i === arr.length - 1),
            iconBtn(`Remove photo ${i + 1} from this album`, "×", () => { lr.ensure().splice(i, 1); ctx.changed(); paint(); }, false))));
    }));
    if (!arr.length) grid.append(h("p", { class: "muted empty-note" }, "No photos in this album yet."));
    grid.querySelectorAll("textarea.autogrow").forEach((t) => requestAnimationFrame(() => autosize(t)));
  };
  paint();
  return h("section", { class: "list", "data-field": field.name },
    h("div", { class: "list-head" }, h("h3", { class: "list-title" }, field.label || field.name, count)),
    h("p", { class: "help" }, `Edit the ${altField.label.toLowerCase()}, reorder, or remove photos from this album. Removing a photo here only hides it from the album.`),
    grid);
}

function renderAddPhotos(field, ref, ctx) {
  const lr = listRef(field, ref);
  const media = ctx.media.get("inbox") || [...ctx.media.values()].find((m) => m.input.endsWith("inbox"));
  const list = h("div", { class: "photo-grid" });
  const input = h("input", { type: "file", accept: UPLOAD_ACCEPT, multiple: true, class: "sr-only", tabindex: "-1", id: nextId("files") });
  const paint = () => {
    const arr = lr.get();
    list.replaceChildren(...arr.map((p, i) => {
      const url = p.photo ? ctx.imageUrl(p.photo) : "";
      const cap = h("input", { type: "text", "aria-label": `Caption for new photo ${i + 1}` });
      cap.value = p.caption || "";
      cap.addEventListener("input", () => { p.caption = cap.value; ctx.changed(); });
      return h("figure", { class: "photo" },
        url ? h("img", { src: url, alt: "", onerror: (e) => e.target.classList.add("broken") }) : h("div", { class: "thumb empty" }, "No image"),
        h("figcaption", {}, h("code", { class: "path" }, (p.photo || "").split("/").pop()), cap,
          h("div", { class: "row" },
            iconBtn(`Remove new photo ${i + 1}`, "×", () => { lr.ensure().splice(i, 1); ctx.changed(); paint(); }, false))));
    }));
  };
  const choose = h("button", { type: "button", onclick: () => input.click() }, "Choose photos…");
  const status = h("p", { class: "help", role: "status" });
  input.addEventListener("change", async () => {
    const files = [...input.files];
    input.value = "";
    const album = ref.get();
    const albumId = album && typeof album.id === "string" ? album.id.trim() : "";
    if (!albumId) { ctx.notify("Give the album a web address name first, then add photos.", "error"); return; }
    choose.disabled = true;
    for (const [i, file] of files.entries()) {
      status.textContent = `Optimizing ${i + 1} of ${files.length}…`;
      try {
        const up = await ctx.uploadFile(file, media, null, { prefix: albumId + "-" });
        lr.ensure().push({ photo: up.value, caption: "" });
        ctx.changed();
        paint();
      } catch (e) { ctx.notify(e.message, "error"); }
    }
    choose.disabled = false;
    status.textContent = "";
  });
  paint();
  return h("section", { class: "list add-photos", "data-field": field.name },
    h("div", { class: "list-head" }, h("h3", { class: "list-title" }, field.label || field.name), choose, input),
    h("p", { class: "help" }, "Choose one or more photos, then save. Each one is made smaller on this device as you add it, and its camera details, including the location, are removed. A few minutes after saving, the photos appear in this album and this list empties."),
    status, list);
}
