// SPDX-License-Identifier: AGPL-3.0-or-later
import { type ServerType, serve } from "@hono/node-server";
import { z } from "zod";
import { stmt } from "../../src/db/port.js";
import { createEvent } from "../../src/events/event.js";
import { follow, followsFor, setFollowEmoji } from "../../src/following/follow.js";
import { createGroup, findGroupForMember, setGroupEmoji } from "../../src/people/group.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import type { Browser } from "../property/one-browser.js";
import { busyWeek, NOW } from "./busy-week.js";
import { closed } from "./closed.js";
import { expect, type Page, test } from "./fixtures.js";

// The mark (DESIGN §10 *A picture and an emoji*, rc84 E2) against the app itself: which evening is
// climbing, seen without reading it, in the month, the hours and the lists.

let server: ServerType | null = null;
let origin = "";
let groupId = "";
let week: Browser;

/** Ann's busy week, with a group, a followed calendar and some of her own given emoji. */
async function markedWeek(): Promise<Browser> {
  const b = await busyWeek();
  const { storage } = b;
  const { id } = await findOrCreatePerson(storage, "ann@example.org", { now: NOW });
  const me = { kind: "person", personId: id } as const;
  for (const f of await followsFor(storage, id))
    await setFollowEmoji(storage, me, f.followId, "🕺");
  const made = await createGroup(storage, { name: "Monday climbers", creatorId: id, now: NOW });
  const group = await findGroupForMember(storage, made.id, id);
  if (group === null) throw new Error("expected membership");
  groupId = made.id;
  await setGroupEmoji(storage, group, "🧗");
  const add = (
    title: string,
    day: string,
    emoji: string | null,
    more: { rrule?: string; hour?: number; climbers?: boolean } = {},
  ) =>
    createEvent(storage, {
      creatorId: id,
      group: more.climbers === true ? group : null,
      fields: {
        title,
        emoji,
        description: null,
        location: null,
        allDay: false,
        startLocal: `${day}T${String(more.hour ?? 18).padStart(2, "0")}:00`,
        endLocal: `${day}T${(more.hour ?? 18) + 2}:00`,
        tzid: "Europe/Prague",
        rrule: more.rrule ?? null,
      },
      now: NOW,
    });
  await add("Climbing", "2026-11-02", null, { rrule: "FREQ=WEEKLY", climbers: true });
  await add("Trip to the rocks", "2026-11-14", "⛰️", { hour: 10, climbers: true });
  await add("Dentist", "2026-11-04", "🦷", { hour: 15 });
  await add("Session 18", "2026-11-09", "🎲");
  await add("Supper club", "2026-11-12", "🍲");
  await add("Hamlet", "2026-11-12", "🎭", { hour: 20 });
  await add("Haircut", "2026-11-12", null, { hour: 9 });
  await add("Parents", "2026-11-19", null);
  await add("Birthday", "2026-11-19", "🎂", { hour: 20 });
  return b;
}

test.beforeEach(async () => {
  const b = await markedWeek();
  week = b;
  const fetch = async (req: Request) => {
    const url = new URL(req.url);
    const body = req.method === "GET" ? null : await req.arrayBuffer();
    return b.request(url.pathname + url.search, { method: req.method, headers: req.headers, body });
  };
  server = await new Promise<ServerType>((started) => {
    const s = serve({ fetch, port: 0, hostname: "127.0.0.1" }, () => started(s));
  });
  origin = `http://localhost:${z.object({ port: z.number() }).parse(server.address()).port}`;
});
test.afterEach(async () => {
  if (server !== null) await closed(server);
  server = null;
});

test.use({ contextOptions: { reducedMotion: "reduce" }, timezoneId: "Europe/Prague" });

async function open(page: Page, path: string): Promise<void> {
  await page.clock.setFixedTime(new Date(NOW));
  await page.goto(origin + path);
  await page.mouse.move(0, 0);
}
const day = (page: Page, key: string) => page.locator(`[data-pick='${key}']`);

