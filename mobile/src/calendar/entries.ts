// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";

// What is in the app's calendar, as the settings list it. No React Native here.

const instant = z.union([z.string(), z.date()]).transform((v, ctx) => {
  const at = new Date(v);
  if (!Number.isNaN(at.getTime())) return at;
  ctx.addIssue({ code: "custom", message: "not a time" });
  return z.NEVER;
});

/** One entry as Android gives it. Another app wrote it, so nothing but its id and times is sure. */
const entrySchema = z.object({
  id: z.string(),
  title: z.string().nullish(),
  location: z.string().nullish(),
  notes: z.string().nullish(),
  startDate: instant,
  endDate: instant,
  allDay: z.boolean().nullish(),
});

export interface Entry {
  readonly id: string;
  readonly title: string;
  readonly place: string;
  readonly notes: string;
  readonly start: Date;
  readonly end: Date;
  readonly allDay: boolean;
}

/**
 * The entries, each once: Android lists a repeating one again for every date, soonest first. One
 * that can't be read is an error, never left out: a list that is short looks like a deletion.
 */
export function entriesOf(listed: readonly unknown[]): Entry[] {
  const byId = new Map<string, Entry>();
  for (const one of listed) {
    const e = entrySchema.parse(one);
    if (byId.has(e.id)) continue;
    byId.set(e.id, {
      id: e.id,
      title: e.title?.trim() || "Untitled",
      place: e.location?.trim() ?? "",
      notes: e.notes?.trim() ?? "",
      start: e.startDate,
      end: e.endDate,
      allDay: e.allDay ?? false,
    });
  }
  return [...byId.values()].sort((a, b) => a.start.getTime() - b.start.getTime());
}

const DAY_MS = 86_400_000;

/**
 * When it is, in the phone's zone and language. Android keeps an all-day entry as midnights in
 * UTC, the last one the day after it ends.
 */
export function whenOf(e: Entry, locale?: string, timeZone?: string): string {
  const zone = e.allDay ? "UTC" : timeZone;
  const day = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: zone,
  });
  const from = day.format(e.start);
  if (e.allDay) {
    const last = day.format(new Date(Math.max(e.start.getTime(), e.end.getTime() - DAY_MS)));
    return last === from ? `${from}, all day` : `${from} – ${last}`;
  }
  const clock = new Intl.DateTimeFormat(locale, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: zone,
  });
  const to = day.format(e.end);
  const end = to === from ? clock.format(e.end) : `${to}, ${clock.format(e.end)}`;
  return `${from}, ${clock.format(e.start)} – ${end}`;
}
