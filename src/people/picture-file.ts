// SPDX-License-Identifier: AGPL-3.0-or-later

// An uploaded picture (DESIGN §10 *An account's picture*, rc68), checked without decoding it.
// The server never draws the image: it tells the type by the first bytes, reads the size of the
// image from its header, refuses anything animated, and walks the file's structure, keeping
// only what draws the image and how — never where or when it was taken, by what, or by whom.
//
// Kept: a JPEG's frame, tables and scans, its JFIF header, colour profile (APP2 ICC) and
// Adobe's colour flag (APP14); PNG's critical chunks and its colour chunks; WebP's image chunks
// and its colour profile. A turned JPEG gets a new EXIF block holding only which way up it is,
// so a phone's portrait photo isn't shown on its side. What follows the image's end (a motion
// photo's video) is dropped. Anything the walk can't follow to that end is refused.

export type PictureType = "image/jpeg" | "image/png" | "image/webp";

/** At most this many bytes, as uploaded and as stored. */
export const PICTURE_MAX_BYTES = 512 * 1024;
/** At most this many pixels on a side: a small file must not unpack into an enormous image. */
export const PICTURE_MAX_SIDE = 4096;

export type PictureRefusal = "too-large" | "not-a-picture" | "too-wide" | "animated" | "damaged";

export type PictureCheck =
  | {
      readonly ok: true;
      readonly type: PictureType;
      /** The picture as it is stored: only what draws it. */
      readonly bytes: Uint8Array;
      readonly width: number;
      readonly height: number;
    }
  | { readonly ok: false; readonly reason: PictureRefusal };

/** What the page says for each refusal: why, and what to do. */
export const PICTURE_REFUSALS: Readonly<Record<PictureRefusal, string>> = {
  "too-large":
    "That photo is larger than 512 KB. With scripts on, this page makes it smaller for you; without them, choose a smaller copy.",
  "not-a-picture": "That file isn't a JPEG, PNG or WebP photo. Choose a photo in one of those.",
  "too-wide": "That picture is larger than 4096 pixels on a side. Choose a smaller copy of it.",
  animated: "That picture moves. Choose a still photo.",
  damaged: "That file looks damaged, so it can't be used. Choose another copy of the photo.",
};

/** Thrown inside the walk; never leaves this module. */
class Refused extends Error {
  constructor(readonly reason: PictureRefusal) {
    super(reason);
  }
}

/** One byte, or damaged when the file ends before it. */
function at(b: Uint8Array, i: number): number {
  const v = b[i];
  if (v === undefined) throw new Refused("damaged");
  return v;
}

function u16be(b: Uint8Array, i: number): number {
  return (at(b, i) << 8) | at(b, i + 1);
}

function u32be(b: Uint8Array, i: number): number {
  return at(b, i) * 0x1000000 + ((at(b, i + 1) << 16) | (at(b, i + 2) << 8) | at(b, i + 3));
}

function u24le(b: Uint8Array, i: number): number {
  return at(b, i) | (at(b, i + 1) << 8) | (at(b, i + 2) << 16);
}

function u32le(b: Uint8Array, i: number): number {
  return u24le(b, i) + at(b, i + 3) * 0x1000000;
}

function ascii(b: Uint8Array, i: number, length: number): string {
  let s = "";
  for (let k = 0; k < length; k++) s += String.fromCharCode(at(b, i + k));
  return s;
}

/** A slice of [start, end), or damaged when the file is shorter. */
function slice(b: Uint8Array, start: number, end: number): Uint8Array {
  if (start < 0 || end < start || end > b.length) throw new Refused("damaged");
  return b.subarray(start, end);
}

