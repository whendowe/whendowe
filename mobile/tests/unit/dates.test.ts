// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, test } from "vitest";
import type { AppEvent } from "../../src/contract";
import { DAY_MS, datesOf, instantOf, wallClock } from "../../src/sync/dates";

const weekly: AppEvent = {
  id: "e1",
  status: "scheduled",
  title: "Choir",
  location: null,
  description: null,
  url: null,
  allDay: false,
  startLocal: "2026-10-20T19:00:00",
  endLocal: "2026-10-20T21:00:00",
  tzid: "Europe/Prague",
  startUtc: "2026-10-20T17:00:00Z",
  endUtc: "2026-10-20T19:00:00Z",
  rrule: "FREQ=WEEKLY",
  removed: [],
};
const from = Date.parse("2026-10-01T00:00:00Z");
const utc = (at: number) => new Date(at).toISOString();
const dates = (e: AppEvent, days = 60) => datesOf(e, from, from + days * DAY_MS).map((d) => d.date);

describe("a wall clock in a zone", () => {
  test("there and back, over both changes of the clock", () => {
    for (const local of ["2026-07-01T09:00:00", "2026-10-25T04:00:00", "2027-03-28T01:59:59"]) {
      const at = instantOf(local, "Europe/Prague");
      expect(at === null ? null : wallClock(at, "Europe/Prague")).toBe(local);
    }
  });

  test("an hour that comes twice is its first; one that is skipped moves on", () => {
    expect(utc(instantOf("2026-10-25T02:30:00", "Europe/Prague") ?? 0)).toBe(
      "2026-10-25T00:30:00.000Z",
    );
    expect(utc(instantOf("2027-03-28T02:30:00", "Europe/Prague") ?? 0)).toBe(
      "2027-03-28T01:30:00.000Z",
    );
  });

  test("midnight is 00, and a zone nobody knows is null", () => {
    expect(wallClock(Date.parse("2026-12-30T23:00:00Z"), "Europe/Prague")).toBe(
      "2026-12-31T00:00:00",
    );
    expect(wallClock(0, "Mars/Olympus")).toBeNull();
    expect(instantOf("2026-12-30T10:00:00", "Mars/Olympus")).toBeNull();
  });
});

describe("a repeating event's dates", () => {
  test("keep their wall clock when the clocks change", () => {
    const [, second] = datesOf(weekly, from, from + 60 * DAY_MS);
    expect(second).toEqual({
      date: "2026-10-27",
      start: Date.parse("2026-10-27T18:00:00Z"),
      end: Date.parse("2026-10-27T20:00:00Z"),
    });
  });

  test("days of the week, an interval, and the last Friday", () => {
    expect(dates({ ...weekly, rrule: "FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH" }, 40)).toEqual([
      "2026-10-20",
      "2026-10-22",
      "2026-11-03",
      "2026-11-05",
    ]);
    expect(dates({ ...weekly, rrule: "FREQ=MONTHLY;BYDAY=-1FR" })).toEqual([
      "2026-10-30",
      "2026-11-27",
    ]);
  });

  test("until an instant in UTC, by the event's own clock: the last date counts", () => {
    expect(dates({ ...weekly, rrule: "FREQ=WEEKLY;UNTIL=20261103T180000Z" })).toEqual([
      "2026-10-20",
      "2026-10-27",
      "2026-11-03",
    ]);
    expect(dates({ ...weekly, rrule: "FREQ=WEEKLY;UNTIL=20261103T175959Z" })).toHaveLength(2);
  });

  test("all day, until a day, without the one taken out", () => {
    const allDay = { ...weekly, allDay: true, tzid: null, startUtc: null, endUtc: null };
    const days = { ...allDay, startLocal: "2026-10-20", endLocal: "2026-10-22" };
    const rrule = "FREQ=WEEKLY;UNTIL=20261103";
    const found = datesOf({ ...days, rrule, removed: ["2026-10-27"] }, from, from + 60 * DAY_MS);
    expect(found.map((d) => d.date)).toEqual(["2026-10-20", "2026-11-03"]);
    expect(utc(found[0]?.end ?? 0)).toBe("2026-10-22T00:00:00.000Z");
  });

  test("only what touches the window, from however long ago it began", () => {
    const old = { ...weekly, startLocal: "2016-10-18T19:00:00", endLocal: "2016-10-18T21:00:00" };
    expect(dates(old, 14)).toEqual(["2026-10-06", "2026-10-13"]);
  });

  test("a rule or a zone nobody can read is the first date, once", () => {
    const once = [
      {
        date: null,
        start: Date.parse("2026-10-20T17:00:00Z"),
        end: Date.parse("2026-10-20T19:00:00Z"),
      },
    ];
    for (const rrule of [
      "FREQ=HOURLY",
      "FREQ=WEEKLY;BYSETPOS=1",
      "FREQ=WEEKLY;COUNT=x",
      "nonsense",
    ])
      expect(datesOf({ ...weekly, rrule }, from, from + DAY_MS)).toEqual(once);
  });
});
