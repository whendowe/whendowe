// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { answerBusy, asked } from "./busy.js";
import { expect, type Page, test } from "./fixtures.js";

// Year, the third view (DESIGN §10 rc76, Y3), in a real browser: twelve small months on Your
// events and on What's on, chosen by an icon beside the others and kept on this device; a tap
// anywhere on a month opens it in Calendar; two months abreast on a phone, four on a wide screen.

const FROZEN = new Date("2026-10-24T10:00:00+02:00");

async function open(page: Page, name: string): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.clock.setFixedTime(FROZEN);
  await page.goto(new URL(`./.pages/${name}.html`, import.meta.url).href);
  await page.mouse.move(0, 0);
  return errors;
}

const months = (page: Page) => page.locator(".year > li");
const icon = (page: Page, name: string) =>
  page.getByRole("group", { name: "View" }).getByRole("link", { name });
/** Chromium may put a space where the hidden comma is, as it does between blocks. */
const says = (name: string) => new RegExp(`^${name} ?, (nothing on|\\d+ days? with something on)$`);
const box = z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() });

/** How many months are beside each other in the first row. */
async function abreast(page: Page): Promise<number> {
  const tops: number[] = [];
  for (const m of await months(page).all()) tops.push(box.parse(await m.boundingBox()).y);
  return tops.filter((y) => y === tops[0]).length;
}

/** How far anything reaches past the window's sides, and past the year's and each month's own. */
const past = async (page: Page) =>
  z
    .array(z.number())
    .parse(
      await page.evaluate(
        `[document.documentElement, ...document.querySelectorAll(".year, .year li, .year a, .year strong, .year i")].map((e) => e.scrollWidth - e.clientWidth)`,
      ),
    );

for (const { name, of, path } of [
  { name: "home-year", of: "home", path: "/?view=calendar" },
  { name: "whats-on-year", of: "whats-on", path: "/?show=on&view=calendar" },
]) {
  test(`${name}: chosen in place, kept on this device, and a month opens in Calendar`, async ({
    page,
  }) => {
    const errors = await open(page, of);
    await expect(months(page).first()).toBeHidden();
    const target = box.parse(await icon(page, "Year").boundingBox());
    expect(target.width).toBeGreaterThanOrEqual(44);
    expect(target.height).toBeGreaterThanOrEqual(44);
    await icon(page, "Year").click();
    await expect(months(page)).toHaveCount(12);
    await expect(months(page).first()).toBeVisible();
    await expect(page.locator("[data-view=list]")).toBeHidden();
    await expect(page.locator("[data-view=calendar]")).toBeHidden();
    await expect(icon(page, "Year")).toHaveAttribute("aria-current", "true");

    await open(page, of);
    await expect(months(page).first()).toBeVisible();
    await icon(page, "List").click();
    await open(page, of);
    await expect(months(page).first()).toBeHidden();

    await open(page, name);
    const link = page.getByRole("link", { name: says("November 2026") });
    await expect(link).toHaveAttribute("href", `${path}&m=2026-11`);
    // A day is part of its month's link. The pages are files, so the tap is not followed.
    await page.evaluate(
      `document.addEventListener("click", (ev) => { ev.preventDefault(); globalThis.wdTapped = ev.target.closest("a").getAttribute("href"); })`,
    );
    await link.locator("i").nth(16).click();
    expect(await page.evaluate("globalThis.wdTapped")).toBe(`${path}&m=2026-11`);
    expect(errors).toEqual([]);
  });

  test(`${name}: every month in its place, and nothing to scroll to sideways`, async ({
    page,
  }, info) => {
    const errors = await open(page, name);
    expect(await abreast(page)).toBe(info.project.name.startsWith("phone") ? 2 : 4);
    expect(Math.max(...(await past(page)))).toBeLessThanOrEqual(0);
    // For a screen reader, a month is one link; its days aren't read out.
    await expect(page.locator(".year").getByRole("link")).toHaveCount(12);
    await expect(page.locator(".year .ds:not([aria-hidden=true])")).toHaveCount(0);
    await expect(page).toHaveScreenshot(`${name}.png`, { fullPage: true });
    expect(errors).toEqual([]);
  });

  test(`${name}: still two abreast on a phone with letters twice as large, or a narrower one`, async ({
    page,
  }, info) => {
    test.skip(info.project.name !== "phone-light");
    await open(page, name);
    await page.evaluate(
      `for (const e of [document.documentElement, document.body]) e.style.fontSize = "32px"`,
    );
    expect(await abreast(page)).toBe(2);
    // The year alone: the rest of the page isn't what is looked at here.
    expect(Math.max(...(await past(page)).slice(1))).toBeLessThanOrEqual(0);
    await page.setViewportSize({ width: 320, height: 700 });
    await open(page, name);
    expect(await abreast(page)).toBe(2);
    expect(Math.max(...(await past(page)))).toBeLessThanOrEqual(0);
  });
}

