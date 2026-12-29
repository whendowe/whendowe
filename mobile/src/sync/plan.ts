// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type AddedEvent,
  type EventsResponse,
  entryIdSchema,
  MAX_ENTRIES,
} from "../contract";
import {
  addedOf,
  type Details,
  detailsOf,
  endOf,
  isOurLink,
  keyOf,
  keyParts,
  lastLine,
  linkOf,
  type PhoneEntry,
  sameAdded,
  sameDetails,
} from "./convert";
import { DAY_MS, datesOf } from "./dates";
import { type Added, type Memory, newMemory } from "./memory";
import { minutesBefore, type Remind, type Reminder, remindOf } from "./remind";

// The sync's one decision (DESIGN §10 *An app for the phone*, rc74): from the instance's list, the
// calendar's entries and what the app remembers, what to write. Pure, and it never fails: the
// property test runs it through any order of what people, other apps and bad connections do.

/** How far back and ahead a repeating event has entries. What was made stays as time passes. */
export const BACK_MS = 31 * DAY_MS;
export const AHEAD_MS = 366 * DAY_MS;

export type Write =
  /** Make the entry for an event's date. */
  | {
      readonly kind: "make";
      readonly key: string;
      readonly details: Details;
      readonly remind: Remind;
      /** The entry someone added that this one takes the place of: its reminders are kept. */
      readonly like: string | null;
    }
  /** Put one right: the event changed, or somebody changed the entry, or its reminder is another. */
  | {
      readonly kind: "change";
      readonly key: string;
      readonly entry: string;
      readonly details: Details;
      readonly remind: Remind;
    }
  | {
      readonly kind: "send";
      readonly entries: readonly { readonly entryId: string; readonly event: AddedEvent }[];
    }
  /** `key` is null for an entry someone added. */
  | { readonly kind: "remove"; readonly entry: string; readonly key: string | null };

export interface Plan {
  /** To be kept before the first write: it says what is about to be done. */
  readonly memory: Memory;
  readonly writes: readonly Write[];
}

export interface PlanInput {
  /** The instance's address, for the link of an entry that has no page. */
  readonly home: string;
  readonly account: string;
  /** Null when this calendar has never been synced. */
  readonly memory: Memory | null;
  /** The instance's answer, asked for after anything sent before was answered. */
  readonly list: EventsResponse;
  /**
   * EVERY entry in the calendar, read after the list. One left out is taken to be deleted, so
   * when the calendar can't be read whole (it is hidden, say) there must be no plan at all.
   */
  readonly entries: readonly PhoneEntry[];
  readonly now: number;
  /** The phone's zone, for an entry that names none. */
  readonly phoneZone: string;
  /** A new id for an entry someone added: a random UUID, never used before. */
  readonly makeId: () => string;
  /** The reminder set for all of your events. */
  readonly reminder: Reminder;
}

interface Wanted {
  readonly details: Details;
  readonly link: string;
  /** Whether it is worth making: not one that was over before the window. */
  readonly make: boolean;
  readonly title: string;
  readonly remind: Remind;
}

/** Every entry the instance's events should have, by key. */
function wantedOf(input: PlanInput, rings: Readonly<Record<string, number>>): Map<string, Wanted> {
  const { home, now, reminder } = input;
  const { events } = input.list;
  const wanted = new Map<string, Wanted>();
  const from = now - BACK_MS;
  for (const event of events)
    for (const on of datesOf(event, from, now + AHEAD_MS)) {
      const key = keyOf(event.id, on.date);
      wanted.set(key, {
        details: detailsOf(home, event, on),
        link: linkOf(home, event, on.date),
        make: on.end > from,
        title: event.title.trim(),
        remind: remindOf(minutesBefore(reminder, event), rings[key] ?? null, on, now),
      });
    }
  return wanted;
}

