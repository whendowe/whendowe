// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { Diff } from "../../src/changelog.js";
import {
  changeWords,
  stamp,
  type TimeAfter,
  together,
  type ValueWords,
  withTimes,
} from "../../src/web/change-words.js";
import { describeRRule, formatWhen } from "../../src/web/routes/events.js";

// An event's times and changes in words (DESIGN §10 rc73): as the rest of the app writes
// them, on the event's clock, never a field's name or a stored value.

const DEC29: TimeAfter = {
  allDay: false,
  startLocal: "2026-12-29T19:00:00",
  endLocal: "2026-12-29T21:00:00",
  tzid: "Europe/Prague",
};
const WORDS: ValueWords = {
  rrule: describeRRule,
  guestList: (v) => `seen by ${String(v)}`,
  bringing: (v) => `brought by ${String(v)}`,
};
const say = (change: Parameters<typeof changeWords>[0], after = DEC29) =>
  changeWords(change, after, WORDS);

describe("a change of time", () => {
  it("names the day once when only the hours changed", () => {
    const change = {
      startLocal: { before: "2026-12-29T19:00:00", after: "2026-12-29T20:30:00" },
      endLocal: { before: "2026-12-29T21:00:00", after: "2026-12-29T22:30:00" },
    };
    expect(say(change)).toEqual(["moved it from Tue 29 Dec, 19:00–21:00 to 20:30–22:30"]);
    expect(changeWords(change, DEC29, WORDS, "would")).toEqual([
      "move it from Tue 29 Dec, 19:00–21:00 to 20:30–22:30",
    ]);
  });

  it("takes what the change doesn't name from the event's time after it", () => {
    expect(say({ endLocal: { before: "2026-12-29T20:00:00", after: DEC29.endLocal } })).toEqual([
      "moved it from Tue 29 Dec, 19:00–20:00 to 19:00–21:00",
    ]);
  });

  it("says both days when the day changed, all day or not, and across midnight", () => {
    const allDay = {
      allDay: { before: 0, after: 1 },
      startLocal: { before: DEC29.startLocal, after: "2026-12-30" },
      endLocal: { before: DEC29.endLocal, after: "2027-01-01" },
      tzid: { before: "Europe/Prague", after: null },
    };
    // Losing its zone is part of becoming all day, not a change of its own.
    expect(say(allDay)).toEqual([
      "moved it from Tue 29 Dec, 19:00–21:00 to Wed 30 Dec – Thu 31 Dec",
    ]);
    expect(say({ endLocal: { before: DEC29.endLocal, after: "2026-12-30T01:00:00" } })).toEqual([
      "moved it from Tue 29 Dec, 19:00–21:00 to Tue 29 Dec 19:00 – Wed 30 Dec 01:00",
    ]);
  });

  it("gives the year when the same words would say nothing", () => {
    const day = (y: string) => ({ start: `${y}-12-29T19:00:00`, end: `${y}-12-29T21:00:00` });
    const [a, b] = [day("2026"), day("2037")];
    expect(
      say({
        startLocal: { before: a.start, after: b.start },
        endLocal: { before: a.end, after: b.end },
      }),
    ).toEqual(["moved it from Tue 29 Dec, 19:00–21:00 (2026) to Tue 29 Dec, 19:00–21:00 (2037)"]);
  });

  it("names a change of time zone alone", () => {
    expect(say({ tzid: { before: "Europe/London", after: "Europe/Prague" } })).toEqual([
      "changed its time zone from Europe/London to Europe/Prague",
    ]);
  });
});

