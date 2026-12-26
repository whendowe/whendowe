// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { createEvent } from "../../src/events/event.js";
import type { PublicGet } from "../../src/following/fetch.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { FOLLOWING_PATH } from "../../src/web/routes/following.js";
import {
  calendarQuery,
  listPath,
  WHATS_ON_PATH,
  WHATS_ON_VIEW,
} from "../../src/web/routes/whats-on.js";
import { addAccount, type Browser, browser, home, post, written } from "../property/one-browser.js";

// What's on as a calendar beside its list (DESIGN §10 rc72, C2): the list's rows on each of
// their days, month by month through the year (rc76), under the page's settings, which every link of it keeps, as
// the settings' links keep it. ‹ › go no further than the page reaches. GETs write nothing.

const NOW = "2026-11-21T12:00:00.000Z"; // a Saturday; What's on reaches through 31 December
const CALENDAR = `${WHATS_ON_VIEW}&view=calendar`;

const at = (uid: string, start: string, end: string, title: string) => [
  `UID:${uid}`,
  `DTSTART:${start}`,
  `DTEND:${end}`,
  `SUMMARY:${title}`,
];
const FEED = [
  "BEGIN:VCALENDAR",
  "X-WR-CALNAME:Swing school",
  "X-WR-TIMEZONE:Europe/Prague",
  ...[
    // Tonight, 19:00–23:00 in Prague: over Ann's dinner.
    at("social", "20261121T180000Z", "20261121T220000Z", "Social"),
    // 22:00 to 02:00 in Prague: on two days.
    at("walk", "20261124T210000Z", "20261125T010000Z", "Night walk"),
    ...["Talk", "Lunch", "Panel", "Concert"].map((t, i) =>
      at(t, `20261128T1${i}0000Z`, `20261128T1${i}3000Z`, t),
    ),
    ["UID:fest", "DTSTART;VALUE=DATE:20261230", "DTEND;VALUE=DATE:20270103", "SUMMARY:Winter fest"],
  ].flatMap((e) => ["BEGIN:VEVENT", ...e, "END:VEVENT"]),
  "END:VCALENDAR",
].join("\r\n");

const serving: PublicGet = async () => ({
  status: 200,
  header: () => null,
  body: {
    getReader: () => {
      const chunks = [new TextEncoder().encode(FEED)];
      return {
        read: async () => {
          const value = chunks.shift();
          return value === undefined ? { done: true } : { done: false, value };
        },
        cancel: async () => {},
      };
    },
  },
});

async function following(now = NOW): Promise<{ b: Browser; csrf: string; cal: string }> {
  const b = await browser({ now: () => now, publicGet: serving });
  await addAccount(b, "ann@example.org");
  const { csrf } = await home(b);
  await b.request(
    FOLLOWING_PATH,
    post({ csrf, link: "https://club.example/swing.ics", for: "me" }),
  );
  const [row] = await b.storage.query({ sql: "SELECT id FROM followed_calendar", params: [] });
  const ann = await findOrCreatePerson(b.storage, "ann@example.org", { now });
  await createEvent(b.storage, {
    creatorId: ann.id,
    group: null,
    fields: {
      title: "Dinner",
      description: null,
      location: null,
      allDay: false,
      startLocal: "2026-11-21T19:00",
      endLocal: "2026-11-21T21:00",
      tzid: "Europe/Prague",
    },
    now,
  });
  return { b, csrf, cal: String(row?.id) };
}

const page = async (b: Browser, path: string) => written(await (await b.request(path)).text());
const calendarView = (text: string) => text.slice(text.indexOf('data-view="calendar"'));
const picks = (text: string) => [...text.matchAll(/data-pick="([0-9-]+)"/g)].map((m) => m[1] ?? "");

it("lists by default; the icons beside the heading keep the settings, and nothing is written", async () => {
  const { b } = await following();
  const before = b.writes;
  const text = await page(b, WHATS_ON_VIEW);
  expect(text).toContain(
    `<div data-views="whatsOnView"><div class="titled"><h1>What's on</h1><div class="views" role="group" aria-label="View"><a href="/?show=on" data-show="list" aria-current="true">`,
  );
  expect(text).toContain(
    '<a href="/?show=on&amp;view=calendar" data-show="calendar" aria-current="false">',
  );
  expect(text).toContain('<div data-view="list"><h2 class="day">');
  expect(text).toContain(
    '<div data-view="calendar" data-dots hidden><div class="calbox"><div class="cal">',
  );

  const set = await page(b, `${WHATS_ON_VIEW}&clashes=1&around=1`);
  expect(set).toContain('<a href="/?show=on&amp;clashes=1&amp;around=1" data-show="list"');
  expect(set).toContain(
    '<a href="/?show=on&amp;clashes=1&amp;around=1&amp;view=calendar" data-show="calendar"',
  );
  expect(b.writes).toBe(before);
});

