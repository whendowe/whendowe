// SPDX-License-Identifier: AGPL-3.0-or-later
import { Temporal } from "temporal-polyfill";
import type { Busy } from "../feeds/busy.js";
import { upcomingOccurrences } from "../recurrence.js";
import type { EventAccess } from "./event.js";
import { isTimeZone, readable } from "./range.js";
import { needsAcknowledgment } from "./response.js";

// Home's one list (DESIGN §10 rc62): what needs you, then the next 14 days by day — your
// events and the options of open questions you're in — then by month for a year (rc76), then
// your later events, then the past; and the same as a year's days, marked (rc76).
// Pure: it places what it is given and reads nothing. Times are each item's own wall clock in
// its own zone, as the pages draw them; a time with no zone, whole days being one, is read in
// `zone`, its reader's as far as their events tell it (clockOf), else as UTC.

/** How far ahead home's days go (rc62). */
export const LIST_DAYS = 14;

/** The end of home's days from `now`: LIST_DAYS on, an instant. */
export const listUntil = (now: string): string =>
  Temporal.Instant.from(now)
    .add({ hours: 24 * LIST_DAYS })
    .toString();

/** Something with a time: an event, one occurrence of a series, or one event of an option. */
export interface Dated {
  readonly allDay: boolean;
  /** "YYYY-MM-DDTHH:mm…" or, all day, "YYYY-MM-DD"; an all-day end is the day after. */
  readonly startLocal: string;
  readonly endLocal: string;
  readonly tzid: string | null;
}

/**
 * The clock of whoever's events these are, for what day it is where they are: the zone most of
 * the timed ones are in, and of two as common the one the later event has; null when there are
 * none. The server is told no other (rc73: the browser's own zone is never sent or stored).
 */
export function clockOf(events: readonly EventAccess[]): string | null {
  const counts = new Map<string, number>();
  for (const { event } of events)
    if (event.tzid !== null) {
      const n = counts.get(event.tzid) ?? 0;
      counts.delete(event.tzid); // set again, so the zones are in the order last met
      counts.set(event.tzid, n + 1);
    }
  const ranked = [...counts].reverse().sort(([, a], [, b]) => b - a);
  return ranked.find(([tzid]) => isTimeZone(tzid))?.[0] ?? null;
}

/** The date it is at `now` in `zone`; UTC's with none, or one no clock knows. */
export function todayIn(now: string, zone: string | null): string {
  if (zone === null || !isTimeZone(zone)) return now.slice(0, 10);
  return wallAt(Temporal.Instant.from(now), zone).slice(0, 10);
}

