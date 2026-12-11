// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { checkPicture, PICTURE_MAX_BYTES } from "../../src/people/picture-file.js";
import { expect, type Page, test } from "./fixtures.js";

// rc68 R3 (DESIGN §10 *An account's picture*, "Made smaller in the browser"): on the account
// page, a phone photo too large for the server is replaced in the field, before Upload, by its
// middle square at 256 px: drawn the right way up, carrying none of the photo's metadata, and
// one the server's check keeps. The photo is drawn by Chromium itself, then given what a phone
// adds: an EXIF block saying which way up it is, and enough besides to be over the limit.

const WHERE_TAKEN = "TAKEN-AT-50.0755N-14.4378E";
const FIELD = "input[type=file][data-picture-shrink]";

const be16 = (n: number) => [(n >>> 8) & 0xff, n & 0xff];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const join = (...parts: (Uint8Array | number[])[]) => Uint8Array.from(parts.flatMap((p) => [...p]));
const segment = (marker: number, data: number[]) => [
  0xff,
  marker,
  ...be16(data.length + 2),
  ...data,
];

/** An EXIF block holding only which way up the photo is (big-endian TIFF, one entry). */
function orientationExif(orientation: number): number[] {
  const tiff = [
    ...ascii("MM"),
    ...be16(42),
    ...[0, 0, 0, 8],
    ...be16(1),
    ...[...be16(0x0112), ...be16(3), 0, 0, 0, 1, ...be16(orientation), 0, 0],
    ...[0, 0, 0, 0],
  ];
  return segment(0xe1, [...ascii("Exif\0\0"), ...tiff]);
}

/** After the JFIF header: which way up (when given), then ten comments saying where it was taken. */
function asFromAPhone(jpeg: Uint8Array, orientation: number | null): Uint8Array {
  const afterJfif = 4 + (((jpeg[4] ?? 0) << 8) | (jpeg[5] ?? 0));
  const comment = segment(0xfe, ascii(WHERE_TAKEN.repeat(Math.floor(65533 / WHERE_TAKEN.length))));
  return join(
    jpeg.subarray(0, afterJfif),
    orientation === null ? [] : orientationExif(orientation),
    ...Array.from({ length: 10 }, () => comment),
    jpeg.subarray(afterJfif),
  );
}

const chosen = z.object({
  type: z.string(),
  base64: z.string(),
  width: z.number(),
  height: z.number(),
  /** The colours at four points near the copy's corners, as [r, g, b]. */
  corners: z.array(z.tuple([z.number(), z.number(), z.number()])),
});

/** The file now in the field, and how the browser draws it. */
async function inField(page: Page) {
  return chosen.parse(
    await page.evaluate(`(async () => {
      const f = document.querySelector(${JSON.stringify(FIELD)}).files[0];
      const bytes = new Uint8Array(await f.arrayBuffer());
      let s = "";
      for (const b of bytes) s += String.fromCharCode(b);
      const bitmap = await createImageBitmap(f);
      const c = document.createElement("canvas");
      c.width = bitmap.width; c.height = bitmap.height;
      const g = c.getContext("2d");
      g.drawImage(bitmap, 0, 0);
      const at = (x, y) => [...g.getImageData(x, y, 1, 1).data].slice(0, 3);
      const w = c.width, h = c.height;
      return {
        type: f.type, base64: btoa(s), width: w, height: h,
        corners: [at(16, 16), at(w - 16, 16), at(16, h - 16), at(w - 16, h - 16)],
      };
    })()`),
  );
}

// The middle square in four colours, one to a quarter; a band of black at each side that the
// crop leaves out, so a photo squeezed instead of cropped shows black near its corners.
const A = [208, 64, 43];
const B = [47, 107, 74];
const C = [242, 179, 61];
const D = [59, 91, 219];

function expectColours(got: readonly (readonly number[])[], want: readonly (readonly number[])[]) {
  expect(got).toHaveLength(want.length);
  got.forEach((rgb, i) => {
    rgb.forEach((v, k) => {
      expect(
        Math.abs(v - (want[i]?.[k] ?? -999)),
        `corner ${i}: ${rgb} for ${want[i]}`,
      ).toBeLessThan(32);
    });
  });
}

test("a large photo is made smaller before Upload: its middle, upright, without where it was taken", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "phone-light");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(new URL("./.pages/account-feed.html", import.meta.url).href);

  const base64 = z.string().parse(
    await page.evaluate(`(() => {
      const c = document.createElement("canvas");
      c.width = 1200; c.height = 800;
      const g = c.getContext("2d");
      g.fillStyle = "#000"; g.fillRect(0, 0, 1200, 800);
      const q = ${JSON.stringify([A, B, C, D])};
      [[200, 0], [600, 0], [200, 400], [600, 400]].forEach(([x, y], i) => {
        g.fillStyle = "rgb(" + q[i].join(",") + ")"; g.fillRect(x, y, 400, 400);
      });
      return c.toDataURL("image/jpeg", 0.95).split(",")[1];
    })()`),
  );
  const jpeg = Uint8Array.from(Buffer.from(base64, "base64"));

  // As stored, and turned a quarter clockwise (6): a phone's portrait photo, stored sideways.
  const cases: [number | null, number[][]][] = [
    [null, [A, B, C, D]],
    [6, [C, A, D, B]],
  ];
  for (const [orientation, corners] of cases) {
    const photo = asFromAPhone(jpeg, orientation);
    expect(photo.length).toBeGreaterThan(PICTURE_MAX_BYTES);
    await page.setInputFiles(FIELD, {
      name: "IMG_0001.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.from(photo),
    });
    await expect(page.locator(FIELD)).toHaveAttribute("data-shrunk", "");
    await expect(page.locator(FIELD)).not.toHaveAttribute("data-shrinking");
    await expect(page.getByRole("button", { name: "Upload" })).toBeEnabled();

    const copy = await inField(page);
    expect([copy.type, copy.width, copy.height]).toEqual(["image/jpeg", 256, 256]);
    expectColours(copy.corners, corners);
    const bytes = Uint8Array.from(Buffer.from(copy.base64, "base64"));
    expect(bytes.length).toBeLessThan(PICTURE_MAX_BYTES / 8);
    expect(Buffer.from(bytes).includes(WHERE_TAKEN)).toBe(false);
    // The server keeps it as it is: nothing in it to take out.
    const checked = checkPicture(bytes);
    expect(checked.ok && checked.type).toBe("image/jpeg");
    expect(checked.ok && [...checked.bytes]).toEqual([...bytes]);
  }

  // A type the server refuses is left as chosen, for the server to say why.
  const gif = Uint8Array.from([...ascii("GIF89a"), 1, 0, 1, 0, 0, 0, 0, 0x3b]);
  await page.setInputFiles(FIELD, {
    name: "a.gif",
    mimeType: "image/gif",
    buffer: Buffer.from(gif),
  });
  await expect(page.locator(FIELD)).not.toHaveAttribute("data-shrunk");
  expect(
    await page.evaluate(`document.querySelector(${JSON.stringify(FIELD)}).files[0].type`),
  ).toBe("image/gif");
  await expect(page.getByRole("button", { name: "Upload" })).toBeEnabled();
  expect(errors).toEqual([]);
});