it("draws the list's rows on each of their days, what clashes left out of both", async () => {
  const { b, cal } = await following();
  const before = b.writes;
  const text = await page(b, CALENDAR);
  expect(b.writes).toBe(before);
  expect(text).toContain('<div data-views="whatsOnView" data-chosen>');
  expect(text).toContain('<div data-view="list" hidden>');
  const calendar = calendarView(text);
  // The walk is on both its days; the social, which clashes, on none.
  expect(picks(calendar)).toEqual(["2026-11-24", "2026-11-25", "2026-11-28"]);
  expect(calendar).not.toContain(">Social</a>");
  expect(calendar).not.toContain(">Dinner</a>");
  expect(calendar).toContain(
    '<a class="d" href="/?show=on&amp;view=calendar&amp;m=2026-11-21&amp;day=2026-11-24#cal-day" data-pick="2026-11-24" aria-current="false" aria-label="Tuesday 24 November: 22:00 Night walk"><b>24</b><span class="marks"><i class="dot fc-f1"></i><span class="nm">22:00 Night walk</span></span></a>',
  );
  expect(calendar).toContain(
    '<b>28</b><span class="marks"><i class="dot fc-f1"></i><span class="nm">11:00 Talk</span><i class="dot fc-f1"></i><span class="nm">12:00 Lunch</span><i class="dot fc-f1"></i><span class="nm">13:00 Panel</span><span class="more">+1</span></span>',
  );
  // Its second day says when it ends: it began the day before. Each row has its day's name for the script.
  expect(calendar).toContain('aria-label="Wednesday 25 November: until 02:00 Night walk"');
  expect(calendar.match(/ data-on="[^"]*"/g)?.slice(0, 3)).toEqual([
    ' data-on="22:00 Night walk"',
    ' data-on="until 02:00 Night walk"',
    ' data-on="11:00 Talk"',
  ]);
  // Today has nothing you're free for: the calendar says what a tap does.
  expect(calendar).toContain('<span class="d today"><b>21</b></span>');
  expect(calendar).toContain(`<p class="muted" data-rows="">Tap a day to see what's on it.</p>`);
  // The same row, coming back to this day of it.
  expect(calendar).toContain(
    `<input type="hidden" name="e" value="walk" /><input type="hidden" name="from" value="on" /><input type="hidden" name="m" value="2026-11-21" /><input type="hidden" name="day" value="2026-11-25" /><button type="submit">Going</button>`,
  );
  expect(calendar).toContain(`action="${WHATS_ON_PATH}/${cal}/invite"`);
});

it("dims what clashes, its dot and its row, when it is shown", async () => {
  const { b } = await following();
  const calendar = calendarView(await page(b, `${WHATS_ON_VIEW}&clashes=1&view=calendar`));
  expect(calendar).toContain(
    '<b>21</b><span class="marks"><i class="dot fc-f1 dim"></i><span class="nm">19:00 Social</span></span>',
  );
  expect(calendar).toMatch(
    /<section data-rows="2026-11-21"><h2 class="day">.*?<li class="on fc-f1 clash" [^>]*>.*?Clashes with Dinner/s,
  );
});

it("goes from this week month by month to the end of the year, and no further (rc76)", async () => {
  const { b } = await following();
  const now = await page(b, CALENDAR);
  expect(now).toContain(
    '<p class="calnav"><span></span><strong>November – December 2026</strong><a href="/?show=on&amp;view=calendar&amp;m=2026-12" aria-label="Later month">›</a></p>',
  );
  // Weeks past the days listed are read as their month; the festival runs into January.
  const next = await page(b, `${CALENDAR}&m=2026-12-14`);
  expect(next).toContain("<strong>December 2026</strong>");
  expect(picks(next)).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  const month = await page(b, `${CALENDAR}&m=2026-12`);
  expect(month).toContain(
    '<a href="/?show=on&amp;view=calendar&amp;m=2026-11" aria-label="Earlier month">‹</a><strong>December 2026</strong><a href="/?show=on&amp;view=calendar&amp;m=2027-01" aria-label="Later month">›</a>',
  );
  const last = await page(b, `${CALENDAR}&m=2027-10`);
  expect(last).toContain("<strong>October 2027</strong><span></span></p>");
  // A link to anywhere else, or carrying anything, is this week.
  for (const q of ["m=2026-10", "m=2027-11", "m=2028-06-01&day=2028-06-02", "m=x&day=2026-02-31"])
    expect(await page(b, `${CALENDAR}&${q}`)).toContain(
      "<span></span><strong>November – December 2026</strong>",
    );
});

