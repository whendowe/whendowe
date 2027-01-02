// SPDX-License-Identifier: AGPL-3.0-or-later

import { Temporal } from "temporal-polyfill";
import { describe, expect, it } from "vitest";
import {
  byDay,
  clockOf,
  type Dated,
  dayOf,
  eventNeed,
  instants,
  LIST_DAYS,
  placeOf,
  splitEvents,
  threadNeed,
  todayIn,
} from "../../src/events/day-list.js";
import type { EventAccess } from "../../src/events/event.js";
import type { ResponseKind, ResponseState } from "../../src/events/participation.js";

// Home's one list, placed (DESIGN §10 rc62): the next 14 days by day, later, past; and what an
// open question or an event asks of you.

const NOW = "2101-11-01T10:00:00Z";

const timed = (start: string, end: string, tzid: string | null = "UTC"): Dated => ({
  allDay: false,
  startLocal: start,
  endLocal: end,
  tzid,
});

function access(
  id: string,
  times: { start: string; end: string; allDay?: boolean; rrule?: string; tzid?: string | null },
  ask: {
    status?: "scheduled" | "proposed";
    kind?: ResponseKind;
    state?: ResponseState | null;
  } = {},
): EventAccess {
  return {
    event: {
      id,
      revision: 1,
      status: ask.status ?? "scheduled",
      ownerId: "p1",
      groupId: null,
      createdAt: NOW,
      updatedAt: NOW,
      verifiedAt: null,
      emoji: null,
      title: id,
      description: null,
      location: null,
      allDay: times.allDay ?? false,
      startLocal: times.start,
      endLocal: times.end,
      tzid: times.tzid === undefined ? "UTC" : times.tzid,
      rrule: times.rrule ?? null,
      exdates: [],
      busyLine: null,
      peopleShown: "everyone",
      bringing: "anyone",
      followedFrom: null,
    },
    participation: {
      eventId: id,
      personId: "p1",
      editTier: "view",
      visibility: "FULL",
      attendance: null,
      responseKind: ask.kind ?? "none",
      responseState: ask.state ?? null,
      ownAnswersOnly: false,
      inCalendar: true,
      showsLine: true,
      calendarAs: null,
      ownLine: null,
    },
  };
}

describe("what day it is where they are", () => {
  const inZones = (...zones: (string | null)[]) =>
    clockOf(
      zones.map((tzid, i) =>
        access(`e${i}`, { start: "2101-11-02T10:00", end: "2101-11-02T11:00", tzid }),
      ),
    );

  it("is told by the zone most of their timed events are in, the later of two as common", () => {
    expect(inZones()).toBeNull();
    expect(inZones(null)).toBeNull();
    expect(inZones("Asia/Tokyo", "Europe/Prague", "Europe/Prague", null, null, null)).toBe(
      "Europe/Prague",
    );
    expect(inZones("Asia/Tokyo", "Europe/Prague")).toBe("Europe/Prague");
    expect(inZones("Europe/Prague", "Asia/Tokyo")).toBe("Asia/Tokyo");
    // Stored before zones were checked: no clock has it.
    expect(inZones("Mars/Base", "Mars/Base", "Asia/Tokyo")).toBe("Asia/Tokyo");
  });

  it("is a day on in Prague after midnight, and a day back in New York in the evening", () => {
    expect(todayIn("2101-11-01T23:30:00Z", "Europe/Prague")).toBe("2101-11-02");
    expect(todayIn("2101-11-01T03:30:00Z", "America/New_York")).toBe("2101-10-31");
    expect(todayIn("2101-11-01T23:30:00Z", null)).toBe("2101-11-01");
    expect(todayIn("2101-11-01T23:30:00Z", "Mars/Base")).toBe("2101-11-01");
  });

  it("whole days begin and end at its midnight", () => {
    const day = (start: string, end: string): Dated => ({
      allDay: true,
      startLocal: start,
      endLocal: end,
      tzid: null,
    });
    const late = "2101-11-01T23:30:00Z"; // 00:30 on the 2nd in Prague
    const zone = "Europe/Prague";
    expect(placeOf(day("2101-11-01", "2101-11-02"), late, undefined, zone)).toBe("past");
    expect(placeOf(day("2101-11-01", "2101-11-02"), late)).toBe("soon");
    expect(dayOf(day("2101-11-01", "2101-11-04"), late, zone)).toBe("2101-11-02");
    const events = [
      access("over", { start: "2101-11-01", end: "2101-11-02", allDay: true, tzid: null }),
      access("on", { start: "2101-11-02", end: "2101-11-03", allDay: true, tzid: null }),
    ];
    const split = splitEvents(events, late, undefined, zone);
    expect(split.past.map((a) => a.event.id)).toEqual(["over"]);
    expect(split.soon.map((s) => s.access.event.id)).toEqual(["on"]);
  });
});