function join(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function sides(width: number, height: number): void {
  if (width < 1 || height < 1) throw new Refused("damaged");
  if (width > PICTURE_MAX_SIDE || height > PICTURE_MAX_SIDE) throw new Refused("too-wide");
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function startsWith(b: Uint8Array, prefix: readonly number[]): boolean {
  return prefix.every((v, i) => b[i] === v);
}

export function checkPicture(file: Uint8Array): PictureCheck {
  if (file.length > PICTURE_MAX_BYTES) return { ok: false, reason: "too-large" };
  try {
    if (startsWith(file, [0xff, 0xd8, 0xff])) return jpeg(file);
    if (startsWith(file, PNG_SIGNATURE)) return png(file);
    if (file.length >= 12 && ascii(file, 0, 4) === "RIFF" && ascii(file, 8, 4) === "WEBP") {
      return webp(file);
    }
    return { ok: false, reason: "not-a-picture" };
  } catch (e) {
    if (e instanceof Refused) return { ok: false, reason: e.reason };
    throw e;
  }
}

// --- PNG: signature, then chunks of length, type, data, CRC; IHDR first, IEND last.

/** The chunks that draw the image, and how its colours are meant. */
const PNG_KEPT = new Set([
  "IHDR",
  "PLTE",
  "IDAT",
  "IEND",
  "tRNS",
  "gAMA",
  "cHRM",
  "sRGB",
  "iCCP",
  "sBIT",
  "cICP",
]);

function png(b: Uint8Array): PictureCheck {
  const kept: Uint8Array[] = [slice(b, 0, 8)];
  let i = 8;
  let width = 0;
  let height = 0;
  let sawData = false;
  for (let first = true; ; first = false) {
    const length = u32be(b, i);
    const type = ascii(b, i + 4, 4);
    const end = i + 12 + length;
    const chunk = slice(b, i, end);
    if (first !== (type === "IHDR")) throw new Refused("damaged");
    if (type === "IHDR") {
      if (length !== 13) throw new Refused("damaged");
      width = u32be(b, i + 8);
      height = u32be(b, i + 12);
      sides(width, height);
    }
    if (type === "acTL" || type === "fcTL" || type === "fdAT") throw new Refused("animated");
    if (type === "IDAT") sawData = true;
    if (PNG_KEPT.has(type)) kept.push(chunk);
    // A critical chunk this walk doesn't know can't be drawn without; ancillary ones can go.
    else if (/^[A-Z]/.test(type)) throw new Refused("damaged");
    i = end;
    if (type === "IEND") break;
  }
  if (!sawData) throw new Refused("damaged");
  return { ok: true, type: "image/png", bytes: join(kept), width, height };
}

// --- WebP: a RIFF container of chunks (FourCC, little-endian size, data, padded to even).

function webp(b: Uint8Array): PictureCheck {
  const riffEnd = 8 + u32le(b, 4);
  if (riffEnd > b.length || riffEnd < 12) throw new Refused("damaged");
  let i = 12;
  let extended: Uint8Array | null = null;
  let icc: Uint8Array | null = null;
  let alpha: Uint8Array | null = null;
  let image: Uint8Array | null = null;
  let width = 0;
  let height = 0;
  while (i < riffEnd) {
    const fourcc = ascii(b, i, 4);
    const size = u32le(b, i + 4);
    const data = i + 8;
    if (data + size > riffEnd) throw new Refused("damaged");
    const end = data + size + (size % 2);
    // Kept with its padding byte, written as zero, even where a writer left it off at the end.
    const chunk = new Uint8Array(end - i);
    chunk.set(slice(b, i, data + size));
    if (fourcc === "ANIM" || fourcc === "ANMF") throw new Refused("animated");
    if (fourcc === "VP8X") {
      if (extended !== null || image !== null || size < 10) throw new Refused("damaged");
      if (at(b, data) & 0x02) throw new Refused("animated");
      extended = chunk;
      sides(u24le(b, data + 4) + 1, u24le(b, data + 7) + 1);
    } else if (extended === null && (fourcc === "ICCP" || fourcc === "ALPH")) {
      throw new Refused("damaged"); // only an extended file carries these
    } else if (fourcc === "ICCP") {
      icc = chunk;
    } else if (fourcc === "ALPH") {
      alpha = chunk;
    } else if (fourcc === "VP8 " || fourcc === "VP8L") {
      if (image !== null) throw new Refused("damaged");
      image = chunk;
      [width, height] = fourcc === "VP8 " ? vp8Size(b, data, size) : vp8lSize(b, data, size);
      sides(width, height);
    }
    // EXIF, XMP and anything unknown are left out.
    i = Math.min(end, riffEnd);
  }
  if (image === null) throw new Refused("damaged");
  const parts: Uint8Array[] = [];
  if (extended !== null) {
    // The same header, saying it has no EXIF or XMP, and a profile only when one is kept.
    const header = extended.slice();
    const flags = at(header, 8) & ~(0x08 | 0x04) & ~(icc === null ? 0x20 : 0);
    header[8] = flags;
    parts.push(header);
    if (icc !== null && flags & 0x20) parts.push(icc);
    if (alpha !== null) parts.push(alpha);
  }
  parts.push(image);
  const body = join(parts);
  const head = new Uint8Array(12);
  head.set([0x52, 0x49, 0x46, 0x46], 0);
  const n = body.length + 4;
  head.set([n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff], 4);
  head.set([0x57, 0x45, 0x42, 0x50], 8);
  return { ok: true, type: "image/webp", bytes: join([head, body]), width, height };
}

/** A lossy frame: a 3-byte tag, the start code 9d 01 2a, then 14-bit width and height. */
function vp8Size(b: Uint8Array, data: number, size: number): [number, number] {
  if (size < 10) throw new Refused("damaged");
  if (at(b, data + 3) !== 0x9d || at(b, data + 4) !== 0x01 || at(b, data + 5) !== 0x2a) {
    throw new Refused("damaged");
  }
  const w = (at(b, data + 6) | (at(b, data + 7) << 8)) & 0x3fff;
  const h = (at(b, data + 8) | (at(b, data + 9) << 8)) & 0x3fff;
  return [w, h];
}

/** A lossless frame: the signature 0x2f, then width-1 and height-1 in 14 bits each. */
function vp8lSize(b: Uint8Array, data: number, size: number): [number, number] {
  if (size < 5 || at(b, data) !== 0x2f) throw new Refused("damaged");
  const bits = u32le(b, data + 1);
  return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
}

// --- JPEG: markers (ff xx); most carry a 2-byte length; a scan's coded data runs to the next
// marker that is neither a stuffed ff00 nor a restart marker.

function jpeg(b: Uint8Array): PictureCheck {
  const kept: Uint8Array[] = [slice(b, 0, 2)];
  let jfif: Uint8Array | null = null;
  let orientation = 1;
  let i = 2;
  let width = 0;
  let height = 0;
  let frames = 0;
  let scans = 0;
  for (;;) {
    if (at(b, i) !== 0xff) throw new Refused("damaged");
    while (at(b, i + 1) === 0xff) i++; // fill bytes
    const marker = at(b, i + 1);
    if (marker === 0xd9) {
      kept.push(slice(b, i, i + 2));
      break; // the image ends here; anything after it is not the picture
    }
    if (marker === 0xd8 || marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) {
      throw new Refused("damaged");
    }
    const end = i + 2 + u16be(b, i + 2);
    const segment = slice(b, i, end);
    if (end - i < 4) throw new Refused("damaged");
    const data = i + 4;
    if (isFrame(marker)) {
      frames++;
      if (frames > 1 || end - i < 10) throw new Refused("damaged");
      height = u16be(b, data + 1);
      width = u16be(b, data + 3);
      sides(width, height);
      kept.push(segment);
    } else if (marker === 0xda) {
      if (frames === 0) throw new Refused("damaged");
      scans++;
      let j = end;
      while (
        !(
          at(b, j) === 0xff &&
          at(b, j + 1) !== 0x00 &&
          !(at(b, j + 1) >= 0xd0 && at(b, j + 1) <= 0xd7)
        )
      )
        j++;
      kept.push(slice(b, i, j));
      i = j;
      continue;
    } else if (marker === 0xe0) {
      if (jfif === null && i === 2 && ascii(b, data, 5) === "JFIF\0") jfif = segment;
    } else if (marker === 0xe1) {
      if (ascii(b, data, 6) === "Exif\0\0") orientation = exifOrientation(slice(b, data + 6, end));
    } else if (marker === 0xe2) {
      if (ascii(b, data, 12) === "ICC_PROFILE\0") kept.push(segment);
    } else if (marker === 0xee) {
      if (ascii(b, data, 5) === "Adobe") kept.push(segment);
    } else if ((marker >= 0xe3 && marker <= 0xef) || marker === 0xfe) {
      // other application data and comments: left out
    } else {
      kept.push(segment); // tables, restart interval, and the rest of what draws it
    }
    i = end;
  }
  if (frames === 0 || scans === 0) throw new Refused("damaged");
  const head: Uint8Array[] = [kept[0] ?? new Uint8Array(0)];
  if (jfif !== null) head.push(jfif);
  if (orientation !== 1) head.push(orientationExif(orientation));
  return { ok: true, type: "image/jpeg", bytes: join([...head, ...kept.slice(1)]), width, height };
}

/** Start-of-frame markers: c0–cf except DHT (c4), JPG (c8) and DAC (cc). */
function isFrame(marker: number): boolean {
  return marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
}

/**
 * Which way up, from an EXIF block's first directory (tag 0x0112), or 1 (as drawn) when the
 * block doesn't say or can't be read: a broken EXIF block is dropped, not a reason to refuse.
 */
function exifOrientation(tiff: Uint8Array): number {
  try {
    const order = ascii(tiff, 0, 2);
    if (order !== "II" && order !== "MM") return 1;
    const le = order === "II";
    const u16 = (i: number) => (le ? at(tiff, i) | (at(tiff, i + 1) << 8) : u16be(tiff, i));
    const u32 = (i: number) => (le ? u32le(tiff, i) : u32be(tiff, i));
    if (u16(2) !== 42) return 1;
    const ifd = u32(4);
    const count = u16(ifd);
    for (let k = 0; k < count; k++) {
      const entry = ifd + 2 + k * 12;
      if (u16(entry) === 0x0112 && u16(entry + 2) === 3 && u32(entry + 4) === 1) {
        const v = u16(entry + 8);
        return v >= 1 && v <= 8 ? v : 1;
      }
    }
    return 1;
  } catch (e) {
    if (e instanceof Refused) return 1;
    throw e;
  }
}

/** An APP1 EXIF segment holding one value, which way up, and nothing else. */
export function orientationExif(orientation: number): Uint8Array {
  return Uint8Array.from([
    0xff,
    0xe1,
    0x00,
    0x22, // APP1, length 34
    0x45,
    0x78,
    0x69,
    0x66,
    0x00,
    0x00, // "Exif\0\0"
    0x4d,
    0x4d,
    0x00,
    0x2a,
    0x00,
    0x00,
    0x00,
    0x08, // big-endian TIFF, first directory at 8
    0x00,
    0x01, // one entry
    0x01,
    0x12,
    0x00,
    0x03,
    0x00,
    0x00,
    0x00,
    0x01, // Orientation, SHORT, one value
    0x00,
    orientation & 0xff,
    0x00,
    0x00, // the value
    0x00,
    0x00,
    0x00,
    0x00, // no further directory
  ]);
}
