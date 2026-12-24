// SPDX-License-Identifier: AGPL-3.0-or-later
import * as BackgroundTask from "expo-background-task";
import { randomUUID } from "expo-crypto";
import * as TaskManager from "expo-task-manager";
import { APP_ID, APP_NAME } from "../build";
import { forgetKey, getKept, keep, readKey, readMemory, writeMemory } from "../keep";
import { instanceOf } from "../sync/api";
import { Ended, sync } from "../sync/run";
import { changeEntry, look, makeEntry, permission, removeEntry } from "./phone";

// The sync with this phone and this instance: when the app is opened, on the button, and in the
// background as Android allows.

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
      connection: connection.id,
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

const TASK = "whendowe-sync";
const EVERY_MINUTES = 120;

/** Called as the app's code loads, also when Android starts it with no screen. */
export function defineBackgroundSync(): void {
  TaskManager.defineTask(TASK, async () => {
    const outcome = await alone(syncOnce);
    return outcome === "failed"
      ? BackgroundTask.BackgroundTaskResult.Failed
      : BackgroundTask.BackgroundTaskResult.Success;
  });
}

/** Ask Android to run it now and then while there is something to sync, and not otherwise. */
export async function setBackgroundSync(on: boolean): Promise<void> {
  try {
    if (on) await BackgroundTask.registerTaskAsync(TASK, { minimumInterval: EVERY_MINUTES });
    else await BackgroundTask.unregisterTaskAsync(TASK);
  } catch {
    // It is a convenience: without it, the calendar syncs when the app is opened.
  }
}
