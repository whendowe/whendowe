// SPDX-License-Identifier: AGPL-3.0-or-later
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { test } from "vitest";
import {
  addedOf,
  type Details,
  detailsOf,
  type PhoneEntry,
  sameAdded,
  sameDetails,
} from "../../src/sync/convert";
import type { AddedEvent, AppEvent, SavedResult } from "../../src/sync/instance";
import { type Memory, memorySchema } from "../../src/sync/memory";
import { type SyncPorts, sync } from "../../src/sync/run";
import { propertySettings } from "./budget";

// DESIGN §10 rc74: the sync, run through any order of events coming, changing and going, people
// adding, changing and deleting entries, going to what they saved, syncs that fail half-way or
// are cut off, syncs run twice, and another account being connected. Held throughout:
//   - no event ever has a second entry;
//   - an entry someone added is only ever removed once the instance has had it, and no longer lists it;
//   - an entry deleted on the phone doesn't come back while its event is listed.
// And once the failures stop, two syncs settle it: the third writes nothing.

const ZONE = "Europe/Prague";
const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 11, 1, 12);

function must(holds: boolean, what: string): asserts holds {
  if (!holds) throw new Error(what);
}

/** An instance as contract.ts describes it, and one account there. */
class Instance {
  readonly events = new Map<string, AppEvent>();
  readonly had = new Map<string, { event: AddedEvent; stands: boolean }>();
  full = false;

  save(now: number, entryId: string, event: AddedEvent): SavedResult {
    const before = this.had.get(entryId);
    if (before !== undefined && !before.stands) return { entryId, result: "gone" };
    if (Date.parse(`${event.endLocal.slice(0, 10)}T00:00:00Z`) <= now)
      return { entryId, result: "refused", why: "over" };
    if (before === undefined && this.full) return { entryId, result: "refused", why: "full" };
    this.had.set(entryId, { event, stands: true });
    return { entryId, result: "saved" };
  }
}

type Fault = "none" | "before" | "after";
/** An error this test made, rather than a promise broken. */
const made = (error: unknown) => error instanceof Error && error.message.startsWith("failed ");

class World {
  now = T0;
  account = 0;
  instance = new Instance();
  readonly entries = new Map<string, PhoneEntry>();
  memoryText: string | null = null;
  memoryWrites = 0;
  calendarWrites = 0;
  sent = 0;
  /** Events whose entry a person deleted after the app had noted it, and which are still listed. */
  readonly away = new Set<string>();
  /** Events whose entry a person ever deleted. */
  readonly deleted = new Set<string>();
  private ids = 0;

  id(kind: string): string {
    this.ids += 1;
    return `${kind}${this.ids}`;
  }

  memory(): Memory | null {
    return this.memoryText === null ? null : memorySchema.parse(JSON.parse(this.memoryText));
  }

  marked(event: string): PhoneEntry[] {
    return [...this.entries.values()].filter((e) => e.mark === event);
  }

  delete(entry: PhoneEntry): void {
    this.entries.delete(entry.id);
    if (entry.mark === null) return;
    this.deleted.add(entry.mark);
    const m = this.memory();
    if (
      m !== null &&
      m.connection === String(this.account) &&
      m.shown.includes(entry.mark) &&
      !m.leaving.includes(entry.mark) &&
      this.instance.events.has(entry.mark)
    )
      this.away.add(entry.mark);
  }

