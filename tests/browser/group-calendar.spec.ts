// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { expect, type Page, test } from "./fixtures.js";

// A calendar beside the list on a group's page (DESIGN §10 rc72, C3), in a real browser: the
// icons switch in place and this device remembers the choice, for group pages alone; a day
// tapped lists its rows under it. Without JavaScript the icons and the days are links.

const FROZEN = new Date("2026-10-24T10:00:00+02:00");

async function open(page: Page, name: string): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.clock.setFixedTime(FROZEN);
  await page.goto(new URL(`./.pages/${name}.html`, import.meta.url).href);
  await page.mouse.move(0, 0);
  return errors;
}

test("switches to the group's calendar in place, keeps it, and lists a tapped day's rows", async ({
  page,
}, info) => {
  const errors = await open(page, "group");
  const list = page.locator("[data-view=list]");
  const calendar = page.locator("[data-view=calendar]");
  await expect(list.getByRole("link", { name: "Session 14" })).toBeVisible();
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
  const evening = calendar.getByRole("link", { name: "Friday 30 October" });
  await evening.click();
  await expect(evening).toHaveAttribute("aria-current", "true");
  const rows = calendar.locator("[data-rows='2026-10-30']");
  await expect(rows.getByRole("link", { name: "Session 14" })).toBeVisible();
  await expect(rows).toContainText("Fri 30 Oct, 19:00–22:00");
  // rc75: on a PC the calendar is wider than its section, so it is pictured by itself.
  await expect(
    page.locator(info.project.name.startsWith("phone") ? "[data-views=groupView]" : ".calbox"),
  ).toHaveScreenshot("group-calendar.png");

  // Opened again on this device, the group's page is the calendar; home is still its list.
  await open(page, "group");
  await expect(calendar).toBeVisible();
  await expect(list).toBeHidden();
  await open(page, "home");
  await expect(list).toBeVisible();
  await expect(calendar).toBeHidden();
  expect(errors).toEqual([]);
});

test.describe("without JavaScript (DESIGN rc15)", () => {
  test.use({ javaScriptEnabled: false });

  test("the calendar is the page's link, its days and months links to the group's page", async ({
    page,
  }) => {
    await open(page, "group-calendar");
    await expect(page.locator("[data-view=calendar]")).toBeVisible();
    await expect(page.locator("[data-view=list]")).toBeHidden();
    const views = page.getByRole("group", { name: "View" });
    await expect(views.getByRole("link", { name: "List" })).toHaveAttribute(
      "href",
      /^\/groups\/[0-9a-f-]{36}$/,
    );
    await expect(page.getByRole("link", { name: "Friday 30 October" })).toHaveAttribute(
      "href",
      /^\/groups\/[0-9a-f-]{36}\?view=calendar&m=2026-10-24&day=2026-10-30#cal-day$/,
    );
    await expect(page.getByRole("link", { name: "Later weeks" })).toHaveAttribute(
      "href",
      /^\/groups\/[0-9a-f-]{36}\?view=calendar&m=2026-11-16$/,
    );
  });
});
