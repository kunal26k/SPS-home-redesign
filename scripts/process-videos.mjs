// Makes a newly uploaded banner video small enough for the home page. Run by prepare-content.sh.
//
//   node scripts/process-videos.mjs             (needs ffmpeg and ffprobe, only when a video is waiting)
//   node scripts/process-videos.mjs --waiting   prints "yes" or "no"
//
// content/pages/home.json hero.newVideo ("/uploads/inbox/X.mov") becomes video/banner-<date>-<hash>-1920.mp4,
// -1280.mp4 (H.264, no sound, first 20 seconds, at most 30 fps, no metadata) and -poster.jpg (the first
// frame). Then videoLarge, videoSmall and videoPoster point at them, newVideo is emptied and the inbox
// original is deleted. Older videos are left alone.
//
// Idempotent: with newVideo empty nothing happens. A failure exits non-zero before any content changes;
// prepare-content.sh then carries on, so the site keeps its present video and everything else is published.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const homePath = join(root, "content/pages/home.json");
const INBOX = "uploads/inbox/";
const SECONDS = 20;
const MAX_FPS = 30;
const VERSIONS = [
  { edge: 1920, crf: 25, maxrate: 3500 },
  { edge: 1280, crf: 27, maxrate: 2500 },
];

const home = JSON.parse(readFileSync(homePath, "utf8"));
const value = String(home.hero?.newVideo ?? "");

if (process.argv.includes("--waiting")) {
  console.log(value ? "yes" : "no");
  process.exit(0);
}
if (!value) {
  console.log("process-videos: nothing to do");
  process.exit(0);
}

let work;
const fail = (message) => {
  console.error(`process-videos: ${message}\nprocess-videos: the present banner video stays. To drop this video, press Clear on "New banner video" in the content portal and save.`);
  if (work) rmSync(work, { recursive: true, force: true });
  process.exit(1);
};

const path = value.replace(/^\/+/, "");
if (!path.startsWith(INBOX) || path.split("/").includes("..")) fail(`"${value}" is not in the upload inbox (/${INBOX}...)`);
const source = join(root, path);
if (!existsSync(source) || !statSync(source).isFile()) fail(`file not found: ${path}`);
if (!realpathSync(source).startsWith(realpathSync(join(root, INBOX)) + sep)) fail(`"${value}" leads out of the upload inbox`);

