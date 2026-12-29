// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, test } from "vitest";
import type { AddedEvent, AppEvent } from "../../src/contract";
import { addedOf, detailsOf, linkOf, type PhoneEntry } from "../../src/sync/convert";
import { datesOf } from "../../src/sync/dates";
import { type Added, afterAsked, type Memory, newMemory } from "../../src/sync/memory";
import { type PlanInput, plan } from "../../src/sync/plan";
import { minutesBefore } from "../../src/sync/remind";
import { Ended, sync } from "../../src/sync/run";

const HOME = "https://whendowe.example";
/** An id as the phone makes them. */
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const NOW = Date.parse("2026-12-24T12:00:00Z");
const START = Date.parse("2026-12-30T18:00:00Z");
const entry: PhoneEntry = {
  id: "7",
  title: "Concert",
  place: "Lucerna",
  notes: "Doors at 19:00\nhttps://www.facebook.com/events/123/?ref=x.",
  allDay: false,
  start: START,
  end: START + 2 * 3_600_000,
  zone: "Europe/Prague",
  repeats: false,
};
const event: AppEvent = {
  id: "e1",
  status: "scheduled",
  title: "Dinner",
  location: "Home",
  description: "Bring wine",
  url: `${HOME}/events/e1`,
  allDay: false,
  startLocal: "2026-12-30T19:00:00",
  endLocal: "2026-12-30T21:00:00",
  tzid: "Europe/Prague",
  startUtc: "2026-12-30T18:00:00Z",
  endUtc: "2026-12-30T20:00:00Z",
  rrule: null,
  removed: [],
};
const weekly = { ...event, rrule: "FREQ=WEEKLY;COUNT=3" };
const entryFor = (e: AppEvent, id: string, n = 0): PhoneEntry => {
  const on = datesOf(e, NOW, NOW + 60 * 86_400_000)[n];
  if (on === undefined) throw new Error("no such date");
  return { ...detailsOf(HOME, e, on), id, repeats: false };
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
    const allDay = { ...entry, allDay: true, start, zone: null };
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
});

describe("an event of the instance's, as its entry", () => {
  const details = (e: AppEvent) => {
    const [on] = datesOf(e, NOW, NOW + 86_400_000);
    return on === undefined ? null : detailsOf(HOME, e, on);
  };
  test("instants, and its page's link at the end of the notes", () => {
    expect(details(event)).toEqual({
      title: "Dinner",
      place: "Home",
      notes: `Bring wine\n\n${HOME}/events/e1`,
      allDay: false,
      start: START,
      end: START + 2 * 3_600_000,
      zone: "Europe/Prague",
    });
  });

  test("only Busy: the front page, and which it is after the #", () => {
    const busy = { ...event, title: "Busy", location: null, description: null, url: null };
    expect(details(busy)?.notes).toBe(`${HOME}/#busy-e1`);
    expect(linkOf(HOME, busy, "2026-12-30")).toBe(`${HOME}/#busy-e1@2026-12-30`);
  });

  test("a cancelled one says so", () => {
    expect(details({ ...event, status: "cancelled" })?.title).toBe("Cancelled: Dinner");
  });
});

