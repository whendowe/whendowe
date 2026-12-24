// SPDX-License-Identifier: AGPL-3.0-or-later
import { Temporal } from "temporal-polyfill";
import type { Busy } from "../feeds/busy.js";
import { upcomingOccurrences } from "../recurrence.js";
import type { EventAccess } from "./event.js";
import { readable } from "./range.js";
import { needsAcknowledgment } from "./response.js";

// Home's one list (DESIGN §10 rc62): what needs you, then the next 14 days by day — your
// events and the options of open questions you're in — then your later events, then the past.
// Pure: it places what it is given and reads nothing. Times are each item's own wall clock in
// its own zone, as the pages draw them; a time with no zone is read as UTC.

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

/** The instant a wall-clock time (a date alone is its midnight) is in `zone`, or UTC. */
function instant(local: string, zone: string | null): Temporal.Instant {
  return Temporal.PlainDateTime.from(local)
    .toZonedDateTime(zone ?? "UTC")
    .toInstant();
}

/** As a busy time, the shape a clash is checked against (rc58): UTC minutes, or its dates. */
export function busyOf(d: Dated): Busy {
  if (d.allDay) {
    const from = d.startLocal.slice(0, 10);
    const end = Temporal.PlainDate.from(d.endLocal.slice(0, 10)).subtract({ days: 1 }).toString();
    return { allDay: true, from, to: end < from ? from : end };
  }
  const utc = (local: string) =>
    instant(local, d.tzid)
      .toZonedDateTimeISO("UTC")
      .toPlainDateTime()
      .toString({ smallestUnit: "minute" });
  return { allDay: false, start: utc(d.startLocal), end: utc(d.endLocal) };
}

export type Place = "past" | "soon" | "later";

/** Over (ended by `now`), in the days before `until` (or going on now), or after them. */
export function placeOf(d: Dated, now: string, until: string = listUntil(now)): Place {
  const from = Temporal.Instant.from(now);
  const start = instant(d.startLocal, d.tzid);
  const end = instant(d.endLocal, d.tzid);
  // One with no length is over once it starts; anything else, once it ends.
  if (Temporal.Instant.compare(end, from) <= 0 && Temporal.Instant.compare(start, from) < 0)
    return "past";
  return Temporal.Instant.compare(start, Temporal.Instant.from(until)) >= 0 ? "later" : "soon";
}

/** The day it is listed under: its first day, or today (in its zone) if it began before. */
export function dayOf(d: Dated, now: string): string {
  const today = Temporal.Instant.from(now)
    .toZonedDateTimeISO(d.tzid ?? "UTC")
    .toPlainDate()
    .toString();
  const first = d.startLocal.slice(0, 10);
  return first < today ? today : first;
}

/** Within a day: all-day first, then by the moment it starts. */
function orderKey(d: Dated): string {
  return d.allDay ? "0" : `1${instant(d.startLocal, d.tzid).toString()}`;
}

export interface Day<T> {
  readonly day: string;
  readonly rows: readonly T[];
}

/** Rows grouped by `dayOf`, days in order, each day's rows all-day first then by start. */
export function byDay<T extends { readonly when: Dated }>(
  rows: readonly T[],
  now: string,
): Day<T>[] {
  const days = new Map<string, T[]>();
  for (const r of rows) {
    const day = dayOf(r.when, now);
    days.set(day, [...(days.get(day) ?? []), r]);
  }
  return [...days]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, rs]) => ({
      day,
      rows: [...rs].sort((a, b) => orderKey(a.when).localeCompare(orderKey(b.when))),
    }));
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
  /** After the days: soonest first. A series with nothing in the days, once. */
  readonly later: readonly EventAccess[];
  /** Over: most recent first. A series with nothing left to come. */
  readonly past: readonly EventAccess[];
}

/**
 * Your events placed: in the days before `until` (home's, by default), later, or past (rc62).
 * `events` in start order.
 */
export function splitEvents(
  events: readonly EventAccess[],
  now: string,
  until: string = listUntil(now),
): EventsSplit {
  const soon: { access: EventAccess; when: Dated }[] = [];
  const later: EventAccess[] = [];
  const past: EventAccess[] = [];
  const from = Temporal.Instant.from(now);
  for (const access of events) {
    const e = access.event;
    if (!readable(e)) continue;
    if (e.rrule === null) {
      const when = dated(e.allDay, e.tzid, e.startLocal, e.endLocal);
      const place = placeOf(when, now, until);
      if (place === "soon") soon.push({ access, when });
      else if (place === "later") later.push(access);
      else past.push(access);
      continue;
    }
    const series = { ...e, exdates: [] };
    const fromLocal = wallAt(from, e.tzid);
    const untilLocal = wallAt(Temporal.Instant.from(until), e.tzid);
    // Not ended by now and starting before the days end: exactly what placeOf calls soon.
    const inDays = upcomingOccurrences(series, fromLocal, MAX_SOON, untilLocal).map((o) =>
      dated(e.allDay, e.tzid, o.startLocal, o.endLocal),
    );
    for (const when of inDays) soon.push({ access, when });
    if (inDays.length > 0) continue;
    if (upcomingOccurrences(series, fromLocal, 1).length > 0) later.push(access);
    else past.push(access);
  }
  return { soon, later, past: past.reverse() };
}

/** The most occurrences of one series on a calendar's days: a daily one over five weeks. */
const MAX_SHOWN = 40;

/**
 * Your events, and each occurrence of a series, that are on any of the days `first` to `last`
 * (rc72's calendar), by their own wall clock: past or to come, as the calendar shows both.
 */
export function eventsBetween(
  events: readonly EventAccess[],
  first: string,
  last: string,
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
    for (const o of upcomingOccurrences(series, `${first}T00:00`, MAX_SHOWN, before))
      out.push({ access, when: dated(e.allDay, e.tzid, o.startLocal, o.endLocal) });
  }
  return out;
}

/**
 * The days a time is on, from `first` to `last` (rc72's calendar): each date it touches by its
 * own wall clock; an end at midnight, or an all-day end (the day after), is not one of them.
 */
export function daysOf(d: Dated, first: string, last: string): string[] {
  const a = d.startLocal.slice(0, 10);
  let z = d.endLocal.slice(0, 10);
  if (z > a && (d.allDay || /^T00:00(:00)?$/.test(d.endLocal.slice(10))))
    z = Temporal.PlainDate.from(z).subtract({ days: 1 }).toString();
  const out: string[] = [];
  let day = Temporal.PlainDate.from(a < first ? first : a);
  const end = z > last ? last : z;
  for (; day.toString() <= end; day = day.add({ days: 1 })) out.push(day.toString());
  return out;
}

/** Rows in a day's order: all-day first, then by the moment each starts (as byDay sorts). */
export function inDayOrder<T extends { readonly when: Dated }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => orderKey(a.when).localeCompare(orderKey(b.when)));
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