const run = (program, args) => {
  try {
    return execFileSync(program, args, { encoding: "utf8", maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    if (e.code === "ENOENT") fail(`${program} is not installed`);
    throw new Error(String(e.stderr || e.message).trim().split("\n").slice(-8).join("\n"));
  }
};
// -f mov: only real MP4/MOV files, never a playlist that points somewhere else.
const INPUT = ["-protocol_whitelist", "file", "-f", "mov"];
const probe = (file) => JSON.parse(run("ffprobe", ["-v", "error", ...INPUT, "-print_format", "json", "-show_streams", "-show_format", file]));

let video;
try {
  video = probe(source).streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
} catch (e) {
  fail(`cannot read ${path} as an MP4 or MOV video\n${e.message}`);
}
if (!video?.width || !video?.height) fail(`${path} has no picture`);

const ratio = (r) => {
  const [a, b] = String(r ?? "").split(/[/:]/).map(Number);
  return a && b ? a / b : 0;
};
const fps = Math.max(ratio(video.avg_frame_rate), ratio(video.r_frame_rate));
const sar = ratio(video.sample_aspect_ratio) || 1;
const hdr = ["smpte2084", "arib-std-b67"].includes(video.color_transfer);
const canToneMap = hdr && /\bzscale\b/.test(run("ffmpeg", ["-hide_banner", "-filters"]));

// ffmpeg turns the picture upright (the phone's rotation flag) before these filters see it.
function filters(edge, toneMap) {
  const out = [];
  if (fps > MAX_FPS + 0.01) out.push(`fps=${MAX_FPS}`);
  if (Math.abs(sar - 1) > 0.001) out.push("scale=trunc(iw*sar/2)*2:ih,setsar=1");
  // The long edge at most `edge`, never enlarged, both sides even.
  out.push(`scale=w='if(gte(iw,ih),trunc(min(${edge},iw)/2)*2,-2)':h='if(gte(iw,ih),-2,trunc(min(${edge},ih)/2)*2)':flags=lanczos`);
  if (toneMap) out.push("zscale=t=linear:npl=100", "format=gbrpf32le", "zscale=p=bt709", "tonemap=hable:desat=0", "zscale=t=bt709:m=bt709:r=tv");
  return out;
}

const hash = createHash("sha256").update(readFileSync(source)).digest("hex").slice(0, 8);
const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()).replace(/-/g, "");
const name = `banner-${date}-${hash}`;
const files = [...VERSIONS.map((v) => `${name}-${v.edge}.mp4`), `${name}-poster.jpg`];
work = mkdtempSync(join(tmpdir(), "sps-video-"));
const head = ["-nostdin", "-v", "error", "-y", ...INPUT, "-i", source, "-map", "0:v:0"];

function encode(toneMap) {
  for (const [i, v] of VERSIONS.entries()) {
    run("ffmpeg", [...head, "-t", String(SECONDS), "-vf", [...filters(v.edge, toneMap), "format=yuv420p"].join(","),
      "-c:v", "libx264", "-preset", "slow", "-profile:v", "high", "-crf", String(v.crf), "-maxrate", `${v.maxrate}k`, "-bufsize", `${v.maxrate * 2}k`,
      "-an", "-sn", "-dn", "-map_metadata", "-1", "-map_chapters", "-1", "-movflags", "+faststart", join(work, files[i])]);
  }
  // A JPEG uses full-range BT.601 colours; say what the video uses so the still does not shift in colour.
  const matrix = !toneMap && /170m|470bg/.test(video.color_space ?? "") ? "bt601" : "bt709";
  run("ffmpeg", [...head, "-frames:v", "1", "-vf", [...filters(VERSIONS[0].edge, toneMap), `scale=in_color_matrix=${matrix}:out_color_matrix=bt601:in_range=tv:out_range=pc`, "format=yuvj420p"].join(","),
    "-q:v", "3", "-map_metadata", "-1", "-update", "1", join(work, files[2])]);
}

const results = [];
try {
  try {
    encode(canToneMap);
  } catch (e) {
    if (!canToneMap) throw e;
    console.warn(`process-videos: warning: tone-mapping failed, converting plainly\n${e.message}`);
    encode(false);
  }
  for (const [i, v] of VERSIONS.entries()) {
    const info = probe(join(work, files[i]));
    const s = info.streams[0];
    if (!s || !(Number(info.format.duration) > 0)) throw new Error(`${path} gives an empty video`);
    results.push(`video/${files[i]} (${v.edge}: ${s.width}x${s.height}, ${Number(info.format.duration).toFixed(1)} s, ${info.format.size} B)`);
  }
  if (!statSync(join(work, files[2])).size) throw new Error(`${path} gives no still picture`);
  results.push(`video/${files[2]} (${statSync(join(work, files[2])).size} B)`);
} catch (e) {
  fail(`cannot convert ${path}\n${e.message}`);
}

mkdirSync(join(root, "video"), { recursive: true });
for (const f of files) copyFileSync(join(work, f), join(root, "video", f));
Object.assign(home.hero, { newVideo: "", videoLarge: `/video/${files[0]}`, videoSmall: `/video/${files[1]}`, videoPoster: `/video/${files[2]}` });
writeFileSync(homePath, JSON.stringify(home, null, 2) + "\n");
rmSync(source);
rmSync(work, { recursive: true, force: true });
console.log(`process-videos: ${path} (${(video.width)}x${video.height}${hdr ? ", HDR" : ""}) ->\n  ${results.join("\n  ")}`);