describe("the plan", () => {
  const base: PlanInput = {
    home: HOME,
    account: "a",
    memory: null,
    list: { events: [], saved: [] },
    entries: [],
    now: NOW,
    phoneZone: "UTC",
    makeId: () => uuid(2),
    reminder: "never",
  };
  const sent = addedOf(entry, "UTC");
  if (sent === null) throw new Error("the entry can be sent");
  const saved: Added = { entryId: uuid(1), saved: sent, refused: null, send: "yes", done: false };
  const remembering = (more: Partial<Memory>): Memory => ({ ...newMemory("a"), ...more });

  test("going to a saved event makes its entry before the added one goes", () => {
    const memory = remembering({ added: { "7": saved } });
    const list = { events: [event], saved: [] };
    const { writes } = plan({ ...base, memory, list, entries: [entry] });
    expect(writes.map((w) => w.kind)).toEqual(["make", "remove"]);
  });

  test("one that is over stays in the calendar, unless the event it became is there", () => {
    const memory = remembering({ added: { "7": saved } });
    const now = START + 3 * 86_400_000;
    const after = plan({ ...base, now, memory, entries: [entry] });
    expect(after.writes).toEqual([]);
    expect(after.memory.added["7"]?.done).toBe(true);
    const became = { ...event, title: "Concert" };
    const list = { events: [became], saved: [] };
    const kinds = plan({ ...base, now, memory, list, entries: [entry] }).writes.map((w) => w.kind);
    expect(kinds).toEqual(["make", "remove"]);
  });

  test("an id the instance wouldn't take is never sent: it would stop everything beside it", () => {
    const odd = { entryId: "p1", saved: null, refused: null, send: "yes", done: false } as const;
    const memory = remembering({ added: { "7": odd, "8": { ...odd, saved: sent } } });
    const entries = [entry, { ...entry, id: "8", title: "Changed" }];
    expect(plan({ ...base, memory, entries }).writes).toEqual([
      { kind: "send", entries: [{ entryId: uuid(2), event: sent }] },
    ]);
  });

  test("another account: its predecessor's events go, and what was never sent is asked about", () => {
    const unsent = { ...entry, id: "8" };
    const memory = remembering({ added: { "7": saved }, shown: { e1: "1" } });
    const other = { ...base, account: "b" };
    const entries = [entryFor(event, "1"), entry, unsent];
    const first = plan({ ...other, memory, entries });
    expect(first.writes).toEqual([{ kind: "remove", entry: "1", key: "e1" }]);
    expect(first.memory.added["8"]?.send).toBe("ask");
    const now = { ...other, entries: [entry, unsent] };
    expect(plan({ ...now, memory: afterAsked(first.memory, "no") }).writes).toEqual([]);
    expect(plan({ ...now, memory: afterAsked(first.memory, "yes") }).writes).toEqual([
      { kind: "send", entries: [{ entryId: uuid(2), event: sent }] },
    ]);
  });

  test("a repeating event has an entry for each date, and the ones it loses go", () => {
    const list = { events: [weekly], saved: [] };
    const made = plan({ ...base, list }).writes;
    expect(made.map((w) => (w.kind === "make" ? w.key : null))).toEqual([
      "e1@2026-12-30",
      "e1@2027-01-06",
      "e1@2027-01-13",
    ]);
    const entries = [0, 1, 2].map((n) => entryFor(weekly, String(n), n));
    const shown = { "e1@2026-12-30": "0", "e1@2027-01-06": "1", "e1@2027-01-13": "2" };
    const shorter = { ...weekly, title: "Supper", rrule: "FREQ=WEEKLY;COUNT=2" };
    const memory = remembering({ shown });
    const changed = plan({ ...base, memory, list: { events: [shorter], saved: [] }, entries });
    expect(changed.writes.map((w) => [w.kind, "entry" in w ? w.entry : null])).toEqual([
      ["change", "0"],
      ["change", "1"],
      ["remove", "2"],
    ]);
  });

  test("one date deleted on the phone stays away, and only that one", () => {
    const list = { events: [weekly], saved: [] };
    const shown = { "e1@2026-12-30": "0", "e1@2027-01-06": "1", "e1@2027-01-13": "2" };
    const entries = [entryFor(weekly, "0"), entryFor(weekly, "2", 2)];
    const { writes, memory } = plan({ ...base, memory: remembering({ shown }), list, entries });
    expect(writes).toEqual([]);
    expect(memory.hidden).toEqual(["e1@2027-01-06"]);
  });

  test("dates gone by stay as time passes, and go with their event", () => {
    const shown = { "e1@2026-12-30": "0" };
    const entries = [entryFor(weekly, "0")];
    const later = { ...base, now: NOW + 200 * 86_400_000, memory: remembering({ shown }), entries };
    expect(plan({ ...later, list: { events: [weekly], saved: [] } }).writes).toEqual([]);
    expect(plan(later).writes.map((w) => w.kind)).toEqual(["remove"]);
  });

  test("a copy somebody made of an entry of the app's is left alone, and not saved", () => {
    const memory = remembering({ shown: { e1: "1" } });
    const entries = [entryFor(event, "1"), entryFor(event, "2")];
    const { writes } = plan({ ...base, memory, list: { events: [event], saved: [] }, entries });
    expect(writes).toEqual([]);
  });

  test("the reminder is written once, and again only when it should be another (rc79 E3)", () => {
    const list = { events: [event], saved: [] };
    const hour = { ...base, list, reminder: "hour" as const };
    expect(plan(hour).writes).toMatchObject([{ kind: "make", key: "e1", remind: 60 }]);
    const there = { ...hour, entries: [entryFor(event, "1")] };
    const before = remembering({ shown: { e1: "1" } });
    expect(plan({ ...there, memory: before }).writes).toMatchObject([
      { kind: "change", key: "e1", entry: "1", remind: 60 },
    ]);
    const wrote = { ...before, rings: { e1: 60 } };
    expect(plan({ ...there, memory: wrote }).writes).toEqual([]);
    const never = plan({ ...there, memory: wrote, reminder: "never" });
    expect(never.writes).toMatchObject([{ kind: "change", remind: null }]);
    // An event that changed keeps the reminder it has, whoever set it.
    const moved = { ...list, events: [{ ...event, title: "Supper" }] };
    expect(plan({ ...there, list: moved, memory: wrote }).writes).toMatchObject([
      { kind: "change", remind: "leave" },
    ]);
    // Begun, it is left alone.
    expect(plan({ ...there, now: START, memory: before }).writes).toEqual([]);
    const gone = plan({ ...there, entries: [], memory: wrote });
    expect(gone.memory).toMatchObject({ hidden: ["e1"], rings: {} });
  });

  test("a maybe never rings, nor what you aren't going to; all day, the evening before", () => {
    const of = (over: Partial<AppEvent>) => minutesBefore("ten", { ...event, ...over });
    expect([of({}), of({ coming: "going" }), of({ allDay: true })]).toEqual([10, 10, 360]);
    expect([of({ coming: "maybe" }), of({ coming: "not_going" })]).toEqual([null, null]);
    expect(of({ status: "cancelled" })).toBeNull();
    expect([minutesBefore("day", event), minutesBefore("never", event)]).toEqual([1440, null]);
  });

  test("an event's entry takes over from the one that was added, and says which", () => {
    const became = { ...event, title: "Concert" };
    const list = { events: [became], saved: [] };
    const memory = remembering({ added: { "7": saved } });
    expect(plan({ ...base, memory, list, entries: [entry] }).writes).toMatchObject([
      { kind: "make", like: "7", remind: "leave" },
      { kind: "remove", entry: "7" },
    ]);
  });

  test("more than fifty are sent fifty at a time", () => {
    let n = 0;
    const entries = Array.from({ length: 120 }, (_, i) => ({ ...entry, id: String(i) }));
    const { writes } = plan({ ...base, entries, makeId: () => uuid(++n) });
    expect(writes.map((w) => (w.kind === "send" ? w.entries.length : 0))).toEqual([50, 50, 20]);
  });
});

