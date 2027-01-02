// SPDX-License-Identifier: AGPL-3.0-or-later
import { type ServerType, serve } from "@hono/node-server";
import { z } from "zod";
import { addAccount, browser } from "../property/one-browser.js";
import { closed } from "./closed.js";
import { expect, type Page, test } from "./fixtures.js";

// One field, two buttons (DESIGN §10 rc79, E1), against the app itself: a day tapped, a name with
// its time typed, what Add will save said before it is pressed, and there it is on that day.
// Without JavaScript, and wherever it isn't sure, Add opens the New event form filled in.

const NOW = "2026-10-24T08:00:00.000Z"; // a Saturday

/** The app with a signed-in account of its own, so that no test sees another's events. */
async function app(): Promise<{ readonly origin: string; readonly close: () => Promise<void> }> {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const fetch = async (req: Request) => {
    const url = new URL(req.url);
    const body = req.method === "GET" ? null : await req.arrayBuffer();
    return b.request(url.pathname + url.search, { method: req.method, headers: req.headers, body });
  };
  const server = await new Promise<ServerType>((started) => {
    const s = serve({ fetch, port: 0, hostname: "127.0.0.1" }, () => started(s));
  });
  const { port } = z.object({ port: z.number() }).parse(server.address());
  return {
    origin: `http://localhost:${port}`,
    close: () => closed(server),
  };
}

let a: Awaited<ReturnType<typeof app>>;
test.beforeEach(async () => {
  a = await app();
});
test.afterEach(() => a.close());

test.use({ contextOptions: { reducedMotion: "reduce" }, timezoneId: "Europe/Prague" });

const field = (page: Page) => page.getByLabel("What are you planning?");
const add = (page: Page) => page.getByRole("button", { name: "Add", exact: true });
const said = (page: Page) => page.locator("[data-said]");

test("a day tapped, a name and a time typed, and Add puts it there", async ({ page }) => {
  await page.clock.setFixedTime(new Date(NOW));
  await page.goto(`${a.origin}/?view=calendar`);
  await expect(said(page)).toHaveText("On Sat 24 Oct.");
  // Nothing is on this day yet, and it can be tapped.
  await page.locator("[data-pick='2026-10-29']").click();
  await expect(said(page)).toHaveText("On Thu 29 Oct.");
  await field(page).fill("dentist 14:30 1h");
  await expect(said(page)).toHaveText("Add saves: dentist · Thu 29 Oct, 14:30–15:30");
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("add-typed.png", { fullPage: true });

  // Another day tapped after it was typed is the day it goes on.
  await page.locator("[data-pick='2026-10-30']").click();
  await expect(said(page)).toHaveText("Add saves: dentist · Fri 30 Oct, 14:30–15:30");
  await add(page).click();
  await expect(page).toHaveURL(`${a.origin}/?view=calendar&m=2026-10-24&day=2026-10-30#cal-day`);
  const rows = page.locator("[data-rows='2026-10-30']");
  await expect(rows.getByRole("link", { name: "dentist" })).toBeVisible();
  await expect(rows).toContainText("14:30–15:30");
});

