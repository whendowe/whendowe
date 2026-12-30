// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import {
  expandOccurrences,
  formatRRule,
  MAX_OCCURRENCES,
  MAX_SCAN,
  parseRRule,
  upcomingOccurrences,
} from "../../src/recurrence.js";

describe("parseRRule — validated subset boundary (§10)", () => {
  it("parses the full subset", () => {
    expect(parseRRule("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=10")).toEqual({
      freq: "WEEKLY",
      interval: 2,
      byday: ["MO", "WE"],
      count: 10,
    });
  });

  it("parses UNTIL as a local (zone-less) datetime", () => {
    expect(parseRRule("FREQ=DAILY;UNTIL=20261231T090000")).toEqual({
      freq: "DAILY",
      until: "2026-12-31T09:00:00",
    });
    expect(parseRRule("FREQ=DAILY;UNTIL=20261231")).toEqual({
      freq: "DAILY",
      until: "2026-12-31T23:59:59",
    });
  });

  it("round-trips through formatRRule", () => {
    const text = "FREQ=MONTHLY;INTERVAL=3;BYDAY=-1FR;UNTIL=20271224T180000";
    expect(formatRRule(parseRRule(text))).toBe(text);
  });

  it.each([
    ["FREQ=HOURLY;COUNT=3", /outside the validated subset|invalid/i],
    ["FREQ=WEEKLY;BYSETPOS=1", /outside the validated subset/i],
    ["FREQ=DAILY;UNTIL=20261231T090000Z", /outside the validated subset/i],
    ["FREQ=DAILY;COUNT=3;UNTIL=20261231T090000", /mutually exclusive/i],
    ["FREQ=DAILY;COUNT=3;COUNT=4", /duplicate/i],
    ["FREQ=WEEKLY;BYDAY=1MO", /only valid with FREQ=MONTHLY/i],
    ["FREQ=WEEKLY;COUNT=abc", /malformed COUNT/i],
    ["JUNK", /malformed RRULE part/i],
  ])("rejects %s loudly", (text, message) => {
    expect(() => parseRRule(text)).toThrow(message);
  });
});