/** The instant a wall-clock time (a date alone is its midnight) is in `zone`, or UTC. */
function instant(local: string, zone: string | null): Temporal.Instant {
  return Temporal.PlainDateTime.from(local)
    .toZonedDateTime(zone ?? "UTC")
    .toInstant();
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** A wall clock, or a date's midnight, as a number, as if it were UTC's. */
export const wallMs = (local: string): number =>
  Date.parse(`${local.length === 10 ? `${local}T00:00` : local}Z`);

const dayAt = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The date `days` after one, or before it. */
export const plusDays = (day: string, days: number): string => dayAt(wallMs(day) + days * DAY_MS);

/** The instant, in milliseconds, a wall clock is in a zone; with none, in UTC. */
export type InstantOf = (local: string, zone: string | null) => number;

/**
 * An InstantOf for the many times of one page. A zone's offset costs the polyfill most of a
 * millisecond, so it is worked out at the first and last midnight of a week, and used for the
 * times between when they agree: no zone changes its clocks and back in a week. When they don't,
 * the same for the time's own day; and on the day the clocks change, the time itself. What is
 * worked out is kept only as long as this function is: one page.
 */
export function instants(): InstantOf {
  const offsets = new Map<string, number>();
  const exact = (local: string, zone: string) => instant(local, zone).epochMilliseconds;
  const offsetAt = (midnight: number, zone: string) => {
    const key = `${zone} ${midnight}`;
    const known = offsets.get(key);
    if (known !== undefined) return known;
    const offset = midnight - exact(dayAt(midnight), zone);
    offsets.set(key, offset);
    return offset;
  };
  return (local, zone) => {
    const wall = wallMs(local);
    if (zone === null || zone === "UTC") return wall;
    for (const span of [7 * DAY_MS, DAY_MS]) {
      const from = Math.floor(wall / span) * span;
      const offset = offsetAt(from, zone);
      if (offset === offsetAt(from + span, zone)) return wall - offset;
    }
    return exact(local, zone);
  };
}

/** As a busy time, the shape a clash is checked against (rc58): UTC minutes, or its dates. */
export function busyOf(d: Dated, at: InstantOf = instants()): Busy {
  if (d.allDay) {
    const from = d.startLocal.slice(0, 10);
    const end = plusDays(d.endLocal.slice(0, 10), -1);
    return { allDay: true, from, to: end < from ? from : end };
  }
  const utc = (local: string) => new Date(at(local, d.tzid)).toISOString().slice(0, 16);
  return { allDay: false, start: utc(d.startLocal), end: utc(d.endLocal) };
}

export type Place = "past" | "soon" | "later";

/** Over (ended by `now`), in the days before `until` (or going on now), or after them. */
export function placeOf(
  d: Dated,
  now: string,
  until: string = listUntil(now),
  zone: string | null = null,
): Place {
  // No zone is a day from UTC: what ended before yesterday is over, with no zone worked out. A
  // list of years is mostly that.
  const yesterday = plusDays(now.slice(0, 10), -1);
  if (d.endLocal.slice(0, 10) < yesterday && d.startLocal.slice(0, 10) < yesterday) return "past";
  const from = Temporal.Instant.from(now);
  const start = instant(d.startLocal, d.tzid ?? zone);
  const end = instant(d.endLocal, d.tzid ?? zone);
  // One with no length is over once it starts; anything else, once it ends.
  if (Temporal.Instant.compare(end, from) <= 0 && Temporal.Instant.compare(start, from) < 0)
    return "past";
  return Temporal.Instant.compare(start, Temporal.Instant.from(until)) >= 0 ? "later" : "soon";
}

/** The day it is listed under: its first day, or today (in its zone) if it began before. */
export function dayOf(d: Dated, now: string, zone: string | null = null): string {
  const first = d.startLocal.slice(0, 10);
  // No zone is more than a day ahead of UTC: past that, today needn't be worked out.
  if (first > plusDays(now.slice(0, 10), 1)) return first;
  const today = Temporal.Instant.from(now)
    .toZonedDateTimeISO(d.tzid ?? zone ?? "UTC")
    .toPlainDate()
    .toString();
  return first < today ? today : first;
}

/** Within a day: all-day first, then by the moment it starts. */
const startOf = (d: Dated, at: InstantOf) =>
  d.allDay ? Number.NEGATIVE_INFINITY : at(d.startLocal, d.tzid);

export interface Day<T> {
  readonly day: string;
  readonly rows: readonly T[];
}

/** Rows grouped by `dayOf`, days in order, each day's rows all-day first then by start. */
export function byDay<T extends { readonly when: Dated }>(
  rows: readonly T[],
  now: string,
  at: InstantOf = instants(),
  zone: string | null = null,
): Day<T>[] {
  const days = new Map<string, T[]>();
  for (const r of rows) {
    const day = dayOf(r.when, now, zone);
    const on = days.get(day);
    if (on === undefined) days.set(day, [r]);
    else on.push(r);
  }
  return [...days]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, rs]) => ({ day, rows: inDayOrder(rs, at) }));
}

/**
 * The most occurrences of one series listed in the days: a daily series has 15 in home's, and
 * 63 in What's on's longest (rc72).
 */
const MAX_SOON = 64;

/** A wall-clock time in `zone` for an instant, as a series' occurrences are compared. */
const wallAt = (i: Temporal.Instant, zone: string | null) =>
  i
    .toZonedDateTimeISO(zone ?? "UTC")
    .toPlainDateTime()
    .toString();