describe("a sync", () => {
  const world = (memory: Memory | null, first: readonly PhoneEntry[]) => {
    const entries = new Map(first.map((e) => [e.id, e]));
    const w = {
      entries,
      memory,
      listed: [] as AppEvent[],
      saved: [] as { entryId: string }[],
      sent: 0,
      writesAllowed: Number.POSITIVE_INFINITY,
      ended: false,
      run: () =>
        sync({
          home: HOME,
          account: "a",
          now: () => NOW,
          phoneZone: "UTC",
          makeId: () => uuid(1),
          reminder: "never",
          instance: {
            events: async () => {
              if (w.ended) throw new Ended();
              return { events: w.listed, saved: w.saved };
            },
            save: async (all: readonly { entryId: string; event: AddedEvent }[]) => {
              w.sent += all.length;
              w.saved = all.map(({ entryId }) => ({ entryId }));
              return all.map(({ entryId }) => ({ entryId, result: "saved" as const }));
            },
          },
          calendar: {
            entries: async () => [...entries.values()],
            make: async (details) => {
              entries.set("2", { ...details, id: "2", repeats: false });
              return "2";
            },
            change: async () => undefined,
            remove: async (id) => void entries.delete(id),
          },
          memory: {
            read: async () => w.memory,
            write: async (next) => {
              if (w.writesAllowed-- <= 0) throw new Error("the app was stopped");
              w.memory = next;
            },
          },
        }),
    };
    return w;
  };
  const shown = { ...newMemory("a"), shown: { e1: "1" } };

  test("cut off after an entry was removed: the event back, so is its entry", async () => {
    const w = world(shown, [entryFor(event, "1")]);
    w.writesAllowed = 1;
    await expect(w.run()).rejects.toThrow("stopped");
    expect([...w.entries]).toEqual([]);
    w.listed = [event];
    w.writesAllowed = Number.POSITIVE_INFINITY;
    await w.run();
    expect([...w.entries.keys()]).toEqual(["2"]);
  });

  test("cut off after an entry was made: it is known again by its link, and not made twice", async () => {
    for (const one of [event, { ...event, url: null }]) {
      const w = world(null, []);
      w.listed = [one];
      w.writesAllowed = 1;
      await expect(w.run()).rejects.toThrow("stopped");
      w.writesAllowed = Number.POSITIVE_INFINITY;
      expect(await w.run()).toEqual({ writes: 0, failed: 0 });
      expect(w.memory?.shown).toEqual({ e1: "2" });
    }
  });

  // Found by the property test at soak budget.
  test("an entry removed and made again is remembered last, which is nothing to write", async () => {
    const other = { ...event, id: "e2", url: `${HOME}/events/e2` };
    const both = { ...newMemory("a"), shown: { e1: "1", e2: "9" } };
    const w = world(both, [{ ...entryFor(event, "1"), repeats: true }, entryFor(other, "9")]);
    w.listed = [event, other];
    await w.run();
    await w.run();
    expect([...w.entries.keys()].sort()).toEqual(["2", "9"]);
    const before = w.memory;
    await w.run();
    expect(w.memory).toBe(before);
  });

  test("sent, gone to while disconnected, and connected again: one entry, sent once", async () => {
    const w = world(null, [entry]);
    await w.run();
    w.ended = true;
    await expect(w.run()).rejects.toBeInstanceOf(Ended);
    w.saved = [];
    w.listed = [{ ...event, title: "Concert" }];
    w.ended = false;
    await w.run();
    expect([...w.entries.values()].map((e) => [e.id, e.title])).toEqual([["2", "Concert"]]);
    expect(await w.run()).toEqual({ writes: 0, failed: 0 });
    expect(w.sent).toBe(1);
  });

  test("changed after connecting again is an update, by the id it had", async () => {
    const w = world(null, [entry]);
    await w.run();
    const [before] = w.saved;
    w.entries.set("7", { ...entry, title: "Concert, moved" });
    await w.run();
    expect(w.saved).toEqual([before]);
    expect(w.sent).toBe(2);
  });

  test("with a key that has ended stops there, and removes nothing", async () => {
    const w = world(shown, [entryFor(event, "1"), entry]);
    w.ended = true;
    await expect(w.run()).rejects.toBeInstanceOf(Ended);
    expect([...w.entries.keys()]).toEqual(["1", "7"]);
  });
});
