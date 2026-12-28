// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { daysMarked, daysOf } from "../../src/events/day-list.js";
import { createEvent } from "../../src/events/event.js";
import type { PublicGet } from "../../src/following/fetch.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { createPollThread } from "../../src/plans/plan.js";
import { FOLLOWING_PATH } from "../../src/web/routes/following.js";
import { homeList } from "../../src/web/routes/home.js";
import { SAVE_PATH } from "../../src/web/routes/save.js";
import { WHATS_ON_VIEW } from "../../src/web/routes/whats-on.js";
import { yearCalendar } from "../../src/web/views.js";
import { addAccount, type Browser, browser, home, post } from "../property/one-browser.js";

// Year, the third view (DESIGN §10 rc76, Y3): twelve small months from this one on Your events
// and on What's on, the days its calendar has something on marked, each month one link to itself
// in Calendar, saying how many days. Drawn by the server; GETs write nothing.

const NOW = "2026-12-25T12:00:00.000Z"; // the days end 8 January; the year ends with November
const GOOGLE = "Your Google busy times aren't counted here.";

type Zoned = readonly [uid: string, start: string, end: string, zone?: string];
const serving =
  (events: readonly Zoned[]): PublicGet =>
  async () => ({
    status: 200,
    header: () => null,
    body: {
      getReader: () => {
        const text = [
          "BEGIN:VCALENDAR",
          "X-WR-CALNAME:Swing school",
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

async function ann(events: readonly Zoned[] = []) {
  const b = await browser({ now: () => NOW, publicGet: serving(events) });
  await addAccount(b, "ann@example.org");
  const { csrf } = await home(b);
  if (events.length > 0)
    await b.request(
      FOLLOWING_PATH,
      post({ csrf, link: "https://club.example/swing.ics", for: "me" }),
    );
  const { id } = await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW });
  return { b, csrf, id };
}

const mine = (
  b: Browser,
  creatorId: string,
  title: string,
  startLocal: string,
  endLocal: string,
  rrule?: string,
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
      tzid: startLocal.length === 10 ? null : "Europe/Prague",
      ...(rrule === undefined ? {} : { rrule }),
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

const page = async (b: Browser, path: string) => (await b.request(path)).text();

interface Month {
  readonly href: string;
  /** What its link says, the hidden words with it, the days without. */
  readonly says: string;
  readonly marked: readonly number[];
  readonly gone: readonly number[];
  readonly days: number;
}

/** The small months of a page, by name. */
function year(text: string): Map<string, Month> {
  const ul = /<ul class="year">(.*?)<\/ul>/s.exec(text)?.[1] ?? "";
  return new Map(
    [
      ...ul.matchAll(
        /<li><a href="([^"]+)">(.*?)<span class="ds" aria-hidden="true">(.*?)<\/span><\/a><\/li>/gs,
      ),
    ].map(([, href = "", words = "", ds = ""]) => {
      const says = words.replace(/<[^>]+>/g, "");
      const days = [...ds.matchAll(/<i(?: class="([^"]*)")?[^>]*>(\d+)<\/i>/g)].map((d) => ({
        looks: (d[1] ?? "").split(" "),
        n: Number(d[2]),
      }));
      const of = (look: string) => days.filter((d) => d.looks.includes(look)).map((d) => d.n);
      return [
        says.split(",")[0] ?? "",
        {
          href: href.replaceAll("&amp;", "&"),
          says,
          marked: of("on"),
          gone: of("gone"),
          days: days.length,
        },
      ];
    }),
  );
}
/** The months with anything on, and their days. */
const full = (text: string) =>
  Object.fromEntries(
    [...year(text)].filter(([, m]) => m.marked.length > 0).map(([n, m]) => [n, m.marked]),
  );

/** The days one month's calendar on a page has something on, those beside the month left out. */
const inCalendar = (text: string, month: string) =>
  [...text.matchAll(/data-pick="([0-9-]+)"[^>]*><b>\d+<\/b><span class="marks">/g)]
    .map((m) => m[1] ?? "")
    .filter((d) => d.startsWith(month))
    .map((d) => Number(d.slice(8)));

