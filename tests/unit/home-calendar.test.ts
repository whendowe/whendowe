// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { daysOf } from "../../src/events/day-list.js";
import { createEvent } from "../../src/events/event.js";
import type { PublicGet } from "../../src/following/fetch.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { createPollThread } from "../../src/plans/plan.js";
import { FOLLOWING_PATH } from "../../src/web/routes/following.js";
import { addAccount, type Browser, browser, home, post, written } from "../property/one-browser.js";

// A calendar beside the list (DESIGN §10 rc72, C1): Your events as a month of weeks — your
// events, the options on the table, and under All what's on in its 14 days — each day a link
// whose rows, the list's rows, are listed under it. The list is the default; the icons are
// plain links, and the page's script switches in place. GETs write nothing.

const NOW = "2026-11-21T12:00:00.000Z"; // a Saturday; its week began Monday 16 November

const FEED = [
  "BEGIN:VCALENDAR",
  "X-WR-CALNAME:Swing school",
  "X-WR-TIMEZONE:Europe/Prague",
  ...[
    // Tonight, 19:00–23:00 in Prague: in what's on's 14 days.
    ["UID:social", "DTSTART:20261121T180000Z", "DTEND:20261121T220000Z", "SUMMARY:Social"],
    // Past its 14 days: What's on has it, Your events doesn't.
    ["UID:party", "DTSTART:20261215T180000Z", "DTEND:20261215T220000Z", "SUMMARY:Party"],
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

function mine(
  b: Browser,
  creatorId: string,
  title: string,
  start: string,
  end: string,
  rrule?: string,
) {
  return createEvent(b.storage, {
    creatorId,
    group: null,
    fields: {
      title,
      description: null,
      location: null,
      allDay: false,
      startLocal: start,
      endLocal: end,
      tzid: "Europe/Prague",
      ...(rrule === undefined ? {} : { rrule }),
    },
    now: NOW,
  });
}

async function ann(): Promise<{ b: Browser; ann: string }> {
  const b = await browser({ now: () => NOW, publicGet: serving });
  await addAccount(b, "ann@example.org");
  const { csrf } = await home(b);
  await b.request(
    FOLLOWING_PATH,
    post({ csrf, link: "https://club.example/swing.ics", for: "me" }),
  );
  const id = (await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW })).id;
  const bob = (await findOrCreatePerson(b.storage, "bob@example.org", { now: NOW })).id;
  await mine(b, id, "Dinner", "2026-11-21T19:00", "2026-11-21T21:00");
  // A Wednesday class every week from the 4th: on the calendar's days, past and to come.
  await mine(b, id, "Pottery", "2026-11-04T18:00", "2026-11-04T20:00", "FREQ=WEEKLY");
  await createPollThread(b.storage, {
    creatorId: id,
    group: null,
    fields: {
      title: "Board games",
      description: null,
      location: null,
      allDay: false,
      tzid: "Europe/Prague",
    },
    candidates: [
      { startLocal: "2026-11-24T19:00", endLocal: "2026-11-24T22:00" },
      { startLocal: "2026-12-30T19:00", endLocal: "2026-12-30T22:00" },
    ],
    people: [bob],
    now: NOW,
  });
  return { b, ann: id };
}

const page = async (b: Browser, path: string) => written(await (await b.request(path)).text());

it("lists by default; the icons beside the heading link to each view, and nothing is written", async () => {
  const { b } = await ann();
  const before = b.writes;
  const text = (await home(b)).text;
  expect(b.writes).toBe(before);
  expect(text).toContain(
    '<div data-views="homeView"><div class="titled"><h1>Your events</h1><div class="views" role="group" aria-label="View"><a href="/" data-show="list" aria-current="true">',
  );
  expect(text).toContain('<a href="/?view=calendar" data-show="calendar" aria-current="false">');
  expect(text).toContain('<div data-view="list">');
  expect(text).toMatch(
    /<div data-view="calendar" hidden><style>[^<]*<\/style><div class="dayhour"[^>]*>.*?<\/div><div class="calbox"><div class="cal">/,
  );
});