export function plan(input: PlanInput): Plan {
  const { home, account, list, entries, now } = input;
  const was = input.memory ?? newMemory(account);
  const makes: Write[] = [];
  const changes: Write[] = [];
  const removes: Write[] = [];

  const wanted = wantedOf(input, was.rings);
  const listed = new Map(list.events.map((e) => [e.id, e]));
  // A day over, since a date in its own zone may be the next one already.
  const oldest = new Date(now - BACK_MS + DAY_MS).toISOString().slice(0, 10);
  /** A date gone by that this event has had an entry for: it is left as it was. */
  const isPast = (key: string) => {
    const { event, date } = keyParts(key);
    return date !== null && date <= oldest && listed.has(event) && !wanted.has(key);
  };

  // Which entries are the app's: those it remembers making, and those it was about to make when
  // it was stopped, by the link they carry. With no memory at all, the link alone has to do.
  const byId = new Map(Object.entries(was.shown).map(([key, entry]) => [entry, key]));
  const byLink = new Map(Object.entries(was.making).map(([key, link]) => [link, key]));
  if (input.memory === null) for (const [key, { link }] of wanted) byLink.set(link, key);
  const ours = new Map<string, PhoneEntry>();
  const others: PhoneEntry[] = [];
  for (const entry of entries) {
    const key = byId.get(entry.id);
    if (key !== undefined) ours.set(key, entry);
    else others.push(entry);
  }
  const links = new Set([...wanted.values()].map((w) => w.link));
  const added = others.filter((entry) => {
    const link = lastLine(entry.notes);
    const key = byLink.get(link);
    if (key !== undefined && !ours.has(key)) {
      ours.set(key, entry);
      return false;
    }
    // A copy somebody made of an entry of the app's: theirs to keep, and nothing to save.
    return !links.has(link) && !isOurLink(home, link);
  });

  const shown: Record<string, string> = {};
  const making: Record<string, string> = {};
  const leaving: string[] = [];
  const hidden: string[] = [];
  const wasLeaving = new Set(was.leaving);
  const wasHidden = new Set(was.account === account ? was.hidden : []);
  /** What someone added and the instance has had, by the title and start of the event it became. */
  const became = new Map(
    added
      .filter((e) => (was.added[e.id]?.saved ?? null) !== null)
      .map((e) => [JSON.stringify([e.title.trim(), e.start]), e.id]),
  );
  for (const [key, { details, link, make, title, remind }] of wanted) {
    const entry = ours.get(key);
    if (entry !== undefined) {
      shown[key] = entry.id;
      if (entry.repeats) {
        // Somebody made it repeat. Made anew by the next sync, as one date again.
        leaving.push(key);
        removes.push({ kind: "remove", entry: entry.id, key });
      } else if (!sameDetails(entry, details) || remind !== "leave") {
        changes.push({ kind: "change", key, entry: entry.id, details, remind });
      }
    } else if (wasHidden.has(key) || (key in was.shown && !wasLeaving.has(key))) {
      // It was there, the app didn't take it away, and it's gone: somebody deleted it here.
      hidden.push(key);
    } else if (make) {
      making[key] = link;
      const like = became.get(JSON.stringify([title, details.start])) ?? null;
      makes.push({ kind: "make", key, details, remind, like });
    }
  }
  for (const [key, entry] of ours) {
    if (wanted.has(key)) continue;
    shown[key] = entry.id;
    if (isPast(key)) continue;
    leaving.push(key);
    removes.push({ kind: "remove", entry: entry.id, key });
  }

  const sorted = sortAdded(input, was, added);
  const rings = Object.fromEntries(Object.entries(was.rings).filter(([key]) => key in shown));
  return {
    memory: { account, shown, leaving, making, hidden, added: sorted.memory, rings },
    // New entries before old ones go, so that going to a saved event never leaves a gap.
    writes: [...makes, ...changes, ...sorted.sends, ...removes, ...sorted.removes],
  };
}

/**
 * What others added. Only what is still there is remembered: one deleted before it was sent was
 * never wanted, and one deleted after is saved, which the phone has no say in.
 */
function sortAdded(input: PlanInput, was: Memory, entries: readonly PhoneEntry[]) {
  const { account, list, now, phoneZone, makeId } = input;
  const standing = new Set(list.saved.map((s) => s.entryId));
  /** The event it became, listed at the same time under the same name. */
  const wentTo = (e: PhoneEntry) =>
    list.events.some(
      (o) =>
        o.title.trim() === e.title.trim() &&
        datesOf(o, e.start, e.start + 1).some((on) => on.start === e.start),
    );
  const memory: Record<string, Added> = {};
  const removes: Write[] = [];
  const toSend: { entryId: string; event: AddedEvent }[] = [];
  for (const entry of entries) {
    const known: Added = was.added[entry.id] ?? {
      entryId: makeId(),
      saved: null,
      refused: null,
      send: "yes",
      done: false,
    };
    let a = known;
    if (was.account !== account) {
      // Another account, and nothing is carried over to it. What the one before saved stays on the
      // phone as it is; what was never saved is asked about before this one gets it.
      if (a.saved !== null) a = { ...a, done: true };
      else a = { ...a, entryId: makeId(), refused: null, send: "ask" };
    }
    if (!entryIdSchema.safeParse(a.entryId).success) {
      // The instance refuses everything sent beside an id it doesn't take, so none is ever sent.
      if (a.saved !== null) a = { ...a, done: true };
      else a = { ...a, entryId: makeId() };
    }
    if (!a.done && a.saved !== null && !standing.has(a.entryId)) {
      // The instance had it and no longer lists it: gone to, removed there, or over. One that is
      // over stays, as it would in any calendar, unless the event it became is there too.
      if (endOf(entry) > now || wentTo(entry)) {
        memory[entry.id] = a;
        removes.push({ kind: "remove", entry: entry.id, key: null });
        continue;
      }
      a = { ...a, done: true };
    }
    memory[entry.id] = a;
    if (a.done || a.send !== "yes") continue;
    const event = addedOf(entry, phoneZone);
    if (event === null || (a.saved !== null && sameAdded(a.saved, event))) continue;
    // Refused for what it is, it would be refused again until it is changed; for want of room,
    // it is tried again.
    if (a.refused !== null && a.refused.why !== "full" && sameAdded(a.refused.event, event))
      continue;
    toSend.push({ entryId: a.entryId, event });
  }
  const sends: Write[] = [];
  for (let i = 0; i < toSend.length; i += MAX_ENTRIES)
    sends.push({ kind: "send", entries: toSend.slice(i, i + MAX_ENTRIES) });
  return { memory, sends, removes };
}
