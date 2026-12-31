// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import {
  checkPicture,
  orientationExif,
  PICTURE_MAX_BYTES,
  PICTURE_MAX_SIDE,
  type PictureRefusal,
} from "../../src/people/picture-file.js";

// An uploaded picture, part by part (DESIGN §10 *An account's picture*, rc68): which parts of a
// file are kept, byte for byte, and why each broken one is refused. The property tests show that
// no picture keeps where it was taken, and that any bytes get an answer; these name the parts.

type Bytes = readonly number[];
const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));
const be16 = (n: number) => [(n >>> 8) & 0xff, n & 0xff];
const be32 = (n: number) => [...be16(n >>> 16), ...be16(n & 0xffff)];
const le16 = (n: number) => be16(n).reverse();
const le24 = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff];
const le32 = (n: number) => be32(n).reverse();

const check = (file: Bytes) => checkPicture(Uint8Array.from(file));
const kept = (file: Bytes): number[] | PictureRefusal => {
  const c = check(file);
  return c.ok ? [...c.bytes] : c.reason;
};
const refused = (reason: PictureRefusal) => ({ ok: false, reason });

// --- PNG

const SIGNATURE = [0x89, ...ascii("PNG"), 0x0d, 0x0a, 0x1a, 0x0a];
/** The sum at a chunk's end isn't checked, so any four bytes do. */
const chunk = (type: string, data: Bytes = []) => [
  ...be32(data.length),
  ...ascii(type),
  ...data,
  ...[1, 2, 3, 4],
];
const ihdr = (w: number, h: number) => chunk("IHDR", [...be32(w), ...be32(h), 8, 2, 0, 0, 0]);
const png = (...chunks: Bytes[]) => [...SIGNATURE, ...chunks.flat()];
const IDAT = chunk("IDAT", [7, 7]);
const IEND = chunk("IEND");

describe("a PNG", () => {
  it("is kept as it is when nothing in it is about its making", () => {
    const file = png(ihdr(300, 1000), IDAT, IEND);
    expect(check(file)).toEqual({
      ok: true,
      type: "image/png",
      bytes: Uint8Array.from(file),
      width: 300,
      height: 1000,
    });
  });

  it.each([
    "PLTE",
    "tRNS",
    "gAMA",
    "cHRM",
    "sRGB",
    "iCCP",
    "sBIT",
    "cICP",
  ])("keeps %s, which says how its colours are drawn", (type) => {
    const file = png(ihdr(3, 2), chunk(type, [9, 9, 9]), IDAT, IEND);
    expect(kept(file)).toEqual(file);
  });

  it.each(["tEXt", "zTXt", "iTXt", "eXIf", "tIME", "pHYs", "prVt"])("leaves out %s", (type) => {
    expect(kept(png(ihdr(3, 2), chunk(type, [9]), IDAT, chunk(type), IEND))).toEqual(
      png(ihdr(3, 2), IDAT, IEND),
    );
  });

  it("leaves out what follows its end", () => {
    expect(kept([...png(ihdr(3, 2), IDAT, IEND), ...ascii("more")])).toEqual(
      png(ihdr(3, 2), IDAT, IEND),
    );
  });

  it.each(["acTL", "fcTL", "fdAT"])("is refused as moving for %s", (type) => {
    expect(check(png(ihdr(3, 2), chunk(type), IDAT, IEND))).toEqual(refused("animated"));
  });

  it.each<[string, Bytes]>([
    ["no header", png(IDAT, IEND)],
    ["a header that isn't first", png(chunk("gAMA"), ihdr(3, 2), IDAT, IEND)],
    ["two headers", png(ihdr(3, 2), ihdr(3, 2), IDAT, IEND)],
    ["a header too short", png(chunk("IHDR", [...be32(3), ...be32(2), 8, 2, 0, 0]), IDAT, IEND)],
    ["a header too long", png(chunk("IHDR", Array(14).fill(1)), IDAT, IEND)],
    ["no picture in it", png(ihdr(3, 2), IEND)],
    ["no end", png(ihdr(3, 2), IDAT)],
    ["a part it needs that we don't know", png(ihdr(3, 2), chunk("NEWx"), IDAT, IEND)],
    ["a part longer than the file", png(ihdr(3, 2), [...be32(0xffffffff), ...IDAT.slice(4)], IEND)],
    ["no width", png(ihdr(0, 2), IDAT, IEND)],
    ["no height", png(ihdr(3, 0), IDAT, IEND)],
    ["only its first bytes", SIGNATURE],
  ])("is refused as damaged with %s", (_, file) => {
    expect(check(file)).toEqual(refused("damaged"));
  });
});

