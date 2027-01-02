// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { Dated } from "../../src/events/day-list.js";
import { type Column, hourGrid, opensAt, SHORTEST } from "../../src/events/hour-grid.js";

// Where things go in an hour grid (DESIGN §10 rc79, *Hours, beside the month*): side by side where
// they overlap, in two days' columns over midnight, above the hours when they have none, and all on
// one clock, on the days the clocks change too.

const PRAGUE = "Europe/Prague";
/** A Monday to a Sunday. */
const WEEK = [
  "2027-03-01",
  "2027-03-02",
  "2027-03-03",
  "2027-03-04",
  "2027-03-05",
  "2027-03-06",
  "2027-03-07",
];

interface Row {
  readonly name: string;
  readonly when: Dated;
  readonly first?: boolean;
}

const timed = (
  name: string,
  startLocal: string,
  endLocal: string,
  tzid: string | null = PRAGUE,
): Row => ({ name, when: { allDay: false, startLocal, endLocal, tzid } });
const whole = (name: string, startLocal: string, endLocal: string): Row => ({
  name,
  when: { allDay: true, startLocal, endLocal, tzid: null },
});

const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** A column's blocks in words: "Tea 15:00–16:00 1/2"; "<" it began before, ">" it goes on. */
const blocks = (c: Column<Row> | undefined) =>
  (c?.blocks ?? []).map((b) => {
    const at = `${clock(b.from)}–${clock(b.to)} ${b.lane + 1}/${b.lanes}`;
    return "more" in b
      ? `+${b.more} ${at}`
      : `${b.before ? "<" : ""}${b.row.name}${b.after ? ">" : ""} ${at}`;
  });
const above = (c: Column<Row> | undefined) =>
  (c?.above ?? []).map((a) => `${a.before ? "<" : ""}${a.row.name}${a.after ? ">" : ""} ${a.line}`);

/** One day's column of a week of these. */
const on = (day: string, rows: readonly Row[], days = WEEK, zone: string | null = PRAGUE) =>
  hourGrid(rows, days, zone).find((c) => c.day === day);

