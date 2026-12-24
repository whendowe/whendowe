// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Details, PhoneEntry } from "./convert";
import type { AddedEvent, EventsResponse, SavedResult } from "./instance";
import { afterMade, afterRemoved, afterSent, type Memory } from "./memory";
import { plan, type Write } from "./plan";

// One sync: read, decide (plan.ts), write. What it reads and writes is handed in, so the
// property test runs this same code against a phone and an instance that fail half-way.

export interface SyncPorts {
  /** The connection's name, kept with the memory. */
  readonly connection: string;
  readonly phoneZone: string;
  readonly makeId: () => string;
  readonly instance: {
    readonly events: () => Promise<EventsResponse>;
    readonly save: (
      entries: readonly { readonly entryId: string; readonly event: AddedEvent }[],
    ) => Promise<readonly SavedResult[]>;
  };
  readonly calendar: {
    /** Every entry, or an error: never some of them (PlanInput.entries). */
    readonly entries: () => Promise<readonly PhoneEntry[]>;
    readonly make: (mark: string, details: Details) => Promise<void>;
    readonly change: (entry: string, details: Details) => Promise<void>;
    readonly remove: (entry: string) => Promise<void>;
  };
  readonly memory: {
    readonly read: () => Promise<Memory | null>;
    readonly write: (memory: Memory) => Promise<void>;
  };
}

export interface Synced {
  readonly writes: number;
  /** Writes that failed, and are tried again by the next sync. */
  readonly failed: number;
}

/** Nothing to write down: told by what they say, as the same refusal twice is no news. */
function sameMemory(a: Memory, b: Memory): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Run it once. Two must not run at the same time: the caller sees to that. A write that fails
 * doesn't stop the others; not being able to remember does, since going on would forget.
 */
export async function sync(ports: SyncPorts): Promise<Synced> {
  const { connection, phoneZone, makeId, instance, calendar } = ports;
  const list = await instance.events();
  const entries = await calendar.entries();
  const was = await ports.memory.read();
  const planned = plan({ connection, memory: was, list, entries, phoneZone, makeId });
  let memory = planned.memory;
  if (was === null || !sameMemory(memory, was)) await ports.memory.write(memory);

  const perform = async (write: Write): Promise<Memory> => {
    switch (write.kind) {
      case "make":
        await calendar.make(write.event, write.details);
        return afterMade(memory, write.event);
      case "change":
        await calendar.change(write.entry, write.details);
        return memory;
      case "send":
        return afterSent(memory, write.entries, await instance.save(write.entries));
      case "remove":
        await calendar.remove(write.entry);
        return afterRemoved(memory, write.entry, write.mark);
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
    } catch {
      failed += 1;
      continue;
    }
    if (sameMemory(after, memory)) continue;
    memory = after;
    await ports.memory.write(memory);
  }
  return { writes: planned.writes.length, failed };
}
