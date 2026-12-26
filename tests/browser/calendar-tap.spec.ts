// SPDX-License-Identifier: AGPL-3.0-or-later
import { type ServerType, serve } from "@hono/node-server";
import { z } from "zod";
import { createEvent } from "../../src/events/event.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { addAccount, type Browser, browser } from "../property/one-browser.js";
import { expect, type Page, test } from "./fixtures.js";

// A day of a calendar, tapped (DESIGN §10 rc72), against the app itself: what is on it comes into
// view, however far down the calendar starts, moving the page no more than that takes; and the
// address says the day, so a reload, Back and the event's own link back come to it.

const NOW = "2026-10-24T08:00:00.000Z"; // a Saturday; its week began Monday 19 October

let b: Browser;
let server: ServerType;
let origin: string;

test.beforeAll(async () => {
  b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const ann = (await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW })).id;
  const on = (day: string, hour: number, title: string) =>
    createEvent(b.storage, {
      creatorId: ann,
      group: null,
      fields: {
        title,
        description: null,
        location: null,
        allDay: false,
        startLocal: `${day}T${String(hour).padStart(2, "0")}:00`,
        endLocal: `${day}T${String(hour).padStart(2, "0")}:45`,
        tzid: "Europe/Prague",
      },
      now: NOW,
    });
  await on("2026-10-27", 9, "Dentist");
  for (let hour = 6; hour < 23; hour++) await on("2026-10-28", hour, `Talk ${String(hour)}`);
  await on("2026-11-20", 19, "Concert");
  const app = async (req: Request) => {
    const url = new URL(req.url);
    const body = req.method === "GET" ? null : await req.arrayBuffer();
    return b.request(url.pathname + url.search, { method: req.method, headers: req.headers, body });
  };
  server = await new Promise<ServerType>((started) => {
    const s = serve({ fetch: app, port: 0, hostname: "127.0.0.1" }, () => started(s));
  });
  const { port } = z.object({ port: z.number() }).parse(server.address());
  origin = `http://localhost:${port}`;
});

test.afterAll(async () => {
  await new Promise<void>((closed) => server.close(() => closed()));
});

// Whoever asks for less motion is moved at once: what is measured is where the page ends.
test.use({ contextOptions: { reducedMotion: "reduce" } });

const day = (page: Page, date: string) => page.locator(`[data-pick='${date}']`);
const rows = (page: Page, date: string) => page.locator(`[data-rows='${date}']`);
const scrolled = async (page: Page) => z.number().parse(await page.evaluate("window.scrollY"));

/** Home's calendar, starting `lower` px further down, as under a long list of what needs you. */
async function calendar(page: Page, lower: number) {
  await page.goto(`${origin}/?view=calendar`);
  await page.evaluate(
    `document.querySelector("[data-views]").style.paddingTop = "${String(lower)}px"`,
  );
}

test("the day's list comes into view, the day tapped staying on the screen", async ({ page }) => {
  await calendar(page, 300);
  // The last week shown, so the calendar's end and the list under it are what is off the screen.
  await day(page, "2026-11-20").click();
  await expect(rows(page, "2026-11-20").getByRole("link", { name: "Concert" })).toBeInViewport({
    ratio: 1,
  });
  await expect(day(page, "2026-11-20")).toBeInViewport({ ratio: 1 });

  // More than a screen holds: it starts in view, and the day tapped is still there.
  await day(page, "2026-10-28").click();
  await expect(rows(page, "2026-10-28").getByRole("link", { name: "Talk 6" })).toBeInViewport({
    ratio: 1,
  });
  await expect(day(page, "2026-10-28")).toBeInViewport({ ratio: 1 });
});

test("the page stays where it is when the list shows already", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 1400 });
  await calendar(page, 0);
  await day(page, "2026-10-27").click();
  await expect(rows(page, "2026-10-27").getByRole("link", { name: "Dentist" })).toBeInViewport();
  expect(await scrolled(page)).toBe(0);
});

test("the address says the day, for a reload, Back and the way back from its event", async ({
  page,
}) => {
  await page.goto(`${origin}/`);
  await page.getByRole("group", { name: "View" }).getByRole("link", { name: "Calendar" }).click();
  await expect(page).toHaveURL(`${origin}/?view=calendar`);
  await day(page, "2026-11-20").click();
  const there = `${origin}/?view=calendar&m=2026-10-24&day=2026-11-20#cal-day`;
  await expect(page).toHaveURL(there);
  const concert = rows(page, "2026-11-20").getByRole("link", { name: "Concert" });
  await page.reload();
  await expect(concert).toBeVisible();

  await concert.click();
  await expect(page.getByRole("heading", { name: "Concert" })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(there);
  await expect(concert).toBeVisible();

  await concert.click();
  await page.getByRole("link", { name: "← Your events" }).click();
  await expect(page).toHaveURL(there);
  await expect(concert).toBeVisible();

  // The list, chosen after that, is what a reload comes to; the day is there in the calendar.
  const views = page.getByRole("group", { name: "View" });
  await day(page, "2026-10-27").click();
  await views.getByRole("link", { name: "List" }).click();
  await expect(page).toHaveURL(`${origin}/`);
  await views.getByRole("link", { name: "Calendar" }).click();
  await expect(page).toHaveURL(`${origin}/?view=calendar&m=2026-10-24&day=2026-10-27#cal-day`);
});