it("draws five weeks from this week, marks on each day, today's rows under it", async () => {
  const { b } = await ann();
  const before = b.writes;
  const text = await page(b, "/?view=calendar");
  expect(b.writes).toBe(before);
  expect(text).toContain('<div data-views="homeView" data-chosen>');
  expect(text).toContain('<div data-view="list" hidden>');
  expect(text).toContain('<a href="/?view=calendar" data-show="calendar" aria-current="true">');
  expect(text).toContain(
    '<p class="calnav"><a href="/?view=calendar&amp;m=2026-10-19" aria-label="Earlier weeks">‹</a><strong>November – December 2026</strong><a href="/?view=calendar&amp;m=2026-12-14" aria-label="Later weeks">›</a></p>',
  );
  // The days gone are muted; Wednesday's class is on them too.
  // Nothing was on Monday; it can be picked all the same (rc79).
  expect(text).toContain(
    '<a class="d out" href="/?view=calendar&amp;m=2026-11-21&amp;day=2026-11-16#cal-day" data-pick="2026-11-16" aria-current="false" aria-label="Monday 16 November"><b>16</b></a>',
  );
  expect(text).toMatch(
    /<a class="d out" href="[^"]*day=2026-11-18#cal-day" data-pick="2026-11-18" [^>]*><b>18<\/b><span class="marks"><i class="dot"><\/i><span class="nm">18:00 Pottery<\/span><\/span><\/a>/,
  );
  // Today: your dinner, and what's on in its calendar's colour; picked, its rows listed.
  expect(text).toContain(
    '<a class="d today" href="/?view=calendar&amp;m=2026-11-21&amp;day=2026-11-21#cal-day" data-pick="2026-11-21" aria-current="true" aria-label="Today · Saturday 21 November: 19:00 Dinner, 19:00 Social"><b>21</b><span class="marks"><i class="dot"></i><span class="nm">19:00 Dinner</span><i class="dot fc-f1"></i><span class="nm">19:00 Social</span></span></a>',
  );
  expect(text).toMatch(
    /<section data-rows="2026-11-21"><h2 class="day">Today · Saturday <span class="n">21<\/span> November<\/h2><ul class="one"><li><span class="when">19:00–21:00<\/span><a href="\/events\/[0-9a-f-]{36}">Dinner<\/a>.*?<li class="on fc-f1 clash" [^>]*><span class="when">19:00–23:00<\/span><a [^>]*>Social<\/a>/s,
  );
  expect(text).toContain(
    `<p class="muted" data-rows="" hidden>Tap a day to see what's on it, or to add something.</p>`,
  );
  // An option, by its letter; its rows are there for the script, hidden until picked.
  expect(text).toMatch(
    /data-pick="2026-11-24" aria-current="false" [^>]*><b>24<\/b><span class="marks"><i class="lt">A<\/i><span class="nm">19:00 Board games<\/span><\/span>/,
  );
  expect(text).toContain('<section data-rows="2026-11-24" hidden>');
  // The class, every Wednesday to the last week shown.
  for (const d of ["11-18", "11-25", "12-02", "12-09", "12-16"])
    expect(text).toMatch(new RegExp(`data-pick="2026-${d}"[^>]*: 18:00 Pottery`));
  // What's on past its 14 days isn't on its day.
  expect(text).toMatch(/data-pick="2026-12-15"[^>]* aria-label="Tuesday 15 December"><b>/);
});

it("shows another month, a day picked in it, and what's on only in its 14 days", async () => {
  const { b } = await ann();
  const december = await page(b, "/?view=calendar&m=2026-12");
  expect(december).toContain(
    '<a href="/?view=calendar&amp;m=2026-11" aria-label="Earlier month">‹</a><strong>December 2026</strong><a href="/?view=calendar&amp;m=2027-01" aria-label="Later month">›</a>',
  );
  // 1 December is a Tuesday: the Monday before is November's, dimmed.
  expect(december).toMatch(
    /<a class="d out" [^>]*data-pick="2026-11-30" [^>]*><b>30<\/b><\/a><a class="d" [^>]*data-pick="2026-12-01" [^>]*><b>1<\/b><\/a>/,
  );
  expect(december).toMatch(
    /data-pick="2026-12-30" aria-current="false" [^>]*><b>30<\/b><span class="marks"><i class="dot"><\/i><span class="nm">18:00 Pottery<\/span><i class="lt">B<\/i>/,
  );
  expect(december).not.toContain(">Party</a>");
  expect(december).toContain(
    `<p class="muted" data-rows="">Tap a day to see what's on it, or to add something.</p>`,
  );

  const picked = await page(b, "/?view=calendar&m=2026-12&day=2026-12-30");
  expect(picked).toContain('data-pick="2026-12-30" aria-current="true"');
  expect(picked).toContain('<section data-rows="2026-12-30"><h2 class="day">');
  expect(picked).toContain('<p class="muted" data-rows="" hidden>');
});