/** An occurrence as the list dates it: an all-day one's midnights as its dates. */
function dated(allDay: boolean, tzid: string | null, startLocal: string, endLocal: string): Dated {
  return allDay
    ? { allDay, tzid, startLocal: startLocal.slice(0, 10), endLocal: endLocal.slice(0, 10) }
    : { allDay, tzid, startLocal, endLocal };
}

export interface EventsSplit {
  /** One row per event, or per occurrence of a series, in the days before `until`. */
  readonly soon: readonly { readonly access: EventAccess; readonly when: Dated }[];
  /** Over: most recent first. A series with nothing left to come. */
  readonly past: readonly EventAccess[];
}

/**
 * Your events placed: in the days before `until` (home's, by default), or past (rc62); what is
 * after the days is eventsAhead's (rc76). Of one series, no more than `most` dates. `events` in
 * start order.
 */
export function splitEvents(
  events: readonly EventAccess[],
  now: string,
  until: string = listUntil(now),
  zone: string | null = null,
  most: number = MAX_SOON,
): EventsSplit {
  const soon: { access: EventAccess; when: Dated }[] = [];
  const past: EventAccess[] = [];
  const from = Temporal.Instant.from(now);
  for (const access of events) {
    const e = access.event;
    if (!readable(e)) continue;
    if (e.rrule === null) {
      const when = dated(e.allDay, e.tzid, e.startLocal, e.endLocal);
      const place = placeOf(when, now, until, zone);
      if (place === "soon") soon.push({ access, when });
      else if (place === "past") past.push(access);
      continue;
    }
    const series = { ...e, exdates: [] };
    const fromLocal = wallAt(from, e.tzid ?? zone);
    const untilLocal = wallAt(Temporal.Instant.from(until), e.tzid ?? zone);
    // Not ended by now and starting before the days end: exactly what placeOf calls soon.
    const inDays = upcomingOccurrences(series, fromLocal, most, untilLocal).map((o) =>
      dated(e.allDay, e.tzid, o.startLocal, o.endLocal),
    );
    for (const when of inDays) soon.push({ access, when });
    if (inDays.length > 0) continue;
    if (upcomingOccurrences(series, fromLocal, 1).length === 0) past.push(access);
  }
  return { soon, past: past.reverse() };
}

/** After anything a list can hold (range.ts `readable`). */
const EVER = "9999-01-01T00:00:00Z";

export interface NextFirst {
  /** The first of those to come, or going on now, that is still on; null when there is none. */
  readonly next: EventsSplit["soon"][number] | null;
  /** The others to come, however far, in order: a series once, at its next date. */
  readonly others: EventsSplit["soon"];
  readonly past: readonly EventAccess[];
}

/**
 * A group's events (rc78): what is next, the others to come, and the past as home has it. Whole
 * days are read in `zone`, as home's are.
 */
export function nextFirst(
  events: readonly EventAccess[],
  now: string,
  zone: string | null = null,
): NextFirst {
  const { soon, past } = splitEvents(events, now, EVER, zone, 1);
  const coming = byDay(soon, now, undefined, zone).flatMap((d) => d.rows);
  const next =
    coming.find(({ access: { event } }) => ["scheduled", "proposed"].includes(event.status)) ??
    null;
  return { next, others: coming.filter((r) => r !== next), past };
}

/** The most dates of one series in the year: a daily one has fewer than this. */
export const MAX_YEAR = 400;

/**
 * The end of the year home's months go through (rc76): this month and the eleven after it. An
 * instant, in UTC days as whatsOnUntil's.
 */
export function yearUntil(now: string): string {
  const today = Temporal.Instant.from(now).toZonedDateTimeISO("UTC").toPlainDate();
  return today.with({ day: 1 }).add({ years: 1 }).toZonedDateTime("UTC").toInstant().toString();
}

/** An event in one month after the days: its first date there, and how many it has there. */
export interface InMonth {
  readonly access: EventAccess;
  readonly when: Dated;
  readonly dates: number;
}

