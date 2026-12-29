// SPDX-License-Identifier: AGPL-3.0-or-later
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { test } from "vitest";
import {
  type AddedEvent,
  type AppEvent,
  entryIdSchema,
  type SavedResult,
} from "../../src/contract";
import {
  addedOf,
  type Details,
  detailsOf,
  endOf,
  keyOf,
  linkOf,
  type PhoneEntry,
  sameAdded,
  sameDetails,
} from "../../src/sync/convert";
import { DAY_MS, datesOf } from "../../src/sync/dates";
import { afterAsked, type Memory, memorySchema } from "../../src/sync/memory";
import { AHEAD_MS, BACK_MS } from "../../src/sync/plan";
import { minutesBefore, type Remind, type Reminder } from "../../src/sync/remind";
import { type SyncPorts, sync } from "../../src/sync/run";
import { propertySettings } from "./budget";

// DESIGN §10 rc74: the sync, run through any order of events coming, changing (their dates too)
// and going, time passing, people adding, changing and deleting entries, going to what they
// saved, syncs that fail half-way or are cut off, syncs run twice, and another account being
// connected, or the first one again. Held throughout:
//   - no date of an event ever has a second entry;
//   - an entry someone added is only ever removed once the instance has had it, and no longer
//     lists it, and never for being over;
//   - what another account saved is neither sent nor removed;
//   - what was added under one account is not sent to another until the person has said so;
//   - an entry deleted on the phone doesn't come back while its event has that date;
//   - a reminder somebody set on an entry stays until another should be written (rc79 E3).
// And once the failures stop, two syncs settle it: the third writes nothing, and every event to come
// has the reminder that is set, or none where it shouldn't ring.

const ZONE = "Europe/Prague";
const HOME = "https://whendowe.example";
const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 11, 1, 12);

function must(holds: boolean, what: string): asserts holds {
  if (!holds) throw new Error(what);
}

/** The event the instance makes of an entry; in winter, when Prague is an hour ahead of UTC. */
function ownEvent(id: string, event: AddedEvent): AppEvent {
  const { title, startLocal, endLocal, tzid } = event;
  const utc = (local: string) =>
    new Date(Date.parse(`${local}Z`) - HOUR).toISOString().replace(".000Z", "Z");
  return {
    ...{ id, title, startLocal, endLocal, tzid, status: "scheduled", allDay: false },
    ...{ location: null, description: null, url: `${HOME}/events/${id}` },
    ...{ startUtc: utc(startLocal), endUtc: utc(endLocal), rrule: null, removed: [] },
  };
}

/** One account on the instance, as contract.ts describes it. */
class Account {
  readonly events = new Map<string, AppEvent>();
  readonly had = new Map<string, { event: AddedEvent; stands: boolean }>();
  /** The place of everything it ever had, which names the entry it came from. */
  readonly everHad = new Set<string | null>();
  full = false;
  /** What is added becomes an event of theirs at once (rc79 E3). */
  yours = false;

  save(now: number, entryId: string, event: AddedEvent): SavedResult {
    must(entryIdSchema.safeParse(entryId).success, `sent the id ${entryId}, which stops them all`);
    const before = this.had.get(entryId);
    if (before !== undefined && !before.stands) return { entryId, result: "gone" };
    if (Date.parse(`${event.endLocal}Z`) - HOUR <= now)
      return { entryId, result: "refused", why: "over" };
    if (before === undefined && this.full) return { entryId, result: "refused", why: "full" };
    this.everHad.add(event.location);
    if (before === undefined && this.yours) {
      this.had.set(entryId, { event, stands: false });
      this.events.set(`own-${entryId}`, ownEvent(`own-${entryId}`, event));
      return { entryId, result: "gone" };
    }
    this.had.set(entryId, { event, stands: true });
    return { entryId, result: "saved" };
  }
  /** The instance lists no saved event that is over. */
  age(now: number): void {
    for (const h of this.had.values())
      if (Date.parse(`${h.event.endLocal}Z`) - HOUR <= now) h.stands = false;
  }
}

type Fault = "none" | "before" | "after";
/** An error this test made, rather than a promise broken. */
const made = (error: unknown) => error instanceof Error && error.message.startsWith("failed ");

class World {
  now = T0;
  accountId = 0;
  readonly accounts: Account[] = [];
  account = new Account();
  readonly entries = new Map<string, PhoneEntry>();
  reminder: Reminder = "never";
  /** The reminder on an entry, in minutes before; not there for none. */
  readonly rings = new Map<string, number>();
  /** Entries whose reminder a person changed since the app last wrote one. */
  readonly byHand = new Set<string>();
  /** Which event's date each entry the app made is for. The app itself is never told. */
  readonly madeFor = new Map<string, string>();
  memoryText: string | null = null;
  memoryWrites = 0;
  calendarWrites = 0;
  sent = 0;
  /** Keys whose entry a person deleted after the app had noted it, and whose event has it still. */
  readonly away = new Set<string>();
  /** Keys whose entry a person ever deleted. */
  readonly deleted = new Set<string>();
  /** Places of entries another account had saved, as far as the app knew. */
  readonly settled = new Set<string>();
  /** Places of entries that were there, not known to be saved, when another account came. */
  readonly unasked = new Set<string>();
  private ids = 0;