  ports(fault: () => Fault): SyncPorts {
    /** Do it, or fail before it is done, or after, when nobody is told that it was. */
    const failing = async <T>(work: () => T): Promise<T> => {
      const how = fault();
      if (how === "before") throw new Error("failed before");
      const done = work();
      if (how === "after") throw new Error("failed after");
      return done;
    };
    return {
      connection: String(this.account),
      phoneZone: ZONE,
      makeId: () => this.id("phone-"),
      instance: {
        events: () =>
          failing(() => ({
            events: [...this.instance.events.values()],
            saved: [...this.instance.had]
              .filter(([, h]) => h.stands)
              .map(([entryId]) => ({ entryId })),
          })),
        save: (entries) =>
          failing(() => {
            this.sent += entries.length;
            return entries.map((e) => this.instance.save(this.now, e.entryId, e.event));
          }),
      },
      calendar: {
        entries: () => failing(() => [...this.entries.values()]),
        make: (mark, details) =>
          failing(() => {
            must(this.marked(mark).length === 0, `a second entry for ${mark}`);
            must(!this.away.has(mark), `${mark} was deleted here, and came back`);
            this.calendarWrites += 1;
            const id = this.id("entry-");
            this.entries.set(id, { ...details, id, mark });
          }),
        change: (id, details) =>
          failing(() => {
            const entry = this.entries.get(id);
            must(
              entry !== undefined && entry.mark !== null,
              `changed ${id}, which isn't the app's`,
            );
            this.calendarWrites += 1;
            this.entries.set(id, { ...details, id, mark: entry.mark });
          }),
        remove: (id) =>
          failing(() => {
            const entry = this.entries.get(id);
            must(entry !== undefined, `removed ${id}, which isn't there`);
            if (entry.mark === null) this.mayRemove(entry);
            this.calendarWrites += 1;
            this.entries.delete(id);
          }),
      },
      memory: {
        read: async () => this.memory(),
        write: (memory) =>
          failing(() => {
            this.memoryWrites += 1;
            this.memoryText = JSON.stringify(memory);
          }),
      },
    };
  }

  /** The place of what a person adds names its entry, so the instance's copy is known by it. */
  private mayRemove(entry: PhoneEntry): void {
    const copies = [...this.instance.had.values()].filter((h) => h.event.location === entry.place);
    must(copies.length > 0, `removed "${entry.title}", which the instance never had`);
    must(!copies.some((h) => h.stands), `removed "${entry.title}", which still stands`);
  }
}

function drawInt(tc: hegel.TestCase, min: number, max: number): number {
  return tc.draw(gs.integers({ minValue: min, maxValue: max }));
}
function drawOf<T>(tc: hegel.TestCase, from: readonly T[]): T | undefined {
  return from.length === 0 ? undefined : from[drawInt(tc, 0, from.length - 1)];
}

function drawEvent(tc: hegel.TestCase, id: string): AppEvent {
  const allDay = drawInt(tc, 0, 3) === 0;
  const day = `2026-12-${String(drawInt(tc, 1, 28)).padStart(2, "0")}`;
  return {
    id,
    status: drawInt(tc, 0, 5) === 0 ? "cancelled" : "scheduled",
    title: `event ${drawInt(tc, 0, 3)}`,
    location: drawInt(tc, 0, 1) === 0 ? null : "here",
    description: null,
    url: drawInt(tc, 0, 1) === 0 ? null : `https://whendowe.example/${id}`,
    allDay,
    startLocal: allDay ? day : `${day}T19:00:00`,
    endLocal: allDay ? `2027-01-0${drawInt(tc, 1, 9)}` : `${day}T20:00:00`,
    tzid: allDay ? null : ZONE,
    startUtc: allDay ? null : `${day}T18:00:00Z`,
    endUtc: allDay ? null : `${day}T19:00:00Z`,
    rrule: null,
    removed: [],
  };
}

function drawAdded(tc: hegel.TestCase, place: string): Details {
  const start = T0 + drawInt(tc, -72, 24 * 40) * HOUR;
  return {
    // Untitled now and then: it can't be saved, and must stay.
    title: drawInt(tc, 0, 6) === 0 ? "" : `added ${drawInt(tc, 0, 3)}`,
    place,
    notes: "",
    allDay: false,
    start,
    end: start + drawInt(tc, 0, 30) * HOUR,
    zone: drawInt(tc, 0, 1) === 0 ? ZONE : null,
    rrule: null,
    removed: [],
    cancelled: false,
  };
}

