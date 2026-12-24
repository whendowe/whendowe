// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import type { PhoneEntry } from "../sync/convert";
import type { Memory } from "../sync/memory";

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
  timeZone: z.string().nullish(),
  recurrenceRule: z.unknown().optional(),
});

/** An entry that can't be read is an error, never left out: a list that is short looks like a deletion. */
export function entryOf(one: unknown): PhoneEntry {
  const e = entrySchema.parse(one);
  const allDay = e.allDay ?? false;
  return {
    id: e.id,
    title: e.title ?? "",
    place: e.location ?? "",
    notes: e.notes ?? "",
    allDay,
    start: e.startDate.getTime(),
    end: e.endDate.getTime(),
    // Android keeps "UTC" for all day, where there is no zone to speak of.
    zone: allDay ? null : e.timeZone || null,
    repeats: (e.recurrenceRule ?? null) !== null,
  };
}

/** The entries, each once: Android lists a repeating one again for every date. Soonest first. */
export function entriesOf(listed: readonly unknown[]): PhoneEntry[] {
  const byId = new Map<string, PhoneEntry>();
  for (const one of listed) {
    const e = entryOf(one);
    const known = byId.get(e.id);
    if (known === undefined || e.start < known.start) byId.set(e.id, e);
  }
  return [...byId.values()].sort((a, b) => a.start - b.start);
}

/** What became of an entry someone added, for the list in the settings. */
export type Fate =
  | "saved"
  | "waiting"
  | "asking"
  | "kept"
  | "untitled"
  | "over"
  | "full"
  | "invalid";

/** The entries that aren't the app's own, and what became of each. */
export function addedIn(
  entries: readonly PhoneEntry[],
  memory: Memory | null,
): { readonly entry: PhoneEntry; readonly fate: Fate }[] {
  const ours = new Set(Object.values(memory?.shown ?? {}));
  const fateOf = (e: PhoneEntry): Fate => {
    const a = memory?.added[e.id];
    if (a?.saved != null) return "saved";
    if (e.title.trim() === "") return "untitled";
    if (a === undefined) return "waiting";
    if (a.send !== "yes") return a.send === "ask" ? "asking" : "kept";
    return a.refused === null ? "waiting" : a.refused.why;
  };
  return entries.filter((e) => !ours.has(e.id)).map((entry) => ({ entry, fate: fateOf(entry) }));
}

const DAY_MS = 86_400_000;

/**
 * When it is, in the phone's zone and language. Android keeps an all-day entry as midnights in
 * UTC, the last one the day after it ends.
 */
export function whenOf(e: PhoneEntry, locale?: string, timeZone?: string): string {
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
    const last = day.format(Math.max(e.start, e.end - DAY_MS));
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
