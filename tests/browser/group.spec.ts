// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, type Page, test } from "./fixtures.js";

// A group's page and its settings (DESIGN §10 *After the first answer*, rc73), in a real
// browser: the page has its events, its people and inviting, and Settings holds yours, then the
// group's. Both are plain forms, so this runs without JavaScript.

const FROZEN = new Date("2026-10-24T10:00:00+02:00");

async function open(page: Page, name: string, section = ""): Promise<void> {
  await page.clock.setFixedTime(FROZEN);
  await page.goto(`${new URL(`./.pages/${name}.html`, import.meta.url).href}${section}`);
  await page.mouse.move(0, 0);
}

const headings = (page: Page, level: number) =>
  page.getByRole("heading", { level }).allTextContents();

test.use({ javaScriptEnabled: false });

test("the organizer's page: its events, its people, inviting, then Settings", async ({ page }) => {
  await open(page, "group-page");
  expect(await headings(page, 2)).toEqual([
    "Events with these people",
    "Next · Monday 26 October",
    "Also coming up",
    "People",
    "Invite people",
  ]);
  await expect(page.getByRole("link", { name: "Settings" })).toHaveAttribute(
    "href",
    /^\/groups\/[^/]+\/settings$/,
  );
  await expect(page.getByRole("link", { name: "Leave this group" })).toBeVisible();
  await expect(page).toHaveScreenshot("group-page.png", { fullPage: true });
});

test("removing a member: what happens, and what they are on, with nothing ticked", async ({
  page,
}) => {
  await open(page, "group-remove");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Remove sam from “Monday climbers”?",
  );
  await expect(page.getByRole("checkbox")).toHaveCount(4);
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Remove sam" })).toBeVisible();
  await expect(page).toHaveScreenshot("group-remove.png", { fullPage: true });
});

test("a member's page: the same, with nobody to invite", async ({ page }) => {
  await open(page, "group-page-member");
  expect(await headings(page, 2)).toEqual([
    "Events with these people",
    "Next · Monday 26 October",
    "Also coming up",
    "People",
  ]);
  await expect(page.getByRole("link", { name: "Settings" })).toBeVisible();
});

test("what is next is said first, a series by its next date; the past is folded", async ({
  page,
}) => {
  await open(page, "group-page-member");
  const next = page.locator(".next");
  await expect(next).toContainText("Monday climbing");
  await expect(next).toContainText("The hall by the river");
  await expect(next).toContainText("Are you coming?");
  await expect(next.getByRole("link", { name: "Answer" })).toBeVisible();
  await expect(page.getByRole("link", { name: "New Year climb" })).toBeVisible();
  const past = page.getByRole("link", { name: "First climb" });
  await expect(past).toBeHidden();
  await page.getByText("Past (2)").click();
  await expect(past).toBeVisible();
});

test("its settings: yours, then the group's; a section's address scrolls to it", async ({
  page,
}) => {
  await open(page, "group-settings");
  expect(await headings(page, 2)).toEqual(["Yours", "The group's"]);
  expect(await headings(page, 3)).toEqual([
    "Your picture in this group",
    "This group's calendar feed",
    "This group's events in your calendar",
    "Shared with people outside the group",
  ]);
  await expect(page.getByRole("link", { name: "← Monday climbers" })).toBeVisible();
  await expect(page).toHaveScreenshot("group-settings.png", { fullPage: true });
  // Where a saved form comes back to.
  await open(page, "group-settings", "#shared");
  await expect(
    page.getByRole("heading", { name: "Shared with people outside the group" }),
  ).toBeInViewport();
});

test("a member's settings are their own; the group's are theirs to read", async ({ page }) => {
  await open(page, "group-settings-member");
  await expect(page.getByRole("button", { name: "Upload" })).toBeVisible();
  await expect(page.getByText("Its organizers set them.")).toBeVisible();
  await expect(page.getByText("Nobody outside the group can see its calendar.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Make a link" })).toHaveCount(0);
  await expect(page.getByLabel("Verify answers on new events from this group")).toHaveCount(0);
});
