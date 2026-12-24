// Makes a photo smaller in the browser, before it is uploaded: long edge at most 2000px, JPEG at quality
// 0.88 (PNG when it has real transparency). Re-encoding also removes the camera's details, GPS location
// included. The functions above "In the browser" are plain logic, also run by Node tests.

export const MAX_EDGE = 2000;
export const QUALITY = 0.88;
export const SMALL_PNG_BYTES = 300 * 1024; // smaller opaque PNGs (logos, line art) stay as they are

const ascii = (b, from, len) => String.fromCharCode(...b.subarray(from, from + len));
const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;

/** What the file really is, from its first bytes: jpeg, png, webp, avif, heic, gif, svg or "". */
export function sniff(b, name = "", type = "") {
  if (b[0] === 0xff && b[1] === 0xd8) return "jpeg";
  if (b[0] === 0x89 && ascii(b, 1, 3) === "PNG") return "png";
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") return "webp";
  if (ascii(b, 0, 4) === "GIF8") return "gif";
  if (ascii(b, 4, 4) === "ftyp") {
    const brands = ascii(b, 8, Math.max(0, Math.min(u32(b, 0), b.length) - 8));
    if (/avif|avis/.test(brands)) return "avif";
    if (/heic|heix|hevc|heim|heis|mif1|msf1/.test(brands)) return "heic";
  }
  if (/\.svg$/i.test(name) || /svg/i.test(type)) return "svg";
  if (/\.(heic|heif)$/i.test(name) || /hei[cf]/i.test(type)) return "heic";
  return "";
}

/** Does a JPEG carry camera details: EXIF, XMP, IPTC, or extra pictures with their own (MPF)? */
export function jpegHasMetadata(b) {
  let i = 2;
  while (i + 4 <= b.length && b[i] === 0xff) {
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m === 0xda || m === 0xd9) break; // the picture itself starts
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    if (m === 0xe1 || m === 0xed || (m === 0xe2 && ascii(b, i + 4, 3) === "MPF")) return true;
    i += 2 + ((b[i + 2] << 8) | b[i + 3]);
  }
  return false;
}

export function pngInfo(b) {
  const out = { metadata: false, animated: false };
  for (let i = 8; i + 8 <= b.length; i += 12 + u32(b, i)) {
    const type = ascii(b, i + 4, 4);
    if (type === "acTL") out.animated = true;
    if (type === "eXIf" || (type === "iTXt" && ascii(b, i + 8, 17) === "XML:com.adobe.xmp")) out.metadata = true;
    if (type === "IEND") break;
  }
  return out;
}

export function webpInfo(b) {
  const flags = ascii(b, 12, 4) === "VP8X" ? b[20] : 0;
  return { metadata: !!(flags & 0x0c), animated: !!(flags & 0x02) };
}

/** The size to draw at: the long edge limited to `max`, never enlarged. */
export function fitSize(w, h, max = MAX_EDGE) {
  const long = Math.max(w, h);
  if (long <= max) return { w, h, resized: false };
  return { w: Math.max(1, Math.round((w * max) / long)), h: Math.max(1, Math.round((h * max) / long)), resized: true };
}

export function renameTo(name, ext) {
  const dot = name.lastIndexOf(".");
  return `${dot > 0 ? name.slice(0, dot) : name}.${ext}`;
}

/**
 * Upload the new encoding, or the original? HEIC and AVIF always change (the website cannot use or measure
 * them) and so does a file whose camera details must go. Anything else changes only when it gets smaller.
 */
export function useEncoded({ kind, metadata, size, encodedSize }) {
  return kind === "heic" || kind === "avif" || metadata || encodedSize < size;
}

/** A PNG that needs no look inside: nothing to strip and small enough in bytes and pixels. */
export function leaveAlone({ kind, metadata, size, width, height }) {
  return kind === "png" && !metadata && size < SMALL_PNG_BYTES && Math.max(width, height) <= MAX_EDGE;
}

/** The type to encode to, or null to keep the original. */
export function targetType({ kind, transparent, metadata, resized, size }) {
  if (transparent) return kind === "heic" || kind === "avif" || metadata || resized ? "image/png" : null;
  if (kind === "png" && size < SMALL_PNG_BYTES) return metadata ? "image/png" : null;
  return "image/jpeg";
}

// ---- In the browser -----------------------------------------------------------------------------------------

function decode(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    const close = () => { img.onload = img.onerror = null; img.removeAttribute("src"); URL.revokeObjectURL(url); };
    img.onload = () => resolve({ img, close }); // naturalWidth, naturalHeight and drawImage follow the EXIF rotation
    img.onerror = () => { close(); reject(new Error("cannot decode")); };
    img.src = url;
  });
}

function hasAlpha(g, w, h) {
  for (let y = 0; y < h; y += 256) {
    const d = g.getImageData(0, y, w, Math.min(256, h - y)).data;
    for (let i = 3; i < d.length; i += 4) if (d[i] < 250) return true;
  }
  return false;
}

async function optimizeOne(file) {
  const bytes = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  const kind = sniff(bytes, file.name, file.type);
  const keep = (extra) => ({ file, kind, ...extra });
  if (!kind || kind === "svg" || kind === "gif") return keep();
  let decoded, canvas;
  try {
    let metadata = false, animated = false;
    if (kind === "jpeg") metadata = jpegHasMetadata(new Uint8Array(await file.slice(0, 1 << 19).arrayBuffer()));
    else if (kind === "png" || kind === "webp") ({ metadata, animated } = (kind === "png" ? pngInfo : webpInfo)(new Uint8Array(await file.arrayBuffer())));
    if (animated) return keep(); // drawing it would keep only the first frame
    decoded = await decode(file);
    const { naturalWidth: width, naturalHeight: height } = decoded.img;
    if (leaveAlone({ kind, metadata, size: file.size, width, height })) return keep();
    // Only ever draw at the target size: phone browsers refuse very large canvases.
    const { w, h, resized } = fitSize(width, height);
    canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const g = canvas.getContext("2d");
    g.imageSmoothingQuality = "high";
    g.drawImage(decoded.img, 0, 0, w, h);
    const transparent = kind !== "jpeg" && hasAlpha(g, w, h);
    const type = targetType({ kind, transparent, metadata, resized, size: file.size });
    if (!type) return keep();
    if (type === "image/jpeg") { // white behind, not black, under any nearly-opaque pixel
      g.globalCompositeOperation = "destination-over";
      g.fillStyle = "#fff";
      g.fillRect(0, 0, w, h);
    }
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, QUALITY));
    if (!blob || blob.type !== type) throw new Error("cannot encode");
    if (!useEncoded({ kind, metadata, size: file.size, encodedSize: blob.size })) return keep();
    const name = renameTo(file.name, type === "image/png" ? "png" : "jpg");
    return { file: new File([blob], name, { type, lastModified: file.lastModified }), kind };
  } catch (e) {
    return keep({ failed: true });
  } finally {
    if (decoded) decoded.close();
    if (canvas) canvas.width = canvas.height = 0;
  }
}

let queue = Promise.resolve();
/** { file, kind, failed }: the file to upload. One at a time, because phones have little memory. */
export function optimizeImage(file) {
  const run = queue.then(() => optimizeOne(file));
  queue = run.catch(() => {});
  return run;
}