  id(kind: string): string {
    this.ids += 1;
    return `${kind}${this.ids}`;
  }

  memory(): Memory | null {
    return this.memoryText === null ? null : memorySchema.parse(JSON.parse(this.memoryText));
  }

  keys(): Map<string, { event: AppEvent; details: Details }> {
    const all = new Map<string, { event: AppEvent; details: Details }>();
    for (const event of this.account.events.values())
      for (const on of datesOf(event, this.now - BACK_MS, this.now + AHEAD_MS))
        all.set(keyOf(event.id, on.date), { event, details: detailsOf(HOME, event, on) });
    return all;
  }

  /** A date an event no longer has may come back later with an entry of its own. */
  forgetAway(): void {
    const keys = this.keys();
    for (const key of this.away) if (!keys.has(key)) this.away.delete(key);
  }

  delete(entry: PhoneEntry): void {
    this.entries.delete(entry.id);
    const key = this.madeFor.get(entry.id);
    if (key === undefined) return;
    this.deleted.add(key);
    const m = this.memory();
    if (
      m !== null &&
      m.account === String(this.accountId) &&
      m.shown[key] === entry.id &&
      !m.leaving.includes(key) &&
      this.keys().has(key)
    )
      this.away.add(key);
  }

  remind(id: string, remind: Remind): void {
    if (remind === "leave") return;
    this.byHand.delete(id);
    if (remind === null) this.rings.delete(id);
    else this.rings.set(id, remind);
  }

  private others(): PhoneEntry[] {
    return [...this.entries.values()].filter((e) => !this.madeFor.has(e.id));
  }

  /** Connect an account: a new one, or one the phone was connected to before. */
  connect(next: number): void {
    if (next === this.accountId) return;
    this.accounts[this.accountId] = this.account;
    this.accountId = next;
    this.account = this.accounts[next] ?? new Account();
    this.away.clear();
  }
  /**
   * The app takes note of another account, as its first sync for it writes its memory: what the one
   * before left is that one's from here on. A sync that never got so far has changed nothing.
   */
  private takeOver(next: string): void {
    const m = this.memory();
    if (m === null || m.account === next) return;
    for (const e of this.others()) {
      const known = m.added[e.id];
      if (known !== undefined && known.saved !== null) this.settled.add(e.place);
      // Only what the account before had no word of: this one is asked about those.
      else if (!this.settled.has(e.place)) this.unasked.add(e.place);
    }
  }
  /** The person says whether the account there is now may have what waits. */
  answer(send: "yes" | "no"): void {
    const m = this.memory();
    if (m === null || m.account !== String(this.accountId)) return;
    if (send === "yes")
      for (const [id, a] of Object.entries(m.added)) {
        const place = this.entries.get(id)?.place;
        if (a.send === "ask" && place !== undefined) this.unasked.delete(place);
      }
    this.memoryText = JSON.stringify(afterAsked(m, send));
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
      home: HOME,
      account: String(this.accountId),
      now: () => this.now,
      phoneZone: ZONE,
      reminder: this.reminder,
      makeId: () => {
        this.ids += 1;
        return `00000000-0000-4000-8000-${String(this.ids).padStart(12, "0")}`;
      },
      instance: {
        events: () =>
          failing(() => ({
            events: [...this.account.events.values()],
            saved: [...this.account.had]
              .filter(([, h]) => h.stands)
              .map(([entryId]) => ({ entryId }))
              // Another of the account's phones added this one.
              .concat({ entryId: "99999999-9999-4999-8999-999999999999" }),
          })),
        save: (entries) =>
          failing(() => {
            this.sent += entries.length;
            return entries.map((e) => {
              const place = e.event.location ?? "";
              must(!this.settled.has(place), `${place} is another account's, and was sent`);
              must(!this.unasked.has(place), `${place} was sent to another account unasked`);
              return this.account.save(this.now, e.entryId, e.event);
            });
          }),
      },
      calendar: {
        entries: () => failing(() => [...this.entries.values()]),
        make: (details, remind, like) =>
          failing(() => {
            const [key] = [...this.keys()].find(([, k]) => k.details.notes === details.notes) ?? [];
            must(key !== undefined, `made "${details.notes}", which no event has`);
            for (const [id, other] of this.madeFor)
              must(other !== key || !this.entries.has(id), `a second entry for ${key}`);
            must(!this.away.has(key), `${key} was deleted here, and came back`);
            this.calendarWrites += 1;
            const id = this.id("entry-");
            this.entries.set(id, { ...details, id, repeats: false });
            this.madeFor.set(id, key);
            this.remind(id, remind);
            if (like !== null) {
              must(this.entries.has(like) && !this.madeFor.has(like), `${like} was somebody's`);
              const theirs = this.rings.get(like);
              if (typeof remind !== "number" && theirs !== undefined) {
                this.rings.set(id, theirs);
                this.byHand.add(id);
              }
            }
            return id;
          }),
        change: (id, details, remind) =>
          failing(() => {
            const entry = this.entries.get(id);
            must(
              entry !== undefined && this.madeFor.has(id),
              `changed ${id}, which isn't the app's`,
            );
            this.calendarWrites += 1;
            this.entries.set(id, { ...entry, ...details });
            this.remind(id, remind);
          }),
        remove: (id) =>
          failing(() => {
            const entry = this.entries.get(id);
            must(entry !== undefined, `removed ${id}, which isn't there`);
            if (!this.madeFor.has(id)) this.mayRemove(entry);
            this.calendarWrites += 1;
            this.entries.delete(id);
          }),
      },
      memory: {
        read: async () => this.memory(),
        write: (memory) =>
          failing(() => {
            this.takeOver(memory.account);
            this.memoryWrites += 1;
            this.memoryText = JSON.stringify(memory);
          }),
      },
    };
  }

  private mayRemove(entry: PhoneEntry): void {
    const { place, title } = entry;
    must(this.account.everHad.has(place), `removed ${place}, which this account never had`);
    must(!this.settled.has(place), `removed ${place}, which another account saved`);
    const copies = [...this.account.had.values()].filter((h) => h.event.location === place);
    must(!copies.some((h) => h.stands), `removed ${place}, which still stands`);
    const became = [...this.account.events.values()].some(
      (e) => e.title === title && Date.parse(e.startUtc ?? "") === entry.start,
    );
    must(endOf(entry) > this.now || became, `removed ${place} for being over`);
  }
}