it("draws twelve months from this one, each a link to itself in Calendar; nothing is written", async () => {
  const { b, id } = await ann();
  await mine(b, id, "Camp", "2027-07-02", "2027-07-05");
  await mine(b, id, "Dinner", "2027-07-20T19:00", "2027-07-20T21:00");
  await mine(b, id, "Gig", "2027-02-03T19:00", "2027-02-03T21:00");
  const before = b.writes;
  const text = await page(b, "/?view=year");
  expect(b.writes).toBe(before);
  expect(text).toContain('<div data-views="homeView" data-chosen>');
  expect(text).toContain('<a href="/?view=year" data-show="year" aria-current="true">');
  expect(text).toContain('<div data-view="list" hidden>');
  expect(text).toContain('<div data-view="calendar" hidden>');
  expect(text).toContain('<div data-view="year"><p class="muted">');

  const months = year(text);
  expect([...months.keys()]).toEqual([
    "December 2026",
    "January 2027",
    "February 2027",
    "March 2027",
    "April 2027",
    "May 2027",
    "June 2027",
    "July 2027",
    "August 2027",
    "September 2027",
    "October 2027",
    "November 2027",
  ]);
  expect([...months.values()].map((m) => m.days)).toEqual([
    31, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30,
  ]);
  expect(months.get("July 2027")).toMatchObject({
    href: "/?view=calendar&m=2027-07",
    says: "July 2027, 4 days with something on",
    marked: [2, 3, 4, 20],
  });
  expect(months.get("February 2027")?.says).toBe("February 2027, 1 day with something on");
  expect(months.get("March 2027")?.says).toBe("March 2027, nothing on");
  expect(await page(b, "/?view=calendar&m=2027-07")).toContain("<strong>July 2027</strong>");
});

it("the list is still what opens, the year there for the script, hidden", async () => {
  const { b } = await ann();
  const { text } = await home(b);
  expect(text).toContain('<a href="/?view=year" data-show="year" aria-current="false">');
  expect(text).toContain('<div data-view="list">');
  expect(text).toContain('<div data-view="year" hidden>');
  // The script that keeps the choice runs before the one that asks Google.
  const on = await page((await ann([["Tea", "20261228T150000", "20261228T160000"]])).b, "/");
  expect(on.indexOf("localStorage")).toBeLessThan(on.indexOf("WhenDoWeWhatsOnBusy"));
});

it("mutes the days before today, which say what was on them, and marks today", async () => {
  const { b, id } = await ann();
  await mine(b, id, "Pottery", "2026-12-02T18:00", "2026-12-02T20:00", "FREQ=WEEKLY;COUNT=5");
  const text = await page(b, "/?view=year");
  const december = year(text).get("December 2026");
  expect(december?.gone).toEqual([...Array(24).keys()].map((d) => d + 1));
  expect(december?.marked).toEqual([2, 9, 16, 23, 30]);
  // 1 December is a Tuesday, the second of a week that begins on Monday.
  expect(text).toContain(
    '<i class="gone" style="grid-column:2">1</i><i class="on gone">2</i><i class="gone">3</i>',
  );
  expect(text).toContain('<i class="gone">24</i><i class="now">25</i><i>26</i>');
  expect(year(text).get("January 2027")?.gone).toEqual([]);
});

it("Your events marks what its calendar has: yours, options, what you saved, and 14 days of what you follow", async () => {
  const { b, csrf, id } = await ann([
    ["Tea", "20270105T150000", "20270105T160000"],
    ["Ball", "20270304T190000", "20270304T230000"], // past the 14 days
  ]);
  const bob = (await findOrCreatePerson(b.storage, "bob@example.org", { now: NOW })).id;
  await mine(b, id, "Practice", "2027-09-01T07:00", "2027-09-01T08:00", "FREQ=DAILY");
  await createPollThread(b.storage, {
    creatorId: id,
    group: null,
    fields: { title: "Hike", description: null, location: null, allDay: true, tzid: null },
    candidates: [{ startLocal: "2027-04-03", endLocal: "2027-04-05" }],
    people: [bob],
    now: NOW,
  });
  await save(b, csrf, "Summer fest", "2027-06-12");
  const text = await page(b, "/?view=year");
  const upTo = (n: number) => [...Array(n).keys()].map((d) => d + 1);
  expect(full(text)).toEqual({
    "January 2027": [5],
    "April 2027": [3, 4],
    "June 2027": [12],
    // A daily one, to the very end: more dates than a month's calendar is ever asked for.
    "September 2027": upTo(30),
    "October 2027": upTo(31),
    "November 2027": upTo(30),
  });
  for (const m of year(text).values())
    expect(inCalendar(await page(b, m.href), m.href.slice(-7))).toEqual(m.marked);

  const onlyMine = await page(b, "/?show=mine&view=year");
  expect(full(onlyMine)).not.toHaveProperty("January 2027");
  expect(full(onlyMine)).not.toHaveProperty("June 2027");
  expect(onlyMine).toContain('<a href="/?show=mine&amp;view=year" data-show="year"');
  expect(year(onlyMine).get("April 2027")?.href).toBe("/?show=mine&view=calendar&m=2027-04");
});