test("deleted in one press from its page, and Undo brings it back (E2)", async ({ page }) => {
  await page.clock.setFixedTime(new Date(NOW));
  await page.goto(`${a.origin}/?view=calendar&m=2026-10-24&day=2026-10-29`);
  await field(page).fill("dentist 14:30 1h");
  await add(page).click();
  await page.getByRole("link", { name: "dentist" }).last().click();
  await page.getByRole("button", { name: "Delete the event" }).click();
  await expect(page).toHaveURL(/\/\?deleted=[^&]+$/);
  await expect(page.getByText("Deleted dentist")).toBeVisible();
  await expect(page.getByRole("link", { name: "dentist" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("deleted.png", { fullPage: true });
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("heading", { name: "dentist" })).toBeVisible();
  await page.goto(`${a.origin}/`);
  await expect(page.getByRole("link", { name: "dentist" })).toBeVisible();
});

test("People, repeating and more opens the form with it, and saves nothing", async ({ page }) => {
  await page.goto(`${a.origin}/?view=calendar&m=2026-10-24&day=2026-10-29`);
  const more = page.getByRole("button", { name: "People, repeating and more" });
  await expect(more).toBeHidden();
  await field(page).fill("dentist 14:30 1h");
  await more.click();
  await expect(page.getByRole("heading", { name: "New event" })).toBeVisible();
  await expect(page.getByLabel("Title")).toHaveValue("dentist");
  await expect(page.locator("input[name=start]")).toHaveValue("2026-10-29T14:30");
  await page.goto(`${a.origin}/?view=calendar&m=2026-10-24&day=2026-10-29`);
  await expect(page.locator("[data-rows='2026-10-29']")).toContainText("Nothing on this day.");
});

test("where it isn't sure, or in the list, it says a form opens, and one does", async ({
  page,
}) => {
  await page.goto(`${a.origin}/?view=calendar&m=2026-10-24&day=2026-10-29`);
  await field(page).fill("dentist tomorrow 14:30");
  await expect(said(page)).toHaveText("Add opens a form, to check the day and time.");
  // The day is the calendar's: in the list there is none.
  await page.getByRole("group", { name: "View" }).getByRole("link", { name: "List" }).click();
  await field(page).fill("dentist 14:30");
  await expect(said(page)).toHaveText("Add opens a form, to choose the day.");
  await add(page).click();
  await expect(page.getByLabel("Title")).toHaveValue("dentist");
  await expect(page.getByText("No day was picked")).toBeVisible();
});

test("Ask when still starts a question with all that was typed", async ({ page }) => {
  await page.goto(`${a.origin}/`);
  await field(page).fill("Board games 19:00");
  await page.getByRole("button", { name: "Ask when" }).click();
  await expect(page.locator("input[name=title]")).toHaveValue("Board games 19:00");
});

test.describe("without JavaScript (DESIGN rc15)", () => {
  test.use({ javaScriptEnabled: false });

  test("Add opens the form filled in, on the day picked, and sending it saves", async ({
    page,
  }) => {
    await page.goto(`${a.origin}/?view=calendar`);
    await page.locator("[data-pick='2026-10-29']").click();
    await field(page).fill("dentist 14:30 1h");
    await add(page).click();
    await expect(page.locator("input[name=start]")).toHaveValue("2026-10-29T14:30");
    await expect(page.locator("input[name=end]")).toHaveValue("2026-10-29T15:30");
    await page.getByLabel("Time zone").fill("Europe/Prague");
    await page.getByRole("button", { name: "Create event" }).click();
    await expect(page.getByRole("heading", { name: "dentist" })).toBeVisible();
  });
});

test("an emoji typed first is said and saved as the event's, and one can be tapped on its form", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date(NOW));
  await page.goto(`${a.origin}/?view=calendar`);
  await page.locator("[data-pick='2026-10-29']").click();
  await field(page).fill("🧗 climbing 18:00");
  await expect(said(page)).toHaveText("Add saves: 🧗 climbing · Thu 29 Oct, 18:00–19:00");
  await add(page).click();
  await page.getByRole("link", { name: "climbing", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("🧗 climbing");
  await page.getByRole("link", { name: "Edit", exact: true }).click();
  const emoji = page.getByLabel("Emoji (optional, one)");
  await expect(emoji).toHaveValue("🧗");
  // Tapped, it is in the field; tapped again, it isn't.
  const party = page.getByRole("button", { name: "Party" });
  await party.click();
  await expect(emoji).toHaveValue("🎉");
  await expect(party).toHaveAttribute("aria-pressed", "true");
  await party.click();
  await expect(emoji).toHaveValue("");
  await party.click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("🎉 climbing");
});
