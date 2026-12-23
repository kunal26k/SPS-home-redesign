// Minimal GitHub REST client for the SPS admin portal. The token is only ever sent to the API base
// (api.github.com, or a local mock when the page itself is served from localhost).

export const DEFAULT_REPO = "kunal26k/SPS-home-redesign";
export const BRANCH = "preview";

export class GhError extends Error {
  constructor(message, info = {}) {
    super(message);
    this.name = "GhError";
    Object.assign(this, info); // status, rateLimited, network, conflict, reset
  }
}

const isLocal = (loc) => ["localhost", "127.0.0.1", "[::1]"].includes(loc.hostname);

/** repo, api base and raw-file base from the page address. ?api= and ?raw= only work on localhost. */
export function resolveConfig(loc = location) {
  const q = new URLSearchParams(loc.search);
  const m = loc.hostname.match(/^([^.]+)\.github\.io$/i);
  const first = loc.pathname.split("/").filter(Boolean)[0];
  let repo = m && first && first !== "admin" ? `${m[1]}/${first}` : DEFAULT_REPO;
  let api = "https://api.github.com";
  let raw = "https://raw.githubusercontent.com";
  if (isLocal(loc)) {
    if (q.get("api")) api = q.get("api").replace(/\/+$/, "");
    if (q.get("raw")) raw = q.get("raw").replace(/\/+$/, "");
    if (/^[\w.-]+\/[\w.-]+$/.test(q.get("repo") || "")) repo = q.get("repo");
  }
  return { repo, api, raw };
}

export function toBase64(data) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function fromBase64Text(b64) {
  const bin = atob(b64.replace(/\s/g, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export class GitHub {
  constructor({ api, token, repo }) {
    this.api = api;
    this.token = token;
    this.repo = repo;
  }

  async req(method, path, body) {
    const url = path.startsWith("http") ? path : `${this.api}/${path.replace(/^\//, "")}`;
    const headers = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let res;
    try {
      res = await fetch(url, { method, headers, cache: "no-store", body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (e) {
      throw new GhError("Can't reach GitHub. Check your internet connection and try again.", { network: true });
    }
    if (res.status === 204) return null;
    let data = null;
    try { data = await res.json(); } catch (e) { /* empty body */ }
    if (res.ok) return data;
    const remaining = res.headers.get("x-ratelimit-remaining");
    const reset = Number(res.headers.get("x-ratelimit-reset")) || 0;
    const rateLimited = (res.status === 403 || res.status === 429) && (remaining === "0" || /rate limit/i.test((data && data.message) || ""));
    let msg;
    if (rateLimited) {
      const t = reset ? ` Try again after ${new Date(reset * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.` : " Try again in a few minutes.";
      msg = "GitHub says too many requests were made." + t;
    } else if (res.status === 401) msg = "GitHub did not accept this token. It may be mistyped, revoked or expired.";
    else if (res.status === 403) msg = "This token is not allowed to do that. Check its permissions: Contents (read and write) and Actions (read and write).";
    else if (res.status === 404) msg = "GitHub could not find that. If it is the repository, the token may not have been given access to it.";
    else msg = (data && data.message) || `GitHub answered ${res.status}.`;
    throw new GhError(msg, { status: res.status, rateLimited, reset, data });
  }

  get(path) { return this.req("GET", path); }
  r(path) { return `repos/${this.repo}/${path}`; }

  /**
   * Can this token write file contents? GitHub has no "what may I do" call for fine-grained tokens, so
   * ask it to create a branch from a commit that cannot exist (all zeros). Nothing can ever be created:
   * a token without write access is refused with 403, one with it gets 422 "object does not exist".
   * Any other answer counts as "unknown", which is treated as writable so nobody is locked out by mistake.
   */
  async canWrite() {
    try {
      await this.req("POST", this.r("git/refs"), { ref: "refs/heads/sps-write-check", sha: "0".repeat(40) });
    } catch (e) {
      if (e.status === 403 && !e.rateLimited) return false;
    }
    return true;
  }

  user() { return this.get("user"); }
  repoInfo() { return this.get(`repos/${this.repo}`); }
  branch(name) { return this.get(this.r(`branches/${encodeURIComponent(name)}`)); }
  tree(sha) { return this.get(this.r(`git/trees/${sha}?recursive=1`)); }
  async blobText(sha) { return fromBase64Text((await this.get(this.r(`git/blobs/${sha}`))).content); }
  compare(base, head) { return this.get(this.r(`compare/${base}...${head}`)); }
  dispatch(workflow, ref) { return this.req("POST", this.r(`actions/workflows/${workflow}/dispatches`), { ref }); }
  async latestRun(workflow, branch) {
    const q = `per_page=1${branch ? `&branch=${encodeURIComponent(branch)}` : ""}`;
    const d = await this.get(this.r(`actions/workflows/${workflow}/runs?${q}`));
    return (d.workflow_runs && d.workflow_runs[0]) || null;
  }

  /**
   * One commit on `branch` containing every file: blobs, then tree, then commit, then a normal (non-forced) ref update.
   * files: [{ path, text } | { path, bytes: Uint8Array | File | Blob }]. Throws GhError with .conflict when the branch moved.
   */
  async commitFiles({ branch, parentSha, baseTreeSha, files, message, onProgress }) {
    const out = new Array(files.length);
    let next = 0, done = 0;
    const worker = async () => {
      while (next < files.length) {
        const i = next++;
        const f = files[i];
        let payload;
        if (typeof f.text === "string") payload = { content: f.text, encoding: "utf-8" };
        else {
          const buf = f.bytes instanceof Uint8Array ? f.bytes : new Uint8Array(await f.bytes.arrayBuffer());
          payload = { content: toBase64(buf), encoding: "base64" };
        }
        const blob = await this.req("POST", this.r("git/blobs"), payload);
        out[i] = { path: f.path, mode: "100644", type: "blob", sha: blob.sha };
        onProgress && onProgress(++done, files.length);
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, files.length) }, worker));
    const tree = await this.req("POST", this.r("git/trees"), { base_tree: baseTreeSha, tree: out });
    const commit = await this.req("POST", this.r("git/commits"), { message, tree: tree.sha, parents: [parentSha] });
    try {
      await this.req("PATCH", this.r(`git/refs/heads/${branch}`), { sha: commit.sha, force: false });
    } catch (e) {
      if (e instanceof GhError && (e.status === 409 || e.status === 422)) {
        throw new GhError("Someone else saved changes to the preview while you were editing.", { status: e.status, conflict: true });
      }
      throw e;
    }
    return { commitSha: commit.sha, treeSha: tree.sha };
  }
}
