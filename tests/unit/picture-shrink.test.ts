// SPDX-License-Identifier: AGPL-3.0-or-later
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { pictureShrinkAssets, SHRUNK_SIDE } from "../../src/web/picture-shrink.js";

// rc68 R3 (DESIGN §10 *An account's picture*): the script that makes a chosen photo smaller,
// extracted from the rendered assets and run without a document, so these check exactly what
// browsers get. The account page drives it in a real browser in tests/browser/picture-shrink.spec.ts.

const assets = pictureShrinkAssets().value;
const source = assets.slice(assets.indexOf("<script>") + 8, assets.lastIndexOf("</script>"));
const sandbox: { WhenDoWePictureShrink?: unknown } = {};
runInNewContext(source, sandbox);
const fn = z.custom<(...args: unknown[]) => unknown>((v) => typeof v === "function");
const api = z
  .object({ square: fn, redraws: fn, SIDE: z.number() })
  .parse(sandbox.WhenDoWePictureShrink);
const square = (w: number, h: number) =>
  z.object({ x: z.number(), y: z.number(), side: z.number() }).parse(api.square(w, h));

it("holds nothing a tagged template would cook (backslash, backtick, dollar-brace)", () => {
  expect(source).not.toMatch(/[\\`]|\$\{/);
});

it("draws at the side the module says", () => {
  expect(api.SIDE).toBe(SHRUNK_SIDE);
});

describe("the middle square", () => {
  it("of a landscape photo, a portrait one and a square one", () => {
    expect(square(4000, 3000)).toEqual({ x: 500, y: 0, side: 3000 });
    expect(square(3000, 4000)).toEqual({ x: 0, y: 500, side: 3000 });
    expect(square(256, 256)).toEqual({ x: 0, y: 0, side: 256 });
  });

  it("lies inside the image and is as large as fits, for every size", () => {
    for (let w = 1; w <= 60; w++) {
      for (let h = 1; h <= 60; h++) {
        const s = square(w, h);
        expect(s.side).toBe(Math.min(w, h));
        expect(s.x >= 0 && s.y >= 0 && s.x + s.side <= w && s.y + s.side <= h).toBe(true);
        // Centred: what is left out on each side differs by at most a pixel.
        expect(Math.abs(w - s.side - 2 * s.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(h - s.side - 2 * s.y)).toBeLessThanOrEqual(1);
      }
    }
  });
});

it("redraws only the types the server takes; anything else reaches the server as chosen", () => {
  for (const type of ["image/jpeg", "image/png", "image/webp"])
    expect(api.redraws(type)).toBe(true);
  for (const type of ["image/gif", "image/svg+xml", "image/heic", "", "text/plain"]) {
    expect(api.redraws(type)).toBe(false);
  }
});