export interface EventsAhead {
  /** After the 14 days and before the year ends: a series once for each month it is in. */
  readonly months: readonly InMonth[];
  /** After the year: a series with nothing before then, once. */
  readonly after: readonly EventAccess[];
}

/** Your events after home's 14 days (rc76): by month for the year, then what is after it. */
export function eventsAhead(
  events: readonly EventAccess[],
  now: string,
  zone: string | null = null,
): EventsAhead {
  const months: InMonth[] = [];
  const after: EventAccess[] = [];
  const until = Temporal.Instant.from(listUntil(now));
  const end = yearUntil(now);
  for (const access of events) {
    const e = access.event;
    if (!readable(e)) continue;
    if (e.rrule === null) {
      const when = dated(e.allDay, e.tzid, e.startLocal, e.endLocal);
      if (placeOf(when, now, undefined, zone) !== "later") continue;
      if (placeOf(when, now, end, zone) === "soon") months.push({ access, when, dates: 1 });
      else after.push(access);
      continue;
    }
    const series = { ...e, exdates: [] };
    const fromLocal = wallAt(until, e.tzid ?? zone);
    const endLocal = wallAt(Temporal.Instant.from(end), e.tzid ?? zone);
    const inMonth = new Map<string, { when: Dated; dates: number }>();
    for (const o of upcomingOccurrences(series, fromLocal, MAX_YEAR, endLocal)) {
      // One going on as the days end began in them, and is listed there.
      if (o.startLocal < fromLocal) continue;
      const month = o.startLocal.slice(0, 7);
      const first = inMonth.get(month);
      if (first === undefined)
        inMonth.set(month, { when: dated(e.allDay, e.tzid, o.startLocal, o.endLocal), dates: 1 });
      else first.dates++;
    }
    for (const m of inMonth.values()) months.push({ access, ...m });
    if (inMonth.size > 0) continue;
    const [next] = upcomingOccurrences(
      series,
      wallAt(Temporal.Instant.from(now), e.tzid ?? zone),
      1,
    );
    if (next !== undefined && next.startLocal >= endLocal) after.push(access);
  }
  return { months, after };
}

/** Rows grouped by the month each starts in, "2027-03", and in the order they start. */
export function byMonth<T extends { readonly when: Dated }>(
  rows: readonly T[],
): { readonly month: string; readonly rows: readonly T[] }[] {
  const months = new Map<string, T[]>();
  for (const r of [...rows].sort((a, b) => a.when.startLocal.localeCompare(b.when.startLocal))) {
    const month = r.when.startLocal.slice(0, 7);
    months.set(month, [...(months.get(month) ?? []), r]);
  }
  return [...months].map(([month, rs]) => ({ month, rows: rs }));
}

/**
 * The most occurrences of one series on the days eventsBetween is asked for: a daily one over
 * What's on's longest, 62 days with a day either side (rc76).
 */
const MAX_SHOWN = 64;

/**
 * Your events, and each occurrence of a series, that are on any of the days `first` to `last`
 * (rc72's calendar), by their own wall clock: past or to come, as the calendar shows both. Of one
 * series, no more than `most`: MAX_YEAR for a year.
 */
export function eventsBetween(
  events: readonly EventAccess[],
  first: string,
  last: string,
  most: number = MAX_SHOWN,
): { readonly access: EventAccess; readonly when: Dated }[] {
  const out: { access: EventAccess; when: Dated }[] = [];
  const before = `${Temporal.PlainDate.from(last).add({ days: 1 }).toString()}T00:00`;
  for (const access of events) {
    const e = access.event;
    if (!readable(e)) continue;
    if (e.rrule === null) {
      const when = dated(e.allDay, e.tzid, e.startLocal, e.endLocal);
      if (daysOf(when, first, last).length > 0) out.push({ access, when });
      continue;
    }
    const series = { ...e, exdates: [] };
    for (const o of upcomingOccurrences(series, `${first}T00:00`, most, before))
      out.push({ access, when: dated(e.allDay, e.tzid, o.startLocal, o.endLocal) });
  }
  return out;
}