describe("placeOf", () => {
  it("is past once it has ended, and an ended moment too", () => {
    expect(placeOf(timed("2101-11-01T08:00", "2101-11-01T10:00"), NOW)).toBe("past");
    expect(placeOf(timed("2101-11-01T09:59", "2101-11-01T09:59"), NOW)).toBe("past");
  });

  it("is soon while it goes on, from the moment now, and until the 14 days end", () => {
    expect(placeOf(timed("2101-11-01T09:00", "2101-11-01T10:01"), NOW)).toBe("soon");
    expect(placeOf(timed("2101-11-01T10:00", "2101-11-01T10:00"), NOW)).toBe("soon");
    expect(placeOf(timed("2101-11-15T09:59", "2101-11-15T11:00"), NOW)).toBe("soon");
  });

  it("is later from exactly 14 days on", () => {
    expect(LIST_DAYS).toBe(14);
    expect(placeOf(timed("2101-11-15T10:00", "2101-11-15T11:00"), NOW)).toBe("later");
  });

  it("reads a time in its own zone, and with no zone as UTC", () => {
    // 10:30 in Prague is 09:30 UTC: over by 10:00 UTC.
    expect(placeOf(timed("2101-11-01T10:00", "2101-11-01T10:30", "Europe/Prague"), NOW)).toBe(
      "past",
    );
    expect(placeOf(timed("2101-11-01T10:00", "2101-11-01T10:30", null), NOW)).toBe("soon");
  });

  it("knows what ended before yesterday is over, whatever its zone, and nothing sooner", () => {
    // The zone furthest behind UTC, at the last minute of a day: noon the day after, in UTC.
    const last = (day: string) => timed(`${day}T20:00`, `${day}T23:59`, "Etc/GMT+12");
    expect(placeOf(last("2101-10-30"), NOW)).toBe("past");
    expect(placeOf(last("2101-10-31"), NOW)).toBe("soon");
    // One that began long ago and goes on isn't over.
    expect(placeOf(timed("2101-10-01T10:00", "2101-11-01T10:01"), NOW)).toBe("soon");
  });

  it("reads an all-day event as its dates", () => {
    const day = (start: string, end: string): Dated => ({
      allDay: true,
      startLocal: start,
      endLocal: end,
      tzid: null,
    });
    expect(placeOf(day("2101-10-31", "2101-11-01"), NOW)).toBe("past");
    expect(placeOf(day("2101-11-01", "2101-11-02"), NOW)).toBe("soon");
    // The 15th begins before the 14 days end, at 10:00 that day; the 16th after.
    expect(placeOf(day("2101-11-15", "2101-11-16"), NOW)).toBe("soon");
    expect(placeOf(day("2101-11-16", "2101-11-17"), NOW)).toBe("later");
  });
});

describe("dayOf and byDay", () => {
  it("lists something that began before today under today, in its own zone", () => {
    expect(dayOf(timed("2101-10-31T20:00", "2101-11-01T12:00"), NOW)).toBe("2101-11-01");
    expect(dayOf(timed("2101-11-03T20:00", "2101-11-03T22:00"), NOW)).toBe("2101-11-03");
    // 23:30 UTC is already the 2nd in Prague.
    const late = "2101-11-01T23:30:00Z";
    expect(dayOf(timed("2101-11-01T20:00", "2101-11-02T08:00", "Europe/Prague"), late)).toBe(
      "2101-11-02",
    );
  });

  it("orders days, and within a day all-day first, then by the moment each starts", () => {
    const rows = [
      { id: "late", when: timed("2101-11-02T20:00", "2101-11-02T21:00") },
      // 19:30 in Prague is 18:30 UTC: before 19:00 UTC.
      { id: "prague", when: timed("2101-11-02T19:30", "2101-11-02T20:00", "Europe/Prague") },
      { id: "first", when: timed("2101-11-01T19:00", "2101-11-01T20:00") },
      {
        id: "allday",
        when: { allDay: true, startLocal: "2101-11-02", endLocal: "2101-11-03", tzid: null },
      },
      { id: "utc", when: timed("2101-11-02T19:00", "2101-11-02T20:00") },
    ];
    expect(byDay(rows, NOW).map((d) => [d.day, d.rows.map((r) => r.id)])).toEqual([
      ["2101-11-01", ["first"]],
      ["2101-11-02", ["allday", "prague", "utc", "late"]],
    ]);
  });
});

