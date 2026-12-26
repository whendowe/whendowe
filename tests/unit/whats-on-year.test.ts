// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { createEvent } from "../../src/events/event.js";
import { busyQuerySchema, MAX_BUSY_DAYS } from "../../src/feeds/busy.js";
import type { PublicGet } from "../../src/following/fetch.js";
import { busyRange } from "../../src/following/whats-on.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { FOLLOWING_PATH } from "../../src/web/routes/following.js";
import { onDaysOf } from "../../src/web/routes/home.js";
import { SAVE_PATH } from "../../src/web/routes/save.js";
import {
  monthQuery,
  sheetPath,
  WHATS_ON_PATH,
  WHATS_ON_VIEW,
} from "../../src/web/routes/whats-on.js";
import { addAccount, type Browser, browser, home, post, written } from "../property/one-browser.js";

// What's on for the year (DESIGN §10 rc76, Y2): after the days to the end of next month, a line
// for each month with how much is on, which opens that month by day under the same settings; what
// you saved listed under its line, and never left out for clashing; the calendar through the year.
// GETs write nothing.

const NOW = "2026-12-25T12:00:00.000Z"; // the days end 31 January; the year ends with November

type Zoned = readonly [uid: string, start: string, end: string, zone?: string];
const feedOf = (events: readonly Zoned[]) =>
  [
    "BEGIN:VCALENDAR",
    "X-WR-CALNAME:Swing school",
    "X-WR-TIMEZONE:Europe/Prague",
    ...events.flatMap(([uid, start, end, zone = "Europe/Prague"]) => [
      "BEGIN:VEVENT",
      `UID:${uid}`,
      `DTSTART;TZID=${zone}:${start}`,
      `DTEND;TZID=${zone}:${end}`,
      `SUMMARY:${uid}`,
      "END:VEVENT",
    ]),
    "END:VCALENDAR",
  ].join("\r\n");

const serving =
  (text: string): PublicGet =>
  async () => ({
    status: 200,
    header: () => null,
    body: {
      getReader: () => {
        const chunks = [new TextEncoder().encode(text)];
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

const YEAR: readonly Zoned[] = [
  ["Tea", "20270105T150000", "20270105T160000"],
  ["Ball", "20270304T190000", "20270304T230000"],
  ["Class", "20270311T190000", "20270311T200000"],
  ["Late class", "20270311T200000", "20270311T210000"],
  ["Camp", "20270702T100000", "20270702T120000"],
  ["Concert", "20271130T190000", "20271130T220000"],
  ["Next winter", "20271202T190000", "20271202T220000"],
];

async function ann(events = YEAR) {
  const b = await browser({ now: () => NOW, publicGet: serving(feedOf(events)) });
  await addAccount(b, "ann@example.org");
  const { csrf } = await home(b);
  await b.request(
    FOLLOWING_PATH,
    post({ csrf, link: "https://club.example/swing.ics", for: "me" }),
  );
  const [row] = await b.storage.query({ sql: "SELECT id FROM followed_calendar", params: [] });
  const { id } = await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW });
  return { b, csrf, id, cal: String(row?.id) };
}

const mine = (
  b: Browser,
  creatorId: string,
  title: string,
  startLocal: string,
  endLocal: string,
  more: { readonly tzid?: string; readonly rrule?: string } = {},
) =>
  createEvent(b.storage, {
    creatorId,
    group: null,
    fields: {
      title,
      description: null,
      location: null,
      allDay: startLocal.length === 10,
      startLocal,
      endLocal,
      tzid: startLocal.length === 10 ? null : (more.tzid ?? "Europe/Prague"),
      ...(more.rrule === undefined ? {} : { rrule: more.rrule }),
    },
    now: NOW,
  });

const save = (b: Browser, csrf: string, title: string, day: string) =>
  b.request(
    SAVE_PATH,
    post({
      csrf,
      title,
      day,
      from: "20:00",
      to: "22:00",
      last: "",
      tzid: "Europe/Prague",
      location: "",
      description: "",
      url: `https://venue.example/${day}`,
    }),
  );

const page = async (b: Browser, path: string) => written(await (await b.request(path)).text());
const lines = (text: string) =>
  [...text.matchAll(/<h2 class="day later"><a href="([^"]+)">([^<]+)<\/a><\/h2>/g)].map((m) => [
    m[2],
    m[1]?.replaceAll("&amp;", "&"),
  ]);
