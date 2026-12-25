// SPDX-License-Identifier: AGPL-3.0-or-later
import { answerBusy } from "./busy.js";
import { expect, type Page, test } from "./fixtures.js";

// What's on as a calendar beside its list (DESIGN §10 rc72, C2), in a real browser: the icons
// switch in place and this device remembers it for this page alone; Google's busy times (rc41)
// hide or mark an event in both views and on each of its days, and count it once.

const FROZEN = new Date("2026-10-24T10:00:00+02:00");

async function open(page: Page, name: string): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.clock.setFixedTime(FROZEN);
  await page.goto(new URL(`./.pages/${name}.html`, import.meta.url).href);
  await page.mouse.move(0, 0);
  return errors;
}

const list = (page: Page) => page.locator("[data-view=list]");
const calendar = (page: Page) => page.locator("[data-view=calendar]");
const icon = (page: Page, name: string) =>
  page.getByRole("group", { name: "View" }).getByRole("link", { name });

test("switches in place, keeps the choice for this page alone, and lists a tapped day's rows", async ({
  page,
}) => {
  const errors = await open(page, "whats-on");
  await expect(list(page)).toBeVisible();
  await expect(calendar(page)).toBeHidden();
  await icon(page, "Calendar").click();
  await expect(calendar(page)).toBeVisible();
  await expect(list(page)).toBeHidden();
  await calendar(page).getByRole("link", { name: "Thursday 29 October" }).click();
  const rows = calendar(page).locator("[data-rows='2026-10-29']");
  await expect(rows.getByRole("link", { name: "Game night" })).toBeVisible();
  await expect(rows.getByRole("button", { name: "Going" })).toBeVisible();
  await expect(page).toHaveScreenshot("whats-on-calendar.png", { fullPage: true });

  // Kept for What's on, not for home, which is a list still.
  await open(page, "home");
  await expect(list(page)).toBeVisible();
  await open(page, "whats-on");
  await expect(calendar(page)).toBeVisible();
  expect(errors).toEqual([]);
});

test("a settings link opens the view shown now", async ({ page }) => {
  const errors = await open(page, "whats-on-calendar");
  // The fixture is a file: the links are looked at as pressed, and not followed.
  await page.evaluate("document.addEventListener('click', (ev) => ev.preventDefault())");
  const people = page.getByRole("link", { name: "With people I know" });
  await people.click();
  await expect(people).toHaveAttribute("href", "/?show=on&known=1&view=calendar");
  await icon(page, "List").click();
  await people.click();
  await expect(people).toHaveAttribute("href", "/?show=on&known=1");
  expect(errors).toEqual([]);
});

// The beginners' class, Tuesday 3 November 19:00–20:30 in Prague, from 18:00 UTC; the
// festival's talk and lunch on the 12th; and its night walk, on the 13th and the 14th.
const CLASS = { allDay: false, start: "2026-11-03T18:00", end: "2026-11-03T19:00" };
const TALK = { allDay: false, start: "2026-11-12T09:00", end: "2026-11-12T09:30" };
const LUNCH = { allDay: false, start: "2026-11-12T11:00", end: "2026-11-12T11:30" };
const WALK = { allDay: false, start: "2026-11-13T23:00", end: "2026-11-14T00:00" };

