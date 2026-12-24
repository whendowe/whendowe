// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  addedOf,
  type Details,
  detailsOf,
  type PhoneEntry,
  sameAdded,
  sameDetails,
} from "./convert";
import { type AddedEvent, type EventsResponse, MAX_ENTRIES } from "./instance";
import { type Memory, newMemory } from "./memory";

// The sync's one decision (DESIGN §10 *An app for the phone*, rc74): from the instance's list, the
// calendar's entries and what the app remembers, what to write. Pure, and it never fails: the
// property test runs it through any order of what people, other apps and bad connections do.

export type Write =
  /** Make an event's entry, carrying the event's id as its mark. */
  | { readonly kind: "make"; readonly event: string; readonly details: Details }
  /** Put an event's entry right: the event changed, or somebody changed the entry. */
  | { readonly kind: "change"; readonly entry: string; readonly details: Details }
  | {
      readonly kind: "send";
      readonly entries: readonly { readonly entryId: string; readonly event: AddedEvent }[];
    }
  | { readonly kind: "remove"; readonly entry: string; readonly mark: string | null };

export interface Plan {
  /** To be kept before the first write: it says what is about to be done. */
  readonly memory: Memory;
  readonly writes: readonly Write[];
}

export interface PlanInput {
  /** Which connection `list` came by. */
  readonly connection: string;
  readonly memory: Memory | null;
  /** The instance's answer, asked for after anything sent before was answered. */
  readonly list: EventsResponse;
  /**
   * EVERY entry in the calendar, read after the list. One left out is taken to be deleted, so
   * when the calendar can't be read whole (it is hidden, say) there must be no plan at all.
   */
  readonly entries: readonly PhoneEntry[];
  /** The phone's zone, for an entry that names none. */
  readonly phoneZone: string;
  /** A new id for an entry someone added: random, never used before. */
  readonly makeId: () => string;
}

export function plan({ connection, memory, list, entries, phoneZone, makeId }: PlanInput): Plan {
  const was = memory?.connection === connection ? memory : newMemory(connection);
  const wasShown = new Set(was.shown);
  const wasLeaving = new Set(was.leaving);
  const wasHidden = new Set(was.hidden);

  const makes: Write[] = [];
  const changes: Write[] = [];
  const removes: Write[] = [];
  const shown: string[] = [];
  const leaving: string[] = [];
  const hidden: string[] = [];

  // The instance's events, each with one entry.
  const ours = new Map<string, PhoneEntry>();
  const others: PhoneEntry[] = [];
  for (const entry of entries) {
    if (entry.mark === null) others.push(entry);
    else if (!ours.has(entry.mark)) ours.set(entry.mark, entry);
    // A second one for the same event, however it came about. No mark: its event keeps the first.
    else removes.push({ kind: "remove", entry: entry.id, mark: null });
  }
  const listed = new Set<string>();
  for (const event of list.events) {
    if (listed.has(event.id)) continue;
    listed.add(event.id);
    const entry = ours.get(event.id);
    const details = detailsOf(event);
    if (entry !== undefined) {
      shown.push(event.id);
      if (!sameDetails(entry, details)) changes.push({ kind: "change", entry: entry.id, details });
    } else if (
      wasHidden.has(event.id) ||
      // It was there, the app didn't take it away, and it's gone: somebody deleted it here.
      (wasShown.has(event.id) && !wasLeaving.has(event.id))
    ) {
      hidden.push(event.id);
    } else {
      makes.push({ kind: "make", event: event.id, details });
    }
  }
  for (const [event, entry] of ours) {
    if (listed.has(event)) continue;
    shown.push(event);
    leaving.push(event);
    removes.push({ kind: "remove", entry: entry.id, mark: event });
  }

  // What others added. Only what is still there is remembered: one deleted before it was sent
  // was never wanted, and one deleted after is saved, which the phone has no say in.
  const standing = new Set(list.saved.map((s) => s.entryId));
  const added: Memory["added"] = {};
  const toSend: { entryId: string; event: AddedEvent }[] = [];
  for (const entry of others) {
    const known = was.added[entry.id];
    const event = addedOf(entry, phoneZone);
    if (known !== undefined && known.saved !== null && !standing.has(known.entryId)) {
      // The instance had it and no longer lists it: gone to, removed there, or over. This is the
      // only way an entry someone added is ever removed.
      added[entry.id] = known;
      removes.push({ kind: "remove", entry: entry.id, mark: null });
      continue;
    }
    if (event === null) {
      if (known !== undefined) added[entry.id] = known;
      continue;
    }
    const now = known ?? { entryId: makeId(), saved: null, refused: null };
    added[entry.id] = now;
    if (now.saved !== null && sameAdded(now.saved, event)) continue;
    // Refused for what it is, it would be refused again until it is changed; for want of room,
    // it is tried again.
    if (now.refused !== null && now.refused.why !== "full" && sameAdded(now.refused.event, event))
      continue;
    toSend.push({ entryId: now.entryId, event });
  }
  const sends: Write[] = [];
  for (let i = 0; i < toSend.length; i += MAX_ENTRIES)
    sends.push({ kind: "send", entries: toSend.slice(i, i + MAX_ENTRIES) });

  return {
    memory: { connection, shown, leaving, hidden, added },
    // New entries before old ones go, so that going to a saved event never leaves a gap.
    writes: [...makes, ...changes, ...sends, ...removes],
  };
}
