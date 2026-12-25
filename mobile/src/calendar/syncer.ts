// SPDX-License-Identifier: AGPL-3.0-or-later
import { randomUUID } from "expo-crypto";
import { APP_ID, APP_NAME } from "../build";
import { forgetKey, getKept, keep, readKey, readMemory, writeMemory } from "../keep";
import { instanceOf } from "../sync/api";
import { Ended, sync } from "../sync/run";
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
  const { instance, calendar, connection } = getKept();
  if (instance === null || calendar === null || connection === null || connection.ended)
    return "nothing";
  try {
    if ((await permission()) !== "granted") return "locked";
    const key = await readKey();
    if (key === null) throw new Ended("this phone has no key");
    const done = await sync({
      home: instance,
      account: connection.account,
      now: Date.now,
      phoneZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      makeId: randomUUID,
      instance: instanceOf(instance, key),
      calendar: {
        entries: async (remembered) => {
          const seen = await look(calendar, MAKER, new Date(), remembered);
          if (seen.kind !== "there") throw new Unreadable(seen.kind);
          return seen.entries;
        },
        make: (details) => makeEntry(calendar, MAKER, details),
        change: (entry, details) => changeEntry(calendar, entry, details),
        remove: (entry) => removeEntry(calendar, entry),
      },
      memory: {
        read: async () => readMemory(calendar),
        write: async (memory) => writeMemory(calendar, memory),
      },
    });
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
