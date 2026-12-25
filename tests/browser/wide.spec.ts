// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { expect, type Page, test } from "./fixtures.js";

// Room on a wide screen (DESIGN §10 rc75), in a real browser: where the parts of a page are, at
// the sizes no reference screenshot has. The look at a PC's size is in the pages' own specs, whose
// desktop screenshots are 1280 px wide. Nothing here depends on a theme or on a project's own
// size, so it runs once.

const FROZEN = new Date("2026-10-24T10:00:00+02:00");
/** Held sideways; the narrowest that is wide; a PC; a very wide one. */
const WIDE = [960, 1180, 1440, 1920];
/** A tablet held upright; the widest that isn't wide; a 1280 px PC zoomed in to 200%; a phone. */
const NARROW = [820, 959, 640, 390];

test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name !== "desktop-light");
});

async function open(page: Page, name: string, width: number): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.setViewportSize({ width, height: 900 });
  await page.clock.setFixedTime(FROZEN);
  await page.goto(new URL(`./.pages/${name}.html`, import.meta.url).href);
  await page.mouse.move(0, 0);
  return errors;
}

const box = z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() });
const at = async (page: Page, selector: string) =>
  box.parse(await page.locator(selector).filter({ visible: true }).first().boundingBox());

/** Nothing reaches past the sides of the window. */
async function fits(page: Page): Promise<void> {
  expect(
    await page.evaluate(
      "document.documentElement.scrollWidth - document.documentElement.clientWidth",
    ),
  ).toBeLessThanOrEqual(0);
}

/**
 * The page's parts, in the order they are in the page (which the Tab key and a screen reader
 * follow), as they are seen: each is beside or under the one before, never above it.
 */
async function inOrder(page: Page, parts: string): Promise<void> {
  const seen = await page.locator(parts).all();
  let before: z.infer<typeof box> | null = null;
  for (const part of seen) {
    const here = box.parse(await part.boundingBox());
    if (before !== null) {
      const beside = here.x >= before.x + before.width && here.y >= before.y - 1;
      const under = here.y >= before.y + before.height - 1;
      expect(beside || under).toBe(true);
    }
    before = here;
  }
}

const VERY_LONG = "Výroční schůze zahrádkářů a přátel nejneobhospodařovávatelnějších zahrad";
/** Puts a long name everywhere `selector` has one. */
const lengthen = (page: Page, selector: string) =>
  page.evaluate(
    `document.querySelectorAll(${JSON.stringify(selector)}).forEach((e) => { e.textContent = ${JSON.stringify(VERY_LONG)}; })`,
  );

for (const name of ["ask", "ask-hours", "ask-like", "ask-edit"]) {
  test(`${name}: the options, the people and Ask are beside the calendar`, async ({ page }) => {
    for (const width of WIDE) {
      const errors = await open(page, name, width);
      const when = await at(page, ".ask-when");
      const rest = await at(page, ".ask-rest");
      expect(rest.x).toBeGreaterThan(when.x + when.width);
      expect(Math.abs(rest.y - when.y)).toBeLessThanOrEqual(1);
      await inOrder(page, ".ask-top, .ask-when, .ask-rest");
      await fits(page);
      await lengthen(page, "details.evline .dots");
      await fits(page);
      expect(errors).toEqual([]);
    }
    for (const width of NARROW) {
      await open(page, name, width);
      expect((await at(page, "#ask")).width).toBeLessThanOrEqual(544);
      expect((await at(page, ".ask-rest")).x).toBe((await at(page, ".ask-when")).x);
    }
  });
}

test("Hours is a week where there is room, its days tapped and its grips dragged as four are", async ({
  page,
}) => {
  await open(page, "ask-hours", 1180);
  const days = page.locator(".hrow.head span").filter({ visible: true });
  await expect(days).toHaveText([
    "Mon 2 Nov",
    "Tue 3 Nov",
    "Wed 4 Nov",
    "Thu 5 Nov",
    "Fri 6 Nov",
    "Sat 7 Nov",
    "Sun 8 Nov",
  ]);
  await expect(page.getByRole("button", { name: "Earlier week" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Earlier days" })).toBeHidden();
  // The pages are files: what a send would carry is recorded in place of sending it.
  await page.evaluate(`(() => {
    window.sent = [];
    HTMLFormElement.prototype.requestSubmit = function (by) { window.sent.push(by.value); };
    document.addEventListener("submit", function (e) { e.preventDefault(); window.sent.push(e.submitter.value); });
  })()`);
  await page.getByRole("button", { name: "Add 2026-11-02 12:00" }).click();
  const grip = page.locator('[data-at="2026-11-05T22:00"] .grip[data-ends="end"]');
  await grip.scrollIntoViewIfNeeded();
  const from = box.parse(await grip.boundingBox());
  const to = await at(page, '[data-at="2026-11-05T20:00"]');
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await page.mouse.up();
  expect(await page.evaluate("window.sent")).toEqual([
    "addh:2026-11-02T12:00",
    "move:0:0:end:2026-11-05T20:00",
  ]);

  await open(page, "ask-hours", 820);
  await expect(days).toHaveText(["Thu 5 Nov", "Fri 6 Nov", "Sat 7 Nov", "Sun 8 Nov"]);
  await expect(page.getByRole("button", { name: "Earlier days" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Earlier week" })).toBeHidden();
});

test("the days stay beside the options and people as these scroll by", async ({ page }) => {
  await open(page, "ask", 1280);
  await page.getByRole("button", { name: "Throw this question away" }).scrollIntoViewIfNeeded();
  await expect(page.locator(".ask-when .days")).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "Ask 2 people by email" })).toBeInViewport();
  // Not where the days wouldn't fit whole: they scroll away with the page, as below that width.
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.getByRole("button", { name: "Throw this question away" }).scrollIntoViewIfNeeded();
  await expect(page.locator(".ask-when h2")).not.toBeInViewport();
});

test.describe("without JavaScript (DESIGN rc15)", () => {
  test.use({ javaScriptEnabled: false });

  test("Ask's week needs no script", async ({ page }) => {
    await open(page, "ask-hours", 1180);
    await expect(page.getByRole("button", { name: "Add 2026-11-02 12:00" })).toBeVisible();
  });
});