/** The titles a page lists by day, in order. */
const listed = (text: string) => {
  const box = text.slice(text.indexOf('data-view="list"'), text.indexOf('data-view="calendar"'));
  return [...box.matchAll(/<a href="\/whats-on\/[^"]+">([^<]+)<\/a>/g)].map((m) => m[1]);
};
const calendarOf = (text: string) => text.slice(text.indexOf('data-view="calendar"'));
const picks = (text: string) =>
  [...calendarOf(text).matchAll(/data-pick="([0-9-]+)"/g)].map((m) => m[1]);

it("each month after the days is one line with how much is on, through the year; nothing is written", async () => {
  const { b, id } = await ann();
  // Over the class, and only touching the late one.
  await mine(b, id, "Dinner", "2027-03-11T18:00", "2027-03-11T20:00");
  const before = b.writes;
  const text = await page(b, WHATS_ON_VIEW);
  expect(b.writes).toBe(before);
  expect(listed(text)).toEqual(["Tea"]);
  expect(lines(text)).toEqual([
    ["March 2027 · 2 events", "/?show=on&m=2027-03"],
    ["July 2027 · 1 event", "/?show=on&m=2027-07"],
    ["November 2027 · 1 event", "/?show=on&m=2027-11"],
  ]);
  expect(text).not.toContain("Next winter");
  // What a month leaves out is counted with the days', or nothing would lead to it.
  expect(text).toContain('<p data-clash-toggle="1"><a href="/?show=on&amp;clashes=1">');
  const all = await page(b, `${WHATS_ON_VIEW}&clashes=1`);
  expect(lines(all)[0]).toEqual(["March 2027 · 3 events", "/?show=on&clashes=1&m=2027-03"]);
});

it("a month's line opens it by day, with the same settings, which its links keep", async () => {
  const { b, id } = await ann();
  await mine(b, id, "Dinner", "2027-03-11T18:00", "2027-03-11T20:00");
  const free = await page(b, `${WHATS_ON_VIEW}&m=2027-03`);
  expect(free).toContain("<h1>What's on in March 2027</h1>");
  expect(listed(free)).toEqual(["Ball", "Late class"]);
  expect(free).toContain('<h2 class="day">Thursday <span class="n">4</span> March</h2>');
  expect(lines(free)).toEqual([]);
  expect(free).toContain('<a href="/?show=on&amp;clashes=1&amp;m=2027-03">Show what clashes</a>');
  expect(free).toContain(
    '<a href="/?show=on&amp;m=2027-03&amp;view=calendar" data-show="calendar" aria-current="false">',
  );

  const on = await page(b, `${WHATS_ON_VIEW}&clashes=1&around=1`);
  const href = lines(on)[0]?.[1] ?? "";
  expect(href).toBe("/?show=on&clashes=1&around=1&m=2027-03");
  const march = await page(b, href);
  expect(listed(march)).toEqual(["Ball", "Class", "Late class"]);
  expect(march).toContain("Clashes with Dinner");
  expect(march).toContain('<a href="/?show=on&amp;around=1&amp;m=2027-03">Hide what clashes</a>');
  expect(march).toContain(
    '<a href="/?show=on&amp;clashes=1&amp;known=1&amp;around=1&amp;m=2027-03">With people I know</a>',
  );
  expect(march).toContain(
    `<a href="/?show=on&amp;clashes=1&amp;m=2027-03">Hide what's around here</a>`,
  );
  expect(march).toContain(`<a href="/?show=on&amp;clashes=1&amp;around=1">What's on from now</a>`);
  // A month with nothing on says so, and still has its settings.
  const may = await page(b, `${WHATS_ON_VIEW}&m=2027-05`);
  expect(may).toContain(`data-none>Nothing on when you're free in May 2027.</p>`);
});

it("nobody you know is going to anything: no month has a line", async () => {
  const { b } = await ann();
  const text = await page(b, `${WHATS_ON_VIEW}&known=1`);
  expect(lines(text)).toEqual([]);
  expect(text).toContain("going to anything from now to the end of November 2027.");
});

it("Going and Undo in a month's list come back to it", async () => {
  const { b, csrf, cal } = await ann();
  const text = await page(b, `${WHATS_ON_VIEW}&m=2027-03`);
  expect(text).toContain(
    '<input type="hidden" name="e" value="Ball" /><input type="hidden" name="from" value="on" /><input type="hidden" name="m" value="2027-03" />',
  );
  const row = { csrf, e: "Ball", from: "on", m: "2027-03" };
  const went = await b.request(`${WHATS_ON_PATH}/${cal}/going`, post(row));
  const location = went.headers.get("location") ?? "";
  expect(location).toMatch(/^\/\?show=on&m=2027-03&went=[0-9a-f-]{36}#went$/);
  expect(await page(b, location.replace("#went", ""))).toContain("You're going to Ball");
  // Going to it, it doesn't clash with itself: the line counts it still.
  expect(lines(await page(b, WHATS_ON_VIEW))[0]?.[0]).toBe("March 2027 · 3 events");
  const undone = await b.request(`${WHATS_ON_PATH}/${cal}/undo`, post(row));
  expect(undone.headers.get("location")).toBe("/?show=on&m=2027-03");
  // Only a month is carried into a link.
  expect(["2027-03-04", "2027-13", "x&a=1", undefined].map(monthQuery)).toEqual(["", "", "", ""]);
});

it("what you saved is under its month's line, after the year folded, and never left out for clashing", async () => {
  const { b, csrf, id } = await ann();
  await save(b, csrf, "Gig", "2027-01-08");
  await save(b, csrf, "Open air", "2027-07-09");
  await save(b, csrf, "Far fair", "2028-02-10");
  await mine(b, id, "Dinner", "2027-01-08T19:00", "2027-01-08T21:00");
  await mine(b, id, "Holiday", "2027-07-09T21:00", "2027-07-09T23:00");
  const before = b.writes;
  const text = await page(b, WHATS_ON_VIEW);
  expect(b.writes).toBe(before);
  // In the days: there, dimmed, saying with what, and not counted as left out.
  expect(listed(text)).toEqual(["Tea", "Gig"]);
  expect(text).toMatch(
    /<li class="on fc-saved clash" data-keep data-start="2027-01-08T19:00:00Z"[^>]*>.*?>Gig<\/a> <span class="muted">· Saved · from venue\.example · Clashes with Dinner<\/span>/,
  );
  expect(text).toContain('<p data-clash-toggle="0" hidden>');
  // Under its month, which counts it.
  expect(lines(text)).toContainEqual(["July 2027 · 2 events", "/?show=on&m=2027-07"]);
  expect(text).toMatch(
    /July 2027 · 2 events<\/a><\/h2><ul class="one"><li class="on fc-saved clash"[^>]*><span class="when">Fri 9 Jul · 20:00–22:00<\/span><a [^>]*>Open air<\/a>.*?Clashes with Holiday/,
  );
  expect(text).not.toContain("further ahead");
  // After the year, folded.
  expect(text.indexOf(">Far fair</a>")).toBeGreaterThan(text.indexOf("<summary>Later (1)"));
  // And in the month itself.
  const july = await page(b, `${WHATS_ON_VIEW}&m=2027-07`);
  expect(listed(july)).toEqual(["Camp", "Open air"]);
  expect(july).toContain("Clashes with Holiday");
  // Its own page says so too, however far ahead.
  const sheet = /<a href="(\/whats-on\/saved[^"]+)">Open air/.exec(text)?.[1] ?? "";
  expect(await page(b, sheet.replaceAll("&amp;", "&"))).toContain("Clashes with Holiday");
});

