// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AddedEvent, EventsResponse, SavedResult } from "../contract";
import type { Details, PhoneEntry } from "./convert";
import {
  afterMade,
  afterReminded,
  afterRemoved,
  afterSent,
  type Memory,
  sameMemory,
} from "./memory";
import { plan, type Write } from "./plan";
import type { Remind, Reminder } from "./remind";

// One sync: read, decide (plan.ts), write. What it reads and writes is handed in, so the
// property test runs this same code against a phone and an instance that fail half-way.

export interface SyncPorts {
  readonly home: string;
  readonly account: string;
  readonly now: () => number;
  readonly phoneZone: string;
  readonly makeId: () => string;
  readonly reminder: Reminder;
  readonly instance: {
    readonly events: () => Promise<EventsResponse>;
    readonly save: (
      entries: readonly { readonly entryId: string; readonly event: AddedEvent }[],
    ) => Promise<readonly SavedResult[]>;
  };
  readonly calendar: {
    /**
     * Every entry, or an error: never some of them (PlanInput.entries). `remembered` are the ids
     * of those that must be looked for by themselves when a list of the near years lacks them.
     */
    readonly entries: (remembered: readonly string[]) => Promise<readonly PhoneEntry[]>;
    /** Android's id for the entry made. Left without a reminder of its own, it gets those of `like`. */
    readonly make: (details: Details, remind: Remind, like: string | null) => Promise<string>;
    readonly change: (entry: string, details: Details, remind: Remind) => Promise<void>;
    readonly remove: (entry: string) => Promise<void>;
  };
  readonly memory: {
    readonly read: () => Promise<Memory | null>;
    readonly write: (memory: Memory) => Promise<void>;
  };
}

/** The instance no longer knows the phone's key: Disconnect, or 180 days unused. */
export class Ended extends Error {}

export interface Synced {
  readonly writes: number;
  /** Writes that failed, and are tried again by the next sync. */
  readonly failed: number;
}

/**
 * Run it once. Two must not run at the same time: the caller sees to that. A write that fails
 * doesn't stop the others; not being able to remember does, since going on would forget.
 */
export async function sync(ports: SyncPorts): Promise<Synced> {
  const { instance, calendar } = ports;
  const list = await instance.events();
  const was = await ports.memory.read();
  const remembered = was === null ? [] : [...Object.values(was.shown), ...Object.keys(was.added)];
  const entries = await calendar.entries(remembered);
  const planned = plan({ ...ports, now: ports.now(), memory: was, list, entries });
  let memory = planned.memory;
  if (was === null || !sameMemory(memory, was)) await ports.memory.write(memory);

  const perform = async (write: Write): Promise<Memory> => {
    switch (write.kind) {
      case "make":
        return afterMade(
          memory,
          write.key,
          await calendar.make(write.details, write.remind, write.like),
          write.remind,
        );
      case "change":
        await calendar.change(write.entry, write.details, write.remind);
        return afterReminded(memory, write.key, write.remind);
      case "send":
        return afterSent(memory, write.entries, await instance.save(write.entries));
      case "remove":
        await calendar.remove(write.entry);
        return afterRemoved(memory, write.entry, write.key);
      default: {
        const never: never = write;
        return never;
      }
    }
  };
  let failed = 0;
  for (const write of planned.writes) {
    let after: Memory;
    try {
      after = await perform(write);
    } catch (error) {
      // The key has ended: the instance would answer the rest the same way.
      if (error instanceof Ended) throw error;
      failed += 1;
      continue;
    }
    if (sameMemory(after, memory)) continue;
    memory = after;
    await ports.memory.write(memory);
  }
  return { writes: planned.writes.length, failed };
}