/** The last day a time is on: an end at midnight, or an all-day end (the day after), is not on it. */
function lastDayOf(d: Dated): string {
  const z = d.endLocal.slice(0, 10);
  const ended = d.allDay || /^T00:00(:00)?$/.test(d.endLocal.slice(10));
  return z > d.startLocal.slice(0, 10) && ended ? plusDays(z, -1) : z;
}

/**
 * The days a time is on, from `first` to `last` (rc72's calendar): each date it touches by its
 * own wall clock.
 */
export function daysOf(d: Dated, first: string, last: string): string[] {
  const a = d.startLocal.slice(0, 10);
  const z = lastDayOf(d);
  const out: string[] = [];
  const end = z > last ? last : z;
  for (let day = a < first ? first : a; day <= end; day = plusDays(day, 1)) out.push(day);
  return out;
}

/**
 * Whether each day from `first` to `last` has any of `times` on it (rc76's Year), by the days
 * daysOf gives; a time with `from` only from that day on. Each time is counted in on its first day
 * and out after its last, and each day worked out once, however many times there are or how long.
 */
export function daysMarked(
  times: readonly { readonly when: Dated; readonly from?: string }[],
  first: string,
  last: string,
): boolean[] {
  const at = new Map<string, number>();
  for (let day = first; day <= last; day = plusDays(day, 1)) at.set(day, at.size);
  const changes = new Array<number>(at.size + 1).fill(0);
  const change = (i: number, by: number) => {
    changes[i] = (changes[i] ?? 0) + by;
  };
  for (const { when, from = when.startLocal.slice(0, 10) } of times) {
    const z = lastDayOf(when);
    const start = from < first ? first : from;
    const end = z > last ? last : z;
    if (end < start) continue;
    change(at.get(start) ?? 0, 1);
    change((at.get(end) ?? 0) + 1, -1);
  }
  let on = 0;
  return changes.slice(0, -1).map((by) => {
    on += by;
    return on > 0;
  });
}

/** Rows in a day's order: all-day first, then by the moment each starts (as byDay sorts). */
export function inDayOrder<T extends { readonly when: Dated }>(
  rows: readonly T[],
  at: InstantOf = instants(),
): T[] {
  return rows
    .map((row) => ({ row, start: startOf(row.when, at) }))
    .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0))
    .map((r) => r.row);
}

/** What an open question wants of you (rc62), or null when nothing is on the table. */
export type ThreadNeed = "vote" | "choose" | "so far" | "others";

export interface ThreadState {
  readonly personId: string;
  readonly organizerId: string;
  /** Two members deciding together (decidesByConsensus): nobody chooses. */
  readonly consensus: boolean;
  /** It ever had a shared link (rc25): whoever has the link and hasn't answered is unknown. */
  readonly shared: boolean;
  readonly memberIds: readonly string[];
  /** The options on the table, with who has answered each. */
  readonly onTable: readonly { readonly voterIds: readonly string[] }[];
}

/**
 * "vote" while an option waits for your answer; "choose" when you decide and everyone has
 * answered every option, or "so far" (rc73) when only those known to be in it have, since a
 * link was shared or nobody was asked by name; otherwise "others" — it waits for someone else.
 */
export function threadNeed(t: ThreadState): ThreadNeed | null {
  if (t.onTable.length === 0) return null;
  if (t.onTable.some((o) => !o.voterIds.includes(t.personId))) return "vote";
  const everyone = t.onTable.every((o) => t.memberIds.every((m) => o.voterIds.includes(m)));
  if (t.consensus || t.organizerId !== t.personId || !everyone) return "others";
  return t.shared || t.memberIds.length < 2 ? "so far" : "choose";
}

/** What an event asks of you (rc13), if anything: agree to it, or say you've seen it. */
export type EventNeed = "agree" | "seen" | "look again";

export function eventNeed(access: EventAccess): EventNeed | null {
  const { event, participation } = access;
  if (
    event.status === "proposed" &&
    participation.responseKind === "accept" &&
    participation.responseState === "pending"
  )
    return "agree";
  if (!needsAcknowledgment(access)) return null;
  return participation.responseState === "reack" ? "look again" : "seen";
}