describe("splitEvents", () => {
  it("puts each event in the days or past, or neither; the past most recent first", () => {
    const split = splitEvents(
      [
        access("old", { start: "2101-10-01T19:00", end: "2101-10-01T20:00" }),
        access("older-but-later-listed", { start: "2101-10-20T19:00", end: "2101-10-20T20:00" }),
        access("soon", { start: "2101-11-03T19:00", end: "2101-11-03T20:00" }),
        access("next-month", { start: "2101-12-01T19:00", end: "2101-12-01T20:00" }),
      ],
      NOW,
    );
    expect(split.soon.map((s) => s.access.event.id)).toEqual(["soon"]);
    expect(split.past.map((a) => a.event.id)).toEqual(["older-but-later-listed", "old"]);
  });

  it("lists a series on each of its days in the 14", () => {
    // Weekly on Tuesdays from 2101-11-01 (a Tuesday): the 1st, 8th and 15th — the 15th's 19:00
    // is past the 14 days (they end at 10:00 on the 15th).
    const split = splitEvents(
      [
        access("weekly", {
          start: "2101-11-01T19:00",
          end: "2101-11-01T20:00",
          rrule: "FREQ=WEEKLY",
        }),
      ],
      NOW,
    );
    expect(split.soon.map((s) => s.when.startLocal)).toEqual([
      "2101-11-01T19:00:00",
      "2101-11-08T19:00:00",
    ]);
    expect(split.past).toEqual([]);
  });

  it("dates an all-day series' occurrences as days", () => {
    const split = splitEvents(
      [
        access("days", {
          start: "2101-11-02",
          end: "2101-11-03",
          allDay: true,
          tzid: null,
          rrule: "FREQ=WEEKLY;COUNT=2",
        }),
      ],
      NOW,
    );
    expect(split.soon.map((s) => [s.when.startLocal, s.when.endLocal])).toEqual([
      ["2101-11-02", "2101-11-03"],
      ["2101-11-09", "2101-11-10"],
    ]);
  });

  it("puts a series that has ended in the past, and not one that starts later", () => {
    const split = splitEvents(
      [
        access("starts-later", {
          start: "2101-12-01T19:00",
          end: "2101-12-01T20:00",
          rrule: "FREQ=WEEKLY",
        }),
        access("done", {
          start: "2101-09-01T19:00",
          end: "2101-09-01T20:00",
          rrule: "FREQ=WEEKLY;COUNT=3",
        }),
      ],
      NOW,
    );
    expect(split.soon).toEqual([]);
    expect(split.past.map((a) => a.event.id)).toEqual(["done"]);
  });
});

describe("threadNeed", () => {
  const base = {
    personId: "me",
    organizerId: "me",
    consensus: false,
    shared: false,
    memberIds: ["me", "ann", "bob"],
  };

  it("is nothing with nothing on the table", () => {
    expect(threadNeed({ ...base, onTable: [] })).toBeNull();
  });

  it("wants your vote while any option lacks it", () => {
    expect(
      threadNeed({ ...base, onTable: [{ voterIds: ["me", "ann", "bob"] }, { voterIds: ["ann"] }] }),
    ).toBe("vote");
  });

  it("wants you to choose when you decide and everyone has answered every option", () => {
    const all = { voterIds: ["me", "ann", "bob"] };
    expect(threadNeed({ ...base, onTable: [all, all] })).toBe("choose");
    expect(threadNeed({ ...base, onTable: [all, { voterIds: ["me", "ann"] }] })).toBe("others");
    expect(threadNeed({ ...base, organizerId: "ann", onTable: [all] })).toBe("others");
    expect(
      threadNeed({
        ...base,
        consensus: true,
        memberIds: ["me", "ann"],
        onTable: [{ voterIds: ["me", "ann"] }],
      }),
    ).toBe("others");
  });
});

