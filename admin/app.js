// SPS content portal: sign-in, editor, before/after and publish. Talks to the GitHub API with the admin's own token.
import { parseYaml } from "./pages-yml.js";
import { GitHub, GhError, resolveConfig, BRANCH } from "./github.js";
import { h, fmtBytes, autosize } from "./dom.js";
import { buildSchema, clone, serialize, diffFields, merge3, allStrings, uniquePath, IMAGE_EXT, VIDEO_EXT, MAX_BYTES, MAX_ORIGINAL_BYTES, WARN_BYTES, isVideoFile, hasVideoTrack, uploadSummary, slug, todayIso, newObject, isObj, plain } from "./model.js";
import { renderFields } from "./form.js";
import { openPicker } from "./picker.js";
import { optimizeImage } from "./optimize.js";

const cfg = resolveConfig();
// One token per repository: the other portal on the same web address (/SPS/admin/) keeps its own.
const TOKEN_KEY = `sps-admin-token:${cfg.repo}`;
const TITLE = `SPS Content: new website (${cfg.repo.split("/")[1]})`;
document.title = TITLE;
const app = document.getElementById("app");
const narrow = matchMedia("(max-width: 799.98px)"); // the menu is a drawer at these widths

const S = {
  gh: null, user: null, schema: null,
  head: null, tree: new Map(),
  editor: null,
  pending: new Map(),      // repoPath -> { file, url, size, originalSize }   uploads waiting for the next save
  busy: 0,                 // files being checked or made smaller: Save waits for them
  localUrls: new Map(),    // repoPath -> blob: URL, kept after saving because the raw file may lag behind for a few minutes
  openState: new WeakMap(),
  route: null, skipHash: false, timers: new Set(), viewId: 0,
};

// ---- Utilities -------------------------------------------------------------------------------------------------

const storage = () => (localStorage.getItem(TOKEN_KEY) ? localStorage : sessionStorage);
const savedToken = () => localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY) || "";
function clearToken() { localStorage.removeItem(TOKEN_KEY); sessionStorage.removeItem(TOKEN_KEY); }

const ist = (iso) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

function notify(message, kind = "info") {
  let box = document.getElementById("toasts");
  if (!box) { box = h("div", { id: "toasts" }); document.body.append(box); }
  const t = h("div", { class: `toast ${kind}`, role: kind === "error" ? "alert" : "status" }, h("span", {}, message),
    h("button", { type: "button", class: "icon", "aria-label": "Dismiss", onclick: () => t.remove() }, "×"));
  box.append(t);
  if (kind !== "error") setTimeout(() => t.remove(), 9000);
}

function later(fn, ms) {
  const id = setTimeout(() => { S.timers.delete(id); fn(); }, ms);
  S.timers.add(id);
}
function stopTimers() { S.timers.forEach(clearTimeout); S.timers.clear(); S.viewId++; }

function dialog({ title, body, actions, wide }) {
  return new Promise((resolve) => {
    const dlg = h("dialog", { class: wide ? "wide" : "", "aria-labelledby": "dlgTitle" });
    const close = (v) => { dlg.close(); dlg.remove(); resolve(v); };
    const bar = h("div", { class: "actions" });
    for (const a of actions) bar.append(h("button", { type: "button", class: a.primary ? "primary" : "", onclick: () => close(a.value) }, a.label));
    dlg.append(h("h2", { id: "dlgTitle" }, title), h("div", { class: "dlg-body" }, body), bar);
    dlg.addEventListener("cancel", (e) => { e.preventDefault(); close(actions[0].value); });
    dlg.addEventListener("keydown", (e) => { // Enter in a text box confirms
      const ok = actions.find((x) => x.primary);
      if (e.key === "Enter" && e.target.tagName === "INPUT" && ok) { e.preventDefault(); close(ok.value); }
    });
    document.body.append(dlg);
    dlg.showModal();
    (dlg.querySelector(".primary") || dlg.querySelector("button")).focus();
  });
}

const confirmDiscard = () => dialog({
  title: "Discard unsaved changes?",
  body: h("p", {}, "You have changes that are not saved yet. If you leave now, they will be lost."),
  actions: [{ label: "Keep editing", value: false }, { label: "Discard changes", value: true, primary: true }],
});

// Auto-growing text boxes are measured again when the width changes (rotation, window resize).
let lastWidth = window.innerWidth;
window.addEventListener("resize", () => {
  if (window.innerWidth === lastWidth) return;
  lastWidth = window.innerWidth;
  requestAnimationFrame(() => document.querySelectorAll("textarea.autogrow").forEach(autosize));
});

// ---- Image and file helpers ----------------------------------------------------------------------------------------

const media = () => (S.schema ? S.schema.media : new Map());
const rawUrl = (repoPath) => `${cfg.raw}/${cfg.repo}/${BRANCH}/${repoPath.split("/").map(encodeURIComponent).join("/")}`;

function repoPathFor(value) {
  const v = value.startsWith("/") ? value : "/" + value;
  let best = null;
  for (const m of media().values()) if (v.startsWith(m.output + "/") && (!best || m.output.length > best.output.length)) best = m;
  return best ? best.input + v.slice(best.output.length) : v.slice(1); // the repository folder is the public folder
}
const imageUrlForPath = (p) => S.localUrls.get(p) || rawUrl(p);
const imageUrl = (value) => imageUrlForPath(repoPathFor(value));

