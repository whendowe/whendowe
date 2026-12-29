// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import type { AppEvent } from "../contract";
import type { Occurrence } from "./dates";

// The reminder set once for all of your events (DESIGN §10 *A calendar of your own*, rc79 E3). It is
// written on the entries, and the phone's own calendar rings by it. Pure.

export const reminderSchema = z.enum(["never", "ten", "hour", "day"]);
export type Reminder = z.infer<typeof reminderSchema>;

const MINUTES: Record<Reminder, number | null> = { never: null, ten: 10, hour: 60, day: 1440 };

/**
 * An all-day event begins at midnight, and nobody wants to be woken before that. Whatever is
 * chosen, it rings at six the evening before.
 */
const ALL_DAY_MINUTES = 6 * 60;

/**
 * Minutes before it starts, or null for no reminder: a maybe never rings, and nor does an event you
 * aren't going to, or one that is cancelled. One you haven't answered does, as it is in your calendar.
 */
export function minutesBefore(
  reminder: Reminder,
  e: Pick<AppEvent, "status" | "coming" | "allDay">,
): number | null {
  const minutes = MINUTES[reminder];
  if (minutes === null || e.status === "cancelled") return null;
  if (e.coming === "maybe" || e.coming === "not_going") return null;
  return e.allDay ? ALL_DAY_MINUTES : minutes;
}

/** What to do about an entry's reminder: this many minutes before, none, or leave it as it is. */
export type Remind = number | null | "leave";

/**
 * Only a reminder that should be another than the one the app last wrote is written. So one that
 * somebody changed on an entry stays, until the choice changes; and what has begun is left alone.
 */
export function remindOf(
  wanted: number | null,
  wrote: number | null,
  on: Pick<Occurrence, "start">,
  now: number,
): Remind {
  return on.start <= now || wanted === wrote ? "leave" : wanted;
}
