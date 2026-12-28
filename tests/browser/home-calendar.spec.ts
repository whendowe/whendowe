// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { expect, type Page, test } from "./fixtures.js";

// A calendar beside the list (DESIGN §10 rc72, C1), in a real browser: home's List and Calendar
// icons switch in place and this device remembers the choice; a day of the calendar, tapped,
// lists its rows under it. Without JavaScript the icons and the days are links to the page.

const FROZEN = new Date("2026-10-24T10:00:00+02:00");

async function open(page: Page, name: string): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.clock.setFixedTime(FROZEN);
  await page.goto(new URL(`./.pages/${name}.html`, import.meta.url).href);
  await page.mouse.move(0, 0);
  return errors;
}

test("switches to the calendar in place, keeps it on this device, and lists a tapped day's rows", async ({
  page,
}) => {
  const errors = await open(page, "home");
  const list = page.locator("[data-view=list]");
  const calendar = page.locator("[data-view=calendar]");
  await expect(list).toBeVisible();
  await expect(calendar).toBeHidden();
  const views = page.getByRole("group", { name: "View" });
  for (const name of ["List", "Calendar"]) {
    const box = z
      .object({ width: z.number(), height: z.number() })
      .parse(await views.getByRole("link", { name }).boundingBox());
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
  }

  await views.getByRole("link", { name: "Calendar" }).click();
  await expect(calendar).toBeVisible();
  await expect(list).toBeHidden();
  await expect(views.getByRole("link", { name: "Calendar" })).toHaveAttribute(
    "aria-current",
    "true",
  );
  // Today has nothing on it, and says so.
  await expect(calendar.getByText("Nothing on this day.").filter({ visible: true })).toHaveCount(1);

  const night = calendar.getByRole("link", { name: "Thursday 29 October" });
  await night.click();
  await expect(night).toHaveAttribute("aria-current", "true");
  const rows = calendar.locator("[data-rows='2026-10-29']");
  await expect(rows).toBeVisible();
  await expect(rows.getByRole("link", { name: "Game night" })).toBeVisible();
  await expect(rows.getByRole("button", { name: "Going" })).toBeVisible();
  await expect(calendar.getByText("Nothing on this day.").filter({ visible: true })).toHaveCount(0);
  // Every day a target of at least 44 px.
  const day = z.object({ height: z.number() }).parse(await night.boundingBox());
  expect(day.height).toBeGreaterThanOrEqual(44);
  await expect(page).toHaveScreenshot("home-calendar.png", { fullPage: true });

  // Opened again on this device, home is the calendar.
  await open(page, "home");
  await expect(page.locator("[data-view=calendar]")).toBeVisible();
  await expect(page.locator("[data-view=list]")).toBeHidden();
  expect(errors).toEqual([]);
});

test.describe("without JavaScript (DESIGN rc15)", () => {
  test.use({ javaScriptEnabled: false });

  test("the calendar is the page's link, its days and months links too", async ({ page }) => {
    await open(page, "home-calendar");
    await expect(page.locator("[data-view=calendar]")).toBeVisible();
    await expect(page.locator("[data-view=list]")).toBeHidden();
    const views = page.getByRole("group", { name: "View" });
    await expect(views.getByRole("link", { name: "List" })).toHaveAttribute("href", "/");
    await expect(page.getByRole("link", { name: "Thursday 29 October" })).toHaveAttribute(
      "href",
      "/?view=calendar&m=2026-10-24&day=2026-10-29#cal-day",
    );
    await expect(page.getByRole("link", { name: "Later weeks" })).toHaveAttribute(
      "href",
      "/?view=calendar&m=2026-11-16",
    );
  });
});
