// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, test } from "vitest";
import { addedOf, detailsOf, type PhoneEntry, wallClock } from "../../src/sync/convert";
import type { AppEvent } from "../../src/sync/instance";
import { type Memory, newMemory } from "../../src/sync/memory";
import { plan } from "../../src/sync/plan";
import { sync } from "../../src/sync/run";

const START = Date.parse("2026-12-30T18:00:00Z");
const entry: PhoneEntry = {
  id: "7",
  mark: null,
  title: "Concert",
  place: "Lucerna",
  notes: "Doors at 19:00\nhttps://www.facebook.com/events/123/?ref=x.",
  allDay: false,
  start: START,
  end: START + 2 * 3_600_000,
  zone: "Europe/Prague",
  rrule: null,
  removed: [],
  cancelled: false,
};
const event: AppEvent = {
  id: "e1",
  status: "scheduled",
  title: "Dinner",
  location: "Home",
  description: "Bring wine",
  url: "https://whendowe.example/events/e1",
  allDay: false,
  startLocal: "2026-12-30T19:00:00",
  endLocal: "2026-12-30T21:00:00",
  tzid: "Europe/Prague",
  startUtc: "2026-12-30T18:00:00Z",
  endUtc: "2026-12-30T20:00:00Z",
  rrule: null,
  removed: [],
};

describe("an entry someone added, as the instance takes it", () => {
  test("wall clock in its own zone, and the link its notes hold", () => {
    expect(addedOf(entry, "UTC")).toEqual({
      title: "Concert",
      location: "Lucerna",
      description: entry.notes,
      url: "https://www.facebook.com/events/123/?ref=x",
      allDay: false,
      startLocal: "2026-12-30T19:00:00",
      endLocal: "2026-12-30T21:00:00",
      tzid: "Europe/Prague",
    });
  });

  test("the phone's zone when it names none, or one nobody knows", () => {
    for (const zone of [null, "Mars/Olympus"])
      expect(addedOf({ ...entry, zone }, "America/New_York")).toMatchObject({
        tzid: "America/New_York",
        startLocal: "2026-12-30T13:00:00",
      });
  });

  test("all day: dates, the last one the day after", () => {
    const start = Date.parse("2026-12-30T00:00:00Z");
    const allDay = { ...entry, allDay: true, start, zone: "UTC" };
    expect(addedOf({ ...allDay, end: start + 86_400_000 }, "Europe/Prague")).toMatchObject({
      startLocal: "2026-12-30",
      endLocal: "2026-12-31",
      tzid: null,
    });
    // Some apps end it on the day it starts.
    expect(addedOf({ ...allDay, end: start }, "Europe/Prague")?.endLocal).toBe("2026-12-31");
  });

  test("an hour, when it ends as it starts", () => {
    expect(addedOf({ ...entry, end: START }, "UTC")?.endLocal).toBe("2026-12-30T20:00:00");
  });

  test("nothing to save without a title; one too long is cut, never through a character", () => {
    expect(addedOf({ ...entry, title: "  " }, "UTC")).toBeNull();
    expect(addedOf({ ...entry, title: `${"a".repeat(199)}😀` }, "UTC")?.title).toBe(
      "a".repeat(199),
    );
  });

  test("midnight is 00, not 24", () => {
    expect(wallClock(Date.parse("2026-12-30T23:00:00Z"), "Europe/Prague")).toBe(
      "2026-12-31T00:00:00",
    );
  });
});

describe("an event of the instance's, as its entry", () => {
  test("instants, and its page's link at the end of the notes", () => {
    expect(detailsOf(event)).toMatchObject({
      title: "Dinner",
      place: "Home",
      notes: "Bring wine\n\nhttps://whendowe.example/events/e1",
      start: START,
      zone: "Europe/Prague",
    });
  });

  test("all day is midnights in UTC", () => {
    const allDay = { ...event, allDay: true, tzid: null, startUtc: null, endUtc: null };
    expect(
      detailsOf({ ...allDay, startLocal: "2026-12-30", endLocal: "2026-12-31" }),
    ).toMatchObject({
      start: Date.parse("2026-12-30T00:00:00Z"),
      end: Date.parse("2026-12-31T00:00:00Z"),
      zone: null,
    });
  });
});

describe("the plan", () => {
  const base = { connection: "a", memory: null, phoneZone: "UTC", makeId: () => "p1" };

  test("going to a saved event makes its entry before the added one goes", () => {
    const sent = addedOf(entry, "UTC");
    if (sent === null) throw new Error("the entry can be sent");
    const memory = {
      ...newMemory("a"),
      added: { "7": { entryId: "p1", saved: sent, refused: null } },
    };
    const { writes } = plan({
      ...base,
      memory,
      list: { events: [event], saved: [] },
      entries: [entry],
    });
    expect(writes.map((w) => w.kind)).toEqual(["make", "remove"]);
  });

  test("another account's word is not taken for this one's: it is sent again, not removed", () => {
    const sent = addedOf(entry, "UTC");
    const memory = {
      ...newMemory("another"),
      added: { "7": { entryId: "old", saved: sent, refused: null } },
    };
    const { writes } = plan({ ...base, memory, list: { events: [], saved: [] }, entries: [entry] });
    expect(writes).toEqual([{ kind: "send", entries: [{ entryId: "p1", event: sent }] }]);
  });

  test("more than fifty are sent fifty at a time", () => {
    let n = 0;
    const entries = Array.from({ length: 120 }, (_, i) => ({ ...entry, id: String(i) }));
    const { writes } = plan({
      ...base,
      list: { events: [], saved: [] },
      entries,
      makeId: () => `p${++n}`,
    });
    expect(writes.map((w) => (w.kind === "send" ? w.entries.length : 0))).toEqual([50, 50, 20]);
  });
});

describe("a sync cut off", () => {
  test("after an entry was removed, before that was remembered: the event back, so is its entry", async () => {
    const entries = new Map<string, PhoneEntry>([
      ["1", { ...detailsOf(event), id: "1", mark: "e1" }],
    ]);
    let listed: AppEvent[] = [];
    let memory: Memory | null = { ...newMemory("a"), shown: ["e1"] };
    let writes = 0;
    const run = (writesAllowed: number) =>
      sync({
        connection: "a",
        phoneZone: "UTC",
        makeId: () => "p1",
        instance: {
          events: async () => ({ events: listed, saved: [] }),
          save: async () => [],
        },
        calendar: {
          entries: async () => [...entries.values()],
          make: async (mark, details) => void entries.set("2", { ...details, id: "2", mark }),
          change: async () => undefined,
          remove: async (id) => void entries.delete(id),
        },
        memory: {
          read: async () => memory,
          write: async (next) => {
            writes += 1;
            if (writes > writesAllowed) throw new Error("the app was stopped");
            memory = next;
          },
        },
      });
    await expect(run(1)).rejects.toThrow("stopped");
    expect([...entries]).toEqual([]);
    listed = [event];
    await run(Number.POSITIVE_INFINITY);
    expect([...entries.values()].map((e) => e.mark)).toEqual(["e1"]);
  });
});
