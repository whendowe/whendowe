// SPDX-License-Identifier: AGPL-3.0-or-later
import { crc32 } from "node:zlib";
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { expect, test } from "vitest";
import {
  checkPicture,
  orientationExif,
  PICTURE_MAX_BYTES,
  PICTURE_MAX_SIDE,
  type PictureCheck,
} from "../../src/people/picture-file.js";
import { propertySettings } from "./budget.js";

// An uploaded picture (DESIGN §10 *An account's picture*, rc68). For any JPEG, PNG or WebP,
// laid out as phones and editors lay them out, with metadata in any of the places it can sit:
//  - none of the metadata is in what is kept, and its size and type are read right;
//  - a turned JPEG keeps which way up it is, and nothing else from its EXIF block;
//  - what is kept is itself a picture this check keeps as it is (nothing left to take out);
//  - anything animated, too wide, too large or cut short is refused, with its reason;
// and for any bytes at all the check answers, and never throws.
// Whether what is kept still draws is the browser tier's (tests/browser/picture-file.spec.ts).

/** What metadata says in these files: it must never be in what is kept. */
const WHERE_TAKEN = new TextEncoder().encode("TAKEN-AT-50.0755N-14.4378E");

function contains(hay: Uint8Array, needle: Uint8Array): boolean {
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    for (let k = 0; k < needle.length; k++) if (hay[i + k] !== needle[k]) continue outer;
    return true;
  }
  return false;
}

const bytes = (...parts: (Uint8Array | readonly number[])[]): Uint8Array => {
  const all = parts.flatMap((p) => [...p]);
  return Uint8Array.from(all);
};
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const be16 = (n: number) => [(n >>> 8) & 0xff, n & 0xff];
const be32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const le16 = (n: number) => [n & 0xff, (n >>> 8) & 0xff];
const le24 = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff];
const le32 = (n: number) => [...le16(n & 0xffff), ...le16(n >>> 16)];

const drawInt = (tc: hegel.TestCase, min: number, max: number) =>
  tc.draw(gs.integers({ minValue: min, maxValue: max }));
const drawBytes = (tc: hegel.TestCase, max: number) =>
  tc.draw(gs.binary({ minSize: 0, maxSize: max }));
/** Metadata: where it was taken, among other bytes. */
const drawWhereTaken = (tc: hegel.TestCase) =>
  bytes(drawBytes(tc, 8), WHERE_TAKEN, drawBytes(tc, 8));

/** Insert each extra at a drawn place among `base`, keeping base's own order. */
function interleave<T>(tc: hegel.TestCase, base: readonly T[], extras: readonly T[]): T[] {
  const out = [...base];
  for (const e of extras) out.splice(drawInt(tc, 0, out.length), 0, e);
  return out;
}

interface Built {
  readonly file: Uint8Array;
  readonly width: number;
  readonly height: number;
  /** Where the picture's own bytes end; cutting before this leaves it incomplete. */
  readonly imageEnd: number;
}

// --- PNG

function pngChunk(type: string, data: Uint8Array | readonly number[]): Uint8Array {
  const body = bytes(ascii(type), data);
  return bytes(be32(body.length - 4), body, be32(crc32(body)));
}

const PNG_METADATA = ["tEXt", "zTXt", "iTXt", "eXIf", "tIME", "pHYs", "bKGD", "prVt"];

function drawPng(tc: hegel.TestCase, width: number, height: number, animated = false): Built {
  const ihdr = pngChunk("IHDR", [...be32(width), ...be32(height), 8, 2, 0, 0, 0]);
  const colour = tc.draw(gs.booleans()) ? [pngChunk("gAMA", be32(45455))] : [];
  const data = Array.from({ length: drawInt(tc, 1, 3) }, () => pngChunk("IDAT", drawBytes(tc, 40)));
  const metadata = Array.from({ length: drawInt(tc, 1, 4) }, () =>
    pngChunk(tc.draw(gs.sampledFrom(PNG_METADATA)), drawWhereTaken(tc)),
  );
  if (animated) metadata.push(pngChunk("acTL", [...be32(2), ...be32(0)]));
  const middle = interleave(tc, [...colour, ...data], metadata);
  const image = bytes(
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    ihdr,
    ...middle,
    pngChunk("IEND", []),
  );
  return { file: bytes(image, drawBytes(tc, 16)), width, height, imageEnd: image.length };
}

// --- JPEG

function segment(marker: number, data: Uint8Array | readonly number[]): Uint8Array {
  return bytes([0xff, marker], be16(data.length + 2), data);
}