test("Google's busy times take a day's only event out of the calendar, and out of the list", async ({
  page,
}) => {
  await answerBusy(page, { status: 200, busy: [CLASS], google: "shown" });
  const errors = await open(page, "whats-on-calendar");
  await expect(page.locator(".busynote")).toHaveText("Your Google busy times are counted too.");
  await expect(calendar(page).getByRole("link", { name: "Tuesday 3 November" })).toHaveCount(0);
  await expect(calendar(page).locator("[data-pick='2026-11-03']")).toHaveCount(0);
  await expect(calendar(page).getByRole("link", { name: "Thursday 29 October" })).toBeVisible();
  // One left out by the server, one by Google, though it is in both views.
  const toggle = page.locator("[data-clash-toggle]");
  await expect(toggle).toContainText("(2 events overlap something of yours)");
  await icon(page, "List").click();
  await expect(page.getByRole("heading", { name: "Tuesday 3 November" })).toBeHidden();
  await expect(list(page).getByRole("link", { name: "Beginners' class" })).toBeHidden();
  await expect(list(page).getByRole("link", { name: "Game night" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("a day's dots and +N are of the rows left; an event on two days counts once", async ({
  page,
}) => {
  await open(page, "whats-on-calendar-festival");
  const day = calendar(page).getByRole("link", { name: "Thursday 12 November" });
  await expect(day.locator(".dot")).toHaveCount(3);
  await expect(day.locator(".more")).toHaveText("+2");

  await answerBusy(page, { status: 200, busy: [TALK, LUNCH, WALK], google: "shown" });
  const errors = await open(page, "whats-on-calendar-festival");
  await expect(page.locator(".busynote")).toHaveText("Your Google busy times are counted too.");
  await expect(day.locator(".dot")).toHaveCount(3);
  await expect(day.locator(".more")).toHaveCount(0);
  // rc75: the days it draws again have each row's own name there, with its time.
  const names = await day.locator(".nm").allTextContents();
  expect(names).toHaveLength(3);
  for (const name of names) expect(name).toMatch(/^\d\d:\d\d \S/);
  expect(names).toContain("15:00 Workshop");
  await day.click();
  const rows = calendar(page).locator("[data-rows='2026-11-12']");
  await expect(rows.getByRole("link", { name: "Workshop" })).toBeVisible();
  await expect(rows.getByRole("link", { name: "Talk" })).toBeHidden();
  for (const d of ["Friday 13 November", "Saturday 14 November"])
    await expect(calendar(page).getByRole("link", { name: d })).toHaveCount(0);
  // The social, by the server; the talk, the lunch and the walk, by Google.
  await expect(page.locator("[data-clash-toggle]")).toContainText(
    "(4 events overlap something of yours)",
  );
  expect(errors).toEqual([]);
});

test("a day picked before Google answers, and emptied by it, is let go", async ({ page }) => {
  await answerBusy(page, { status: 200, busy: [CLASS], google: "shown" });
  // The answer waits until the day is picked.
  await page.addInitScript({
    content: `(() => {
      const answer = window.fetch;
      window.fetch = (input) => new Promise((go) => { globalThis.wdGo = () => go(answer(input)); });
    })();`,
  });
  const errors = await open(page, "whats-on-calendar");
  await calendar(page).getByRole("link", { name: "Tuesday 3 November" }).click();
  await expect(
    calendar(page)
      .locator("[data-rows='2026-11-03']")
      .getByRole("link", { name: "Beginners' class" }),
  ).toBeVisible();
  await page.evaluate("globalThis.wdGo()");
  await expect(calendar(page).getByRole("link", { name: "Tuesday 3 November" })).toHaveCount(0);
  await expect(calendar(page).locator("[data-rows='2026-11-03']")).toBeHidden();
  await expect(calendar(page).getByText("Tap a day to see what's on it.")).toBeVisible();
  expect(errors).toEqual([]);
});

test("with what clashes shown, Google's is dimmed in both views, its dot too", async ({ page }) => {
  await answerBusy(page, { status: 200, busy: [CLASS], google: "shown" });
  const errors = await open(page, "whats-on-clashes");
  await expect(list(page).locator("li.on.clash")).toHaveCount(2);
  await icon(page, "Calendar").click();
  const day = calendar(page).getByRole("link", { name: "Tuesday 3 November" });
  await expect(day.locator(".dot.dim")).toHaveCount(1);
  // The server's own clash is dimmed the same way.
  const friday = calendar(page).getByRole("link", { name: "Friday 30 October" });
  await expect(friday.locator(".dot.dim")).toHaveCount(1);
  await day.click();
  const row = calendar(page).locator("[data-rows='2026-11-03'] li.on");
  await expect(row).toHaveClass(/clash/);
  await expect(row).toContainText("Busy in Google");
  expect(errors).toEqual([]);
});

test("home's calendar keeps its marks, and its rows say what Google says is busy", async ({
  page,
}) => {
  await answerBusy(page, { status: 200, busy: [CLASS], google: "shown" });
  const errors = await open(page, "home-calendar");
  await expect(page.locator(".busynote")).toHaveCount(1);
  const day = calendar(page).getByRole("link", { name: "Tuesday 3 November" });
  await expect(day.locator(".dot").first()).toBeVisible();
  await day.click();
  const row = calendar(page).locator("[data-rows='2026-11-03'] li.on");
  await expect(row).toBeVisible();
  await expect(row).toContainText("Busy in Google");
  expect(errors).toEqual([]);
});

test.describe("without JavaScript (DESIGN rc15)", () => {
  test.use({ javaScriptEnabled: false });

  test("the calendar, its days, its weeks and the settings are links", async ({ page }) => {
    await open(page, "whats-on-calendar");
    await expect(calendar(page)).toBeVisible();
    await expect(list(page)).toBeHidden();
    await expect(icon(page, "List")).toHaveAttribute("href", "/?show=on");
    await expect(page.getByRole("link", { name: "Thursday 29 October" })).toHaveAttribute(
      "href",
      "/?show=on&view=calendar&m=2026-10-24&day=2026-10-29#cal-day",
    );
    await expect(page.getByRole("link", { name: "Later weeks" })).toHaveAttribute(
      "href",
      "/?show=on&view=calendar&m=2026-11-16",
    );
    await expect(page.getByRole("link", { name: "Earlier weeks" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Show what clashes" })).toHaveAttribute(
      "href",
      "/?show=on&clashes=1&view=calendar",
    );
  });
});