function takenPaths() {
  const s = new Set();
  for (const p of S.tree.keys()) s.add(p.toLowerCase());
  for (const p of S.pending.keys()) s.add(p.toLowerCase());
  return s;
}

async function uploadFile(file, mediaDef, dir, opts = {}) {
  if (!mediaDef) throw new Error("This field has no photo folder set up.");
  const heicName = /\.(heic|heif)$/i.test(file.name) || /hei[cf]/i.test(file.type);
  if (!(heicName || file.type.startsWith("image/") || IMAGE_EXT.test(file.name))) throw new Error(`${file.name} is not an image.`);
  if (file.size > MAX_ORIGINAL_BYTES) throw new Error(`${file.name} is ${fmtBytes(file.size)}. Photos up to 100 MB can be added, so please make it smaller and try again.`);
  const out = await whileBusy(() => optimizeImage(file));
  if (out.kind === "heic" && (out.failed || out.file === file)) throw new Error(`${file.name} is an iPhone HEIC photo, which this browser cannot convert. Pick it from your photo library so the phone converts it to JPEG, or set Settings, Camera, Formats to "Most Compatible" and take it again.`);
  if (out.file.size > MAX_BYTES) throw new Error(`${file.name} is ${fmtBytes(out.file.size)}. The limit is 45 MB, so please make it smaller (for example 3000 pixels wide) and try again.`);
  if (out.failed) notify(`${file.name} could not be made smaller on this device, so it is uploaded as it is, with its camera details (these can include the location).`, "warn");
  if (out.file.size > WARN_BYTES) notify(`${file.name} is ${fmtBytes(out.file.size)}. That is fine, but saving will take longer.`, "warn");
  return addPending(out.file, mediaDef, dir, opts.prefix, file.size);
}

/** A banner video: only checked here. The website build makes the small versions. */
async function uploadVideo(file, mediaDef) {
  if (!mediaDef) throw new Error("This field has no upload folder set up.");
  if (!isVideoFile(file)) throw new Error(`${file.name} is not a video the website can use. Choose an MP4 or MOV file.`);
  if (file.size > MAX_BYTES) throw new Error(`${file.name} is ${fmtBytes(file.size)}. The limit is 45 MB: trim the clip on your phone first (only the first 20 seconds are used), then try again.`);
  if (!(await whileBusy(() => hasPicture(file)))) throw new Error(`${file.name} has no moving picture in it. Choose another video.`);
  const name = VIDEO_EXT.test(file.name) ? file.name : `${file.name}.${/quicktime/i.test(file.type) ? "mov" : "mp4"}`;
  return addPending(file, mediaDef, null, "", file.size, name);
}

/** False only when the browser can read the file and finds it empty or without a picture. */
async function hasPicture(file) {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.preload = "metadata";
  const meta = await new Promise((resolve) => {
    const done = (v) => { clearTimeout(timer); resolve(v); };
    const timer = setTimeout(() => done(null), 8000);
    video.onloadedmetadata = () => done({ duration: video.duration, width: video.videoWidth });
    video.onerror = () => done(null); // a codec this browser cannot read (HEVC in some): the build can
    video.src = url;
  });
  video.onloadedmetadata = video.onerror = null;
  video.removeAttribute("src");
  video.load();
  URL.revokeObjectURL(url);
  if (!file.size) return false;
  if (!meta) return true;
  if (meta.duration === 0) return false;
  // No width can also mean a codec this browser does not play, so look for the picture track itself.
  return meta.width > 0 || hasVideoTrack(new Uint8Array(await file.arrayBuffer()));
}

async function whileBusy(work) {
  S.busy++;
  updateBar();
  try { return await work(); } finally { S.busy--; updateBar(); }
}

function addPending(file, mediaDef, dir, prefix, originalSize, name = file.name) {
  const repoPath = uniquePath(dir || mediaDef.input, name, takenPaths(), prefix || "");
  const url = URL.createObjectURL(file);
  S.pending.set(repoPath, { file, url, size: file.size, originalSize });
  S.localUrls.set(repoPath, url);
  const value = mediaDef.output + "/" + repoPath.slice(mediaDef.input.length + 1);
  onChanged();
  return { value, repoPath };
}

function discardPending() {
  for (const [p, v] of S.pending) { URL.revokeObjectURL(v.url); S.localUrls.delete(p); }
  S.pending.clear();
}

// ---- Dirty tracking ----------------------------------------------------------------------------------------------------

function referencedPending() {
  if (!S.editor) return [];
  const strings = allStrings(S.editor.data);
  const out = [];
  for (const [path, v] of S.pending) {
    const m = [...media().values()].filter((x) => path.startsWith(x.input + "/")).sort((a, b) => b.input.length - a.input.length)[0];
    const value = m ? m.output + "/" + path.slice(m.input.length + 1) : "/" + path;
    if (strings.has(value)) out.push({ path, ...v });
  }
  return out;
}
const isDirty = () => !!S.editor && (JSON.stringify(S.editor.data) !== S.editor.baseJson || referencedPending().length > 0);

let dirtyTimer = 0;
function onChanged() {
  clearTimeout(dirtyTimer);
  dirtyTimer = setTimeout(updateBar, 120);
}
function updateBar() {
  const save = document.getElementById("saveBtn");
  if (!save) return;
  const d = isDirty();
  save.disabled = !d || S.busy > 0;
  document.getElementById("discardBtn").disabled = !d;
  const st = document.getElementById("dirtyNote");
  st.textContent = d ? "Unsaved changes" : "No changes";
  st.classList.toggle("dirty", d);
}
window.addEventListener("beforeunload", (e) => { if (isDirty() || S.busy) { e.preventDefault(); e.returnValue = ""; } });