const YEAR: readonly Zoned[] = [
  ["Tea", "20270105T150000", "20270105T160000"],
  ["Ball", "20270304T190000", "20270304T230000"],
  ["Class", "20270311T190000", "20270311T200000"],
  ["Residency", "20270830T100000", "20270902T180000"],
  ["Concert", "20271130T190000", "20271201T010000"],
  ["Next winter", "20271202T190000", "20271202T220000"],
];

it("What's on marks the whole year, what clashes left out, and its links keep the settings", async () => {
  const { b, csrf, id } = await ann(YEAR);
  await mine(b, id, "Dinner", "2027-03-11T18:00", "2027-03-11T20:00");
  await mine(b, id, "Away", "2027-05-08T19:00", "2027-05-08T23:00");
  await save(b, csrf, "Open air", "2027-05-08"); // it clashes, and stays (rc76)
  const before = b.writes;
  const text = await page(b, `${WHATS_ON_VIEW}&view=year`);
  expect(b.writes).toBe(before);
  const free = {
    "January 2027": [5],
    "March 2027": [4],
    "May 2027": [8],
    "August 2027": [30, 31],
    "September 2027": [1, 2],
    "November 2027": [30],
  };
  expect(full(text)).toEqual(free);
  // What each month opens has the same days on it.
  for (const m of year(text).values())
    expect(inCalendar(await page(b, m.href), m.href.slice(-7))).toEqual(m.marked);

  const all = await page(b, `${WHATS_ON_VIEW}&clashes=1&around=1&view=year`);
  expect(full(all)).toEqual({ ...free, "March 2027": [4, 11] });
  expect(year(all).get("March 2027")?.href).toBe(
    "/?show=on&clashes=1&around=1&view=calendar&m=2027-03",
  );
  // And the settings keep the view.
  expect(all).toContain('<a href="/?show=on&amp;around=1&amp;view=year">Hide what clashes</a>');
  expect(all).toContain(
    '<a href="/?show=on&amp;clashes=1&amp;known=1&amp;around=1&amp;view=year">With people I know</a>',
  );
  expect(all).toContain(
    `<a href="/?show=on&amp;clashes=1&amp;view=year">Hide what's around here</a>`,
  );
});

it("What's on says how far the year goes, and nothing of the days' list", async () => {
  const { b } = await ann([["Ball", "20270304T190000", "20270304T230000"]]);
  const text = await page(b, `${WHATS_ON_VIEW}&view=year`);
  expect(text).toContain(
    '<span data-view="list calendar" hidden>From now to the end of January</span><span data-view="year">From now to the end of November 2027</span>, from the calendars',
  );
  expect(text).toContain('<div data-view="list calendar" hidden><p class="muted" data-none>');
});

it("one month's page has no year, and its icon leads to the page that has", async () => {
  const { b } = await ann(YEAR);
  const march = await page(b, `${WHATS_ON_VIEW}&clashes=1&m=2027-03`);
  expect(march).toContain(
    '<a href="/?show=on&amp;clashes=1&amp;view=year" data-show="year" aria-current="false">',
  );
  expect(march).not.toContain('data-view="year"');
  expect(march).toContain('<div data-view="list">');
  // A month beside the year in a link means nothing.
  const both = await page(b, `${WHATS_ON_VIEW}&view=year&m=2027-03&day=2027-03-04`);
  expect(both).toContain("<h1>What's on</h1>");
  expect(year(both).size).toBe(12);
});