describe("expandOccurrences — DST correctness by construction (§9/§10)", () => {
  it("spring forward (Europe/Prague 2026-03-29): local time stays 09:00, offset changes", () => {
    const occ = expandOccurrences(
      {
        startLocal: "2026-03-22T09:00:00",
        endLocal: "2026-03-22T10:00:00",
        tzid: "Europe/Prague",
        rrule: "FREQ=WEEKLY;BYDAY=SU;COUNT=3",
        exdates: [],
      },
      10,
    );
    expect(occ.map((o) => o.startLocal)).toEqual([
      "2026-03-22T09:00:00",
      "2026-03-29T09:00:00",
      "2026-04-05T09:00:00",
    ]);
    expect(occ.map((o) => o.startUtc)).toEqual([
      "2026-03-22T08:00:00Z", // CET, +01:00
      "2026-03-29T07:00:00Z", // CEST, +02:00 — the wall clock held, the instant moved
      "2026-04-05T07:00:00Z",
    ]);
  });

  it("fall back (Europe/Prague 2026-10-25): same shape in reverse", () => {
    const occ = expandOccurrences(
      {
        startLocal: "2026-10-18T09:00:00",
        endLocal: "2026-10-18T09:30:00",
        tzid: "Europe/Prague",
        rrule: "FREQ=WEEKLY;BYDAY=SU;COUNT=2",
        exdates: [],
      },
      10,
    );
    expect(occ.map((o) => o.startUtc)).toEqual([
      "2026-10-18T07:00:00Z", // CEST
      "2026-10-25T08:00:00Z", // CET
    ]);
  });

  it("a start inside the spring-forward gap keeps its authoritative local time", () => {
    const occ = expandOccurrences(
      {
        startLocal: "2026-03-28T02:30:00",
        endLocal: "2026-03-28T03:00:00",
        tzid: "Europe/Prague",
        rrule: "FREQ=DAILY;COUNT=2",
        exdates: [],
      },
      10,
    );
    // 2026-03-29T02:30 does not exist in Prague; startLocal stays canonical,
    // the derived instant shifts forward by the gap ("compatible").
    expect(occ[1]?.startLocal).toBe("2026-03-29T02:30:00");
    expect(occ[1]?.startUtc).toBe("2026-03-29T01:30:00Z");
  });

  it("no rrule ⇒ exactly the single occurrence", () => {
    const occ = expandOccurrences(
      {
        startLocal: "2026-07-06T14:00:00",
        endLocal: "2026-07-06T15:00:00",
        tzid: "Europe/Prague",
        rrule: null,
        exdates: [],
      },
      10,
    );
    expect(occ).toEqual([
      {
        startLocal: "2026-07-06T14:00:00",
        endLocal: "2026-07-06T15:00:00",
        startUtc: "2026-07-06T12:00:00Z",
        endUtc: "2026-07-06T13:00:00Z",
      },
    ]);
  });

  it("null tzid ⇒ floating: no instants derived", () => {
    const occ = expandOccurrences(
      {
        startLocal: "2026-07-06T14:00:00",
        endLocal: "2026-07-06T15:00:00",
        tzid: null,
        rrule: null,
        exdates: [],
      },
      10,
    );
    expect(occ[0]?.startUtc).toBeNull();
    expect(occ[0]?.endUtc).toBeNull();
  });

  it("exdates cancel exactly their occurrence (§10 seam — read path only)", () => {
    const occ = expandOccurrences(
      {
        startLocal: "2026-07-06T09:00:00",
        endLocal: "2026-07-06T09:30:00",
        tzid: "Europe/Prague",
        rrule: "FREQ=DAILY;COUNT=3",
        exdates: ["2026-07-07T09:00:00"],
      },
      10,
    );
    expect(occ.map((o) => o.startLocal)).toEqual(["2026-07-06T09:00:00", "2026-07-08T09:00:00"]);
  });

  it("monthly ordinal BYDAY: first Monday", () => {
    const occ = expandOccurrences(
      {
        startLocal: "2026-08-03T08:00:00", // first Monday of August 2026
        endLocal: "2026-08-03T09:00:00",
        tzid: "Europe/Prague",
        rrule: "FREQ=MONTHLY;BYDAY=1MO;COUNT=3",
        exdates: [],
      },
      10,
    );
    expect(occ.map((o) => o.startLocal)).toEqual([
      "2026-08-03T08:00:00",
      "2026-09-07T08:00:00",
      "2026-10-05T08:00:00",
    ]);
  });

  it("an unbounded rule is cut off by limit and the MAX_OCCURRENCES seatbelt", () => {
    const input = {
      startLocal: "2026-01-01T12:00:00",
      endLocal: "2026-01-01T13:00:00",
      tzid: "Europe/Prague",
      rrule: "FREQ=DAILY",
      exdates: [],
    };
    expect(expandOccurrences(input, 7)).toHaveLength(7);
    expect(expandOccurrences(input, 10_000)).toHaveLength(MAX_OCCURRENCES);
    expect(() => expandOccurrences(input, 0)).toThrow(/positive integer/);
  });
});

