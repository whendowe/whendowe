// SPDX-License-Identifier: AGPL-3.0-or-later
import { answerBusy } from "./busy.js";
import { expect, type Page, test } from "./fixtures.js";

// Saving an event from a page (DESIGN §10 rc61) in a real browser: the form as the bookmarklet
// opens it, filled in; the saved event's sheet; and its row among what's on, in its own grey.

const FROZEN = new Date("2026-10-24T10:00:00+02:00");

async function open(page: Page, name: string): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.clock.setFixedTime(FROZEN);
  await page.goto(new URL(`./.pages/${name}.html`, import.meta.url).href);
  await page.mouse.move(0, 0);
  return errors;
}

test("the form, filled in with what was read, in the browser's zone", async ({ page }) => {
  const errors = await open(page, "save");
  await expect(page.getByLabel("Title")).toHaveValue("Autumn jam at the Old Mill");
  await expect(page.getByLabel("Day", { exact: true })).toHaveValue("2026-10-27");
  await expect(page.getByLabel("From")).toHaveValue("19:00");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("21:00");
  await expect(page.getByLabel("Time zone")).toHaveValue("Europe/Prague");
  await expect(page.getByRole("button", { name: "Save to What's on" })).toBeVisible();
  await expect(page).toHaveScreenshot("save.png", { fullPage: true });
  expect(errors).toEqual([]);
});

test("its sheet, with Going, Invite people and Remove", async ({ page }) => {
  const errors = await open(page, "saved-sheet");
  await expect(page.getByText("Saved · from oldmill.example.")).toBeVisible();
  for (const name of ["Going", "Invite people", "Remove"])
    await expect(page.getByRole("button", { name })).toBeVisible();
  await expect(page).toHaveScreenshot("saved-sheet.png", { fullPage: true });
  expect(errors).toEqual([]);
});

test("its row among what's on, in a colour no calendar has", async ({ page }) => {
  await answerBusy(page, { status: 200, busy: [], google: "shown" });
  const errors = await open(page, "whats-on-saved");
  const jam = page.locator("[data-view=list] li.on", { hasText: "Autumn jam" });
  await expect(jam).toContainText("Saved · from oldmill.example");
  const dot = (row: string) =>
    page.evaluate(
      `getComputedStyle(document.querySelector("${row} .when"), "::before").backgroundColor`,
    );
  const grey = await dot("li.fc-saved");
  expect(grey).not.toBe(await dot("li.fc-f3"));
  await expect(jam.getByRole("button", { name: "Going" })).toBeVisible();
  await expect(jam.getByRole("button", { name: "Invite" })).toBeVisible();
  // The one past the end of next month is under its month's line (rc76), with its date.
  await expect(page.getByRole("link", { name: "March 2027 · 1 event" })).toBeVisible();
  const spring = page.locator("li.on", { hasText: "Spring jam" });
  await expect(spring).toContainText("Tue 23 Mar · 19:00–21:00");
  await expect(page).toHaveScreenshot("whats-on-saved.png", { fullPage: true });
  await page.getByRole("link", { name: "Calendar", exact: true }).click();
  await expect(spring).toBeHidden();
  expect(errors).toEqual([]);
});

test("what you saved stays when Google says you're busy, dimmed and saying so (rc76)", async ({
  page,
}) => {
  const jamTime = { allDay: false, start: "2026-10-27T18:30", end: "2026-10-27T19:00" };
  await answerBusy(page, { status: 200, busy: [jamTime], google: "shown" });
  const errors = await open(page, "whats-on-saved");
  await expect(page.locator(".busynote")).toHaveText("Your Google busy times are counted too.");
  const jam = page.locator("[data-view=list] li.on", { hasText: "Autumn jam" });
  await expect(jam).toBeVisible();
  await expect(jam).toHaveClass(/clash/);
  await expect(jam).toContainText("Busy in Google");
  expect(errors).toEqual([]);
});