it("keeps the settings through its days and months, and the settings keep it", async () => {
  const { b } = await following();
  const text = await page(
    b,
    `${WHATS_ON_VIEW}&clashes=1&around=1&view=calendar&m=2026-11-21&day=2026-11-24`,
  );
  const here = "/?show=on&amp;clashes=1&amp;around=1&amp;view=calendar";
  const kept = "&amp;view=calendar&amp;m=2026-11-21&amp;day=2026-11-24";
  expect(text).toContain(`href="${here}&amp;m=2026-12" aria-label="Later month"`);
  expect(text).toContain(`href="${here}&amp;m=2026-11-21&amp;day=2026-11-28#cal-day"`);
  expect(text).toContain('<section data-rows="2026-11-24"><h2 class="day">');
  expect(text).toContain(`<a href="/?show=on&amp;around=1${kept}">Hide what clashes</a>`);
  expect(text).toContain(
    `<a href="/?show=on&amp;clashes=1&amp;known=1&amp;around=1${kept}">With people I know</a>`,
  );
  expect(text).toContain(`<a href="/?show=on&amp;clashes=1${kept}">Hide what's around here</a>`);
  // Nobody you know is going: the way back is to the calendar too.
  const known = await page(b, `${WHATS_ON_VIEW}&known=1&view=calendar`);
  expect(known).toContain('<a href="/?show=on&amp;view=calendar">Everything</a>');
});

it("Going and Undo on a calendar's row come back to that day of it, saying so once", async () => {
  const { b, csrf, cal } = await following();
  const row = { csrf, e: "walk", from: "on", m: "2026-11-21", day: "2026-11-25" };
  const res = await b.request(`${WHATS_ON_PATH}/${cal}/going`, post(row));
  expect(res.status).toBe(303);
  const location = res.headers.get("location") ?? "";
  expect(location).toMatch(
    /^\/\?show=on&view=calendar&m=2026-11-21&day=2026-11-25&went=[0-9a-f-]{36}#went$/,
  );
  const text = await page(b, location.replace("#went", ""));
  // One place to land, on the day it was pressed.
  expect(text.split('id="went"').length - 1).toBe(1);
  expect(text.indexOf('id="went"')).toBeGreaterThan(text.indexOf('data-rows="2026-11-25"'));
  const undone = await b.request(`${WHATS_ON_PATH}/${cal}/undo`, post(row));
  expect(undone.headers.get("location")).toBe(
    "/?show=on&view=calendar&m=2026-11-21&day=2026-11-25",
  );
});

it("carries only a month and a day into a link", () => {
  expect(calendarQuery("2026-12", "2026-12-30")).toBe("&view=calendar&m=2026-12&day=2026-12-30");
  expect(calendarQuery("2026-12-14", null)).toBe("&view=calendar&m=2026-12-14");
  expect(calendarQuery("x&show=mine", "2026-02-31")).toBe("&view=calendar");
  expect(calendarQuery(undefined, "2026-12")).toBe("&view=calendar");
  expect(listPath("clashes", "e1", true, "&view=calendar")).toBe(
    "/?show=on&clashes=1&around=1&view=calendar&went=e1#went",
  );
  // Home's own calendar too.
  expect(listPath("all", null, false, "&view=calendar")).toBe("/?view=calendar");
});

it("has every row of the list, on the day the list has it, in the calendar's own zone", async () => {
  // Past midnight in Prague and not in UTC, on the last day but one the page reaches.
  const { b } = await following("2026-11-24T23:30:00.000Z");
  const text = await page(b, CALENDAR);
  expect(text).toMatch(
    /Today · Wednesday <span class="n">25<\/span> November<\/h2><ul class="one"><li[^>]*><span class="when">22:00 – Wed 02:00/,
  );
  expect(picks(calendarView(text))).toEqual(["2026-11-25", "2026-11-28"]);
});