it("keeps Mine to yours, and its links on Mine", async () => {
  const { b } = await ann();
  const text = await page(b, "/?show=mine&view=calendar");
  expect(text).toContain('<a href="/?show=mine" data-show="list" aria-current="false">');
  expect(text).toContain(
    '<a href="/?show=mine&amp;view=calendar" data-show="calendar" aria-current="true">',
  );
  expect(text).toContain(
    'href="/?show=mine&amp;view=calendar&amp;m=2026-11-21&amp;day=2026-11-21#cal-day"',
  );
  expect(text).not.toContain("fc-f1");
});

it("reads a link carrying anything as this week, and says how many more than three a day has", async () => {
  const { b, ann: id } = await ann();
  // Each at a time of its own: those that start together have no order to look for.
  for (const [t, h] of [
    ["Lunch", "12"],
    ["Tea", "15"],
    ["Drinks", "17"],
  ] as const)
    await mine(b, id, t, `2026-11-22T${h}:00`, `2026-11-22T${h}:30`);
  await mine(b, id, "Supper", "2026-11-22T19:00", "2026-11-22T20:00");
  const text = await page(b, "/?view=calendar&m=nonsense&day=2026-02-31");
  expect(text).toContain("<strong>November – December 2026</strong>");
  expect(text).toContain('data-pick="2026-11-21" aria-current="true"');
  expect(text).toContain(
    'aria-label="Tomorrow · Sunday 22 November: 12:00 Lunch, 15:00 Tea, 17:00 Drinks and 1 more"><b>22</b><span class="marks"><i class="dot"></i><span class="nm">12:00 Lunch</span><i class="dot"></i><span class="nm">15:00 Tea</span><i class="dot"></i><span class="nm">17:00 Drinks</span><span class="more">+1</span></span>',
  );
});

it("puts a time on each day it touches by its own clock: an end at midnight isn't one", () => {
  const at = (allDay: boolean, startLocal: string, endLocal: string) => ({
    allDay,
    startLocal,
    endLocal,
    tzid: allDay ? null : "Europe/Prague",
  });
  const all = ["2026-11-01", "2026-11-30"] as const;
  expect(daysOf(at(false, "2026-11-21T19:00", "2026-11-21T21:00"), ...all)).toEqual(["2026-11-21"]);
  expect(daysOf(at(false, "2026-11-21T22:00", "2026-11-22T02:00"), ...all)).toEqual([
    "2026-11-21",
    "2026-11-22",
  ]);
  expect(daysOf(at(false, "2026-11-21T22:00", "2026-11-22T00:00"), ...all)).toEqual(["2026-11-21"]);
  // All day: its end is the day after.
  expect(daysOf(at(true, "2026-11-28", "2026-11-30"), ...all)).toEqual([
    "2026-11-28",
    "2026-11-29",
  ]);
  expect(daysOf(at(true, "2026-11-28", "2026-11-28"), ...all)).toEqual(["2026-11-28"]);
  // Only the days asked about.
  expect(daysOf(at(true, "2026-10-30", "2026-11-03"), ...all)).toEqual([
    "2026-11-01",
    "2026-11-02",
  ]);
  expect(daysOf(at(true, "2026-11-29", "2026-12-03"), ...all)).toEqual([
    "2026-11-29",
    "2026-11-30",
  ]);
  expect(daysOf(at(false, "2026-12-01T10:00", "2026-12-01T11:00"), ...all)).toEqual([]);
});