describe("upcomingOccurrences — what's coming up, however old the series", () => {
  const weekly = {
    startLocal: "2026-01-05T19:00:00",
    endLocal: "2026-01-05T21:00:00",
    tzid: "Europe/Prague",
    rrule: "FREQ=WEEKLY",
    exdates: [],
  };

  it("skips what has ended and returns the next ones, in order", () => {
    const next = upcomingOccurrences(weekly, "2026-03-01T12:00:00", 3);
    expect(next.map((o) => o.startLocal)).toEqual([
      "2026-03-02T19:00:00",
      "2026-03-09T19:00:00",
      "2026-03-16T19:00:00",
    ]);
  });

  it("an occurrence still under way counts as upcoming", () => {
    const [now] = upcomingOccurrences(weekly, "2026-03-02T20:00:00", 1);
    expect(now?.startLocal).toBe("2026-03-02T19:00:00");
  });

  it("respects exdates, the end of the rule, and single events", () => {
    const next = upcomingOccurrences(
      { ...weekly, rrule: "FREQ=WEEKLY;COUNT=3", exdates: ["2026-01-12T19:00:00"] },
      "2026-01-01T00:00:00",
      10,
    );
    expect(next.map((o) => o.startLocal)).toEqual(["2026-01-05T19:00:00", "2026-01-19T19:00:00"]);
    expect(
      upcomingOccurrences({ ...weekly, rrule: "FREQ=WEEKLY;COUNT=3" }, "2027-01-01T00:00:00", 5),
    ).toEqual([]);
    expect(upcomingOccurrences({ ...weekly, rrule: null }, "2026-01-01T00:00:00", 5)).toHaveLength(
      1,
    );
    expect(upcomingOccurrences({ ...weekly, rrule: null }, "2026-02-01T00:00:00", 5)).toEqual([]);
  });

  it("stops at a window's end: a start at it is not included, one before it is", () => {
    const next = upcomingOccurrences(weekly, "2026-03-01T12:00:00", 10, "2026-03-16T19:00:00");
    expect(next.map((o) => o.startLocal)).toEqual(["2026-03-02T19:00:00", "2026-03-09T19:00:00"]);
    expect(
      upcomingOccurrences(weekly, "2026-03-01T12:00:00", 10, "2026-03-16T19:00:01"),
    ).toHaveLength(3);
    expect(
      upcomingOccurrences(
        { ...weekly, rrule: null },
        "2026-01-01T00:00:00",
        5,
        "2026-01-05T19:00:00",
      ),
    ).toEqual([]);
  });

  it("bounds a rule with no end: only the starts before the window's end", () => {
    const daily = { ...weekly, rrule: "FREQ=DAILY" };
    expect(
      upcomingOccurrences(daily, "2026-02-01T00:00:00", 500, "2026-02-04T00:00:00"),
    ).toHaveLength(3);
  });

  it(`walks at most MAX_SCAN (${MAX_SCAN}) starts: bounded work for any series`, () => {
    const day = (n: number) => new Date(Date.UTC(2026, 0, 5 + n, 19)).toISOString().slice(0, 19);
    // From the first date asked for, every one deleted: past the last it may look at, nothing.
    const deleted = (n: number) => ({
      ...weekly,
      rrule: "FREQ=DAILY",
      exdates: Array.from({ length: n }, (_, i) => day(i)),
    });
    expect(upcomingOccurrences(deleted(MAX_SCAN), day(0), 1)).toEqual([]);
    expect(upcomingOccurrences(deleted(MAX_SCAN - 1), day(0), 1)).toHaveLength(1);
  });
});

describe("a series of any age: its dates are found from just before the ones asked for", () => {
  const next = (startLocal: string, rrule: string, from: string) =>
    upcomingOccurrences(
      { startLocal, endLocal: startLocal, tzid: null, rrule, exdates: [] },
      from,
      2,
    ).map((o) => o.startLocal.slice(0, 10));

  it("a daily one after ten years, in step with its interval", () => {
    expect(next("2016-01-01T19:00:00", "FREQ=DAILY", "2026-03-01T00:00:00")).toEqual([
      "2026-03-01",
      "2026-03-02",
    ]);
    // 3714 days after 2016-01-01 is 2026-03-03, and 3714 is a multiple of 3.
    expect(next("2016-01-01T19:00:00", "FREQ=DAILY;INTERVAL=3", "2026-03-01T00:00:00")).toEqual([
      "2026-03-03",
      "2026-03-06",
    ]);
  });

  it("a weekly one keeps its weekday, its other weeks, and what is left of its count", () => {
    // 2026-01-07 is a Wednesday; Mondays count from the week after.
    const start = "2026-01-07T19:00:00";
    expect(next(start, "FREQ=WEEKLY;INTERVAL=2", "2026-02-10T00:00:00")).toEqual([
      "2026-02-18",
      "2026-03-04",
    ]);
    // Wed 7, Mon 12, Wed 14, Mon 19, Wed 21 January.
    expect(next(start, "FREQ=WEEKLY;BYDAY=MO,WE;COUNT=5", "2026-01-20T00:00:00")).toEqual([
      "2026-01-21",
    ]);
    expect(next(start, "FREQ=WEEKLY;BYDAY=MO,WE;COUNT=5", "2026-01-22T00:00:00")).toEqual([]);
  });

  it("a monthly or yearly one keeps its day, and the months that don't have it", () => {
    expect(next("2016-01-31T19:00:00", "FREQ=MONTHLY", "2026-02-01T00:00:00")).toEqual([
      "2026-03-31",
      "2026-05-31",
    ]);
    expect(next("2016-02-29T19:00:00", "FREQ=YEARLY", "2026-01-01T00:00:00")).toEqual([
      "2028-02-29",
      "2032-02-29",
    ]);
  });
});

