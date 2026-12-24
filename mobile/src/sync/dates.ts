// SPDX-License-Identifier: AGPL-3.0-or-later
import { RRule, type Weekday } from "rrule";
import type { AppEvent } from "../contract";

// Wall clocks, zones, and the dates of a repeating event. Pure. Hermes has no Temporal, so zones
// are read through Intl; the rule is walked as the server walks it (src/recurrence.ts there): by
// rrule.js on the wall clock alone, each date put in its zone afterwards.

export const DAY_MS = 86_400_000;

const clocks = new Map<string, Intl.DateTimeFormat>();
/** Making one costs far more than using it, and a year of a daily event asks a thousand times. */
function clockOf(zone: string): Intl.DateTimeFormat {
  const known = clocks.get(zone);
  if (known !== undefined) return known;
  const made = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  clocks.set(zone, made);
  return made;
}

/** The wall clock in a zone at an instant, "2026-12-24T19:30:00"; null for a zone nobody knows. */
export function wallClock(at: number, zone: string): string | null {
  try {
    const parts = clockOf(zone).formatToParts(new Date(at));
    const of = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    const text = `${of("year")}-${of("month")}-${of("day")}T${of("hour")}:${of("minute")}:${of("second")}`;
    return /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(text) ? text : null;
  } catch {
    return null;
  }
}

/** A wall clock or a date as if it were in UTC: arithmetic with no zone in it. */
export const naive = (local: string) =>
  Date.parse(local.length === 10 ? `${local}T00:00:00Z` : `${local}Z`);
const localOf = (at: number) => new Date(at).toISOString().slice(0, 19);

/**
 * The instant of a wall clock in a zone. Of an hour that comes twice, the first; one that is
 * skipped moves on by what was skipped, as the server has it ("compatible").
 */
export function instantOf(local: string, zone: string): number | null {
  const plain = naive(local);
  const offset = (at: number) => {
    const there = wallClock(at, zone);
    return there === null ? null : naive(there) - at;
  };
  const before = offset(plain - DAY_MS);
  const after = offset(plain + DAY_MS);
  if (before === null || after === null) return null;
  const first = plain - before;
  if (before === after || offset(first) === before) return first;
  const second = plain - after;
  return offset(second) === after ? second : first;
}

const FREQ = {
  DAILY: RRule.DAILY,
  WEEKLY: RRule.WEEKLY,
  MONTHLY: RRule.MONTHLY,
  YEARLY: RRule.YEARLY,
} as const;
const WEEKDAYS: Readonly<Record<string, Weekday>> = {
  MO: RRule.MO,
  TU: RRule.TU,
  WE: RRule.WE,
  TH: RRule.TH,
  FR: RRule.FR,
  SA: RRule.SA,
  SU: RRule.SU,
};
const isFreq = (s: string | undefined): s is keyof typeof FREQ => s !== undefined && s in FREQ;

/** The contract's rule, or null for one it doesn't promise. `start` is the naive first date. */
function ruleOf(rrule: string, start: number, tzid: string | null): RRule | null {
  const parts = new Map(
    rrule.split(";").map((p): [string, string] => {
      const [key = "", value = ""] = p.split("=");
      return [key, value];
    }),
  );
  const known = new Set(["FREQ", "INTERVAL", "BYDAY", "COUNT", "UNTIL"]);
  const freq = parts.get("FREQ");
  if (!isFreq(freq) || [...parts.keys()].some((k) => !known.has(k))) return null;
  const whole = (key: string) => {
    const text = parts.get(key);
    return text === undefined ? null : /^[1-9]\d*$/.test(text) ? Number(text) : Number.NaN;
  };
  const interval = whole("INTERVAL") ?? 1;
  const count = whole("COUNT");
  if (Number.isNaN(interval) || Number.isNaN(count)) return null;
  let byweekday: Weekday[] | null = null;
  const byday = parts.get("BYDAY");
  if (byday !== undefined) {
    byweekday = [];
    for (const one of byday.split(",")) {
      const [, nth, name = ""] = /^(-?[1-9]\d?)?([A-Z]{2})$/.exec(one) ?? [];
      const weekday = WEEKDAYS[name];
      if (weekday === undefined) return null;
      byweekday.push(nth === undefined ? weekday : weekday.nth(Number(nth)));
    }
  }
  let until: Date | null = null;
  const last = parts.get("UNTIL");
  if (last !== undefined) {
    const [, y, m, d, time] = /^(\d{4})(\d\d)(\d\d)(?:T(\d{6})Z)?$/.exec(last) ?? [];
    if (y === undefined) return null;
    let at = naive(`${y}-${m}-${d}`);
    if (time !== undefined) {
      at = Date.parse(`${y}-${m}-${d}T${time.slice(0, 2)}:${time.slice(2, 4)}:${time.slice(4)}Z`);
      const there = tzid === null ? null : wallClock(at, tzid);
      if (there !== null) at = naive(there);
    }
    if (Number.isNaN(at)) return null;
    until = new Date(at);
  }
  return new RRule({
    freq: FREQ[freq],
    dtstart: new Date(start),
    interval,
    byweekday,
    count,
    until,
  });
}

/** One date of an event, as instants; for all day, midnights in UTC. */
export interface Occurrence {
  /** Its first day, for a repeating event; null for one that is once. */
  readonly date: string | null;
  readonly start: number;
  readonly end: number;
}

/** More than any window holds of one event: a daily one's year and a month. */
const MAX_DATES = 420;

/**
 * An event's dates that touch the window; one that is once, always, wherever it lies. An event
 * whose rule or zone can't be made sense of is its first date: shown once rather than not at all.
 */
export function datesOf(e: AppEvent, from: number, to: number): Occurrence[] {
  const at = (local: string, utc: string | null): number => {
    if (e.allDay || e.tzid === null) return naive(local);
    return instantOf(local, e.tzid) ?? (utc === null ? naive(local) : Date.parse(utc));
  };
  const once = {
    date: null,
    start: e.startUtc === null || e.allDay ? naive(e.startLocal) : Date.parse(e.startUtc),
    end: e.endUtc === null || e.allDay ? naive(e.endLocal) : Date.parse(e.endUtc),
  };
  if (e.rrule === null) return [once];
  const start = naive(e.startLocal);
  const length = naive(e.endLocal) - start;
  const rule = ruleOf(e.rrule, start, e.allDay ? null : e.tzid);
  if (rule === null) return [once];
  const removed = new Set(e.removed.map(naive));
  // A day to each side for the zone, and what began before the window and reaches into it.
  const near = rule.between(
    new Date(from - length - DAY_MS),
    new Date(to + DAY_MS),
    true,
    (_, i) => i < MAX_DATES,
  );
  const dates: Occurrence[] = [];
  for (const d of near) {
    if (removed.has(d.getTime())) continue;
    const local = localOf(d.getTime());
    const one = {
      date: local.slice(0, 10),
      start: at(local, null),
      end: at(localOf(d.getTime() + length), null),
    };
    if (one.end > from && one.start < to) dates.push(one);
  }
  return dates;
}