it("a followed event's own page, months ahead, says what of yours it clashes with", async () => {
  const { b, id, cal } = await ann();
  await mine(b, id, "Choir", "2027-01-07T19:30", "2027-01-07T21:00", { rrule: "FREQ=WEEKLY" });
  const sheet = (uid: string) => page(b, sheetPath({ calendarId: cal, uid }));
  expect(await sheet("Class")).toContain("Clashes with Choir");
  expect(await sheet("Camp")).not.toContain("Clashes with");
});

it("a month's line counts what its page lists, whatever zones it and yours are in", async () => {
  const { b, id } = await ann([
    // The last evening of January in New York is February in UTC; Auckland's 1 March isn't yet.
    ["Eve", "20270131T200000", "20270131T220000", "America/New_York"],
    ["Dawn", "20270301T080000", "20270301T090000", "Pacific/Auckland"],
    ["Noon", "20270310T120000", "20270310T130000", "America/New_York"], // 17:00–18:00 UTC
    ["Night", "20270311T010000", "20270311T020000", "Asia/Tokyo"], // 16:00–17:00 UTC on the 10th
    ["Free", "20270310T120000", "20270310T130000", "Europe/Prague"],
    ["Day off", "20270320T120000", "20270320T130000", "Europe/Prague"],
    ["Skipped", "20270328T023000", "20270328T024500", "Europe/Prague"], // read as 03:30
  ]);
  await mine(b, id, "Call", "2027-03-10T17:30", "2027-03-10T18:30"); // 16:30–17:30 UTC
  await mine(b, id, "Away", "2027-03-20", "2027-03-21");
  await mine(b, id, "Night shift", "2027-03-28T03:30", "2027-03-28T04:00");
  const near = await page(b, WHATS_ON_VIEW);
  expect(listed(near)).toEqual(["Eve"]);
  expect(lines(near)).toEqual([["March 2027 · 2 events", "/?show=on&m=2027-03"]]);
  expect(listed(await page(b, `${WHATS_ON_VIEW}&m=2027-03`))).toEqual(["Dawn", "Free"]);
  const all = await page(b, `${WHATS_ON_VIEW}&clashes=1`);
  expect(lines(all)[0]?.[0]).toBe("March 2027 · 6 events");
  const march = listed(await page(b, `${WHATS_ON_VIEW}&clashes=1&m=2027-03`));
  expect(march).toHaveLength(6);
  expect(march).not.toContain("Eve");
});