/** A TIFF directory holding where it was taken and, when drawn, which way up. */
function exif(tc: hegel.TestCase, orientation: number | null): Uint8Array {
  const le = tc.draw(gs.booleans());
  const u16 = le ? le16 : be16;
  const u32 = le ? le32 : be32;
  const where = drawWhereTaken(tc);
  const entries: number[][] = [];
  // a GPS-ish ASCII value stored out of line, at offset 8 + 2 + 12*n + 4
  const count = orientation === null ? 1 : 2;
  const valueAt = 8 + 2 + 12 * count + 4;
  entries.push([...u16(0x8825), ...u16(2), ...u32(where.length), ...u32(valueAt)]);
  if (orientation !== null)
    entries.push([...u16(0x0112), ...u16(3), ...u32(1), ...u16(orientation), 0, 0]);
  const tiff = bytes(
    ascii(le ? "II" : "MM"),
    u16(42),
    u32(8),
    u16(count),
    ...entries,
    u32(0),
    where,
  );
  return segment(0xe1, bytes(ascii("Exif\0\0"), tiff));
}

/** Coded data: any bytes, with ff stuffed as ff00, and now and then a restart marker. */
function drawScan(tc: hegel.TestCase): Uint8Array {
  const out: number[] = [];
  for (const b of drawBytes(tc, 60)) {
    out.push(b);
    if (b === 0xff) out.push(tc.draw(gs.booleans()) ? 0x00 : 0xd0 + drawInt(tc, 0, 7));
  }
  return Uint8Array.from(out);
}

function drawJpeg(
  tc: hegel.TestCase,
  width: number,
  height: number,
  orientation: number | null,
): Built {
  const jfif = tc.draw(gs.booleans())
    ? [segment(0xe0, bytes(ascii("JFIF\0"), [1, 1, 0, 0, 1, 0, 1, 0, 0]))]
    : [];
  const tables = [
    segment(0xdb, bytes([0], drawBytes(tc, 64))),
    segment(0xc4, bytes([0], drawBytes(tc, 28))),
  ];
  const frame = segment(0xc0 + tc.draw(gs.sampledFrom([0, 1, 2])), [
    8,
    ...be16(height),
    ...be16(width),
    1,
    1,
    0x11,
    0,
  ]);
  const metadata = [
    exif(tc, orientation),
    ...Array.from({ length: drawInt(tc, 0, 3) }, () =>
      segment(tc.draw(gs.sampledFrom([0xe1, 0xe3, 0xe5, 0xed, 0xef, 0xfe])), drawWhereTaken(tc)),
    ),
  ];
  const colour = tc.draw(gs.booleans())
    ? [segment(0xe2, bytes(ascii("ICC_PROFILE\0"), [1, 1], drawBytes(tc, 20)))]
    : [];
  const head = interleave(tc, [...tables, frame], [...metadata, ...colour]);
  const scans = Array.from({ length: drawInt(tc, 1, 3) }, () =>
    bytes(segment(0xda, [1, 1, 0, 0, 63, 0]), drawScan(tc)),
  );
  const image = bytes([0xff, 0xd8], ...jfif, ...head, ...scans, [0xff, 0xd9]);
  // A motion photo's video, after the end.
  return { file: bytes(image, drawWhereTaken(tc)), width, height, imageEnd: image.length };
}

/** The markers of a JPEG's segments, from after SOI up to its first scan. */
function markersBeforeScan(jpeg: Uint8Array): number[] {
  const markers: number[] = [];
  let at = 2;
  while (at + 4 <= jpeg.length && jpeg[at] === 0xff) {
    const marker = jpeg[at + 1] ?? 0;
    markers.push(marker);
    if (marker === 0xda) break;
    at += 2 + (((jpeg[at + 2] ?? 0) << 8) | (jpeg[at + 3] ?? 0));
  }
  return markers;
}

// --- WebP

function riffChunk(fourcc: string, data: Uint8Array | readonly number[]): Uint8Array {
  return bytes(ascii(fourcc), le32(data.length), data, data.length % 2 === 1 ? [0] : []);
}

function drawWebp(tc: hegel.TestCase, width: number, height: number, animated = false): Built {
  const lossy = tc.draw(gs.booleans());
  const frame = lossy
    ? riffChunk(
        "VP8 ",
        bytes([0x10, 0x02, 0x00, 0x9d, 0x01, 0x2a], le16(width), le16(height), drawBytes(tc, 30)),
      )
    : riffChunk(
        "VP8L",
        bytes([0x2f], le32(((width - 1) | ((height - 1) << 14)) >>> 0), drawBytes(tc, 30)),
      );
  const extended = animated || tc.draw(gs.booleans());
  let chunks: Uint8Array[];
  if (extended) {
    const icc = tc.draw(gs.booleans());
    const flags = (icc ? 0x20 : 0) | 0x08 | 0x04 | (animated ? 0x02 : 0);
    const header = riffChunk("VP8X", bytes([flags, 0, 0, 0], le24(width - 1), le24(height - 1)));
    const metadata = [riffChunk("EXIF", drawWhereTaken(tc)), riffChunk("XMP ", drawWhereTaken(tc))];
    if (tc.draw(gs.booleans())) metadata.push(riffChunk("ZZZZ", drawWhereTaken(tc)));
    if (animated) metadata.push(riffChunk("ANIM", [0, 0, 0, 0, 0, 0]));
    chunks = [
      header,
      ...(icc ? [riffChunk("ICCP", drawBytes(tc, 21))] : []),
      ...interleave(tc, [frame], metadata),
    ];
  } else {
    chunks = [frame];
  }
  const body = bytes(ascii("WEBP"), ...chunks);
  const image = bytes(ascii("RIFF"), le32(body.length), body);
  return { file: bytes(image, drawWhereTaken(tc)), width, height, imageEnd: image.length };
}

