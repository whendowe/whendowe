// SPDX-License-Identifier: AGPL-3.0-or-later
import { randomUUID } from "expo-crypto";
import { APP_ID, APP_NAME } from "../build";
import { forgetKey, getKept, keep, readKey, readMemory, writeMemory } from "../keep";
import { instanceOf } from "../sync/api";
import { Ended, type SyncPorts, sync } from "../sync/run";
import { changeEntry, look, makeEntry, permission, removeEntry } from "./phone";

// The sync with this phone and this instance: when the app is opened, on the button, and in the
// background as Android allows (background.ts).

export const MAKER = { id: APP_ID, name: APP_NAME };

let last: Promise<unknown> = Promise.resolve();
/** One piece of work on the calendar at a time, in the order asked: two syncs would double it. */
export function alone<T>(work: () => Promise<T>): Promise<T> {
  const mine = last.then(work, work);
  last = mine.catch(() => undefined);
  return mine;
}

export type Outcome =
  /** Not connected, or the calendar is off: there is nothing to do. */
  | "nothing"
  | "synced"
  /** Something couldn't be written, and will be tried again. */
  | "partly"
  | "ended"
  | "locked"
  | "hidden"
  | "gone"
  | "failed";

/** The calendar can't be read whole, so there is nothing to work from. */
class Unreadable extends Error {
  constructor(readonly outcome: "hidden" | "gone") {
    super(outcome);
  }
}

/** Sync once. Only ever inside `alone`. */
export async function syncOnce(): Promise<Outcome> {
  const { instance, calendar, connection, reminder, addAs } = getKept();
  if (instance === null || calendar === null || connection === null || connection.ended)
    return "nothing";
  try {
    if ((await permission()) !== "granted") return "locked";
    const key = await readKey();
    if (key === null) throw new Ended("this phone has no key");
    const api = instanceOf(instance, key);
    /** Something sent is an event of theirs now, which the list has from the next look on. */
    let became = false;
    const ports: SyncPorts = {
      home: instance,
      account: connection.account,
      now: Date.now,
      phoneZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      makeId: randomUUID,
      reminder,
      instance: {
        events: api.events,
        save: async (entries) => {
          const results = await api.save(entries, addAs);
          became ||= results.some((r) => r.result === "gone");
          return results;
        },
      },
      calendar: {
        entries: async (remembered) => {
          const seen = await look(calendar, MAKER, new Date(), remembered);
          if (seen.kind !== "there") throw new Unreadable(seen.kind);
          return seen.entries;
        },
        make: (details, remind, like) => makeEntry(calendar, MAKER, details, remind, like),
        change: (entry, details, remind) => changeEntry(calendar, entry, details, remind),
        remove: (entry) => removeEntry(calendar, entry),
      },
      memory: {
        read: async () => readMemory(calendar),
        write: async (memory) => writeMemory(calendar, memory),
      },
    };
    const first = await sync(ports);
    // Once more, so that its own entry takes the place of what was added, with its reminder.
    const done = became ? await sync(ports) : first;
    keep({ syncedAt: new Date().toISOString() });
    return done.failed === 0 ? "synced" : "partly";
  } catch (error) {
    if (error instanceof Unreadable) return error.outcome;
    if (!(error instanceof Ended)) return "failed";
    // Nothing in the calendar is touched: it is as it was when the phone connects again.
    keep({ connection: { ...connection, ended: true } });
    await forgetKey();
    return "ended";
  }
}
