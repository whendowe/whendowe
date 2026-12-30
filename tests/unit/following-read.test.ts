// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import {
  descriptionText,
  feedRule,
  KEEP_DAYS,
  MAX_KEPT,
  readFeed,
} from "../../src/following/read.js";

// Reading a followed calendar (DESIGN §10 rc56/rc57) on feeds written by hand. The shapes are
// the ones a real Google public calendar uses: UTC times, TZID times, dates, weekly series
// with WKST and a UTC UNTIL, EXDATEs, and dates of a series moved or cancelled.

const NOW = "2026-11-21T12:00:00Z"; // a Saturday; Prague is UTC+1

const feed = (...events: string[][]) =>
  [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "X-WR-CALNAME:Swing school",
    "X-WR-TIMEZONE:Europe/Prague",
    ...events.flatMap((e) => ["BEGIN:VEVENT", ...e, "END:VEVENT"]),
    "END:VCALENDAR",
  ].join("\r\n");

const read = (text: string) => {
  const r = readFeed(text, NOW);
  if (!r.ok) throw new Error("unreadable");
  return r;
};

describe("readFeed — what a feed holds, in the window kept", () => {
  it("is unreadable when it isn't a calendar; an empty calendar is readable", () => {
    expect(readFeed("<html>not here</html>", NOW)).toEqual({ ok: false });
    expect(readFeed("", NOW)).toEqual({ ok: false });
    expect(read(feed())).toEqual({ ok: true, name: "Swing school", events: [], leftOut: 0 });
  });

  it("keeps a UTC time in the feed's own zone, and the fields as text", () => {
    const r = read(
      feed([
        "UID:a@example",
        "DTSTART:20261126T180000Z",
        "DTEND:20261126T210000Z",
        "SUMMARY:Social\\, with live band",
        "LOCATION:Studio\\; upstairs",
        "DESCRIPTION:Bring shoes\\nand water",
        "URL:https://swing.example/social",
      ]),
    );
    expect(r.events).toEqual([
      {
        uid: "a@example",
        title: "Social, with live band",
        location: "Studio; upstairs",
        description: "Bring shoes\nand water",
        url: "https://swing.example/social",
        startLocal: "2026-11-26T19:00:00",
        endLocal: "2026-11-26T22:00:00",
        tzid: "Europe/Prague",
        allDay: false,
        status: "confirmed",
      },
    ]);
  });

  it(`keeps what isn't over and starts within ${KEEP_DAYS} days; nothing past, nothing later`, () => {
    const at = (uid: string, start: string, end: string) => [
      `UID:${uid}`,
      `DTSTART:${start}`,
      `DTEND:${end}`,
      "SUMMARY:x",
    ];
    const r = read(
      feed(
        at("past", "20261120T180000Z", "20261120T200000Z"),
        at("under-way", "20261121T110000Z", "20261121T130000Z"),
        at("ended-now", "20261121T100000Z", "20261121T120000Z"),
        at("last-in", "20271122T115900Z", "20271122T130000Z"),
        at("too-far", "20271122T120000Z", "20271122T130000Z"),
      ),
    );
    expect(r.events.map((e) => e.uid)).toEqual(["under-way", "last-in"]);
  });

  it("reads TZID times, dates and floating times; an end comes from DURATION or a default", () => {
    const r = read(
      feed(
        ["UID:tz", "DTSTART;TZID=Europe/London:20261201T190000", "DURATION:PT1H30M", "SUMMARY:a"],
        ["UID:day", "DTSTART;VALUE=DATE:20261205", "SUMMARY:b"],
        ["UID:float", "DTSTART:20261206T100000", "SUMMARY:c"],
      ),
    );
    expect(r.events.map((e) => [e.uid, e.startLocal, e.endLocal, e.tzid, e.allDay])).toEqual([
      ["tz", "2026-12-01T19:00:00", "2026-12-01T20:30:00", "Europe/London", false],
      ["day", "2026-12-05T00:00:00", "2026-12-06T00:00:00", null, true],
      ["float", "2026-12-06T10:00:00", "2026-12-06T10:00:00", null, false],
    ]);
  });

  it("a DTEND in another zone is kept in the start's", () => {
    const r = read(
      feed([
        "UID:x",
        "DTSTART;TZID=Europe/Prague:20261201T190000",
        "DTEND;TZID=Europe/London:20261201T200000",
        "SUMMARY:x",
      ]),
    );
    expect(r.events[0]?.endLocal).toBe("2026-12-01T21:00:00");
  });

  it("expands a weekly series with WKST and a UTC UNTIL, less its EXDATEs, with dates moved and cancelled", () => {
    const r = read(
      feed(
        [
          "UID:class",
          "DTSTART;TZID=Europe/Prague:20260901T190000",
          "DTEND;TZID=Europe/Prague:20260901T203000",
          "RRULE:FREQ=WEEKLY;WKST=MO;UNTIL=20261222T180000Z;BYDAY=TU",
          "EXDATE;TZID=Europe/Prague:20261201T190000",
          "SUMMARY:Lindy 2",
        ],
        [
          "UID:class",
          "RECURRENCE-ID;TZID=Europe/Prague:20261208T190000",
          "DTSTART;TZID=Europe/Prague:20261210T200000",
          "DTEND;TZID=Europe/Prague:20261210T213000",
          "SUMMARY:Lindy 2 (moved)",
        ],
        [
          "UID:class",
          "RECURRENCE-ID:20261215T180000Z",
          "DTSTART;TZID=Europe/Prague:20261215T190000",
          "DTEND;TZID=Europe/Prague:20261215T203000",
          "STATUS:CANCELLED",
          "SUMMARY:Lindy 2",
        ],
      ),
    );
    expect(r.events.map((e) => [e.uid, e.startLocal, e.status, e.title])).toEqual([
      ["class/2026-11-24T19:00:00", "2026-11-24T19:00:00", "confirmed", "Lindy 2"],
      ["class/2026-12-08T19:00:00", "2026-12-10T20:00:00", "confirmed", "Lindy 2 (moved)"],
      ["class/2026-12-15T19:00:00", "2026-12-15T19:00:00", "cancelled", "Lindy 2"],
      ["class/2026-12-22T19:00:00", "2026-12-22T19:00:00", "confirmed", "Lindy 2"],
    ]);
  });

  it("unfolds lines, reads a quoted parameter with a colon, and ignores an alarm's fields", () => {
    const text = [
      "BEGIN:VCALENDAR",
      "BEGIN:VEVENT",
      "UID:fold",
      'DTSTART;X-NOTE="a:b";TZID=Europe/Prague:20261201T190000',
      "SUMMARY:A very long ti",
      " tle, folded",
      "BEGIN:VALARM",
      "SUMMARY:Not the title",
      "END:VALARM",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\n");
    const r = read(text);
    expect(r.name).toBeNull();
    expect(r.events.map((e) => [e.title, e.startLocal])).toEqual([
      ["A very long title, folded", "2026-12-01T19:00:00"],
    ]);
  });

  it("leaves out and counts an event it can't read; a feed with nothing readable is unreadable", () => {
    const good = ["UID:good", "DTSTART:20261201T180000Z", "SUMMARY:ok"];
    const bad = [
      ["UID:zone", "DTSTART;TZID=Mars/Olympus:20261201T190000", "SUMMARY:x"],
      ["UID:rdate", "DTSTART:20261201T180000Z", "RDATE:20261202T180000Z", "SUMMARY:x"],
      ["UID:rule", "DTSTART:20261201T180000Z", "RRULE:FREQ=MONTHLY;BYSETPOS=1", "SUMMARY:x"],
      ["DTSTART:20261201T180000Z", "SUMMARY:no uid"],
      ["UID:nostart", "SUMMARY:x"],
      ["UID:backwards", "DTSTART:20261201T180000Z", "DTEND:20261201T170000Z", "SUMMARY:x"],
      ["UID:kinds", "DTSTART;VALUE=DATE:20261201", "DTEND:20261201T170000Z", "SUMMARY:x"],
      ["UID:nodate", "DTSTART:20261301T180000Z", "SUMMARY:x"],
      [
        "UID:range",
        "RECURRENCE-ID;RANGE=THISANDFUTURE:20261201T180000Z",
        "DTSTART:20261201T180000Z",
      ],
    ];
    const r = read(feed(good, ...bad));
    expect(r.events.map((e) => e.uid)).toEqual(["good"]);
    expect(r.leftOut).toBe(bad.length);
    expect(readFeed(feed(...bad), NOW)).toEqual({ ok: false });
  });

  it("keeps only a web link, and a title-less event as an empty title", () => {
    const r = read(feed(["UID:x", "DTSTART:20261201T180000Z", "URL:javascript:alert(1)"]));
    expect(r.events[0]).toMatchObject({ title: "", url: null });
  });

  it("a date named twice keeps the first", () => {
    const e = (title: string) => ["UID:twice", "DTSTART:20261201T180000Z", `SUMMARY:${title}`];
    expect(read(feed(e("first"), e("second"))).events.map((x) => x.title)).toEqual(["first"]);
  });
});

// Found by tests/property/following-read.property.test.ts against ical.js, shrunk, pinned.
describe("readFeed — series as RFC 5545 has them", () => {
  const at = (now: string, text: string) => {
    const r = readFeed(text, now);
    if (!r.ok) throw new Error("unreadable");
    return r.events.map((e) => [e.uid, e.startLocal, e.status]);
  };

  it("a series given in UTC repeats in UTC: across a change of clocks, its local time moves", () => {
    const text = feed([
      "UID:u",
      "DTSTART:20270321T230000Z",
      "DTEND:20270321T233000Z",
      "RRULE:FREQ=WEEKLY;COUNT=2",
    ]);
    // Midnight in Prague, then 01:00 once summer time starts on 28 March.
    expect(at("2027-03-01T12:00:00Z", text)).toEqual([
      ["u/2027-03-21T23:00:00", "2027-03-22T00:00:00", "confirmed"],
      ["u/2027-03-28T23:00:00", "2027-03-29T01:00:00", "confirmed"],
    ]);
  });

  it("an override counts only for a date its series has: past its end, or deleted, it names nothing", () => {
    const series = [
      "UID:s",
      "DTSTART;TZID=Europe/Prague:20261201T190000",
      "RRULE:FREQ=WEEKLY;COUNT=2",
      "EXDATE;TZID=Europe/Prague:20261208T190000",
    ];
    const override = (date: string) => [
      "UID:s",
      `RECURRENCE-ID;TZID=Europe/Prague:${date}T190000`,
      `DTSTART;TZID=Europe/Prague:${date}T200000`,
    ];
    expect(at(NOW, feed(series, override("20261215"), override("20261208")))).toEqual([
      ["s/2026-12-01T19:00:00", "2026-12-01T19:00:00", "confirmed"],
    ]);
  });

  it("a date at a time the clocks skip keeps its wall clock, at the offset before the change", () => {
    // 02:00 on 28 March 2027 doesn't exist in Prague; RFC 5545 §3.3.5 reads it at +01:00.
    const r = readFeed(
      feed([
        "UID:gap",
        "DTSTART;TZID=Europe/Prague:20270321T020000",
        "DTEND;TZID=Europe/Prague:20270321T030000",
        "RRULE:FREQ=WEEKLY;COUNT=2",
      ]),
      "2027-03-20T00:00:00Z",
    );
    if (!r.ok) throw new Error("unreadable");
    expect(r.events.map((e) => [e.startLocal, e.tzid])).toEqual([
      ["2027-03-21T02:00:00", "Europe/Prague"],
      ["2027-03-28T02:00:00", "Europe/Prague"],
    ]);
  });

  it("an override with no series in the feed stands alone", () => {
    const lone = [
      "UID:lone",
      "RECURRENCE-ID;TZID=Europe/Prague:20261208T190000",
      "DTSTART;TZID=Europe/Prague:20261209T190000",
    ];
    expect(at(NOW, feed(lone))).toEqual([
      ["lone/2026-12-08T19:00:00", "2026-12-09T19:00:00", "confirmed"],
    ]);
  });
});

describe("readFeed — the hour that comes twice, the night the clocks go back", () => {
  // Prague, 31 October 2027: 02:00–03:00 is first UTC+2 (00:00Z), then UTC+1 (01:00Z).
  const kept = (start: string, end: string, ...rest: string[]) =>
    read(feed(["UID:a", `DTSTART:${start}`, `DTEND:${end}`, "SUMMARY:Night", ...rest])).events.map(
      (e) => [e.startLocal, e.endLocal, e.tzid],
    );

  it("one in the second of the two hours is kept there, not an hour early", () => {
    expect(kept("20271031T010000Z", "20271031T020000Z")).toEqual([
      ["2027-10-31T02:00:00", "2027-10-31T03:00:00", "Etc/GMT-1"],
    ]);
    // No length: still its own moment.
    expect(kept("20271031T013000Z", "20271031T013000Z")).toEqual([
      ["2027-10-31T02:30:00", "2027-10-31T02:30:00", "Etc/GMT-1"],
    ]);
  });

  it("one from the first into the second keeps its length, and never ends before it starts", () => {
    expect(kept("20271031T004500Z", "20271031T011500Z")).toEqual([
      ["2027-10-31T02:45:00", "2027-10-31T03:15:00", "Etc/GMT-2"],
    ]);
    expect(kept("20271031T003000Z", "20271031T013000Z")).toEqual([
      ["2027-10-31T02:30:00", "2027-10-31T03:30:00", "Etc/GMT-2"],
    ]);
  });

  it("the rest of the night stays in the calendar's own zone", () => {
    expect(kept("20271031T000000Z", "20271031T003000Z")).toEqual([
      ["2027-10-31T02:00:00", "2027-10-31T02:30:00", "Europe/Prague"],
    ]);
    expect(kept("20271030T200000Z", "20271031T010000Z")).toEqual([
      ["2027-10-30T22:00:00", "2027-10-31T02:00:00", "Europe/Prague"],
    ]);
    expect(kept("20271031T020000Z", "20271031T030000Z")).toEqual([
      ["2027-10-31T03:00:00", "2027-10-31T04:00:00", "Europe/Prague"],
    ]);
  });

  it("a series moves only that date (found by the nightly run, 2026-12-27)", () => {
    const dates = kept("20270207T010000Z", "20270207T010000Z", "RRULE:FREQ=WEEKLY");
    expect(dates.filter(([, , zone]) => zone !== "Europe/Prague")).toEqual([
      ["2027-10-31T02:00:00", "2027-10-31T02:00:00", "Etc/GMT-1"],
    ]);
    expect(dates).toContainEqual(["2027-10-24T03:00:00", "2027-10-24T03:00:00", "Europe/Prague"]);
    expect(dates).toContainEqual(["2027-11-07T02:00:00", "2027-11-07T02:00:00", "Europe/Prague"]);
  });

  it("west of Greenwich, at Greenwich, and where the offset isn't whole hours", () => {
    const at = (zone: string, start: string, end: string) =>
      read(
        feed(["UID:a", `DTSTART:${start}`, `DTEND:${end}`, "SUMMARY:Night"]).replace(
          "X-WR-TIMEZONE:Europe/Prague",
          `X-WR-TIMEZONE:${zone}`,
        ),
      ).events.map((e) => [e.startLocal, e.tzid]);
    expect(at("America/New_York", "20271107T063000Z", "20271107T073000Z")).toEqual([
      ["2027-11-07T01:30:00", "Etc/GMT+5"],
    ]);
    expect(at("Europe/London", "20271031T013000Z", "20271031T023000Z")).toEqual([
      ["2027-10-31T01:30:00", "UTC"],
    ]);
    // 7 November 2027, 01:30 twice in St John's: UTC−2:30, then UTC−3:30.
    expect(at("America/St_Johns", "20271107T050000Z", "20271107T060000Z")).toEqual([
      ["2027-11-07T05:00:00", "UTC"],
    ]);
  });
});

describe("feedRule — a feed's rule in the recurrence subset, where it means the same", () => {
  it("drops WKST when it can't move a date, and turns a UTC UNTIL into wall clock", () => {
    expect(feedRule("FREQ=WEEKLY;WKST=MO;UNTIL=20261222T180000Z;BYDAY=TU", "Europe/Prague")).toBe(
      "FREQ=WEEKLY;UNTIL=20261222T190000;BYDAY=TU",
    );
    expect(feedRule("FREQ=WEEKLY;WKST=SU;INTERVAL=1;BYDAY=TU,TH", null)).toBe(
      "FREQ=WEEKLY;INTERVAL=1;BYDAY=TU,TH",
    );
    expect(feedRule("FREQ=MONTHLY;WKST=MO;BYDAY=1SA", null)).toBe("FREQ=MONTHLY;BYDAY=1SA");
  });

  it("keeps WKST where it can move a date — and then the subset refuses it", () => {
    expect(() => feedRule("FREQ=WEEKLY;WKST=SU;INTERVAL=2;BYDAY=TU,SU", null)).toThrow();
    expect(() => feedRule("FREQ=WEEKLY;BYMONTH=3", null)).toThrow();
  });

  it("drops the day of a year or a month the series starts on, which says nothing more", () => {
    const christmas = { month: 12, day: 25 };
    const rule = (text: string) => feedRule(text, null, christmas);
    expect(rule("FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=25")).toBe("FREQ=YEARLY");
    expect(rule("FREQ=YEARLY;BYMONTH=12;INTERVAL=2")).toBe("FREQ=YEARLY;INTERVAL=2");
    expect(rule("FREQ=MONTHLY;BYMONTHDAY=25;COUNT=3")).toBe("FREQ=MONTHLY;COUNT=3");
    for (const other of [
      "FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=24", // not the day it starts on
      "FREQ=YEARLY;BYMONTH=11;BYMONTHDAY=25",
      "FREQ=YEARLY;BYMONTHDAY=25", // the 25th of every month
      "FREQ=YEARLY;BYMONTH=12;BYDAY=4FR", // December's 4th Friday, not the year's
      "FREQ=MONTHLY;BYMONTHDAY=25;BYDAY=FR", // a 25th that is a Friday
      "FREQ=MONTHLY;BYMONTHDAY=25,26",
      "FREQ=MONTHLY;BYMONTHDAY=-7",
      "FREQ=MONTHLY;BYMONTH=12;BYMONTHDAY=25", // December alone
      "FREQ=DAILY;BYMONTHDAY=25",
    ])
      expect(() => rule(other), other).toThrow();
  });

  it("reads a holiday and a bill written so, on their days", () => {
    const day = (uid: string, start: string, rule: string) => [
      `UID:${uid}`,
      `DTSTART;VALUE=DATE:${start}`,
      `RRULE:${rule}`,
      `SUMMARY:${uid}`,
    ];
    const r = read(
      feed(
        day("christmas", "20101225", "FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=25"),
        day("rent", "20260831", "FREQ=MONTHLY;BYMONTHDAY=31;UNTIL=20270401"),
      ),
    );
    expect(r.leftOut).toBe(0);
    expect(r.events.map((e) => [e.title, e.startLocal.slice(0, 10)])).toEqual([
      ["christmas", "2026-12-25"],
      ["rent", "2026-12-31"],
      ["rent", "2027-01-31"],
      ["rent", "2027-03-31"],
    ]);
  });
});

// What mutation testing showed the cases above leave open (Stryker, F1).
describe("readFeed — the edges of reading", () => {
  const titles = (text: string) => read(text).events.map((e) => e.title);
  const ev = (...lines: string[]) => ["UID:x", "DTSTART:20261201T180000Z", ...lines];

  it("reads a continued first line, a tab continuation, bare CR line ends and blank lines", () => {
    const text = [
      "",
      "BEGIN:VCAL",
      " ENDAR",
      "BEGIN:VEVENT",
      "UID:x",
      "DTSTART:20261201T180000Z",
      "SUMMARY:Tab",
      "\tbed",
      "",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r");
    expect(titles(text)).toEqual(["Tabbed"]);
  });

  it("skips a line that isn't one: no colon, no name, a parameter with no value, a broken quote", () => {
    const r = read(
      feed(
        ev(
          "GARBAGE",
          ":no name",
          "SUMMARY;X:wrong",
          'SUMMARY;X="open:wrong',
          'SUMMARY;X="a"b:wrong',
          "LOCATION;X=no colon",
          "SUMMARY:Right",
        ),
      ),
    );
    expect(r.events.map((e) => [e.title, e.location])).toEqual([["Right", null]]);
  });

  it("reads a quoted TZID, and a parameter after another", () => {
    const r = read(
      feed([
        "UID:q",
        'DTSTART;VALUE=DATE-TIME;TZID="Europe/London":20261201T190000',
        "SUMMARY;LANGUAGE=en:Q",
      ]),
    );
    expect(r.events.map((e) => [e.title, e.tzid, e.startLocal])).toEqual([
      ["Q", "Europe/London", "2026-12-01T19:00:00"],
    ]);
  });

  it("reads \\N as a line break, trims text, keeps blank text as none, and caps it", () => {
    const r = read(
      feed(
        ev(
          `SUMMARY:  ${"t".repeat(400)}  `,
          "LOCATION:   ",
          "DESCRIPTION:one\\Ntwo",
          "URL: http://club.example/x ",
        ),
      ),
    );
    expect(r.events[0]).toMatchObject({
      title: "t".repeat(300),
      location: null,
      description: "one\ntwo",
      url: "http://club.example/x",
    });
  });

  it("keeps no link that isn't one", () => {
    expect(read(feed(ev("URL:not a link"))).events[0]?.url).toBeNull();
  });

  it("keeps a link up to 2000 characters, and none longer", () => {
    const long = (n: number) =>
      `https://club.example/${"x".repeat(n - "https://club.example/".length)}`;
    expect(read(feed(ev(`URL:${long(2000)}`))).events[0]?.url).toBe(long(2000));
    expect(read(feed(ev(`URL:${long(2001)}`))).events[0]?.url).toBeNull();
  });

  it("a bare 8-digit start is a date; VALUE=DATE on a time, or a date that doesn't exist, is left out", () => {
    const r = read(
      feed(
        ["UID:bare", "DTSTART:20261205", "SUMMARY:bare"],
        ["UID:mixed", "DTSTART;VALUE=DATE:20261205T100000", "SUMMARY:x"],
        ["UID:feb30", "DTSTART;VALUE=DATE:20270230", "SUMMARY:x"],
        ["UID:bad", "DTSTART:2026-12-05T10:00", "SUMMARY:x"],
      ),
    );
    expect(r.events.map((e) => [e.uid, e.allDay])).toEqual([["bare", true]]);
    expect(r.leftOut).toBe(3);
  });

  it("reads a leap second as the second before it", () => {
    expect(read(feed(["UID:leap", "DTSTART:20261231T235960Z"])).events[0]?.startLocal).toBe(
      "2027-01-01T00:59:59",
    );
  });

  it("keeps a floating end, or a zoned end of a floating start, as it is written", () => {
    const r = read(
      feed(
        ["UID:a", "DTSTART;TZID=Europe/Prague:20261201T190000", "DTEND:20261201T210000"],
        ["UID:b", "DTSTART:20261202T190000", "DTEND;TZID=Europe/London:20261202T210000"],
      ),
    );
    expect(r.events.map((e) => [e.uid, e.endLocal])).toEqual([
      ["a", "2026-12-01T21:00:00"],
      ["b", "2026-12-02T21:00:00"],
    ]);
  });

  it("reads an all-day DTEND, a signed DURATION, and leaves out one that isn't", () => {
    const r = read(
      feed(
        ["UID:days", "DTSTART;VALUE=DATE:20261205", "DTEND;VALUE=DATE:20261207"],
        ["UID:plus", "DTSTART:20261201T180000Z", "DURATION:+PT2H"],
        ["UID:junk", "DTSTART:20261201T180000Z", "DURATION:two hours"],
      ),
    );
    expect(r.events.map((e) => [e.uid, e.endLocal])).toEqual([
      ["plus", "2026-12-01T21:00:00"],
      ["days", "2026-12-07T00:00:00"],
    ]);
    expect(r.leftOut).toBe(1);
  });

  it("trims a UID and STATUS; a UID of 500 characters is kept, 501 left out", () => {
    const r = read(
      feed(
        ["UID: spaced ", "DTSTART:20261201T180000Z", "STATUS: cancelled "],
        [`UID:${"u".repeat(500)}`, "DTSTART:20261202T180000Z"],
        [`UID:${"v".repeat(501)}`, "DTSTART:20261203T180000Z"],
        ["UID:   ", "DTSTART:20261203T180000Z"],
      ),
    );
    expect(r.events.map((e) => [e.uid.slice(0, 6), e.status])).toEqual([
      ["spaced", "cancelled"],
      ["uuuuuu", "confirmed"],
    ]);
    expect(r.leftOut).toBe(2);
  });

  it("an event with no length starting now is kept", () => {
    expect(read(feed(["UID:now", "DTSTART:20261121T120000Z"])).events).toHaveLength(1);
  });

  // Found by the nightly soak: the one-off was kept and the series' date dropped.
  it("a series' date with no length starting now is kept, one that started before is not", () => {
    const series = feed([
      "UID:s",
      "DTSTART:20261107T120000Z",
      "DTEND:20261107T120000Z",
      "SUMMARY:Bell",
      "RRULE:FREQ=WEEKLY;COUNT=4",
    ]);
    const starts = (now: string) => {
      const r = readFeed(series, now);
      if (!r.ok) throw new Error("unreadable");
      return r.events.map((e) => e.startLocal);
    };
    expect(starts(NOW)).toEqual(["2026-11-21T13:00:00", "2026-11-28T13:00:00"]);
    expect(starts("2026-11-21T12:00:00.001Z")).toEqual(["2026-11-28T13:00:00"]);
  });

  it("a series with no FREQ is left out, not a failure of the whole feed", () => {
    const r = read(feed(["UID:nofreq", "DTSTART:20261201T180000Z", "RRULE:BYDAY=TU"], ev()));
    expect(r.leftOut).toBe(1);
    expect(r.events).toHaveLength(1);
  });

  it("expands a floating series, with EXDATEs written with spaces", () => {
    const r = read(
      feed([
        "UID:float",
        "DTSTART:20261201T190000",
        "RRULE:FREQ=WEEKLY;COUNT=3",
        "EXDATE:20261208T190000, 20261215T190000",
      ]),
    );
    expect(r.events.map((e) => [e.uid, e.tzid])).toEqual([["float/2026-12-01T19:00:00", null]]);
  });

  it("an override of a single event names nothing; one moved past the window isn't kept", () => {
    const r = read(
      feed(
        ["UID:single", "DTSTART;TZID=Europe/Prague:20261201T190000", "SUMMARY:single"],
        [
          "UID:single",
          "RECURRENCE-ID;TZID=Europe/Prague:20261201T190000",
          "DTSTART;TZID=Europe/Prague:20261202T190000",
          "SUMMARY:override",
        ],
        ["UID:s", "DTSTART;TZID=Europe/Prague:20261201T190000", "RRULE:FREQ=WEEKLY;COUNT=2"],
        [
          "UID:s",
          "RECURRENCE-ID;TZID=Europe/Prague:20261208T190000",
          "DTSTART;TZID=Europe/Prague:20280601T190000",
        ],
      ),
    );
    expect(r.events.map((e) => [e.uid, e.title])).toEqual([
      ["s/2026-12-01T19:00:00", ""],
      ["single", "single"],
    ]);
  });

  it("an override given twice keeps the first", () => {
    const o = (title: string) => [
      "UID:s",
      "RECURRENCE-ID;TZID=Europe/Prague:20261201T190000",
      "DTSTART;TZID=Europe/Prague:20261201T200000",
      `SUMMARY:${title}`,
    ];
    const series = [
      "UID:s",
      "DTSTART;TZID=Europe/Prague:20261201T190000",
      "RRULE:FREQ=WEEKLY;COUNT=1",
    ];
    expect(titles(feed(series, o("first"), o("second")))).toEqual(["first"]);
  });

  it("orders by start, then by UID", () => {
    const r = read(
      feed(
        // In this order the sort has work to do: start first, then UID.
        ["UID:a", "DTSTART:20261201T180000Z"],
        ["UID:b", "DTSTART:20261201T180000Z"],
        ["UID:late", "DTSTART:20261203T180000Z"],
        ["UID:c", "DTSTART:20261201T180000Z"],
      ),
    );
    expect(r.events.map((e) => e.uid)).toEqual(["a", "b", "c", "late"]);
  });

  it("takes the feed's zone only when it is one, trimmed; else UTC", () => {
    const zoned = (zone: string) =>
      readFeed(
        [
          "BEGIN:VCALENDAR",
          `X-WR-TIMEZONE:${zone}`,
          "BEGIN:VEVENT",
          "UID:z",
          "DTSTART:20261201T180000Z",
          "END:VEVENT",
          "END:VCALENDAR",
        ].join("\r\n"),
        NOW,
      );
    const tz = (zone: string) => {
      const r = zoned(zone);
      return r.ok ? r.events[0]?.tzid : "unreadable";
    };
    expect(tz(" Europe/Prague ")).toBe("Europe/Prague");
    expect(tz("Mars/Olympus")).toBe("UTC");
    expect(tz("")).toBe("UTC");
  });

  it("takes events only from VEVENTs at the top, and the name only from the calendar", () => {
    const text = [
      "BEGIN:VCALENDAR",
      "X-WR-CALNAME:Club",
      "BEGIN:VTIMEZONE",
      "TZID:Europe/Prague",
      "BEGIN:STANDARD",
      "DTSTART:19701025T030000",
      "END:STANDARD",
      "END:VTIMEZONE",
      "begin:vevent",
      "UID:x",
      "X-WR-CALNAME:Not the name",
      "BEGIN:VALARM",
      "SUMMARY:Not the title",
      "END:VALARM",
      "SUMMARY:Title",
      "DTSTART:20261201T180000Z",
      "END:VEVENT",
      "BEGIN:VTODO ",
      "LOCATION:A todo's place",
      "BEGIN:VEVENT",
      "UID:nested",
      "DTSTART:20261201T180000Z",
      "END:VEVENT",
      "END:VTODO",
      "END:VCALENDAR",
    ].join("\r\n");
    const r = read(text);
    expect(r.name).toBe("Club");
    expect(r.events.map((e) => [e.title, e.location])).toEqual([["Title", null]]);
    expect(r.leftOut).toBe(0);
  });

  it(`keeps at most ${MAX_KEPT} events, the earliest, and counts the rest as left out`, () => {
    const daily = Array.from({ length: 40 }, (_, i) => [
      `UID:d${i}`,
      "DTSTART:20261121T180000Z",
      "RRULE:FREQ=DAILY",
    ]);
    const r = read(feed(...daily));
    expect(r.events).toHaveLength(MAX_KEPT);
    expect(r.leftOut).toBe(40 * KEEP_DAYS - MAX_KEPT);
    // Day by day, 40 a day: the 2000th is on the 50th day, 9 January.
    expect(r.events.at(-1)?.startLocal).toBe("2027-01-09T19:00:00");
  });
});

it("a series with no dates is never walked, and the rest of the feed is read", () => {
  const never = Array.from({ length: 20 }, (_, i) => [
    `UID:n${i}`,
    "DTSTART:20261123T180000Z", // a Monday
    "RRULE:FREQ=DAILY;INTERVAL=7;BYDAY=TU",
  ]);
  const r = read(feed(...never, ["UID:real", "DTSTART:20261201T180000Z"]));
  expect(r.events.map((e) => e.uid)).toEqual(["real"]);
});

describe("feedRule — the edges", () => {
  it("drops empty parts and a lowercase WKST, and keeps a local or date UNTIL as it is", () => {
    expect(feedRule("FREQ=WEEKLY;;wkst=MO;", null)).toBe("FREQ=WEEKLY");
    expect(feedRule("FREQ=WEEKLY;UNTIL=20261222", "Europe/Prague")).toBe(
      "FREQ=WEEKLY;UNTIL=20261222",
    );
    expect(feedRule("FREQ=WEEKLY;UNTIL=20261222T190000", "Europe/Prague")).toBe(
      "FREQ=WEEKLY;UNTIL=20261222T190000",
    );
  });

  it("drops WKST for a rule that isn't weekly, one with no INTERVAL, and one with one BYDAY", () => {
    expect(feedRule("FREQ=MONTHLY;INTERVAL=2;BYDAY=1MO,3MO;WKST=SU", null)).toBe(
      "FREQ=MONTHLY;INTERVAL=2;BYDAY=1MO,3MO",
    );
    expect(feedRule("FREQ=WEEKLY;BYDAY=TU,TH;WKST=SU", null)).toBe("FREQ=WEEKLY;BYDAY=TU,TH");
    expect(feedRule("FREQ=WEEKLY;INTERVAL=2;BYDAY=TU;WKST=SU", null)).toBe(
      "FREQ=WEEKLY;INTERVAL=2;BYDAY=TU",
    );
  });
});

describe("a description written as HTML, as Google Calendar's feeds carry it", () => {
  const one = (description: string) =>
    read(feed(["UID:h@example", "DTSTART:20261201T180000Z", `DESCRIPTION:${description}`]))
      .events[0]?.description;

  it("a link becomes its address, or its text and its address", () => {
    // As the dance school's feed has it: the address is the link's text.
    expect(
      one(
        'registrace zde: <a href="https://www.swingwings.cz/workshopy/">https://www.swingwings.cz/workshopy/</a>',
      ),
    ).toBe("registrace zde: https://www.swingwings.cz/workshopy/");
    expect(one('<a href="https://x.example/t?a=1&amp;b=2">Tickets</a> at the door')).toBe(
      "Tickets (https://x.example/t?a=1&b=2) at the door",
    );
    expect(descriptionText("<a href='https://x.example/'><b></b></a>")).toBe("https://x.example/");
  });

  it("line breaks, paragraphs and list items stay lines; other tags go; entities are decoded", () => {
    expect(descriptionText("Bring shoes<br>and water<br/><b>Free</b> &amp; open")).toBe(
      "Bring shoes\nand water\nFree & open",
    );
    expect(descriptionText("<p>One</p><p>Two</p><p></p><p></p><p>Three</p>")).toBe(
      "One\nTwo\n\nThree",
    );
    expect(descriptionText("<ul><li>Shoes</li><li>Water</li></ul>")).toBe("- Shoes\n- Water");
    expect(
      descriptionText("<span>&lt;b&gt; &quot;x&quot; &apos;y&apos;&nbsp;&#x1F600; &#65;</span>"),
    ).toBe("<b> \"x\" 'y' 😀 A");
  });

  it("what isn't an entity it knows stays as written", () => {
    expect(descriptionText("<i>a</i> &bogus; &#0; &#x110000; &amp")).toBe(
      "a &bogus; &#0; &#x110000; &amp",
    );
  });

  it("text with no such tag is left as written", () => {
    for (const text of ["a < b and <3", "x <y> z", "Tom & Jerry &amp; co", "<script>no</script>"])
      expect(descriptionText(text)).toBe(text);
  });

  it("is capped once it is plain text, and nothing left is none", () => {
    expect(one(`<b>${"x".repeat(5000)}</b>`)).toBe("x".repeat(4000));
    expect(one("<p></p><br>")).toBeNull();
  });
});

describe("a description written as HTML — the edges", () => {
  it("a link's text is trimmed; quotes of either kind; tags with attributes; spaces before a break", () => {
    expect(descriptionText('<a href="https://x.example/"> Tickets </a>')).toBe(
      "Tickets (https://x.example/)",
    );
    expect(descriptionText("<a target='_blank' href='https://x.example/'>here</a>")).toBe(
      "here (https://x.example/)",
    );
    expect(descriptionText('<ul><li class="x">Shoes</li></ul>')).toBe("- Shoes");
    expect(descriptionText("Shoes  <br>water \t<br>")).toBe("Shoes\nwater");
  });

  it("the highest code point is decoded, and one past it is not", () => {
    expect(descriptionText("<b>&#x10FFFF;|&#1114111;|&#x110000;|&#1114112;</b>")).toBe(
      `${String.fromCodePoint(0x10ffff)}|${String.fromCodePoint(0x10ffff)}|&#x110000;|&#1114112;`,
    );
  });
});

// A feed is a stranger's text, read on the thread that answers everyone. The test's own time limit
// is the check. Tags that never close, and spaces, were never slow: they are here to stay so.
describe("a feed made to be slow is read in time", () => {
  const event = (...lines: string[]) => ["UID:a", "DTSTART:20270105T190000", ...lines];

  it.each([
    ["links that never close", '<a href="x"'.repeat(1400)],
    ["one tag with many addresses", `<a${" href=''".repeat(1900)}`],
    ["opened links", '<a href="x">'.repeat(1300)],
    ["tags that never close", "<a ".repeat(5000)],
    ["spaces", " ".repeat(15000)],
  ])("a description of %s", (_, html) => {
    const r = read(feed(event(`DESCRIPTION:<br>${html}`)));
    expect(r.events.map((e) => e.uid)).toEqual(["a"]);
  });

  it("one line given 40,000 times", () => {
    const r = read(feed(event(...Array.from({ length: 40_000 }, () => "X-A:"))));
    expect(r.events).toHaveLength(1);
  });

  it("thousands of dates moved in one long series; the ones it has still count", () => {
    const old = ["UID:m", "DTSTART:20210801T190000", "RRULE:FREQ=DAILY"];
    const moved = Array.from({ length: 3000 }, (_, i) => [
      "UID:m",
      // Not at 19:00, so not a date of the series, but for the last.
      `RECURRENCE-ID:20261201T${i === 2999 ? "190000" : `18${String(i % 60).padStart(2, "0")}00`}`,
      "DTSTART:20261201T210000",
      `SUMMARY:${i}`,
    ]);
    const r = read(feed(old, ...moved));
    expect(r.events.filter((e) => e.title !== "").map((e) => e.title)).toEqual(["2999"]);
  });
});

describe("a description written as HTML — what is broken stays text", () => {
  it("a < that opens no tag, a link that never closes, and one inside another", () => {
    expect(descriptionText("1 < 2 <b>yes</b>")).toBe("1 < 2 yes");
    expect(descriptionText('<a href="https://x.example/">Tickets')).toBe("Tickets");
    expect(descriptionText('<a href="https://x.example/">a<br><a href="y">b</a> c')).toBe(
      "ab (https://x.example/) c",
    );
  });
});

describe("a calendar that arrives cut off is unreadable, so what was kept from it stays", () => {
  const whole = feed(["UID:a", "DTSTART:20261201T180000Z"], ["UID:b", "DTSTART:20261202T180000Z"]);

  it.each([
    ["in an event", whole.indexOf("DTSTART:20261202")],
    ["between events", whole.lastIndexOf("BEGIN:VEVENT")],
    ["before the first event", whole.indexOf("BEGIN:VEVENT")],
    ["in its last line", whole.length - 3],
  ])("%s", (_, at) => {
    expect(read(whole).events).toHaveLength(2);
    expect(readFeed(whole.slice(0, at), NOW)).toEqual({ ok: false });
  });

  it("one with blank lines or spaces after its end is whole", () => {
    expect(read(`${whole}  \r\n\r\n`).events).toHaveLength(2);
  });
});

describe("events long over or far ahead are passed by, and still count for what they are", () => {
  const coming = ["UID:real", "DTSTART:20261201T180000Z"];

  it("a date of one long over names nothing, and a second event with its UID isn't taken", () => {
    const over = ["UID:x", "DTSTART:20200101T180000Z", "DTEND:20200101T190000Z"];
    const moved = ["UID:x", "RECURRENCE-ID:20200101T180000Z", "DTSTART:20261202T180000Z"];
    const again = ["UID:x", "DTSTART:20261203T180000Z"];
    expect(read(feed(over, moved, again, coming)).events.map((e) => e.uid)).toEqual(["real"]);
  });

  it("a calendar of nothing else is readable", () => {
    const over = ["UID:x", "DTSTART:20200101T180000Z"];
    const ahead = ["UID:y", "DTSTART:20400101T180000Z"];
    expect(read(feed(over, ahead))).toMatchObject({ events: [], leftOut: 0 });
  });

  it("an old date moved to now is kept, unless its series had deleted it", () => {
    const series = ["UID:s", "DTSTART:20200106T180000Z", "RRULE:FREQ=WEEKLY;COUNT=5"];
    const moved = (day: string) => [
      "UID:s",
      `RECURRENCE-ID:${day}T180000Z`,
      "DTSTART:20261202T180000Z",
      `SUMMARY:${day}`,
    ];
    const deleted = [...series, "EXDATE:20200113T180000Z"];
    const r = read(feed(deleted, moved("20200113"), moved("20200120")));
    expect(r.events.map((e) => e.title)).toEqual(["20200120"]);
  });
});

// The test's own time limit is the check here too: each of these took from ten seconds to minutes.
describe("a calendar with more in it than can be read is read in time, and says what is left out", () => {
  const pad = (n: number) => String(n).padStart(2, "0");
  /** A time of its own for each `i`, a minute apart, from the day given. */
  const time = (day: number, i: number) => {
    const at = new Date(day + i * 60_000);
    return `${at.toISOString().slice(0, 10).replaceAll("-", "")}T${pad(at.getUTCHours())}${pad(at.getUTCMinutes())}00Z`;
  };
  const many = (n: number, event: (i: number) => string[]) =>
    feed(...Array.from({ length: n }, (_, i) => [`UID:e${i}`, ...event(i)]));
  const soon = Date.UTC(2026, 11, 1);
  const longAgo = Date.UTC(2015, 0, 1);

  it("20,000 events to come: the first are kept", () => {
    const r = read(many(20_000, (i) => [`DTSTART:${time(soon, i)}`]));
    expect(r.events).toHaveLength(MAX_KEPT);
    expect(r.events[0]?.uid).toBe("e0");
    expect(r.leftOut).toBe(20_000 - MAX_KEPT);
  });

  it("20,000 events long over, and one to come", () => {
    const over = many(20_000, (i) => [`DTSTART:${time(longAgo, i)}`]);
    const r = read(over.replace(time(longAgo, 19_999), time(soon, 0)));
    expect(r.events.map((e) => e.uid)).toEqual(["e19999"]);
    expect(r.leftOut).toBe(0);
  });

  it("3,000 old series walked from their start, and a new one: the longest are left out", () => {
    const r = read(
      many(3000, (i) =>
        i === 2999
          ? ["DTSTART:20261123T180000Z", "RRULE:FREQ=WEEKLY;COUNT=3"]
          : [`DTSTART:${time(longAgo, i)}`, "RRULE:FREQ=DAILY;BYDAY=MO;COUNT=1000"],
      ),
    );
    expect(r.events.map((e) => e.uid)).toContain("e2999/2026-11-23T18:00:00");
    expect(r.leftOut).toBeGreaterThan(2900);
  });

  it("a thousand series on every Saturday and the second Tuesday", () => {
    const r = read(
      many(1000, () => ["DTSTART:20261201T180000Z", "RRULE:FREQ=MONTHLY;BYDAY=SA,2TU"]),
    );
    expect(r.events).toHaveLength(MAX_KEPT);
    expect(r.events[0]?.startLocal).toBe("2026-12-05T19:00:00");
  });

  it("60,000 deleted dates", () => {
    const deleted = (n: number) =>
      Array.from({ length: 1000 }, (_, j) => time(soon, n * 1000 + j)).join(",");
    const r = read(
      many(60, (i) => ["DTSTART:20261123T180000Z", "RRULE:FREQ=WEEKLY", `EXDATE:${deleted(i)}`]),
    );
    expect(r.leftOut).toBe(50);
  });

  it("a rule that names a day thousands of times is left out", () => {
    const r = read(
      feed(
        ["UID:a", "DTSTART:20261123T180000Z"],
        [
          "UID:b",
          "DTSTART:20261123T180000Z",
          `RRULE:FREQ=MONTHLY;BYDAY=${Array.from({ length: 50_000 }, () => "1MO").join(",")}`,
        ],
      ),
    );
    expect([r.events.map((e) => e.uid), r.leftOut]).toEqual([["a"], 1]);
  });

  it("a school's 1,200 weekly classes since September are all read", () => {
    const r = read(
      many(1200, (i) => [
        `DTSTART:${time(Date.UTC(2026, 8, 7, 8), i % 600)}`,
        "RRULE:FREQ=WEEKLY;UNTIL=20261130T235959Z",
      ]),
    );
    expect([r.events.length, r.leftOut]).toEqual([2000, 400]);
  });
});