function step(tc: hegel.TestCase, w: World): void {
  const event = () => drawOf(tc, [...w.instance.events.keys()]);
  const entry = () => drawOf(tc, [...w.entries.values()]);
  const saved = () =>
    drawOf(
      tc,
      [...w.instance.had].filter(([, h]) => h.stands),
    );
  switch (drawInt(tc, 0, 11)) {
    case 0: {
      // A new event, or one that was listed before and is again: few ids, so that both are common.
      const id = `e${drawInt(tc, 0, 3)}`;
      w.instance.events.set(id, drawEvent(tc, id));
      break;
    }
    case 1: {
      const id = event();
      if (id !== undefined) w.instance.events.set(id, drawEvent(tc, id));
      break;
    }
    case 2: {
      const id = event();
      if (id === undefined) break;
      w.instance.events.delete(id);
      w.away.delete(id);
      break;
    }
    case 3:
    case 4: {
      const id = w.id("entry-");
      w.entries.set(id, { ...drawAdded(tc, `at ${id}`), id, mark: null });
      break;
    }
    case 5: {
      const e = entry();
      if (e !== undefined)
        w.entries.set(e.id, { ...drawAdded(tc, e.place), id: e.id, mark: e.mark });
      break;
    }
    case 6: {
      const e = entry();
      if (e !== undefined) w.delete(e);
      break;
    }
    case 7: {
      // Going on a saved event: an event of its own from then on.
      const s = saved();
      if (s === undefined) break;
      s[1].stands = false;
      const id = w.id("went-");
      w.instance.events.set(id, drawEvent(tc, id));
      break;
    }
    case 8: {
      // Removed on the website, or over.
      const s = saved();
      if (s !== undefined) s[1].stands = false;
      break;
    }
    case 9:
      w.instance.full = !w.instance.full;
      break;
    case 10:
      w.now += 24 * HOUR;
      break;
    default:
      w.account += 1;
      w.instance = new Instance();
      w.away.clear();
  }
}

const CLEAN = () => "none" as const;

test("the sync settles, never doubles an event, and never loses what someone added", () =>
  hegel.testAsync(async (tc) => {
    const w = new World();
    const faulty = (): Fault => {
      const n = drawInt(tc, 0, 7);
      return n === 6 ? "before" : n === 7 ? "after" : "none";
    };
    /** One sync. An error this test made is no surprise; any other is a promise broken. */
    const run = async (fault: () => Fault) => {
      const broken: unknown[] = [];
      const ports = w.ports(fault);
      const noting =
        <A extends readonly unknown[], T>(work: (...args: A) => Promise<T>) =>
        async (...args: A): Promise<T> => {
          try {
            return await work(...args);
          } catch (error) {
            if (!made(error)) broken.push(error);
            throw error;
          }
        };
      await sync({
        ...ports,
        calendar: {
          entries: ports.calendar.entries,
          make: noting(ports.calendar.make),
          change: noting(ports.calendar.change),
          remove: noting(ports.calendar.remove),
        },
      }).catch((error: unknown) => {
        if (!made(error)) throw error;
      });
      // The sync takes a write that failed to be tried again, so a broken promise is thrown here.
      if (broken.length > 0) throw broken[0];
    };

    const steps = drawInt(tc, 1, 40);
    for (let i = 0; i < steps; i += 1) {
      // Every other step is a sync, half of them faulty: what goes wrong takes a sync, then
      // something happening, then a sync again.
      if (drawInt(tc, 0, 1) === 0) await run(drawInt(tc, 0, 1) === 0 ? CLEAN : faulty);
      else step(tc, w);
    }

    await run(CLEAN);
    await run(CLEAN);
    const before = { calendar: w.calendarWrites, memory: w.memoryWrites, sent: w.sent };
    await run(CLEAN);
    must(w.calendarWrites === before.calendar, "a settled calendar was written to");
    must(w.memoryWrites === before.memory, "a settled memory was written");
    must(w.sent === before.sent || w.instance.full, "sent again, with nothing new to say");

    for (const [id, event] of w.instance.events) {
      const [one, ...more] = w.marked(id);
      must(more.length === 0, `${id} has more than one entry`);
      if (one === undefined) must(w.deleted.has(id), `${id} has no entry, and nobody deleted it`);
      else must(sameDetails(one, detailsOf(event)), `${id}'s entry isn't as the instance has it`);
    }
    for (const e of w.entries.values()) {
      if (e.mark !== null) {
        must(w.instance.events.has(e.mark), `an entry for ${e.mark}, which isn't listed`);
        continue;
      }
      const known = w.memory()?.added[e.id];
      const event = addedOf(e, ZONE);
      if (event === null) continue;
      must(known !== undefined, `"${e.title}" was never sent`);
      const copy = w.instance.had.get(known.entryId);
      must(
        known.refused !== null || (copy?.stands === true && sameAdded(copy.event, event)),
        `"${e.title}" is neither saved as it is, nor refused`,
      );
    }
  }, propertySettings));