it("its calendar turns through the year, a month at a time, with the days beside each month", async () => {
  const { b } = await ann([...YEAR, ["Eve of March", "20270228T190000", "20270228T200000"]]);
  const calendar = `${WHATS_ON_VIEW}&view=calendar`;
  let text = await page(b, calendar);
  const titles: string[] = [];
  for (;;) {
    titles.push(/<p class="calnav">.*?<strong>([^<]+)</.exec(text)?.[1] ?? "");
    const next = /<a href="([^"]+)" aria-label="Later month">/.exec(text)?.[1];
    if (next === undefined || titles.length > 20) break;
    text = await page(b, next.replaceAll("&amp;", "&"));
  }
  expect(titles).toHaveLength(12);
  expect(titles[0]).toBe("December 2026 – January 2027");
  expect(titles[1]).toBe("January 2027");
  expect(titles.at(-1)).toBe("November 2027");
  expect(picks(text)).toEqual(["2027-11-30", "2027-12-02"]);
  // The list beside it is the same month, and only that.
  expect(listed(text)).toEqual(["Concert"]);
  const february = await page(b, `${calendar}&m=2027-02&day=2027-02-28`);
  expect(picks(february)).toEqual(["2027-02-28"]);
  expect(february).toContain('<section data-rows="2027-02-28"><h2 class="day">');
  expect(february).toContain(
    '<a href="/?show=on&amp;clashes=1&amp;m=2027-02&amp;view=calendar&amp;day=2027-02-28">Show what clashes</a>',
  );
  expect(picks(await page(b, `${calendar}&m=2027-03`))).toEqual(["2027-03-04", "2027-03-11"]);
});