it("at a month's edge, a day is each one's own, whatever its zone", async () => {
  const { b, id } = await ann([
    ["Eve", "20270131T200000", "20270131T220000", "America/New_York"], // 1 February in UTC
    ["Dawn", "20270301T080000", "20270301T090000", "Pacific/Auckland"], // 28 February in UTC
    ["Last", "20271130T220000", "20271130T230000", "America/New_York"], // 1 December in UTC
    ["Until midnight", "20270430T200000", "20270501T000000"],
    ["After it", "20270630T200000", "20270701T003000"],
  ]);
  const days = {
    "January 2027": [31],
    "March 2027": [1],
    "April 2027": [30],
    "June 2027": [30],
    "July 2027": [1],
    "November 2027": [30],
  };
  expect(full(await page(b, `${WHATS_ON_VIEW}&view=year`))).toEqual(days);
  await mine(b, id, "Party", "2027-08-31T22:00", "2027-09-01T02:00");
  expect(full(await page(b, "/?view=year"))).toEqual({
    "August 2027": [31],
    "September 2027": [1],
  });
});

it("says that Google's busy times aren't counted, where there is a Google to count", async () => {
  const { b, id } = await ann(YEAR);
  const me = {
    personId: id,
    email: "ann@example.org",
    sessionId: "s",
    sessionToken: "t",
    csrfToken: "c",
    deletesAt: null,
    reconnect: null,
  };
  const deps = { storage: b.storage, now: () => NOW, publicBaseUrl: "https://whendowe.example" };
  const draw = async (show: "all" | "on", google: boolean, view: "year" | null) =>
    (
      await homeList(deps, me, {
        show,
        google,
        view,
        clashes: false,
        known: false,
        around: false,
        went: null,
      })
    ).value;
  for (const show of ["all", "on"] as const) {
    const text = await draw(show, true, "year");
    expect(text).toMatch(new RegExp(`<div data-view="year"><p class="muted">[^<]*${GOOGLE}</p>`));
    // Said once, script or none.
    expect(text).not.toContain("<noscript>");
    expect(await draw(show, false, "year")).not.toContain(GOOGLE);
  }
  expect(await draw("on", true, null)).toContain("<noscript>");
});

it("marks exactly the days daysOf gives, however many times there are and however long", () => {
  const first = "2027-01-01";
  const last = "2027-12-31";
  const pad = (n: number) => String(n).padStart(2, "0");
  const times = [...Array(40).keys()].map((n) => ({
    when: {
      allDay: n % 3 === 0,
      startLocal: `20${n % 9 === 0 ? 26 : 27}-${pad((n % 12) + 1)}-${pad(((n * 7) % 28) + 1)}${n % 3 === 0 ? "" : "T19:00"}`,
      endLocal: `2027-${pad(Math.min(12, (n % 12) + (n % 4 === 0 ? 2 : 1)))}-${pad(((n * 7) % 28) + 1)}${n % 3 === 0 ? "" : n % 5 === 0 ? "T00:00" : "T21:00"}`,
      tzid: null,
    },
  }));
  const on = new Set(times.flatMap((t) => daysOf(t.when, first, last)));
  const marked = daysMarked(times, first, last);
  expect(marked).toHaveLength(365);
  expect(marked.filter((x) => x)).toHaveLength(on.size);
  marked.forEach((x, i) => {
    const day = new Date(Date.UTC(2027, 0, i + 1)).toISOString().slice(0, 10);
    expect(x, day).toBe(on.has(day));
  });
  // From a day on, for one that began before now; and nothing on days it isn't on.
  const long = { allDay: true, startLocal: "2026-12-01", endLocal: "2027-01-04", tzid: null };
  expect(daysMarked([{ when: long, from: "2027-01-02" }], first, "2027-01-05")).toEqual([
    false,
    true,
    true,
    false,
    false,
  ]);
  expect(daysMarked([{ when: long, from: "2027-01-04" }], first, "2027-01-05")).not.toContain(true);
});

it("a leap year's February has its 29th, and the month after begins on its own day", () => {
  const marked = daysMarked(
    [{ when: { allDay: true, startLocal: "2028-02-29", endLocal: "2028-03-02", tzid: null } }],
    "2028-02-01",
    "2029-01-31",
  );
  const text = yearCalendar({
    today: "2028-02-10",
    marked,
    href: (m) => `/?view=calendar&m=${m}`,
    google: false,
  }).value;
  expect(full(text)).toEqual({ "February 2028": [29], "March 2028": [1] });
  expect(year(text).get("February 2028")?.days).toBe(29);
});