// ---- Sign-in -------------------------------------------------------------------------------------------------------------------

function renderSignIn(message) {
  stopTimers();
  setMenu(false, false);
  const input = h("input", { type: "password", id: "tokenInput", autocomplete: "off", spellcheck: "false", required: true, "aria-describedby": "tokenHelp" });
  const remember = h("input", { type: "checkbox", id: "remember" });
  const err = h("p", { class: "error", role: "alert", id: "signinError" }, message || "");
  const btn = h("button", { type: "submit", class: "primary" }, "Sign in");
  const form = h("form", { class: "signin-form" },
    h("label", { class: "label", for: "tokenInput" }, "GitHub token"), input,
    h("label", { class: "check" }, remember, " Remember on this device (only on your own computer)"),
    err, btn);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const token = input.value.trim();
    if (!token) return;
    btn.disabled = true; btn.textContent = "Checking…"; err.textContent = "";
    try {
      await signIn(token, remember.checked);
    } catch (ex) {
      err.textContent = ex.message;
      btn.disabled = false; btn.textContent = "Sign in";
      input.focus();
    }
  });
  app.replaceChildren(h("main", { class: "signin" },
    h("h1", {}, TITLE),
    h("p", { class: "muted" }, "Edit the new school website. Sign in with a GitHub access token."),
    h("p", { class: "banner" }, h("span", {}, "The token must have access to the repository ", h("strong", {}, cfg.repo), ". A token made only for another repository, such as the old website, will not work here.")),
    h("section", { class: "card pad" },
      h("h2", {}, "Create your token (once)"),
      h("ol", { class: "steps" },
        h("li", {}, "Open ", h("a", { href: "https://github.com/settings/personal-access-tokens/new", target: "_blank", rel: "noopener" }, "GitHub: new fine-grained token"), " and sign in if asked."),
        h("li", {}, "Give it any name, for example “SPS new website”, and set an expiry date."),
        h("li", {}, "Under Repository access choose “Only select repositories” and pick ", h("strong", {}, cfg.repo), "."),
        h("li", {}, "Under Permissions, then Repository permissions, set ", h("strong", {}, "Contents"), " to “Read and write” and ", h("strong", {}, "Actions"), " to “Read and write”. (Metadata read is added automatically.)"),
        h("li", {}, "Click “Generate token”, copy it, and paste it below.")),
      h("p", { class: "help", id: "tokenHelp" }, "The token is sent only to GitHub. Anyone who has it can change the website, so never share it. You can revoke it on GitHub at any time.")),
    h("section", { class: "card pad" }, form)));
  input.focus();
}

async function signIn(token, remember) {
  const gh = new GitHub({ api: cfg.api, token, repo: cfg.repo });
  let repo;
  try {
    repo = await gh.repoInfo();
  } catch (e) {
    if (e.status === 404) throw new Error(`This token cannot see ${cfg.repo}. When creating it, pick that repository under “Repository access”.`);
    throw e;
  }
  const readOnly = `This token can read ${cfg.repo} but not change it. On GitHub, set Contents to “Read and write” for this repository, then try again.`;
  if ((repo.permissions && repo.permissions.push === false) || !(await gh.canWrite())) throw new Error(readOnly);
  const user = await gh.user();
  clearToken();
  (remember ? localStorage : sessionStorage).setItem(TOKEN_KEY, token);
  S.gh = gh; S.user = user;
  await startApp();
}

function signOut() {
  clearToken();
  discardPending();
  Object.assign(S, { gh: null, user: null, schema: null, head: null, tree: new Map(), editor: null });
  history.replaceState(null, "", location.pathname + location.search);
  renderSignIn();
}

// ---- Repo state ----------------------------------------------------------------------------------------------------------------------

async function loadHead(force) {
  const b = await S.gh.branch(BRANCH).catch((e) => {
    if (e.status === 404) e.message = `The “${BRANCH}” branch of ${cfg.repo} was not found. It is created by the first website build on GitHub (Actions, workflow “site”). Also check that the token has access to this repository.`;
    throw e;
  });
  const sha = b.commit.sha;
  if (!force && S.head && S.head.sha === sha) return S.head;
  const treeSha = b.commit.commit.tree.sha;
  const t = await S.gh.tree(treeSha);
  S.tree = new Map(t.tree.map((e) => [e.path, e]));
  S.head = { sha, treeSha, truncated: !!t.truncated };
  return S.head;
}

async function loadSchema() {
  const e = S.tree.get(".pages.yml");
  if (!e) throw new Error("The settings file .pages.yml was not found on the preview branch.");
  S.schema = buildSchema(parseYaml(await S.gh.blobText(e.sha)));
}

// ---- Shell ----------------------------------------------------------------------------------------------------------------------------

async function startApp() {
  app.replaceChildren(h("p", { class: "muted pad", role: "status" }, "Loading the site settings from GitHub…"));
  try {
    await loadHead(true);
    await loadSchema();
  } catch (e) {
    if (e.status === 401) { clearToken(); return renderSignIn("Your sign-in has expired. Please sign in again."); }
    app.replaceChildren(h("main", { class: "signin" }, h("h1", {}, TITLE),
      h("div", { class: "banner error", role: "alert" }, e.message),
      h("div", { class: "row" }, h("button", { type: "button", class: "primary", onclick: startApp }, "Try again"), h("button", { type: "button", onclick: signOut }, "Sign out"))));
    return;
  }
  buildShell();
  checkPortalFreshness();
  route();
}