test("the month: an emoji in its ring, two in a phone's day, else the first emoji and how many more", async ({
  page,
}, info) => {
  await open(page, "/?view=calendar&m=2026-10-27&day=2026-11-12");
  const wide = info.project.name.startsWith("desktop");
  // Two are all there; of three on the 12th a phone has the first with an emoji, and the count.
  await expect(day(page, "2026-11-09").locator(".mk").filter({ visible: true })).toHaveText([
    "🧗",
    "🎲",
  ]);
  const twelfth = day(page, "2026-11-12");
  await expect(twelfth.locator(".mk").filter({ visible: true })).toHaveText(
    wide ? ["🍲", "🎭"] : ["🍲"],
  );
  await expect(twelfth.locator(".more").filter({ visible: true })).toHaveText(wide ? [] : ["+2"]);
  await expect(twelfth).toHaveAccessibleName(
    "Thursday 12 November: 09:00 Haircut, 18:00 Supper club, 20:00 Hamlet",
  );
  // Nothing is wider than its day, on a small phone either.
  const over = `[...document.querySelectorAll(".cal .marks")].filter((m) => m.scrollWidth > m.parentElement.clientWidth || (innerWidth < 960 && m.clientHeight > 24)).length`;
  expect(await page.evaluate(over)).toBe(0);
  await expect(page).toHaveScreenshot("marks-month.png", { fullPage: true });
  if (wide) return;
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await page.evaluate(over)).toBe(0);
});

test("the list, the hours and a group's page have it before each name", async ({ page }) => {
  await open(page, "/");
  const climbing = page.getByRole("listitem").filter({ hasText: "Climbing" }).first();
  await expect(climbing.locator(".mk")).toHaveText("🧗");
  await expect(page).toHaveScreenshot("marks-list.png", { fullPage: true });
  await open(page, "/?view=calendar&hours=2026-11-12");
  await expect(page).toHaveScreenshot("marks-hours.png", { fullPage: true });
  await open(page, `/groups/${groupId}`);
  await expect(page.locator("[data-views=groupView]")).toHaveScreenshot("marks-group.png");
});

test("What's on keeps them when Google's busy times take something out", async ({ page }) => {
  await page.route("**/busy?*", (route) =>
    route.fulfill({
      json: {
        google: "shown",
        busy: [{ allDay: false, start: "2026-10-29T19:30", end: "2026-10-29T20:00" }],
      },
    }),
  );
  await open(page, "/?show=on&clashes=1&view=calendar&m=2026-10-27&day=2026-10-29");
  await expect(page.getByText("Your Google busy times are counted too.")).toBeVisible();
  const mark = day(page, "2026-10-29").locator(".mk");
  await expect(mark).toHaveText("🕺");
  await expect(mark).toHaveClass(/fc-f1/);
  await expect(page).toHaveScreenshot("marks-whats-on.png", { fullPage: true });
});

test("a crowded day drawn again has its first emoji on a phone, wherever it comes", async ({
  page,
}, info) => {
  const { storage } = week;
  const { id } = await findOrCreatePerson(storage, "ann@example.org", { now: NOW });
  const [school] = await followsFor(storage, id);
  const me = { kind: "person", personId: id } as const;
  const hall = await follow(storage, me, "https://hall.example/a.ics", NOW);
  if (school === undefined || !hall.ok) throw new Error("expected to follow both");
  const on = (calendarId: string, hour: string) =>
    stmt(
      `INSERT INTO followed_event (calendar_id, uid, title, start_local, end_local, all_day, tzid, status)
       VALUES (?, ?, ?, ?, ?, 0, 'UTC', 'confirmed')`,
      calendarId,
      hour,
      `At ${hour}`,
      `2026-11-05T${hour}:00:00`,
      `2026-11-05T${hour}:30:00`,
    );
  const plain = ["08", "09", "10", "11", "12"].map((hour) => on(hall.calendarId, hour));
  await storage.batch([...plain, on(school.calendarId, "19")]);
  await page.route("**/busy?*", (route) =>
    route.fulfill({
      json: {
        google: "shown",
        busy: [{ allDay: false, start: "2026-11-05T08:00", end: "2026-11-05T08:30" }],
      },
    }),
  );
  await open(page, "/?show=on&view=calendar&m=2026-10-27");
  const fifth = day(page, "2026-11-05");
  const wide = info.project.name.startsWith("desktop");
  await expect(fifth.locator(".more").filter({ visible: true })).toHaveText(wide ? "+2" : "+4");
  await expect(fifth.locator(".dot").filter({ visible: true })).toHaveCount(wide ? 3 : 0);
  await expect(fifth.locator(".mk").filter({ visible: true })).toHaveText(wide ? [] : ["🕺"]);
  await expect(fifth).toHaveAccessibleName(/: 09:00 .*, 10:00 .* and 2 more$/);
});
