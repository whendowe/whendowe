// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";

// What the app keeps between runs. No React Native here: keep.ts reads and writes the files. The
// key itself is not among it: that is in Android's protected storage.

const connection = z.object({
  /** The instance and the account there, as one name (sync/memory.ts). */
  account: z.string(),
  /** This connecting, told from an earlier one. */
  id: z.string(),
  /** The instance stopped knowing the key: connect again. */
  ended: z.boolean(),
});
export type Connection = z.infer<typeof connection>;

export const keptSchema = z.object({
  /** The instance's origin, or null until one is chosen. */
  instance: z.string().nullable(),
  /** The calendar the app made on this phone, by the id Android gave it; null while it is off. */
  calendar: z.string().nullable(),
  connection: connection.nullable().default(null),
  /** When it was last synced, as an ISO instant. */
  syncedAt: z.string().nullable().default(null),
});
export type Kept = z.infer<typeof keptSchema>;

export const NOTHING_KEPT: Kept = {
  instance: null,
  calendar: null,
  connection: null,
  syncedAt: null,
};

/** The calendar is on and no account is connected to it, so nothing added to it is saved. */
export function mustConnect(kept: Kept): boolean {
  return kept.calendar !== null && (kept.connection === null || kept.connection.ended);
}

/** The file's text, or nothing kept when there is none or it can't be read. */
export function parseKept(text: string | null): Kept {
  if (text === null) return NOTHING_KEPT;
  try {
    return keptSchema.catch(NOTHING_KEPT).parse(JSON.parse(text));
  } catch {
    return NOTHING_KEPT;
  }
}