describe("threadNeed, when who was asked isn't known (rc73)", () => {
  const all = { voterIds: ["me", "ann"] };
  const base = {
    personId: "me",
    organizerId: "me",
    consensus: false,
    shared: true,
    memberIds: ["me", "ann"],
    onTable: [all, all],
  };

  it("never says everyone answered a question that had a shared link", () => {
    expect(threadNeed(base)).toBe("so far");
    expect(threadNeed({ ...base, shared: false })).toBe("choose");
    expect(threadNeed({ ...base, onTable: [all, { voterIds: ["me"] }] })).toBe("others");
    expect(threadNeed({ ...base, organizerId: "ann" })).toBe("others");
    expect(threadNeed({ ...base, onTable: [{ voterIds: ["ann"] }] })).toBe("vote");
  });

  it("nor one that nobody else is in", () => {
    const alone = { ...base, shared: false, memberIds: ["me"], onTable: [{ voterIds: ["me"] }] };
    expect(threadNeed(alone)).toBe("so far");
  });
});

describe("eventNeed", () => {
  const times = { start: "2101-11-03T19:00", end: "2101-11-03T20:00" };

  it("asks you to agree to a proposed event while you haven't answered", () => {
    expect(
      eventNeed(access("e", times, { status: "proposed", kind: "accept", state: "pending" })),
    ).toBe("agree");
    expect(
      eventNeed(access("e", times, { status: "proposed", kind: "accept", state: "accepted" })),
    ).toBeNull();
    expect(
      eventNeed(access("e", times, { status: "scheduled", kind: "accept", state: "pending" })),
    ).toBeNull();
    // Asked only to say they've seen it: nothing to agree to, and nothing to see until it's on.
    expect(
      eventNeed(access("e", times, { status: "proposed", kind: "ack", state: "pending" })),
    ).toBeNull();
  });

  it("asks you to say you've seen it, or to look again after a change", () => {
    expect(eventNeed(access("e", times, { kind: "ack", state: "pending" }))).toBe("seen");
    expect(eventNeed(access("e", times, { kind: "ack", state: "reack" }))).toBe("look again");
    expect(eventNeed(access("e", times, { kind: "accept", state: "reack" }))).toBe("look again");
    expect(eventNeed(access("e", times, { kind: "ack", state: "acknowledged" }))).toBeNull();
    expect(eventNeed(access("e", times))).toBeNull();
  });
});

it("a page's instants are Temporal's own, through every change of clocks (rc76)", () => {
  const at = instants();
  const exact = (local: string, zone: string | null) =>
    Temporal.PlainDateTime.from(local)
      .toZonedDateTime(zone ?? "UTC")
      .toInstant().epochMilliseconds;
  // Half an hour's change, changes at midnight, one a month or so after another, and none.
  const zones = [
    "Europe/Prague",
    "America/New_York",
    "Australia/Lord_Howe",
    "Africa/Cairo",
    "Africa/Casablanca",
    "America/Santiago",
    "Asia/Tokyo",
    "UTC",
    null,
  ];
  for (const zone of zones) {
    let day = Temporal.PlainDateTime.from("2026-12-25T00:00");
    // 37 hours on each time: every hour of the day, every week of the year.
    for (; day.year < 2028; day = day.add({ hours: 37, minutes: 15 })) {
      const local = day.toString();
      expect(at(local, zone), `${local} ${zone}`).toBe(exact(local, zone));
    }
  }
  // Each half hour around the changes: a time skipped, and one there twice.
  for (const [zone, date] of [
    ["Europe/Prague", "2027-03-28"],
    ["Europe/Prague", "2027-10-31"],
    ["America/Santiago", "2027-04-04"],
    ["America/Santiago", "2027-09-05"],
    ["Africa/Cairo", "2027-04-30"],
  ] as const)
    for (let m = 0; m < 48; m++) {
      const local = Temporal.PlainDateTime.from(`${date}T00:00`)
        .add({ minutes: 30 * m })
        .toString();
      expect(at(local, zone), `${local} ${zone}`).toBe(exact(local, zone));
    }
  expect(at("2027-07-01", "Europe/Prague")).toBe(exact("2027-07-01T00:00", "Europe/Prague"));
});