describe("a rule with plain and numbered weekdays has the dates of either", () => {
  // Read as both at once, "every Saturday and the second Tuesday" has no dates, and looking for
  // one to the year 9999 takes seconds each.
  const dates = (rrule: string, from: string, before: string) =>
    upcomingOccurrences(
      {
        startLocal: "2026-01-03T19:00:00",
        endLocal: "2026-01-03T21:00:00",
        tzid: null,
        rrule,
        exdates: [],
      },
      from,
      100,
      before,
    ).map((o) => o.startLocal.slice(5, 10));

  it("in a month: every Saturday and the second Tuesday, and a day named both ways once", () => {
    const may = ["2026-05-01T00:00:00", "2026-06-01T00:00:00"] as const;
    const expected = ["05-02", "05-09", "05-12", "05-16", "05-23", "05-30"];
    expect(dates("FREQ=MONTHLY;BYDAY=SA,2TU", ...may)).toEqual(expected);
    expect(dates("FREQ=MONTHLY;BYDAY=SA,2TU,1SA,-1SA", ...may)).toEqual(expected);
  });

  it("in a year: every Saturday and the year's last Monday", () => {
    const rule = "FREQ=YEARLY;BYDAY=SA,-1MO";
    expect(dates(rule, "2026-12-15T00:00:00", "2027-01-05T00:00:00")).toEqual([
      "12-19",
      "12-26",
      "12-28",
      "01-02",
    ]);
  });
});

describe("a rule with no dates (every 7th day from a Monday, on another weekday)", () => {
  // Walking one means looking at every day up to the year 9999: seconds each on this path, so
  // without the check these run past the test's own time limit.
  const monday = {
    startLocal: "2027-01-04T19:00:00",
    endLocal: "2027-01-04T21:00:00",
    tzid: "Europe/Prague",
    exdates: [],
  };

  it("has none, and is never walked to find that out", () => {
    for (const day of ["TU", "WE", "TH", "FR", "SA", "SU"])
      for (const interval of [7, 14, 364]) {
        const series = { ...monday, rrule: `FREQ=DAILY;INTERVAL=${interval};BYDAY=${day}` };
        expect(expandOccurrences(series, 1)).toEqual([]);
        expect(upcomingOccurrences(series, "2027-01-01T00:00:00", 1)).toEqual([]);
      }
  });

  it("one on the start's own weekday, or a step that isn't whole weeks, has its dates", () => {
    const first = (rrule: string) => expandOccurrences({ ...monday, rrule }, 1)[0]?.startLocal;
    expect(first("FREQ=DAILY;INTERVAL=7;BYDAY=TU,MO")).toBe("2027-01-04T19:00:00");
    expect(first("FREQ=DAILY;INTERVAL=6;BYDAY=TU")).toBe("2027-02-09T19:00:00");
    expect(first("FREQ=DAILY;BYDAY=SU")).toBe("2027-01-10T19:00:00");
  });
});