test("one month's page opens as itself, though the year is the view kept", async ({ page }) => {
  await open(page, "whats-on");
  await icon(page, "Year").click();
  const errors = await open(page, "whats-on-month");
  await expect(page.getByRole("heading", { name: "What's on in November 2026" })).toBeVisible();
  await expect(page.locator("[data-view=list]")).toBeVisible();
  await icon(page, "Calendar").click();
  await expect(page.locator("[data-view=calendar]")).toBeVisible();
  // Its icon leads to the page that has the year, which is then the view kept.
  await page.evaluate("document.addEventListener('click', (ev) => ev.preventDefault())");
  await expect(icon(page, "Year")).toHaveAttribute("href", "/?show=on&view=year");
  await icon(page, "Year").click();
  await expect(page.locator("[data-view=calendar]")).toBeVisible();
  await open(page, "whats-on");
  await expect(months(page).first()).toBeVisible();
  // And a month opened from the year is the calendar, by its link.
  await open(page, "home");
  await icon(page, "Year").click();
  await open(page, "home-month");
  await expect(page.locator("[data-view=calendar]")).toBeVisible();
  await expect(page.locator(".calnav strong")).toHaveText("November 2026");
  expect(errors).toEqual([]);
});

test("the year asks nothing of Google; the list, once shown, does", async ({ page }) => {
  await answerBusy(page, { status: 200, busy: [], google: "shown" });
  const errors = await open(page, "whats-on-year");
  expect(await asked(page)).toEqual([]);
  await expect(page.locator(".busynote")).toHaveCount(0);
  await icon(page, "List").click();
  await expect(page.locator(".busynote")).toHaveText("Your Google busy times are counted too.");
  await icon(page, "Year").click();
  await expect(page.locator(".busynote")).toBeHidden();
  await icon(page, "Calendar").click();
  await expect(page.locator(".busynote")).toBeVisible();
  expect(await asked(page)).toHaveLength(1);

  // Kept on this device, it asks nothing on the page's own address either.
  await icon(page, "Year").click();
  await open(page, "whats-on");
  await expect(months(page).first()).toBeVisible();
  expect(await asked(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test("a settings link opens the year when it is the view shown", async ({ page }) => {
  await open(page, "whats-on");
  await page.evaluate("document.addEventListener('click', (ev) => ev.preventDefault())");
  const people = page.getByRole("link", { name: "With people I know" });
  await icon(page, "Year").click();
  await people.click();
  await expect(people).toHaveAttribute("href", "/?show=on&known=1&view=year");
  await icon(page, "List").click();
  await people.click();
  await expect(people).toHaveAttribute("href", "/?show=on&known=1");
});

test.describe("without JavaScript (DESIGN rc15)", () => {
  test.use({ javaScriptEnabled: false });

  test("the year is the page's link, and its months are links", async ({ page }) => {
    await open(page, "home");
    await expect(icon(page, "Year")).toHaveAttribute("href", "/?view=year");
    await open(page, "home-year");
    await expect(months(page).first()).toBeVisible();
    await expect(page.locator("[data-view=list]")).toBeHidden();
    await expect(icon(page, "List")).toHaveAttribute("href", "/");
    await expect(page.getByRole("link", { name: says("March 2027") })).toHaveAttribute(
      "href",
      "/?view=calendar&m=2027-03",
    );
    await open(page, "whats-on-year");
    await expect(months(page)).toHaveCount(12);
    await expect(page.getByRole("link", { name: says("March 2027") })).toHaveAttribute(
      "href",
      "/?show=on&view=calendar&m=2027-03",
    );
  });
});
