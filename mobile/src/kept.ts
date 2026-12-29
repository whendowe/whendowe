// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { reminderSchema } from "./sync/remind";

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
  /** The reminder before all of your events (rc79 E3). */
  reminder: reminderSchema.default("never"),
  /** What is added in the phone's calendar becomes, from when it is chosen on. */
  addAs: z.enum(["maybe", "yours"]).default("maybe"),
});
export type Kept = z.infer<typeof keptSchema>;

export const NOTHING_KEPT: Kept = {
  instance: null,
  calendar: null,
  connection: null,
  syncedAt: null,
  reminder: "never",
  addAs: "maybe",
};

/** An account's key is here, and the instance knows it as far as this phone does. */
export function isConnected(kept: Pick<Kept, "connection">): boolean {
  return kept.connection !== null && !kept.connection.ended;
}

/**
 * The one state of the phone's calendar, which every screen goes by: it works (`on`: there, and
 * connected), there is none (`off`), or it is there and doesn't work, for the first reason to mend.
 */
export type CalendarNow =
  | "off"
  /** Android took the permission back. */
  | "locked"
  /** No account is connected: the instance was changed. */
  | "unconnected"
  /** The instance stopped knowing this phone. */
  | "ended"
  /** Hidden in a calendar app. */
  | "hidden"
  /** It couldn't be read just now. */
  | "failed"
  | "on";

/** `seen` is what the last look at the calendar said, which may be from before what is kept. */
export function calendarNow(
  { calendar, connection }: Pick<Kept, "calendar" | "connection">,
  seen: "off" | "locked" | "hidden" | "failed" | "on",
): CalendarNow {
  if (calendar === null) return "off";
  if (seen === "locked") return "locked";
  if (connection === null) return "unconnected";
  if (connection.ended) return "ended";
  return seen === "off" ? "on" : seen;
}

/** What to say, and the one button that mends it, where a press does: the same on every screen. */
export function toMend(now: CalendarNow): { readonly why: string; readonly press: string } | null {
  switch (now) {
    case "unconnected":
      return {
        why: "This phone's calendar isn't connected, so what you add to it isn't saved.",
        press: "Connect",
      };
    case "ended":
      return {
        why: "This phone's calendar isn't connected any more, so what you add to it isn't saved.",
        press: "Connect again",
      };
    case "locked":
      return {
        why: "Android doesn't let the app use this phone's calendar, so what you add to it isn't saved.",
        press: "Open Android's settings",
      };
    case "off":
    case "hidden":
    case "failed":
    case "on":
      return null;
    default: {
      const never: never = now;
      return never;
    }
  }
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