it(`Google is asked only for the days a page has, never more than ${MAX_BUSY_DAYS}`, async () => {
  const { b } = await ann();
  const near = await page(b, WHATS_ON_VIEW);
  expect(near).toContain('data-from="2026-12-24" data-to="2027-02-01"');
  // March, in whole weeks, with a day either side.
  const march = await page(b, `${WHATS_ON_VIEW}&m=2027-03`);
  expect(march).toContain('data-from="2027-02-28" data-to="2027-04-05"');
});

it("whatever month or weeks a link asks for, one request is enough for Google", () => {
  // The days whose next month is the longest, and those whose weeks run past the next month.
  const days = ["2026-12-01", "2026-12-31", "2027-01-31", "2027-02-28", "2027-07-01", "2028-01-30"];
  for (const today of days) {
    const now = `${today}T00:30:00.000Z`;
    const away = [-10, 0, 20, 31, 45, 62, 200, 330, 400].flatMap((on) => {
      const day = new Date(Date.parse(now) + on * 86_400_000).toISOString().slice(0, 10);
      return [day, day.slice(0, 7)];
    });
    for (const m of [null, ...away]) {
      const span = onDaysOf({ m, day: null }, now);
      const range = busyRange(span.since < now ? now : span.since, span.until);
      expect(busyQuerySchema.safeParse(range).success, `${now} ${m}: ${range.to}`).toBe(true);
    }
  }
  // The longest: from the 1st of December.
  const longest = onDaysOf({ m: null, day: null }, "2026-12-01T00:00:00.000Z");
  const range = busyRange(longest.since, longest.until);
  expect((Date.parse(range.to) - Date.parse(range.from)) / 86_400_000 + 1).toBe(MAX_BUSY_DAYS);
});

it("a series of yours every day is checked to the last day of a month's calendar", async () => {
  const { b, id } = await ann();
  await mine(b, id, "Practice", "2026-12-26T21:30", "2026-12-26T22:30", { rrule: "FREQ=DAILY" });
  const text = await page(b, `${WHATS_ON_VIEW}&clashes=1&m=2027-11`);
  expect(text).toContain("Clashes with Practice");
  expect(lines(await page(b, WHATS_ON_VIEW)).map((l) => l[0])).toEqual([
    "March 2027 · 2 events",
    "July 2027 · 1 event",
  ]);
});

it("one that runs for weeks clashes with yours in its last, on its month's line, its page and home", async () => {
  const { b, id, cal } = await ann([
    ["Fair", "20270102T100000", "20270320T180000"], // from the 14 days, past the days listed
    ["Residency", "20270720T100000", "20270920T180000"],
    ["Workshop", "20270721T100000", "20270722T180000"],
  ]);
  await mine(b, id, "Trip", "2027-03-15T09:30", "2027-03-15T11:00");
  await mine(b, id, "Dentist", "2027-09-10T09:00", "2027-09-10T10:00");
  const free = await page(b, WHATS_ON_VIEW);
  expect(listed(free)).toEqual([]);
  expect(lines(free).map((l) => l[0])).toEqual(["July 2027 · 1 event"]);
  expect(listed(await page(b, `${WHATS_ON_VIEW}&m=2027-07`))).toEqual(["Workshop"]);
  // The months it is still on in have it on their calendars: it clashes there too.
  expect(picks(await page(b, `${WHATS_ON_VIEW}&m=2027-08`))).toEqual([]);

  const all = await page(b, `${WHATS_ON_VIEW}&clashes=1`);
  expect(all).toContain("Clashes with Trip");
  expect(lines(all).map((l) => l[0])).toEqual(["July 2027 · 2 events"]);
  expect(await page(b, `${WHATS_ON_VIEW}&clashes=1&m=2027-07`)).toContain("Clashes with Dentist");
  expect((await home(b)).text).toContain("Clashes with Trip");
  expect(await page(b, sheetPath({ calendarId: cal, uid: "Residency" }))).toContain(
    "Clashes with Dentist",
  );
});