type Format = "jpeg" | "png" | "webp";

function drawPicture(tc: hegel.TestCase, format: Format, width: number, height: number): Built {
  if (format === "png") return drawPng(tc, width, height);
  if (format === "webp") return drawWebp(tc, width, height);
  return drawJpeg(tc, width, height, tc.draw(gs.booleans()) ? drawInt(tc, 1, 8) : null);
}

function kept(result: PictureCheck): Uint8Array {
  if (!result.ok) throw new Error(`refused: ${result.reason}`);
  return result.bytes;
}

test("a picture keeps none of its metadata, its size and type are read, and nothing is left to take out", () =>
  hegel.test((tc) => {
    const format = tc.draw(gs.sampledFrom(["jpeg", "png", "webp"] as const));
    const width = drawInt(tc, 1, PICTURE_MAX_SIDE);
    const height = drawInt(tc, 1, PICTURE_MAX_SIDE);
    const built = drawPicture(tc, format, width, height);
    const result = checkPicture(built.file);
    const out = kept(result);
    expect(result).toMatchObject({ ok: true, type: `image/${format}`, width, height });
    expect(contains(out, WHERE_TAKEN)).toBe(false);
    // Kept as it is the second time: what is kept has nothing left to take out.
    expect(kept(checkPicture(out))).toEqual(out);
    expect(out.length).toBeLessThanOrEqual(built.file.length + orientationExif(6).length);
  }, propertySettings));

test("a turned JPEG keeps which way up it is, and nothing else from its EXIF block", () =>
  hegel.test((tc) => {
    const orientation = tc.draw(gs.optional(gs.integers({ minValue: 1, maxValue: 8 })));
    const built = drawJpeg(tc, drawInt(tc, 1, 64), drawInt(tc, 1, 64), orientation ?? null);
    const out = kept(checkPicture(built.file));
    const turned = orientation !== null && orientation !== undefined && orientation !== 1;
    expect(contains(out, orientationExif(orientation ?? 1))).toBe(turned);
    // Exactly one EXIF block when turned, none otherwise. Counted by walking the segments, as
    // a decoder does: the tables' and profile's own bytes may hold ff e1 without being a marker.
    const markers = markersBeforeScan(out);
    expect(markers.at(-1)).toBe(0xda);
    expect(markers.filter((m) => m === 0xe1)).toHaveLength(turned ? 1 : 0);
  }, propertySettings));

test("anything animated, too wide, or cut short is refused, saying which", () =>
  hegel.test((tc) => {
    const format = tc.draw(gs.sampledFrom(["jpeg", "png", "webp"] as const));
    const kind = tc.draw(gs.sampledFrom(["animated", "too-wide", "cut"] as const));
    if (kind === "animated") {
      if (format === "jpeg") return; // a JPEG has no animation
      const built = format === "png" ? drawPng(tc, 8, 8, true) : drawWebp(tc, 8, 8, true);
      expect(checkPicture(built.file)).toEqual({ ok: false, reason: "animated" });
    } else if (kind === "too-wide") {
      // WebP's lossy frame holds 14 bits a side; its other headers hold more.
      const big = drawInt(tc, PICTURE_MAX_SIDE + 1, format === "jpeg" ? 0xffff : 0x3fff);
      const [w, h] = tc.draw(gs.booleans()) ? [big, 1] : [1, big];
      const built = drawPicture(tc, format, w, h);
      expect(checkPicture(built.file)).toEqual({ ok: false, reason: "too-wide" });
    } else {
      const built = drawPicture(tc, format, 8, 8);
      const cut = built.file.subarray(0, drawInt(tc, 0, built.imageEnd - 1));
      const result = checkPicture(cut);
      expect(result.ok).toBe(false);
    }
  }, propertySettings));

test("any bytes at all get an answer, never an exception, and a kept answer is stable", () =>
  hegel.test((tc) => {
    const prefix = tc.draw(
      gs.sampledFrom([
        [],
        [0xff, 0xd8, 0xff],
        [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
        ascii("RIFF\x40\0\0\0WEBP"),
      ]),
    );
    const file = bytes(prefix, drawBytes(tc, 200));
    const result = checkPicture(file);
    if (result.ok) expect(kept(checkPicture(result.bytes))).toEqual(result.bytes);
  }, propertySettings));

test("a file over the limit is refused before it is read", () => {
  const file = new Uint8Array(PICTURE_MAX_BYTES + 1);
  expect(checkPicture(file)).toEqual({ ok: false, reason: "too-large" });
  expect(checkPicture(new Uint8Array(0))).toEqual({ ok: false, reason: "not-a-picture" });
  expect(
    checkPicture(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>")),
  ).toEqual({
    ok: false,
    reason: "not-a-picture",
  });
});