describe("beside each other", () => {
  const day = "2027-03-03";
  const at = (name: string, from: string, to: string) =>
    timed(name, `${day}T${from}`, `${day}T${to}`);

  it("is as wide as the day, unless it overlaps; one that ends as the next starts doesn't", () => {
    expect(blocks(on(day, [at("Lunch", "12:00", "13:00"), at("Tea", "13:00", "14:00")]))).toEqual([
      "Lunch 12:00–13:00 1/1",
      "Tea 13:00–14:00 1/1",
    ]);
  });

  it("shares the day's width with all it overlaps, through others too, whatever their order", () => {
    const rows = [
      at("Supper", "18:00", "19:00"),
      at("Call", "11:30", "12:30"),
      at("Class", "09:00", "12:00"),
      at("Walk", "12:15", "13:00"),
      at("Coffee", "09:00", "10:00"),
    ];
    const drawn = [
      "Class 09:00–12:00 1/2",
      "Coffee 09:00–10:00 2/2",
      "Call 11:30–12:30 2/2",
      "Walk 12:15–13:00 1/2",
      "Supper 18:00–19:00 1/1",
    ];
    expect(blocks(on(day, rows))).toEqual(drawn);
    expect(blocks(on(day, [...rows].reverse()))).toEqual(drawn);
  });

  it("says how many more there are than three abreast, and where", () => {
    expect(
      blocks(
        on(day, [
          at("A", "09:00", "17:00"),
          at("B", "09:00", "17:00"),
          at("C", "09:00", "11:00"),
          at("D", "10:00", "12:00"),
          at("E", "10:00", "10:30"),
          // Alone in the last lane, as itself.
          at("F", "14:00", "15:00"),
        ]),
      ),
    ).toEqual([
      "A 09:00–17:00 1/3",
      "B 09:00–17:00 2/3",
      "+3 09:00–12:00 3/3",
      "F 14:00–15:00 3/3",
    ]);
  });

  it("has one and a number beside it where there is only room for that", () => {
    const rows = [
      at("Class", "09:00", "12:00"),
      at("Call", "09:30", "10:00"),
      at("Parcel", "11:00", "11:30"),
      at("Tea", "15:00", "16:00"),
    ];
    const column = hourGrid(rows, [day], PRAGUE, undefined, 1)[0];
    expect(blocks(column)).toEqual([
      "Class 09:00–12:00 1/2",
      "+1 09:30–10:00 2/2",
      "+1 11:00–11:30 2/2",
      "Tea 15:00–16:00 1/1",
    ]);
  });

  it("places those that come first before the others where not all fit, each by its start", () => {
    const mine = (name: string, from: string, to: string) => ({
      ...at(name, from, to),
      first: true,
    });
    const drawn = (rows: readonly Row[], abreast: number) =>
      blocks(hourGrid(rows, [day], PRAGUE, undefined, abreast)[0]);
    const evening = [at("Option", "19:00", "22:00"), mine("Party", "20:00", "23:00")];
    expect(drawn(evening, 1)).toEqual(["+1 19:00–22:00 2/2", "Party 20:00–23:00 1/2"]);
    // With room for both, by their start.
    expect(drawn(evening, 3)).toEqual(["Option 19:00–22:00 1/2", "Party 20:00–23:00 2/2"]);
    // A maybe isn't shown where one of yours is only counted, though there is room for it.
    expect(
      drawn(
        [mine("A", "09:00", "11:00"), mine("B", "10:00", "12:00"), at("Maybe", "11:00", "13:00")],
        1,
      ),
    ).toEqual(["A 09:00–11:00 1/2", "+2 10:00–13:00 2/2"]);
    expect(
      drawn(
        [
          at("Maybe", "08:00", "12:00"),
          at("Option", "08:30", "12:00"),
          mine("A", "09:00", "11:00"),
          mine("B", "09:30", "11:00"),
        ],
        3,
      ),
    ).toEqual(["+2 08:00–12:00 3/3", "A 09:00–11:00 1/3", "B 09:30–11:00 2/3"]);
  });

  it("draws a short one, or one with no length, long enough to read, and what it covers beside it", () => {
    expect(blocks(on(day, [at("Pill", "08:00", "08:00"), at("Bus", "08:20", "08:40")]))).toEqual([
      "Pill 08:00–08:30 1/2",
      "Bus 08:20–08:50 2/2",
    ]);
    // Within its day, however late.
    expect(blocks(on(day, [at("Lights out", "23:55", "23:55")]))).toEqual([
      "Lights out 23:30–24:00 1/1",
    ]);
    expect(SHORTEST).toBe(30);
  });
});