function buildShell() {
  const nav = h("nav", { id: "nav", "aria-label": "Sections" });
  const addEntry = (e, parent) => parent.append(h("a", { href: `#/edit/${e.name}`, "data-route": `edit/${e.name}` }, e.label));
  for (const n of S.schema.nav) {
    if (n.type === "group") {
      const g = h("div", { class: "nav-group" }, h("div", { class: "nav-heading" }, n.label));
      n.items.forEach((e) => (e.type === "file" ? addEntry(e, g) : null));
      nav.append(g);
    } else addEntry(n, nav);
  }
  nav.append(h("hr"), h("a", { href: "#/compare", "data-route": "compare" }, "Before / after"), h("a", { href: "#/publish", "data-route": "publish" }, "Publish"));
  const menuBtn = h("button", { type: "button", id: "menuBtn", "aria-expanded": "false", "aria-controls": "side", onclick: () => setMenu(true) }, "Menu");
  const askSignOut = async () => { setMenu(false); if (isDirty() && !(await confirmDiscard())) return; signOut(); };
  nav.append(h("button", { type: "button", class: "signout-menu", onclick: askSignOut }, "Sign out"));
  // Choosing a section closes the drawer, also when it is the section already open.
  nav.addEventListener("click", (e) => { if (e.target.closest("a")) setMenu(false); });
  app.replaceChildren(
    h("header", { class: "top" }, menuBtn,
      h("h1", { title: TITLE }, h("span", { class: "t-full" }, TITLE), h("span", { class: "t-short" }, "SPS: new website")),
      h("span", { class: "grow" }),
      h("span", { class: "who" }, h("img", { src: S.user.avatar_url || "", alt: "", width: "24", height: "24" }), h("span", { class: "who-name" }, S.user.login)),
      h("button", { type: "button", class: "signout-top", onclick: askSignOut }, "Sign out")),
    h("div", { id: "freshness" }),
    h("div", { class: "layout" },
      h("div", { class: "backdrop", onclick: () => setMenu(false) }),
      h("aside", { id: "side" },
        h("div", { class: "drawer-head" }, h("strong", {}, "Menu"),
          h("button", { type: "button", class: "icon", id: "menuClose", "aria-label": "Close menu", onclick: () => setMenu(false) }, "×")),
        nav),
      h("main", { id: "main", tabindex: "-1" })));
}

/** Open or close the menu drawer. While open, the rest of the page is inert and does not scroll. */
function setMenu(open, restoreFocus = true) {
  const root = document.documentElement;
  const was = root.classList.contains("menu-open");
  open = open && narrow.matches;
  root.classList.toggle("menu-open", open);
  for (const el of document.querySelectorAll(".top, #freshness, #main, #toasts")) el.inert = open;
  const side = document.getElementById("side");
  if (side) for (const [k, v] of [["role", "dialog"], ["aria-modal", "true"], ["aria-label", "Menu"]]) open ? side.setAttribute(k, v) : side.removeAttribute(k);
  const btn = document.getElementById("menuBtn");
  if (btn) btn.setAttribute("aria-expanded", String(open));
  if (open) document.getElementById("menuClose").focus();
  else if (was && restoreFocus && btn && narrow.matches) btn.focus();
}
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && document.documentElement.classList.contains("menu-open")) { e.preventDefault(); setMenu(false); }
});
narrow.addEventListener("change", () => setMenu(false, false));

async function checkPortalFreshness() {
  const meta = document.querySelector('meta[name="sps-build"]');
  if (!meta) return;
  try {
    const main = await S.gh.branch("main");
    if (main.commit.sha !== meta.content) {
      document.getElementById("freshness").replaceChildren(h("div", { class: "banner", role: "status" }, "A newer version of this page may be available. ",
        h("button", { type: "button", onclick: () => location.reload() }, "Reload")));
    }
  } catch (e) { /* the notice is a nicety */ }
}

// ---- Routing ----------------------------------------------------------------------------------------------------------------------------

