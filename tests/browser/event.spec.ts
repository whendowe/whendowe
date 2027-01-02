// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { expect, type Page, test } from "./fixtures.js";

// An event's page and its settings (DESIGN §10 *After the first answer*, rc73), in a real
// browser: the page asks whether you're coming and shows who is before anything else, and
// Settings holds yours, then the event's. Both are plain forms, so this runs without JavaScript.

const FROZEN = new Date("2026-10-24T10:00:00+02:00");

async function open(page: Page, name: string, section = ""): Promise<void> {
  await page.clock.setFixedTime(FROZEN);
  await page.goto(`${new URL(`./.pages/${name}.html`, import.meta.url).href}${section}`);
  await page.mouse.move(0, 0);
}

const headings = (page: Page, level: number) =>
  page.getByRole("heading", { level }).allTextContents();

test.use({ javaScriptEnabled: false });

test("the organizer's page: am I coming, who is, then the rest", async ({ page }) => {
  await open(page, "event");
  expect(await headings(page, 2)).toEqual(["Are you coming?", "Taking part", "Notes", "History"]);
  await expect(page.getByRole("link", { name: "Edit" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel the event" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Settings" })).toHaveAttribute(
    "href",
    /^\/events\/[^/]+\/settings$/,
  );
  // The first thing asked is on the first screen of a phone.
  const answer = z
    .object({ y: z.number(), height: z.number() })
    .parse(await page.getByRole("radio", { name: "Going", exact: true }).boundingBox());
  expect(answer.y + answer.height).toBeLessThan(844);
  await expect(page).toHaveScreenshot("event.png", { fullPage: true });
});

test("a guest who is coming: the same page, bringing someone, and nothing to edit", async ({
  page,
}) => {
  await open(page, "event-guest");
  expect(await headings(page, 2)).toEqual([
    "Are you coming?",
    "Taking part",
    "Bring someone",
    "Who reads your answer",
    "Notes",
    "History",
  ]);
  await expect(page.getByRole("radio", { name: "Going", exact: true })).toBeChecked();
  await expect(page.getByRole("link", { name: "Edit" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Settings" })).toBeVisible();
  await expect(page).toHaveScreenshot("event-guest.png", { fullPage: true });
});

test("its settings: yours, then the event's; a section's address scrolls to it", async ({
  page,
}) => {
  await open(page, "event-settings");
  expect(await headings(page, 2)).toEqual(["Yours", "The event's"]);
  expect(await headings(page, 3)).toEqual([
    "Who sees who's coming",
    "Bringing someone",
    "Instead of Busy",
  ]);
  await expect(page.getByRole("link", { name: "← Supper club" })).toBeVisible();
  await expect(page).toHaveScreenshot("event-settings.png", { fullPage: true });
  // Where a saved form comes back to.
  await open(page, "event-settings", "#line");
  await expect(page.getByRole("heading", { name: "Instead of Busy" })).toBeInViewport();
});

test("a guest's settings are their own, and how long it is kept", async ({ page }) => {
  await open(page, "event-settings-guest");
  await expect(page.getByRole("group", { name: "In my calendar as" })).toBeVisible();
  await expect(page.getByText("Its organizers set them.")).toBeVisible();
  expect(await headings(page, 3)).toEqual([]);
  await expect(page.getByRole("link", { name: "Delete it for everyone" })).toHaveCount(0);
});

test("one button adds whoever is typed and ticked, with the terms beside it", async ({ page }) => {
  await open(page, "event");
  const add = page.locator("#add");
  await expect(add.getByRole("button")).toHaveText(["Add and email them a link"]);
  await expect(add.getByRole("checkbox", { name: /^Mila/ })).not.toBeChecked();
  // A whole group is one tick, above the people.
  await expect(add.getByRole("checkbox").first()).toHaveAccessibleName(
    "Everyone in Tuesday climbers (1)",
  );
  // The whole name is the target, 44 px tall (rc46).
  const tick = z
    .object({ height: z.number() })
    .parse(await add.locator(".known label").last().boundingBox());
  expect(tick.height).toBeGreaterThanOrEqual(44);
});

test("an address it can't read comes back marked, with what was typed and ticked", async ({
  page,
}) => {
  await open(page, "event-add-refused", "#add");
  const add = page.locator("#add");
  await expect(add.getByText("Not an email address: dan@. Nobody was added.")).toBeInViewport();
  const field = add.getByRole("textbox", { name: "By email" });
  await expect(field).toHaveValue("cid@example.org, dan@");
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(add.getByRole("checkbox", { name: /^Mila/ })).toBeChecked();
  await expect(add.getByRole("combobox", { name: "Sees" })).toHaveValue("DETAILS");
  await expect(add).toHaveScreenshot("event-add-refused.png");
});

test("what repeats lists its next dates, each to skip, and a skipped one to put back (rc79)", async ({
  page,
}) => {
  await open(page, "event-dates");
  const dates = page.locator('form[action$="/dates"]');
  await expect(dates.getByRole("button", { name: /^Skip/ })).toHaveCount(5);
  const back = dates.getByRole("button", { name: "Put back Tue 10 Nov" });
  await expect(back).toHaveAttribute("value", "2026-11-10");
  await expect(dates.getByText("· skipped")).toHaveCount(1);
  // Without JavaScript too, the later ones unfold.
  await dates.getByText("Later dates").click();
  await expect(dates.getByRole("button", { name: /^Skip/ })).toHaveCount(25);
  await dates.getByText("Later dates").click();
  await page.mouse.move(0, 0);
  await expect(dates).toHaveScreenshot("event-dates.png");
});

test("a guest sees which date is skipped, and has nothing to press for it", async ({ page }) => {
  await open(page, "event-dates-guest");
  await expect(page.locator("#d2026-11-10")).toHaveText(/Tue 10 Nov, 18:30–20:00 · skipped/);
  await expect(page.getByRole("button", { name: /^(Skip|Put back)/ })).toHaveCount(0);
});
