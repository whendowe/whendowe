// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { type AddedEvent, addedEventSchema, type SavedResult } from "./instance";

// What the app remembers between syncs, and how each thing done changes it. Pure; every function
// gives a new memory. It is written to the phone after each step, so a sync cut off anywhere
// goes on from what was done.

const added = z.object({
  /** The phone's own id for it, sent with it: made once, before it is first sent. */
  entryId: z.string(),
  /** What the instance has of it, or null until it has said that it has it. */
  saved: addedEventSchema.nullable(),
  /** What it refused and why, until the entry is changed. */
  refused: z
    .object({ event: addedEventSchema, why: z.enum(["over", "invalid", "full"]) })
    .nullable(),
});

export const memorySchema = z.object({
  /**
   * The connection all of this is about. What one account said it has saved says nothing about
   * another: with a new connection everything added is sent again before any of it can go.
   */
  connection: z.string(),
  /** Events whose entry was seen in the calendar. One that is missing later was deleted there. */
  shown: z.array(z.string()),
  /** Events whose entry the app is about to remove: when it's missing, nobody hid it. */
  leaving: z.array(z.string()),
  /** Events whose entry was deleted on this phone, which stay away while the instance lists them. */
  hidden: z.array(z.string()),
  /** Entries others added, by Android's id for them. */
  added: z.record(z.string(), added),
});
export type Memory = z.infer<typeof memorySchema>;

export function newMemory(connection: string): Memory {
  return { connection, shown: [], leaving: [], hidden: [], added: {} };
}

/** An event's entry was made. */
export function afterMade(m: Memory, event: string): Memory {
  return { ...m, shown: [...m.shown.filter((id) => id !== event), event] };
}

/** An entry was removed: an event's, by its mark, or one that was added. */
export function afterRemoved(m: Memory, entry: string, mark: string | null): Memory {
  if (mark !== null)
    return {
      ...m,
      shown: m.shown.filter((id) => id !== mark),
      leaving: m.leaving.filter((id) => id !== mark),
    };
  const { [entry]: _, ...rest } = m.added;
  return { ...m, added: rest };
}

/** The instance answered about what was sent. One it doesn't mention is as if never sent. */
export function afterSent(
  m: Memory,
  sent: readonly { readonly entryId: string; readonly event: AddedEvent }[],
  results: readonly SavedResult[],
): Memory {
  const said = new Map(results.map((r) => [r.entryId, r]));
  const events = new Map(sent.map((s) => [s.entryId, s.event]));
  return {
    ...m,
    added: Object.fromEntries(
      Object.entries(m.added).map(([entry, a]) => {
        const result = said.get(a.entryId);
        const event = events.get(a.entryId);
        if (result === undefined || event === undefined) return [entry, a];
        return result.result === "refused"
          ? [entry, { ...a, refused: { event, why: result.why } }]
          : [entry, { ...a, saved: event, refused: null }];
      }),
    ),
  };
}
