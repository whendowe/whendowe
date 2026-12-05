// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { expect, test } from "./fixtures.js";

// rc64 L2 (DESIGN §10 *One look*): headlines are set in Space Grotesk, served by the app
// itself, and it covers Czech. The fixture answers `/fonts/…` from the app's font route.

const PANGRAM = "Příliš žluťoučký kůň úpěl ďábelské ódy";

const loaded = z.object({ status: z.array(z.string()), covers: z.boolean(), family: z.string() });

test("a headline is in Space Grotesk, and it draws Czech", async ({ page }) => {
  await page.goto(new URL("./.pages/home.html", import.meta.url).href);
  // The page's own headline, its words replaced by the pangram and its capitals: drawn by
  // the page's own styles, so the screenshot is what a Czech title would look like.
  const result = loaded.parse(
    await page.evaluate(`(async () => {
      const h1 = document.querySelector("h1");
      h1.textContent = ${JSON.stringify(PANGRAM)};
      const caps = h1.cloneNode();
      caps.textContent = ${JSON.stringify(PANGRAM.toUpperCase())};
      const both = document.createElement("div");
      both.id = "czech";
      h1.replaceWith(both);
      both.append(h1, caps);
      await document.fonts.ready;
      return {
        status: [...document.fonts].map((f) => f.family + " " + f.status),
        covers: document.fonts.check('700 32px "Space Grotesk"', ${JSON.stringify(PANGRAM + PANGRAM.toUpperCase())}),
        family: getComputedStyle(h1).fontFamily,
      };
    })()`),
  );
  expect(result.status).toEqual(["Space Grotesk loaded"]);
  expect(result.covers).toBe(true);
  expect(result.family.startsWith('"Space Grotesk"')).toBe(true);
  await expect(page.locator("#czech h1")).toHaveCount(2);
  await expect(page.locator("#czech")).toHaveScreenshot("font-czech.png");
});