describe("over midnight", () => {
  it("is in both days' columns, each with its part, and not in the next for ending at midnight", () => {
    const grid = hourGrid(
      [
        timed("Party", "2027-03-05T20:00", "2027-03-06T01:30"),
        timed("Film", "2027-03-06T22:00", "2027-03-07T00:00"),
      ],
      WEEK,
      PRAGUE,
    );
    expect(grid.map((c) => c.day)).toEqual(WEEK);
    expect(grid.map(blocks)).toEqual([
      [],
      [],
      [],
      [],
      ["Party> 20:00–24:00 1/1"],
      ["<Party 00:00–01:30 1/1", "Film 22:00–24:00 1/1"],
      [],
    ]);
  });

  it("shows the part on the days shown of what began before them, or ends after", () => {
    const grid = hourGrid(
      [
        timed("Early", "2027-02-28T23:00", "2027-03-01T02:00"),
        timed("Late", "2027-03-07T23:00", "2027-03-08T02:00"),
        timed("Last month", "2027-02-27T10:00", "2027-02-27T11:00"),
      ],
      WEEK,
      PRAGUE,
    );
    expect(blocks(grid[0])).toEqual(["<Early 00:00–02:00 1/1"]);
    expect(blocks(grid[6])).toEqual(["Late> 23:00–24:00 1/1"]);
    expect(grid.flatMap((c) => c.blocks)).toHaveLength(2);
  });

  it("goes above the hours from a day long, with whole days, each on one line throughout", () => {
    const rows = [
      whole("Birthday", "2027-03-05", "2027-03-06"),
      timed("Weekend away", "2027-03-05T18:00", "2027-03-07T16:00"),
      whole("Holiday", "2027-02-27", "2027-03-03"),
      whole("Fair", "2027-03-07", "2027-03-10"),
      // A minute short of a day has its hours.
      timed("Shift", "2027-03-03T08:00", "2027-03-04T07:59"),
    ];
    const grid = hourGrid(rows, WEEK, PRAGUE);
    expect(grid.map(above)).toEqual([
      ["<Holiday> 0"],
      ["<Holiday 0"],
      [],
      [],
      ["Weekend away> 0", "Birthday 1"],
      ["<Weekend away> 0"],
      ["<Weekend away 0", "Fair> 1"],
    ]);
    expect(blocks(grid[2])).toEqual(["Shift> 08:00–24:00 1/1"]);
    expect(blocks(grid[4])).toEqual([]);
  });

  it("says how many more there are above than three", () => {
    const rows = ["A", "B", "C", "D", "E"].map((n) => whole(n, "2027-03-02", "2027-03-03"));
    const tuesday = on("2027-03-02", rows);
    expect(above(tuesday)).toEqual(["A 0", "B 1", "C 2"]);
    expect(tuesday?.aboveMore).toBe(2);
    expect(on("2027-03-03", rows)?.aboveMore).toBe(0);
  });
});

describe("one clock", () => {
  it("has a time in another zone where it is by the reader's clock, on another day too", () => {
    const rows = [
      timed("Call", "2027-03-03T20:00", "2027-03-03T21:00", "America/New_York"),
      timed("Dinner", "2027-03-04T01:30", "2027-03-04T03:00"),
      // Its clock shows what Prague's does.
      timed("Berlin", "2027-03-04T09:00", "2027-03-04T10:00", "Europe/Berlin"),
    ];
    const grid = hourGrid(rows, WEEK, PRAGUE);
    expect(blocks(grid[2])).toEqual([]);
    expect(blocks(grid[3])).toEqual([
      "Dinner 01:30–03:00 1/2",
      "Call 02:00–03:00 2/2",
      "Berlin 09:00–10:00 1/1",
    ]);
    // Seen from New York, the call is on its own day, and the dinner the evening before.
    const there = hourGrid(rows, WEEK, "America/New_York");
    expect(blocks(there[2])).toEqual(["Dinner 19:30–21:00 1/2", "Call 20:00–21:00 2/2"]);
  });

  it("crosses midnight, or stops crossing it, by that clock; a whole day stays its date", () => {
    const rows = [
      timed("Show", "2027-03-02T17:00", "2027-03-02T19:00", "America/New_York"),
      whole("Name day", "2027-03-02", "2027-03-03"),
    ];
    const grid = hourGrid(rows, WEEK, PRAGUE);
    expect(blocks(grid[1])).toEqual(["Show> 23:00–24:00 1/1"]);
    expect(blocks(grid[2])).toEqual(["<Show 00:00–01:00 1/1"]);
    expect(above(grid[1])).toEqual(["Name day 0"]);
  });

  it("leaves each time as it is written when there is no clock to go by, or it has none", () => {
    const rows = [timed("Call", "2027-03-03T20:00", "2027-03-03T21:00", "America/New_York")];
    expect(blocks(on("2027-03-03", rows, WEEK, null))).toEqual(["Call 20:00–21:00 1/1"]);
    const floating = [timed("Tea", "2027-03-03T15:00", "2027-03-03T16:00", null)];
    expect(blocks(on("2027-03-03", floating))).toEqual(["Tea 15:00–16:00 1/1"]);
  });
});