function drawInt(tc: hegel.TestCase, min: number, max: number): number {
  return tc.draw(gs.integers({ minValue: min, maxValue: max }));
}
function drawOf<T>(tc: hegel.TestCase, from: readonly T[]): T | undefined {
  return from.length === 0 ? undefined : from[drawInt(tc, 0, from.length - 1)];
}
const RULES = [
  "FREQ=WEEKLY;COUNT=3",
  "FREQ=WEEKLY;BYDAY=MO,TH;COUNT=5",
  "FREQ=MONTHLY;BYDAY=-1FR",
  "FREQ=DAILY;INTERVAL=2;UNTIL=20261220T180000Z",
];

function drawEvent(tc: hegel.TestCase, id: string): AppEvent {
  const allDay = drawInt(tc, 0, 3) === 0;
  const day = `2026-12-${String(drawInt(tc, 1, 28)).padStart(2, "0")}`;
  const rrule = (allDay ? RULES.slice(0, 2) : RULES)[drawInt(tc, 0, 7)] ?? null;
  return {
    id,
    status: drawInt(tc, 0, 5) === 0 ? "cancelled" : "scheduled",
    title: `event ${drawInt(tc, 0, 3)}`,
    location: drawInt(tc, 0, 1) === 0 ? null : "here",
    description: null,
    // Null where only Busy is shown.
    url: drawInt(tc, 0, 1) === 0 ? null : `${HOME}/events/${id}`,
    allDay,
    startLocal: allDay ? day : `${day}T19:00:00`,
    endLocal: allDay
      ? new Date(Date.parse(day) + DAY_MS).toISOString().slice(0, 10)
      : `${day}T20:00:00`,
    tzid: allDay ? null : ZONE,
    startUtc: allDay ? null : `${day}T18:00:00Z`,
    endUtc: allDay ? null : `${day}T19:00:00Z`,
    rrule,
    ...drawOf(tc, [
      {},
      {},
      { coming: "going" },
      { coming: "maybe" },
      { coming: "not_going" },
    ] as const),
    removed: rrule !== null && drawInt(tc, 0, 2) === 0 ? [allDay ? day : `${day}T19:00:00`] : [],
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
  };
}