// --- JPEG

const SOI = [0xff, 0xd8];
const EOI = [0xff, 0xd9];
const segment = (marker: number, data: Bytes) => [0xff, marker, ...be16(data.length + 2), ...data];
const frame = (w: number, h: number, marker = 0xc0) =>
  segment(marker, [8, ...be16(h), ...be16(w), 1, 1, 0x11, 0]);
const TABLE = segment(0xdb, [0, 5, 5]);
const JFIF = segment(0xe0, [...ascii("JFIF\0"), 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const scan = (coded: Bytes) => [...segment(0xda, [1, 1, 0, 0, 63, 0]), ...coded];
const SCAN = scan([1, 2, 3]);
const jpeg = (...parts: Bytes[]) => [...SOI, ...parts.flat(), ...EOI];

/** An EXIF block of one entry, in either byte order. */
const exif = (
  o: {
    readonly order?: string;
    readonly magic?: number;
    readonly tag?: number;
    readonly type?: number;
    readonly count?: number;
    readonly value?: number;
  } = {},
) => {
  const order = o.order ?? "MM";
  const [u16, u32] = order === "II" ? [le16, le32] : [be16, be32];
  return segment(0xe1, [
    ...ascii("Exif\0\0"),
    ...ascii(order),
    ...u16(o.magic ?? 42),
    ...u32(8),
    ...u16(2),
    // Another entry first, so the one that counts has to be looked for.
    ...[...u16(0x010f), ...u16(3), ...u32(1), ...u16(3), 0, 0],
    ...[...u16(o.tag ?? 0x0112), ...u16(o.type ?? 3), ...u32(o.count ?? 1)],
    ...[...u16(o.value ?? 6), 0, 0],
    ...u32(0),
  ]);
};

describe("a JPEG", () => {
  it("is kept as it is when nothing in it is about its making", () => {
    const file = jpeg(JFIF, TABLE, frame(300, 200), SCAN);
    expect(check(file)).toEqual({
      ok: true,
      type: "image/jpeg",
      bytes: Uint8Array.from(file),
      width: 300,
      height: 200,
    });
  });

  it.each([
    0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
  ])("reads its size from a frame of kind %i", (marker) => {
    expect(check(jpeg(frame(5, 4, marker), SCAN))).toMatchObject({ width: 5, height: 4 });
  });

  it.each([0xc4, 0xc8, 0xcc, 0xdb, 0xdd])("keeps table %i, and reads no size there", (marker) => {
    const file = jpeg(segment(marker, Array(9).fill(0)), frame(5, 4), SCAN);
    expect(check(file)).toMatchObject({ width: 5, height: 4, bytes: Uint8Array.from(file) });
  });

  it("keeps its colour profile and Adobe's colour flag", () => {
    const icc = segment(0xe2, [...ascii("ICC_PROFILE\0"), 1, 1, 9]);
    const adobe = segment(0xee, [...ascii("Adobe"), 0, 100, 0, 0, 0, 0, 1]);
    const file = jpeg(icc, adobe, frame(5, 4), SCAN);
    expect(kept(file)).toEqual(file);
  });

  it.each<[string, Bytes]>([
    ["a comment", segment(0xfe, ascii("by Kestrel"))],
    ["an APP0 that isn't JFIF", segment(0xe0, ascii("JFXX\0 a small copy"))],
    ["an APP1 that isn't EXIF", segment(0xe1, ascii("http://ns.adobe.com/xap/1.0/"))],
    ["an APP2 that isn't a colour profile", segment(0xe2, ascii("MPF\0 more pictures"))],
    ["an APP14 that isn't Adobe's", segment(0xee, ascii("Other words"))],
    ["Photoshop's block", segment(0xed, ascii("Photoshop 3.0"))],
    ["APP3", segment(0xe3, ascii("Meta words"))],
    ["APP15", segment(0xef, ascii("Last words"))],
  ])("leaves out %s", (_, part) => {
    expect(kept(jpeg(JFIF, part, frame(5, 4), SCAN))).toEqual(jpeg(JFIF, frame(5, 4), SCAN));
  });

  it("keeps a JFIF header only as its first part", () => {
    expect(kept(jpeg(TABLE, JFIF, frame(5, 4), SCAN))).toEqual(jpeg(TABLE, frame(5, 4), SCAN));
  });

  it("keeps every scan, with stuffed and restart bytes, and leaves out what is between", () => {
    const first = scan([1, 0xff, 0x00, 2, 0xff, 0xd0, 3, 0xff, 0xd7, 4]);
    const between = segment(0xfe, ascii("by Kestrel"));
    expect(kept(jpeg(frame(5, 4), first, between, TABLE, SCAN))).toEqual(
      jpeg(frame(5, 4), first, TABLE, SCAN),
    );
  });

  it("leaves out filling before a part, and what follows its end", () => {
    const file = [...SOI, 0xff, 0xff, ...frame(5, 4), ...SCAN, ...EOI, ...ascii("a video")];
    expect(kept(file)).toEqual(jpeg(frame(5, 4), SCAN));
  });

  it.each(["MM", "II"])("says again which way up it is, from %s, after its header", (order) => {
    for (const value of [2, 3, 4, 5, 6, 7, 8]) {
      expect(kept(jpeg(JFIF, exif({ order, value }), frame(5, 4), SCAN))).toEqual(
        jpeg(JFIF, [...orientationExif(value)], frame(5, 4), SCAN),
      );
    }
  });

  it.each<[string, Bytes]>([
    ["it is upright", exif({ value: 1 })],
    ["the way is below what there is", exif({ value: 0 })],
    ["the way is above what there is", exif({ value: 9 })],
    ["no entry says", exif({ tag: 0x0113 })],
    ["the entry is of another type", exif({ type: 4 })],
    ["the entry holds several", exif({ count: 2 })],
    ["the block isn't a TIFF", exif({ magic: 43 })],
    ["the byte order is unknown", exif({ order: "XX" })],
    ["the block is cut short", segment(0xe1, [...ascii("Exif\0\0MM"), 0, 42, 0, 0])],
  ])("has no way up, and isn't refused, when %s", (_, block) => {
    expect(kept(jpeg(block, frame(5, 4), SCAN))).toEqual(jpeg(frame(5, 4), SCAN));
  });

  it.each<[string, Bytes]>([
    ["no frame", jpeg(TABLE)],
    ["a scan before its frame", jpeg(SCAN, frame(5, 4))],
    ["no scan", jpeg(frame(5, 4))],
    ["two frames", jpeg(frame(5, 4), frame(5, 4), SCAN)],
    ["a frame too short to hold a size", jpeg(segment(0xc0, [8, 0, 4, 0, 5]), SCAN)],
    ["another start inside", jpeg(SOI, frame(5, 4), SCAN)],
    ["a stuffed byte between parts", [...SOI, 0xff, 0x00, ...frame(5, 4), ...SCAN, ...EOI]],
    ["a restart between parts", [...SOI, 0xff, 0xd0, ...frame(5, 4), ...SCAN, ...EOI]],
    ["words between parts", [...SOI, ...frame(5, 4), 0x41, ...SCAN, ...EOI]],
    ["a part shorter than its own length", jpeg([0xff, 0xdb, 0, 1], frame(5, 4), SCAN)],
    ["a part longer than the file", [...SOI, 0xff, 0xdb, 0xff, 0xff, 0, 0]],
    ["no width", jpeg(frame(0, 4), SCAN)],
    ["no height", jpeg(frame(5, 0), SCAN)],
    ["no end", [...SOI, ...frame(5, 4), ...SCAN]],
  ])("is refused as damaged with %s", (_, file) => {
    expect(check(file)).toEqual(refused("damaged"));
  });
});

// --- WebP

const riff = (fourcc: string, data: Bytes) => [
  ...ascii(fourcc),
  ...le32(data.length),
  ...data,
  ...(data.length % 2 === 1 ? [0] : []),
];
const webp = (...chunks: Bytes[]) => {
  const body = [...ascii("WEBP"), ...chunks.flat()];
  return [...ascii("RIFF"), ...le32(body.length), ...body];
};
const lossy = (w: number, h: number, start: Bytes = [0x9d, 0x01, 0x2a]) =>
  riff("VP8 ", [0x10, 2, 0, ...start, ...le16(w), ...le16(h), 5, 5]);
const lossless = (w: number, h: number, sign = 0x2f) =>
  riff("VP8L", [sign, ...le32(((w - 1) | ((h - 1) << 14)) >>> 0), 5]);
const header = (flags: number, w = 5, h = 4) =>
  riff("VP8X", [flags, 0, 0, 0, ...le24(w - 1), ...le24(h - 1)]);
const ICC = 0x20;
const ALPHA = 0x10;
const EXIF = 0x08;
const XMP = 0x04;
const ANIMATED = 0x02;

describe("a WebP", () => {
  it.each<[string, Bytes]>([
    ["lossy", webp(lossy(300, 200))],
    ["lossless", webp(lossless(300, 200))],
    [
      "with a profile and see-through parts",
      webp(header(ICC | ALPHA, 300, 200), riff("ICCP", [9]), riff("ALPH", [8, 8]), lossy(300, 200)),
    ],
  ])("is kept as it is when nothing in it is about its making: %s", (_, file) => {
    expect(check(file)).toEqual({
      ok: true,
      type: "image/webp",
      bytes: Uint8Array.from(file),
      width: 300,
      height: 200,
    });
  });

  it("reads a lossy size without the two bits of its scale", () => {
    expect(check(webp(lossy(5 | 0x4000, 4 | 0x8000)))).toMatchObject({ width: 5, height: 4 });
  });

  it("leaves out EXIF, XMP and what we don't know, and its header no longer says they are there", () => {
    const file = webp(
      header(EXIF | XMP | ALPHA),
      riff("ZZZZ", [1]),
      riff("ALPH", [8]),
      lossy(5, 4),
      riff("EXIF", [2, 2]),
      riff("XMP ", [3]),
    );
    expect(kept(file)).toEqual(webp(header(ALPHA), riff("ALPH", [8]), lossy(5, 4)));
  });

  it("says it has a colour profile only when it has one, and keeps one only when it says so", () => {
    const plain = webp(header(0), lossy(5, 4));
    expect(kept(webp(header(ICC), lossy(5, 4)))).toEqual(plain);
    expect(kept(webp(header(0), riff("ICCP", [9]), lossy(5, 4)))).toEqual(plain);
  });

  it("puts back the byte a writer left off at the end, and leaves out what follows it", () => {
    const whole = webp(lossless(5, 4), []);
    const odd = webp(riff("VP8L", [0x2f, ...le32(4 | (3 << 14)), 5, 5]));
    const body = [...ascii("WEBP"), ...odd.slice(12, -1)];
    expect(kept([...ascii("RIFF"), ...le32(body.length), ...body])).toEqual(odd);
    expect(kept([...whole, ...ascii("a video")])).toEqual(whole);
  });

  it.each<[string, Bytes]>([
    ["its header", webp(header(ANIMATED), lossy(5, 4))],
    ["an ANIM part", webp(header(0), riff("ANIM", [0, 0]), lossy(5, 4))],
    ["an ANMF part", webp(header(0), riff("ANMF", [0, 0]))],
  ])("is refused as moving for %s", (_, file) => {
    expect(check(file)).toEqual(refused("animated"));
  });

  it.each<[string, Bytes]>([
    ["no picture in it", webp(header(0))],
    ["two pictures", webp(lossy(5, 4), lossy(5, 4))],
    ["two headers", webp(header(0), header(0), lossy(5, 4))],
    ["a header after its picture", webp(lossy(5, 4), header(0))],
    ["a header too short", webp(riff("VP8X", [0, 0, 0, 0, 4, 0, 0, 3]), lossy(5, 4))],
    ["a profile and no header", webp(riff("ICCP", [9]), lossy(5, 4))],
    ["see-through parts and no header", webp(riff("ALPH", [9]), lossy(5, 4))],
    ["a lossy picture too short", webp(riff("VP8 ", [0x10, 2, 0, 0x9d, 1, 0x2a, 5, 0]))],
    ["a lossy picture whose first start byte is wrong", webp(lossy(5, 4, [0, 0x01, 0x2a]))],
    ["a lossy picture whose second start byte is wrong", webp(lossy(5, 4, [0x9d, 0, 0x2a]))],
    ["a lossy picture whose third start byte is wrong", webp(lossy(5, 4, [0x9d, 0x01, 0]))],
    ["a lossless picture too short", webp(riff("VP8L", [0x2f, 4, 0]))],
    ["a lossless picture that doesn't start as one", webp(lossless(5, 4, 0x2e))],
    ["no width", webp(lossy(0, 4))],
    ["no height", webp(lossy(5, 0))],
    ["a part longer than the file", webp([...ascii("VP8 "), ...le32(500), 1, 2, 3, 4])],
    ["a file shorter than it says", [...ascii("RIFF"), ...le32(500), ...ascii("WEBP")]],
    ["a file that says it is nothing", [...ascii("RIFF"), ...le32(3), ...ascii("WEBP")]],
  ])("is refused as damaged with %s", (_, file) => {
    expect(check(file)).toEqual(refused("damaged"));
  });
});

// --- Any of them

describe("the limits", () => {
  const M = PICTURE_MAX_SIDE;
  it.each<[string, (w: number, h: number) => Bytes]>([
    ["a PNG", (w, h) => png(ihdr(w, h), IDAT, IEND)],
    ["a JPEG", (w, h) => jpeg(frame(w, h), SCAN)],
    ["a lossy WebP", (w, h) => webp(lossy(w, h))],
    ["a lossless WebP", (w, h) => webp(lossless(w, h))],
    ["a WebP's header", (w, h) => webp(header(0, w, h), lossy(5, 4))],
  ])("%s may be 4096 on a side, and no more", (_, file) => {
    expect(check(file(M, M)).ok).toBe(true);
    expect(check(file(M + 1, 1))).toEqual(refused("too-wide"));
    expect(check(file(1, M + 1))).toEqual(refused("too-wide"));
  });

  it("a PNG of a size no other holds is too wide, not small", () => {
    expect(check(png(ihdr(0x80000001, 1), IDAT, IEND))).toEqual(refused("too-wide"));
  });

  it("a file may be 512 KB, and no more", () => {
    const small = png(ihdr(3, 2), IDAT, IEND);
    const filled = Uint8Array.from([...small, ...Array(PICTURE_MAX_BYTES - small.length).fill(0)]);
    expect(checkPicture(filled).ok).toBe(true);
    expect(checkPicture(new Uint8Array(PICTURE_MAX_BYTES + 1))).toEqual(refused("too-large"));
  });

  it.each<[string, Bytes]>([
    ["nothing", []],
    ["a GIF", ascii("GIF89a and more words")],
    ["a sound in a RIFF file", [...ascii("RIFF"), ...le32(4), ...ascii("WAVE")]],
    ["WEBP in another file", [...ascii("RIFX"), ...le32(4), ...ascii("WEBP")]],
    ["a RIFF file cut in its first line", ascii("RIFF....WEB")],
    ["half a PNG's first bytes", SIGNATURE.slice(0, 7)],
    ["a JPEG's first two bytes", [...SOI, 0x41]],
  ])("%s isn't a picture", (_, file) => {
    expect(check(file)).toEqual(refused("not-a-picture"));
  });
});