describe("the day the clocks change", () => {
  // Prague: 28 March 2027, 02:00 becomes 03:00; 31 October 2027, 03:00 becomes 02:00.
  const spring = ["2027-03-27", "2027-03-28", "2027-03-29"];
  const autumn = ["2027-10-30", "2027-10-31", "2027-11-01"];

  it("has what is at 19:00 at 19:00, and the night before up to the hours it is written with", () => {
    for (const [a, b] of [spring, autumn]) {
      const rows = [
        timed("Night", `${a}T22:00`, `${b}T04:00`),
        timed("Class", `${b}T19:00`, `${b}T20:00`),
      ];
      expect(blocks(hourGrid(rows, [a ?? "", b ?? ""], PRAGUE)[1])).toEqual([
        "<Night 00:00–04:00 1/1",
        "Class 19:00–20:00 1/1",
      ]);
    }
  });

  it("reads another zone's time by the offset there is then, before the change and after it", () => {
    const utc = (name: string, from: string, to: string) => timed(name, from, to, "UTC");
    const march = [
      utc("Before", "2027-03-28T00:00", "2027-03-28T00:30"),
      // An hour by any clock, over the hour that isn't there.
      utc("Over", "2027-03-28T00:30", "2027-03-28T01:30"),
      utc("After", "2027-03-28T10:00", "2027-03-28T11:00"),
    ];
    expect(blocks(on("2027-03-28", march, spring))).toEqual([
      "Before 01:00–01:30 1/1",
      "Over 01:30–03:30 1/1",
      "After 12:00–13:00 1/1",
    ]);
    const october = [
      // 02:45 to 02:15, as the hour comes round again: drawn for the half hour it takes.
      utc("Round", "2027-10-31T00:45", "2027-10-31T01:15"),
      utc("After", "2027-10-31T10:00", "2027-10-31T11:00"),
    ];
    expect(blocks(on("2027-10-31", october, autumn))).toEqual([
      "Round 02:45–03:15 1/1",
      "After 11:00–12:00 1/1",
    ]);
  });
});

describe("where it opens", () => {
  const opens = (rows: readonly Row[]) => opensAt(hourGrid(rows, WEEK, PRAGUE));

  it("is the hour the earliest on any of its days begins in", () => {
    expect(
      opens([
        timed("Supper", "2027-03-01T18:00", "2027-03-01T19:00"),
        timed("Run", "2027-03-04T06:45", "2027-03-04T07:30"),
      ]),
    ).toBe(6);
  });

  it("isn't what starts before six, which is a scroll up", () => {
    const call = timed("Call", "2027-03-03T05:59", "2027-03-03T06:30");
    expect(opens([call])).toBe(7);
    expect(opens([call, timed("Lunch", "2027-03-04T12:00", "2027-03-04T13:00")])).toBe(12);
    expect(opens([call, timed("Run", "2027-03-04T06:00", "2027-03-04T07:00")])).toBe(6);
    // One of several behind a number counts by its own start.
    const night = (name: string, from: string) =>
      timed(name, `2027-03-03T${from}`, "2027-03-03T12:00");
    const rows = [
      night("A", "01:00"),
      night("B", "02:00"),
      night("C", "03:00"),
      night("D", "08:00"),
    ];
    expect(opens(rows)).toBe(8);
  });

  it("is the morning with nothing on, or only what has no hours or began the day before", () => {
    expect(opens([])).toBe(7);
    expect(
      opens([
        whole("Holiday", "2027-03-01", "2027-03-03"),
        timed("Party", "2027-02-28T20:00", "2027-03-01T02:00"),
      ]),
    ).toBe(7);
  });
});

it("has no columns for no days", () => {
  expect(hourGrid([timed("Tea", "2027-03-03T15:00", "2027-03-03T16:00")], [], PRAGUE)).toEqual([]);
});
