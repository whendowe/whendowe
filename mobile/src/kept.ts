// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";

// What the app keeps between runs. No React Native here: keep.ts reads and writes the file.

export const keptSchema = z.object({
  /** The instance's origin, or null until one is chosen. */
  instance: z.string().nullable(),
  /** The calendar the app made on this phone, by the id Android gave it; null while it is off. */
  calendar: z.string().nullable(),
  /** When the calendar was last read, as an ISO instant. */
  readAt: z.string().nullable(),
});
export type Kept = z.infer<typeof keptSchema>;

export const NOTHING_KEPT: Kept = { instance: null, calendar: null, readAt: null };

/** The file's text, or nothing kept when there is none or it can't be read. */
export function parseKept(text: string | null): Kept {
  if (text === null) return NOTHING_KEPT;
  try {
    return keptSchema.catch(NOTHING_KEPT).parse(JSON.parse(text));
  } catch {
    return NOTHING_KEPT;
  }
}
