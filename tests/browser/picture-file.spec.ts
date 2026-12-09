// SPDX-License-Identifier: AGPL-3.0-or-later
import { crc32 } from "node:zlib";
import { z } from "zod";
import { checkPicture } from "../../src/people/picture-file.js";
import { expect, test } from "./fixtures.js";

// rc68 R1 (DESIGN §10 *An account's picture*): what the check keeps still draws, the same
// pixels as the photo it came from, and a turned JPEG is still drawn upright. The property
// tests show the metadata goes; this shows the picture stays. The photos are drawn by
// Chromium itself, then given the metadata a phone or editor would add.

const WHERE_TAKEN = "TAKEN-AT-50.0755N-14.4378E";

const drawn = z.object({ jpeg: z.string(), png: z.string(), webp: z.string() });
const decoded = z.object({ width: z.number(), height: z.number(), pixels: z.array(z.number()) });

const be16 = (n: number) => [(n >>> 8) & 0xff, n & 0xff];
const be32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const le32 = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const join = (...parts: (Uint8Array | number[])[]) => Uint8Array.from(parts.flatMap((p) => [...p]));

/** An EXIF block saying where it was taken, and, when given, which way up it is. */
function exifSegment(orientation: number | null): Uint8Array {
  const where = ascii(WHERE_TAKEN);
  const count = orientation === null ? 1 : 2;
  const valueAt = 8 + 2 + 12 * count + 4;
  const entries = [
    ...be16(0x8825),
    ...be16(2),
    ...be32(where.length),
    ...be32(valueAt),
    ...(orientation === null
      ? []
      : [...be16(0x0112), ...be16(3), ...be32(1), ...be16(orientation), 0, 0]),
  ];
  const tiff = [
    ...ascii("MM"),
    ...be16(42),
    ...be32(8),
    ...be16(count),
    ...entries,
    ...be32(0),
    ...where,
  ];
  const data = [...ascii("Exif\0\0"), ...tiff];
  return join([0xff, 0xe1], be16(data.length + 2), data);
}

/** After the JFIF header: an EXIF block, a comment and Photoshop's block; a video after the end. */
function decorateJpeg(jpeg: Uint8Array, orientation: number | null): Uint8Array {
  const afterJfif = 4 + (((jpeg[4] ?? 0) << 8) | (jpeg[5] ?? 0));
  const comment = join([0xff, 0xfe], be16(WHERE_TAKEN.length + 2), ascii(WHERE_TAKEN));
  const photoshop = join([0xff, 0xed], be16(WHERE_TAKEN.length + 2), ascii(WHERE_TAKEN));
  return join(
    jpeg.subarray(0, afterJfif),
    exifSegment(orientation),
    comment,
    photoshop,
    jpeg.subarray(afterJfif),
    ascii(WHERE_TAKEN),
  );
}

function pngChunk(type: string, data: number[]): Uint8Array {
  const body = Uint8Array.from([...ascii(type), ...data]);
  return join(be32(data.length), body, be32(crc32(body)));
}

/** After IHDR: a text chunk and an EXIF chunk. */
function decoratePng(png: Uint8Array): Uint8Array {
  const afterIhdr = 8 + 25;
  return join(
    png.subarray(0, afterIhdr),
    pngChunk("tEXt", [...ascii("Location\0"), ...ascii(WHERE_TAKEN)]),
    pngChunk("eXIf", ascii(WHERE_TAKEN)),
    png.subarray(afterIhdr),
  );
}

/**
 * As an extended WebP with an EXIF and an XMP chunk after the frame. Chromium's own WebP is
 * already extended (it carries a colour profile), so its header only gains the two flags;
 * a simple one is given a header.
 */
function decorateWebp(webp: Uint8Array, width: number, height: number): Uint8Array {
  const chunk = (fourcc: string, data: number[]) =>
    join(ascii(fourcc), le32(data.length), data, data.length % 2 ? [0] : []);
  let chunks = webp.slice(12);
  if (String.fromCharCode(...chunks.subarray(0, 4)) === "VP8X") {
    chunks[8] = (chunks[8] ?? 0) | 0x0c;
  } else {
    const w = width - 1;
    const h = height - 1;
    const vp8x = chunk("VP8X", [0x0c, 0, 0, 0, w & 0xff, w >>> 8, 0, h & 0xff, h >>> 8, 0]);
    chunks = join(vp8x, chunks);
  }
  const body = join(
    ascii("WEBP"),
    chunks,
    chunk("EXIF", ascii(WHERE_TAKEN)),
    chunk("XMP ", ascii(WHERE_TAKEN)),
  );
  return join(ascii("RIFF"), le32(body.length), body);
}

function kept(file: Uint8Array, type: string): Uint8Array {
  const result = checkPicture(file);
  if (!result.ok) throw new Error(`refused: ${result.reason}`);
  expect(result.type).toBe(type);
  expect(Buffer.from(result.bytes).includes(WHERE_TAKEN)).toBe(false);
  return result.bytes;
}

test("what is kept draws the same picture, and a turned photo stays upright", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "phone-light");
  await page.setContent("<!doctype html><title>x</title>");
  // Four colours, one to a quarter, so a turn or a mix-up shows in the pixels.
  const photos = drawn.parse(
    await page.evaluate(`(() => {
      const c = document.createElement("canvas");
      c.width = 40; c.height = 30;
      const g = c.getContext("2d");
      [["#d0402b", 0, 0], ["#2f6b4a", 20, 0], ["#f2b33d", 0, 15], ["#3b5bdb", 20, 15]].forEach(([f, x, y]) => {
        g.fillStyle = f; g.fillRect(x, y, 20, 15);
      });
      const b64 = (type) => c.toDataURL(type, 1).split(",")[1];
      return { jpeg: b64("image/jpeg"), png: b64("image/png"), webp: b64("image/webp") };
    })()`),
  );
  const raw = (b64: string) => Uint8Array.from(Buffer.from(b64, "base64"));
  const decode = async (bytes: Uint8Array, type: string) =>
    decoded.parse(
      await page.evaluate(`(async () => {
        const img = new Image();
        img.src = "data:${type};base64,${Buffer.from(bytes).toString("base64")}";
        await img.decode();
        const c = document.createElement("canvas");
        c.width = img.naturalWidth; c.height = img.naturalHeight;
        const g = c.getContext("2d");
        g.drawImage(img, 0, 0);
        return { width: c.width, height: c.height, pixels: [...g.getImageData(0, 0, c.width, c.height).data] };
      })()`),
    );

  const jpeg = raw(photos.jpeg);
  const png = raw(photos.png);
  const webp = raw(photos.webp);
  const cases: [string, Uint8Array, Uint8Array][] = [
    ["image/jpeg", jpeg, decorateJpeg(jpeg, null)],
    ["image/png", png, decoratePng(png)],
    ["image/webp", webp, decorateWebp(webp, 40, 30)],
  ];
  for (const [type, plain, decorated] of cases) {
    const before = await decode(plain, type);
    const after = await decode(kept(decorated, type), type);
    expect({ type, width: after.width, height: after.height }).toEqual({
      type,
      width: 40,
      height: 30,
    });
    expect(after.pixels).toEqual(before.pixels);
  }

  // Turned a quarter clockwise (6): drawn 30 wide and 40 high, exactly as the phone's file is.
  const turned = decorateJpeg(jpeg, 6);
  const asTaken = await decode(turned, "image/jpeg");
  const asKept = await decode(kept(turned, "image/jpeg"), "image/jpeg");
  expect([asKept.width, asKept.height]).toEqual([30, 40]);
  expect(asKept.pixels).toEqual(asTaken.pixels);
});
