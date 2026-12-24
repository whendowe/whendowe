// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { type AddedEvent, addedEventSchema, type SavedResult } from "../contract";

// What the app remembers between syncs about one calendar on the phone, and how each thing done
// changes it. Pure; every function gives a new memory. It is written to the phone after each
// step, so a sync cut off anywhere goes on from what was done.

const added = z.object({
  /** The phone's own id for it, sent with it: made once, before it is first sent. */
  entryId: z.string(),
  /** What the instance has of it, or null until it has said that it has it. */
  saved: addedEventSchema.nullable(),
  /** What it refused and why, until the entry is changed. */
  refused: z
    .object({ event: addedEventSchema, why: z.enum(["over", "invalid", "full"]) })
    .nullable(),
  /** Whether it may be sent: `ask` until the person has said so, for the account there is now. */
  send: z.enum(["yes", "ask", "no"]),
  /** Done with: neither sent again nor removed. It is over, or an earlier connection's. */
  done: z.boolean(),
});
export type Added = z.infer<typeof added>;

export const memorySchema = z.object({
  /** Whose events these are: the instance and what it calls the account (contract.ts). */
  account: z.string(),
  /** This connecting of the phone: the instance knows only what was sent since. */
  connection: z.string(),
  /** Entries of the instance's events, by key (convert.ts keyOf): Android's id for each. */
  shown: z.record(z.string(), z.string()),
  /** Keys whose entry the app is about to remove: when it's missing, nobody hid it. */
  leaving: z.array(z.string()),
  /** Keys whose entry the app is about to make, and the link it will carry. */
  making: z.record(z.string(), z.string()),
  /** Keys whose entry was deleted on this phone: they stay away while the event has that date. */
  hidden: z.array(z.string()),
  /** Entries others added, by Android's id for them. */
  added: z.record(z.string(), added),
});
export type Memory = z.infer<typeof memorySchema>;

export function newMemory(account: string, connection: string): Memory {
  return { account, connection, shown: {}, leaving: [], making: {}, hidden: [], added: {} };
}

function without<T>(from: Readonly<Record<string, T>>, key: string): Record<string, T> {
  const { [key]: _, ...rest } = from;
  return rest;
}

/** An event's entry was made. */
export function afterMade(m: Memory, key: string, entry: string): Memory {
  return { ...m, shown: { ...m.shown, [key]: entry }, making: without(m.making, key) };
}

/** An entry was removed: an event's, by its key, or one that was added. */
export function afterRemoved(m: Memory, entry: string, key: string | null): Memory {
  if (key === null) return { ...m, added: without(m.added, entry) };
  return { ...m, shown: without(m.shown, key), leaving: m.leaving.filter((k) => k !== key) };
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

/** How many entries wait for the person to say whether this account may have them. */
export function waiting(m: Memory): number {
  return Object.values(m.added).filter((a) => a.send === "ask").length;
}

/** The person said: send them to the account there is now, or leave them on the phone. */
export function afterAsked(m: Memory, send: "yes" | "no"): Memory {
  return {
    ...m,
    added: Object.fromEntries(
      Object.entries(m.added).map(([e, a]) => [e, a.send === "ask" ? { ...a, send } : a]),
    ),
  };
}

/**
 * Whether two say the same, so that there is nothing to write down. The order things were
 * remembered in says nothing: an entry removed and made again is last, and is no news for it.
 */
export function sameMemory(a: Memory, b: Memory): boolean {
  const said = (m: Memory) =>
    JSON.stringify([
      m.account,
      m.connection,
      ...[m.shown, m.making, m.added].map((r) => Object.entries(r).sort(byName)),
      ...[m.leaving, m.hidden].map((keys) => [...keys].sort()),
    ]);
  return said(a) === said(b);
}
const byName = ([a]: readonly [string, unknown], [b]: readonly [string, unknown]) =>
  a < b ? -1 : a > b ? 1 : 0;
