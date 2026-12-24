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