function currentRoute() {
  const m = location.hash.replace(/^#\/?/, "");
  return m || `edit/${S.schema.entries[0] ? S.schema.entries[0].name : ""}`;
}

window.addEventListener("hashchange", async () => {
  if (!S.schema) return;
  setMenu(false);
  if (S.skipHash) { S.skipHash = false; return; }
  if (currentRoute() === S.route) return;
  if (isDirty() && currentRoute() !== S.route) {
    if (!(await confirmDiscard())) { S.skipHash = true; location.hash = "#/" + S.route; return; }
  }
  discardEditor();
  route();
});

function discardEditor() { S.editor = null; discardPending(); }

async function route() {
  stopTimers();
  const r = currentRoute();
  S.route = r;
  setMenu(false);
  document.querySelectorAll("#nav a").forEach((a) => {
    const on = a.dataset.route === r;
    on ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
  });
  const main = document.getElementById("main");
  if (r === "compare") return viewCompare(main);
  if (r === "publish") return viewPublish(main);
  const m = r.match(/^edit\/(.+)$/);
  const entry = m && S.schema.entries.find((e) => e.name === m[1]);
  if (!entry) { main.replaceChildren(h("p", { class: "pad" }, "That page does not exist. Pick one from the menu.")); return; }
  return viewEditor(main, entry);
}

function errorView(main, err, retry) {
  if (err.status === 401) { clearToken(); renderSignIn("Your sign-in has expired. Please sign in again."); return; }
  main.replaceChildren(h("div", { class: "pad" }, h("div", { class: "banner error", role: "alert" }, err.message || String(err)),
    retry ? h("button", { type: "button", onclick: retry }, "Try again") : null));
}

// ---- Editor -------------------------------------------------------------------------------------------------------------------------------

async function viewEditor(main, entry, opts = {}) {
  const my = S.viewId;
  main.replaceChildren(h("p", { class: "muted pad", role: "status" }, `Loading ${entry.label}…`));
  let text;
  try {
    await loadHead(false);
    const f = S.tree.get(entry.path);
    if (!f) throw new Error(`${entry.path} was not found on the preview branch.`);
    text = await S.gh.blobText(f.sha);
  } catch (e) { if (my === S.viewId) errorView(main, e, () => viewEditor(main, entry)); return; }
  if (my !== S.viewId) return;
  let data;
  try { data = JSON.parse(text); } catch (e) { return errorView(main, new Error(`${entry.path} is not valid JSON, so it cannot be edited here.`)); }
  // Fields that pick an album list the albums as they are now.
  if (JSON.stringify(entry.fields).includes('"source":"albums"')) {
    try {
      const a = S.tree.get("content/albums.json");
      S.albums = (JSON.parse(await S.gh.blobText(a.sha)).albums || []).filter((x) => x && x.id).map((x) => ({ id: x.id, title: x.title || x.id }));
    } catch (e) { S.albums = []; }
    if (my !== S.viewId) return;
  }
  S.editor = { entry, original: text, data, base: clone(data), baseJson: JSON.stringify(data), headSha: S.head.sha };
  if (opts.merge) {
    const conflicts = [];
    S.editor.data = merge3(opts.merge.base, opts.merge.mine, data, [], conflicts);
    notify(conflicts.length
      ? `Your edits were re-applied on top of the latest version. These fields were changed by both people; your version was kept: ${conflicts.slice(0, 5).join(", ")}${conflicts.length > 5 ? "…" : ""}`
      : "Your edits were re-applied on top of the latest version. Check them, then save.", conflicts.length ? "warn" : "info");
  }
  paintEditor(main);
}

function paintEditor(main) {
  const { entry } = S.editor;
  const topLevel = entry.fields.filter((f) => f.type === "object" && !f.list).length;
  let firstOpen = true;
  const ctx = {
    entry, media: media(), openState: S.openState, albums: S.albums || [],
    changed: onChanged, notify,
    imageUrl, imageUrlForPath,
    get tree() { return S.tree; }, pending: S.pending,
    uploadFile, uploadVideo,
    pickImage: (m) => openPicker(ctx, m),
    expandTop: () => { const open = topLevel <= 3 || firstOpen; firstOpen = false; return open; },
  };
  const form = h("form", { class: "form", onsubmit: (e) => e.preventDefault(), novalidate: true });
  renderFields(form, entry.fields, { get: () => S.editor.data, ensure: () => S.editor.data }, ctx, 0);
  if (entry.name === "albums") addAlbumButton(form, entry, ctx);
  const notice = h("div", { id: "notice", "aria-live": "polite" });
  main.replaceChildren(
    h("div", { class: "editor-bar" },
      h("h2", {}, entry.label),
      h("div", { class: "save-actions" }, h("span", { id: "dirtyNote", class: "muted", role: "status" }, "No changes"), h("span", { class: "grow" }),
        h("button", { type: "button", id: "discardBtn", disabled: true, onclick: async () => { if (await confirmDiscard()) { discardPending(); S.editor = null; viewEditor(main, entry); } } }, "Discard"),
        h("button", { type: "button", id: "saveBtn", class: "primary", disabled: true, onclick: () => save(main) }, "Save"))),
    notice, form);
  updateBar();
}

function addAlbumButton(form, entry, ctx) {
  const field = entry.fields.find((f) => f.name === "albums");
  if (!field) return;
  const btn = h("button", { type: "button", class: "primary", onclick: async () => {
    const title = h("input", { type: "text", id: "newAlbumTitle", required: true });
    const ok = await dialog({
      title: "New album",
      body: h("div", { class: "field" }, h("label", { class: "label", for: "newAlbumTitle" }, "Album title"), title,
        h("p", { class: "help" }, "The web address name is made from the title. You can add photos after the album is created.")),
      actions: [{ label: "Cancel", value: false }, { label: "Create album", value: true, primary: true }],
    });
    const t = title.value.trim();
    if (!ok || !t) return;
    const albums = Array.isArray(S.editor.data.albums) ? S.editor.data.albums : (S.editor.data.albums = []);
    let id = slug(t) || "album", n = 2;
    const used = new Set(albums.map((a) => a && a.id));
    while (used.has(id)) id = `${slug(t)}-${n++}`;
    const item = newObject(field.fields, { today: todayIso() });
    item.id = id; item.title = t;
    albums.push(item);
    S.openState.set(item, true);
    onChanged();
    paintEditor(document.getElementById("main"));
    notify(`Album “${t}” created. Add its details and photos, then save.`);
    const last = document.querySelector('[data-field="albums"] .item:last-child');
    if (last) last.scrollIntoView({ block: "center" });
  } }, "New album");
  form.prepend(h("div", { class: "row end" }, btn));
}

// ---- Saving -------------------------------------------------------------------------------------------------------------------------------------

const show = (v, max = 160) => {
  if (v === undefined || v === null || v === "") return "(empty)";
  if (typeof v === "boolean") return v ? "on" : "off";
  const s = Array.isArray(v) ? v.join(", ") : String(v);
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
};

/** Long texts: show both around the first place they differ, so the edit is visible. */
function excerpts(b, a, max = 160) {
  if (typeof b !== "string" || typeof a !== "string" || (b.length <= max && a.length <= max)) return [b, a];
  let p = 0;
  while (p < b.length && p < a.length && b[p] === a[p]) p++;
  const start = Math.max(0, p - 40);
  const cut = (s) => (start ? "…" : "") + s.slice(start, start + max) + (s.length > start + max ? "…" : "");
  return [cut(b), cut(a)];
}

function changeRow(c) {
  const isImg = c.type === "image";
  if (c.type === "file") [c.before, c.after] = [c.before, c.after].map((v) => (typeof v === "string" ? v.split("/").pop() : v)); // a video: its file name
  if (!isImg && c.before !== undefined && c.after !== undefined) [c.before, c.after] = excerpts(c.before, c.after);
  const val = (v) => (isImg && typeof v === "string" && v ? h("span", { class: "img-val" }, h("img", { src: imageUrl(v), alt: "" }), h("code", {}, v)) : h("span", { class: v === undefined || v === "" ? "muted" : "" }, show(v)));
  const path = h("span", { class: "chg-path" }, c.path.join(" › "));
  if (c.note) return h("li", {}, path, h("span", { class: "muted" }, `: ${c.note}`));
  if (c.removed) return h("li", {}, path, h("span", { class: "del" }, " removed"), c.before !== undefined ? [": ", val(c.before)] : null);
  if (c.before === undefined) return h("li", {}, path, ": ", val(c.after));
  return h("li", {}, path, ": ", val(c.before), h("span", { class: "arrow" }, " → "), val(c.after));
}

async function save(main) {
  const ed = S.editor;
  const changes = diffFields(ed.entry.fields, JSON.parse(ed.baseJson), ed.data);
  const uploads = referencedPending();
  const extra = JSON.stringify(ed.data) !== ed.baseJson && !changes.length; // keys the form does not cover
  const list = h("ul", { class: "changes" }, changes.map(changeRow));
  if (extra) list.append(h("li", {}, "Other content in this file changed."));
  const videos = uploads.filter((u) => VIDEO_EXT.test(u.path));
  const photos = uploads.filter((u) => !VIDEO_EXT.test(u.path));
  const sizeNote = (u) => (u.originalSize > u.size ? `${fmtBytes(u.originalSize)} → ${fmtBytes(u.size)}` : fmtBytes(u.size));
  const uploadList = (title, items, preview) => (items.length ? h("div", {}, h("h3", {}, title), h("ul", { class: "changes" }, items.map((u) =>
    h("li", {}, h("span", { class: "img-val" }, preview(u), h("code", {}, u.path), h("span", { class: "upload-size" }, `(${sizeNote(u)})`)))))) : null);
  const body = h("div", {},
    h("p", { class: "muted" }, `${changes.length} change${changes.length === 1 ? "" : "s"} in ${ed.entry.label}${uploads.length ? ` and ${uploadSummary(uploads)} to upload` : ""}.`),
    list,
    uploadList("Photos to upload", photos, (u) => h("img", { src: u.url, alt: "" })),
    uploadList("Videos to upload", videos, () => h("span", { class: "chip" }, "video")));
  const go = await dialog({ title: `Review changes: ${ed.entry.label}`, body, wide: true, actions: [{ label: "Cancel", value: false }, { label: "Save to preview", value: true, primary: true }] });
  if (!go) return;

  const saveBtn = document.getElementById("saveBtn");
  saveBtn.disabled = true; saveBtn.textContent = "Saving…";
  const files = [{ path: ed.entry.path, text: serialize(ed.data) }, ...uploads.map((u) => ({ path: u.path, bytes: u.file }))];
  const message = `cms: update ${ed.entry.label}${uploads.length ? ` with ${uploadSummary(uploads)}` : ""}`;
  try {
    await S.gh.commitFiles({ branch: BRANCH, parentSha: ed.headSha, baseTreeSha: S.head.treeSha, files, message,
      onProgress: (d, n) => { saveBtn.textContent = `Saving… ${d}/${n}`; } });
  } catch (e) {
    saveBtn.textContent = "Save";
    updateBar();
    if (e.conflict) return conflictDialog(main);
    if (e.status === 401) return errorView(main, e);
    notify(`Could not save: ${e.message}`, "error");
    return;
  }
  saveBtn.textContent = "Save";
  // Everything uploaded is now in the repo; keep the local previews for a few minutes while the raw files catch up.
  for (const u of uploads) { S.pending.delete(u.path); }
  ed.original = files[0].text;
  ed.baseJson = JSON.stringify(ed.data);
  ed.base = clone(ed.data);
  try { await loadHead(true); ed.headSha = S.head.sha; } catch (e) { /* next entry load refreshes it */ }
  updateBar();
  showSavedNotice();
}

function showSavedNotice() {
  const box = document.getElementById("notice");
  if (!box) return;
  const status = h("span", { class: "muted", id: "buildStatus" });
  box.replaceChildren(h("div", { class: "banner ok", role: "status" },
    h("span", {}, h("strong", {}, "Saved. "), "The preview updates in about 3 minutes. "),
    h("a", { href: "#/compare" }, "See Before / after"), h("span", { class: "sep" }, " · "), status));
  pollBuild(status, S.head.sha);
  box.scrollIntoView({ block: "nearest" });
}

/** Keep `el` showing the state of the latest preview build until it finishes for `sha`. */
function pollBuild(el, sha) {
  const my = S.viewId;
  let tries = 0;
  const tick = async () => {
    if (!document.contains(el)) return;
    try {
      const run = await S.gh.latestRun("site.yml", BRANCH);
      const mine = run && (!sha || run.head_sha === sha);
      if (!run || !mine) el.textContent = "Preview build: waiting to start…";
      else if (run.status !== "completed") el.textContent = `Preview build: ${run.status === "queued" ? "queued" : "running"}…`;
      else { el.textContent = run.conclusion === "success" ? "Preview build: finished. Reload the preview to see it." : `Preview build: ${run.conclusion}. Check the run on GitHub.`; if (run.html_url) el.append(" ", h("a", { href: run.html_url, target: "_blank", rel: "noopener" }, "view")); return; }
    } catch (e) { el.textContent = "Preview build: status unavailable."; return; }
    if (++tries < 60) setTimeout(tick, 15000);
  };
  tick();
}

async function conflictDialog(main) {
  const choice = await dialog({
    title: "Someone else saved first",
    body: h("div", {}, h("p", {}, "The preview changed while you were editing, so your save was not made. Nothing was overwritten."),
      h("p", {}, "Your edits are still on this screen. Reload the latest version and your edits will be applied on top of it. You can then check them and save again.")),
    actions: [{ label: "Stay here", value: false }, { label: "Reload and re-apply my edits", value: true, primary: true }],
  });
  if (!choice) return;
  const ed = S.editor;
  const merge = { base: ed.base, mine: clone(ed.data) };
  const entry = ed.entry;
  S.editor = null;       // pending uploads stay in memory
  await loadHead(true).catch(() => {});
  await viewEditor(main, entry, { merge });
}

// ---- Before / after ---------------------------------------------------------------------------------------------------------------------------

function viewCompare(main) {
  const src = new URL("../compare/", location.href).href;
  main.replaceChildren(
    h("div", { class: "editor-bar" }, h("h2", {}, "Before / after"), h("span", { class: "muted" }, "What changes when you publish"), h("span", { class: "grow" }),
      h("a", { href: src, target: "_blank", rel: "noopener" }, "Open in a new tab")),
    h("iframe", { class: "compare", src, title: "Before and after comparison of the live site and the preview" }));
}

// ---- Publish ------------------------------------------------------------------------------------------------------------------------------------

function fileLabel(path) {
  const e = S.schema.entries.find((x) => x.path === path);
  if (e) return e.label;
  const m = [...media().values()].filter((x) => path.startsWith(x.input + "/")).sort((x, y) => y.input.length - x.input.length)[0];
  if (m) return m.label;
  return "Site code";
}

const runState = (run) => {
  if (!run) return "none";
  if (run.status === "queued" || run.status === "waiting" || run.status === "pending" || run.status === "requested") return "queued";
  if (run.status !== "completed") return "in progress";
  return run.conclusion === "success" ? "succeeded" : run.conclusion === "cancelled" ? "cancelled" : "failed";
};

async function viewPublish(main) {
  const my = S.viewId;
  const pendingBox = h("section", { class: "card pad", "aria-live": "polite" }, h("p", { class: "muted" }, "Checking GitHub for saves waiting to go live…"));
  const buildBox = h("section", { class: "card pad", "aria-live": "polite" }, h("h3", {}, "Preview build"), h("p", { id: "pvBuild", class: "muted" }, "Checking…"));
  const applyBox = h("section", { class: "card pad", "aria-live": "polite" });
  main.replaceChildren(h("div", { class: "editor-bar" }, h("h2", {}, "Publish")), h("div", { class: "stack" }, pendingBox, buildBox, applyBox));

  let ahead = 0, applyRun = null, dispatchedAt = 0, applyErr = "";
  const btn = h("button", { type: "button", class: "primary", disabled: true, onclick: apply }, "Apply to live…");
  const applyStatus = h("p", { class: "muted", role: "status" });

  const paintApply = () => {
    const st = runState(applyRun);
    const active = st === "queued" || st === "in progress";
    btn.disabled = ahead === 0 || active;
    applyStatus.replaceChildren();
    if (applyErr) applyStatus.append(h("span", { class: "error" }, applyErr));
    else if (dispatchedAt && !applyRun) applyStatus.append("Waiting for GitHub to start the run…");
    else if (applyRun) {
      const label = { queued: "Queued", "in progress": "In progress", succeeded: "Succeeded", failed: "Failed", cancelled: "Cancelled" }[st];
      // A run shown when the page opens (not started from here) is history: say when it ran, and don't
      // suggest that anything is about to change on the live site.
      const mine = Boolean(dispatchedAt) || active;
      const prefix = mine ? `Apply run: ${label}. ` : `Last publish: ${label.toLowerCase()} on ${ist(applyRun.created_at)}. `;
      applyStatus.append(prefix, h("a", { href: applyRun.html_url, target: "_blank", rel: "noopener" }, "View on GitHub"));
      if (mine && st === "succeeded") applyStatus.append(" The live site updates within a couple of minutes.");
      if (mine && st === "failed") applyStatus.append(" Nothing was changed on the live site. Open the run on GitHub to see why.");
      if (!mine && ahead) applyStatus.append(" The saves listed above are not live yet: press Apply to live to publish them.");
    }
  };

  async function pollApply() {
    if (my !== S.viewId) return;
    try {
      const run = await S.gh.latestRun("apply.yml", "main");
      const fresh = run && (!dispatchedAt || Date.parse(run.created_at) >= dispatchedAt - 30000);
      applyRun = fresh ? run : dispatchedAt ? null : run;
    } catch (e) { applyErr = e.message; paintApply(); return; }
    const st = runState(applyRun);
    if (dispatchedAt && st === "succeeded") ahead = 0; // everything in Preview is now live; the check below confirms it
    paintApply();
    if (dispatchedAt && (!applyRun || st === "queued" || st === "in progress")) later(pollApply, 10000);
    else if (dispatchedAt && st !== "none") { dispatchedAt = 0; later(loadPending, 3000); }
  }

  async function apply() {
    const go = await dialog({
      title: "Apply to live",
      body: h("div", {}, h("p", {}, "This publishes everything in Preview to the live site. Visitors will see these changes a couple of minutes after it finishes."),
        h("p", { class: "muted" }, `${ahead} save${ahead === 1 ? "" : "s"} will go live. Use Before / after first if you want to look once more.`)),
      actions: [{ label: "Cancel", value: false }, { label: "Apply to live", value: true, primary: true }],
    });
    if (!go) return;
    btn.disabled = true; applyErr = "";
    try {
      dispatchedAt = Date.now();
      await S.gh.dispatch("apply.yml", "main");
      applyRun = null;
      paintApply();
      later(pollApply, 4000);
    } catch (e) {
      dispatchedAt = 0;
      applyErr = e.status === 403 || e.status === 404 ? `GitHub refused to start the publish: ${e.message}` : e.message;
      paintApply();
    }
  }

  async function loadPending() {
    if (my !== S.viewId) return;
    try {
      const c = await S.gh.compare("main", BRANCH);
      ahead = c.ahead_by || 0;
      const labels = [...new Set((c.files || []).map((f) => fileLabel(f.filename)))];
      pendingBox.replaceChildren(...[h("h3", {}, ahead ? `${ahead} save${ahead === 1 ? "" : "s"} waiting to go live` : "Nothing waiting"),
        h("p", { class: "muted" }, ahead ? "Preview is ahead of the live site." : "The live site already matches the preview."),
        labels.length && ahead ? h("div", { class: "chips" }, labels.map((l) => h("span", { class: "chip" }, l))) : null,
        ahead ? h("details", {}, h("summary", {}, "Show the saves"), h("ul", { class: "commits" }, (c.commits || []).slice().reverse().map((cm) =>
          h("li", {}, h("span", {}, (cm.commit.message || "").split("\n")[0]), h("span", { class: "muted" }, ` by ${cm.commit.author && cm.commit.author.name || "unknown"}, ${cm.commit.author ? ist(cm.commit.author.date) : ""}`))))) : null].filter(Boolean));
    } catch (e) { pendingBox.replaceChildren(h("div", { class: "banner error", role: "alert" }, e.message)); ahead = 0; }
    paintApply();
  }

  applyBox.append(h("h3", {}, "Apply to live"), h("p", { class: "muted" }, "Publishes everything in Preview to the live site."), h("div", { class: "row" }, btn), applyStatus);
  pollBuild(buildBox.querySelector("#pvBuild"), S.head && S.head.sha);
  await loadPending();
  // An apply that is already running (started here or on GitHub) shows up too.
  try {
    const run = await S.gh.latestRun("apply.yml", "main");
    if (my === S.viewId && run && (runState(run) === "queued" || runState(run) === "in progress")) { applyRun = run; paintApply(); later(pollApply, 10000); }
    else if (my === S.viewId && run) { applyRun = run; paintApply(); }
  } catch (e) { /* listing runs needs Actions permission; the button still reports errors when used */ }
}

// ---- Boot ----------------------------------------------------------------------------------------------------------------------------------------------

(async function boot() {
  const token = savedToken();
  if (!token) return renderSignIn();
  app.replaceChildren(h("p", { class: "muted pad", role: "status" }, "Signing in…"));
  const gh = new GitHub({ api: cfg.api, token, repo: cfg.repo });
  try {
    const [repo, user] = await Promise.all([gh.repoInfo(), gh.user()]);
    if ((repo.permissions && repo.permissions.push === false) || !(await gh.canWrite())) throw new Error(`The saved token cannot change ${cfg.repo}. Set Contents to “Read and write” on GitHub, or sign out and use another token.`);
    S.gh = gh; S.user = user;
  } catch (e) {
    if (e.status === 401 || e.status === 404) { clearToken(); return renderSignIn(`The saved token does not work any more (${e.message}) Please sign in again.`); }
    app.replaceChildren(h("main", { class: "signin" }, h("h1", {}, TITLE), h("div", { class: "banner error", role: "alert" }, e.message),
      h("div", { class: "row" }, h("button", { type: "button", class: "primary", onclick: () => location.reload() }, "Try again"), h("button", { type: "button", onclick: signOut }, "Sign out"))));
    return;
  }
  await startApp();
})();

// Read-only hooks for the test harness (no token, no write access).
window.__spsAdmin = { isDirty, data: () => (S.editor ? S.editor.data : null), text: () => (S.editor ? serialize(S.editor.data) : null), original: () => (S.editor ? S.editor.original : null), entries: () => S.schema.entries.map((e) => e.name) };