it("has words for every other field, and never a field's name for one it doesn't know", () => {
  const cases: [string, string | number | null, string | number | null, string][] = [
    ["title", "Dinner", "Supper", "renamed it from “Dinner” to “Supper”"],
    ["location", null, "Ann's", "added the place: Ann's"],
    ["location", "Ann's", null, "removed the place: Ann's"],
    ["location", "Ann's", "Bob's", "changed the place from Ann's to Bob's"],
    ["description", null, "Bring cake", "added the notes: “Bring cake”"],
    [
      "description",
      "Bring cake",
      "Bring tea",
      "changed the notes from “Bring cake” to “Bring tea”",
    ],
    ["rrule", null, "FREQ=WEEKLY", "made it repeat: every week"],
    ["rrule", "FREQ=WEEKLY", null, "stopped it repeating (it was every week)"],
    [
      "rrule",
      "FREQ=WEEKLY;UNTIL=20261231T235959",
      "FREQ=MONTHLY",
      "changed how it repeats from every week, until 31 Dec 2026 to every month",
    ],
    ["skipped", null, "2026-12-29", "skipped Tue 29 Dec"],
    ["skipped", "2026-12-29", null, "put back Tue 29 Dec"],
    ["line", null, "Out", "added the line shown instead of Busy: “Out”"],
    ["guestList", "everyone", "editors", "changed who sees who's coming to: seen by editors"],
    ["bringing", "off", "anyone", "changed bringing someone to: brought by anyone"],
    ["verified", null, 1, "turned on verified answers"],
    ["verified", 1, 0, "turned off verified answers"],
    ["status", "scheduled", "cancelled", "cancelled it"],
    ["status", "cancelled", "scheduled", "restored it"],
    ["status", "proposed", "scheduled", "agreed, so it's on"],
    ["status", "proposed", "declined", "didn't agree, so it's off"],
    ["status", "proposed", "withdrawn", "withdrew it"],
    ["status", null, "proposed", "asked for agreement"],
    ["status", "scheduled", "postponed", "changed whether it's on"],
    ["seatLimit", 4, 5, "changed something else"],
  ];
  for (const [field, before, after, words] of cases)
    expect(say({ [field]: { before, after } }), field).toEqual([words]);
});

it("joins what one change did into a sentence", () => {
  expect(together([])).toBe("");
  expect(together(["moved it"])).toBe("moved it");
  expect(together(["moved it", "renamed it"])).toBe("moved it and renamed it");
  expect(together(["a", "b", "c"])).toBe("a, b and c");
  const both = say({
    location: { before: "Ann's", after: "Bob's" },
    title: { before: "Dinner", after: "Supper" },
  });
  expect(together(both)).toBe(
    "renamed it from “Dinner” to “Supper” and changed the place from Ann's to Bob's",
  );
});

it("works each entry's time back from the event now, past changes to other things", () => {
  const start = (day: string) => `2026-12-${day}T19:00:00`;
  const end = (day: string) => `2026-12-${day}T21:00:00`;
  const move = (a: string, b: string) => ({
    startLocal: { before: start(a), after: start(b) },
    endLocal: { before: end(a), after: end(b) },
  });
  const entries: { change: Diff }[] = [
    { change: move("28", "29") },
    { change: { location: { before: null, after: "Hut" } } },
    // Only the end is named: its start is the 28th's, not today's.
    { change: { endLocal: { before: "2026-12-28T20:00:00", after: end("28") } } },
  ];
  const [, , first] = withTimes(DEC29, entries);
  if (first === undefined) throw new Error("entry");
  expect(changeWords(first.change, first.after, WORDS)).toEqual([
    "moved it from Mon 28 Dec, 19:00–20:00 to 19:00–21:00",
  ]);
});

it("tells when on the event's clock; an all-day event has none, so only the day", () => {
  expect(stamp("2026-12-23T22:23:45.000Z", "Europe/Prague")).toBe("Wed 23 Dec 23:23");
  expect(stamp("2026-12-23T23:05:00.000Z", "Europe/Prague")).toBe("Thu 24 Dec 00:05");
  expect(stamp("2026-12-23T22:23:45.000Z", null)).toBe("Wed 23 Dec");
});

it("writes an event's time as the lists do, with its zone unless it is all day", () => {
  expect(formatWhen(DEC29)).toBe("Tue 29 Dec, 19:00–21:00 · Europe/Prague");
  const day = { allDay: true, startLocal: "2026-12-29", endLocal: "2026-12-30", tzid: null };
  expect(formatWhen(day)).toBe("Tue 29 Dec, all day");
});