function step(tc: hegel.TestCase, w: World): void {
  const event = () => drawOf(tc, [...w.account.events.keys()]);
  const entry = () => drawOf(tc, [...w.entries.values()]);
  const saved = () =>
    drawOf(
      tc,
      [...w.account.had].filter(([, h]) => h.stands),
    );
  switch (drawInt(tc, 0, 15)) {
    case 0: {
      // A new event, or one that was listed before and is again: few ids, so that both are common.
      const id = `e${drawInt(tc, 0, 3)}`;
      w.account.events.set(id, drawEvent(tc, id));
      break;
    }
    case 1: {
      const id = event();
      if (id !== undefined) w.account.events.set(id, drawEvent(tc, id));
      break;
    }
    case 2: {
      const id = event();
      if (id !== undefined) w.account.events.delete(id);
      break;
    }
    case 3:
    case 4: {
      const id = w.id("entry-");
      w.entries.set(id, { ...drawAdded(tc, `at ${id}`), id, repeats: false });
      break;
    }
    case 5: {
      // Changed by a person, one of the app's too: all but its last line, which nobody types over.
      const e = entry();
      if (e === undefined) break;
      const repeats = w.madeFor.has(e.id) && drawInt(tc, 0, 3) === 0;
      w.entries.set(e.id, { ...e, ...drawAdded(tc, e.place), notes: e.notes, repeats });
      break;
    }
    case 6: {
      const e = entry();
      if (e !== undefined) w.delete(e);
      break;
    }
    case 7: {
      // Going on a saved event: an event of its own from then on, by the same name and time.
      const s = saved();
      if (s === undefined) break;
      s[1].stands = false;
      const id = w.id("went-");
      const { title, startLocal, endLocal, tzid } = s[1].event;
      const from = [...w.entries.values()].find((e) => e.place === s[1].event.location);
      const utc = (at: number) => new Date(at).toISOString();
      const start = from?.start ?? T0;
      w.account.events.set(id, {
        ...drawEvent(tc, id),
        ...{ title, startLocal, endLocal, tzid, allDay: false, rrule: null, removed: [] },
        startUtc: utc(start),
        endUtc: utc(from === undefined ? start + HOUR : endOf(from)),
      });
      break;
    }
    case 8: {
      // Removed on the website.
      const s = saved();
      if (s !== undefined) s[1].stands = false;
      break;
    }
    case 9:
      w.account.full = !w.account.full;
      break;
    case 10:
      w.now += drawInt(tc, 1, 40) * DAY_MS;
      break;
    case 11:
      w.answer(drawInt(tc, 0, 1) === 0 ? "yes" : "no");
      break;
    case 12:
      w.reminder = drawOf(tc, ["never", "ten", "hour", "day"] as const) ?? "never";
      break;
    case 13: {
      // Set on one entry by a person, in a calendar app.
      const e = entry();
      if (e === undefined) break;
      w.rings.set(e.id, 5);
      w.byHand.add(e.id);
      break;
    }
    case 14:
      w.account.yours = !w.account.yours;
      break;
    default:
      w.connect(drawInt(tc, 0, 2));
  }
  w.account.age(w.now);
  w.forgetAway();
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
        instance: { events: ports.instance.events, save: noting(ports.instance.save) },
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
    must(w.sent === before.sent || w.account.full, "sent again, with nothing new to say");

    const memory = w.memory();
    must(memory !== null, "a sync leaves a memory");
    const keys = w.keys();
    for (const [key, { details, event }] of keys) {
      const here = [...w.entries.values()].filter((e) => w.madeFor.get(e.id) === key);
      must(here.length <= 1, `${key} has more than one entry`);
      const [one] = here;
      if (one !== undefined) {
        must(
          !one.repeats && sameDetails(one, details),
          `${key}'s entry isn't as the instance has it`,
        );
        must(details.notes.endsWith(linkOf(HOME, event, key.split("@")[1] ?? null)), "its link");
        const rings = w.rings.get(one.id) ?? null;
        if (w.byHand.has(one.id)) must(rings === 5, `${key}'s reminder was somebody's own`);
        else if (details.start > w.now)
          must(rings === minutesBefore(w.reminder, event), `${key} rings ${rings} before`);
      } else if (details.end > w.now - BACK_MS) {
        must(w.deleted.has(key), `${key} has no entry, and nobody deleted it`);
      }
    }
    for (const e of w.entries.values()) {
      const key = w.madeFor.get(e.id);
      if (key !== undefined) {
        const [event = "", date] = key.split("@");
        const past = date !== undefined && Date.parse(date) < w.now - BACK_MS + 2 * DAY_MS;
        must(
          keys.has(key) || (past && w.account.events.has(event)),
          `an entry for ${key}, which isn't listed`,
        );
        continue;
      }
      const known = memory.added[e.id];
      const event = addedOf(e, ZONE);
      if (event === null) continue;
      must(known !== undefined, `${e.place} was never looked at`);
      if (known.done || known.send !== "yes") continue;
      const copy = w.account.had.get(known.entryId);
      must(
        known.refused !== null || (copy?.stands === true && sameAdded(copy.event, event)),
        `${e.place} is neither saved as it is, nor refused`,
      );
    }
  }, propertySettings));
