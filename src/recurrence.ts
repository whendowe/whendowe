// SPDX-License-Identifier: AGPL-3.0-or-later

import { Temporal } from "temporal-polyfill";
import { z } from "zod";

// Series (DESIGN.md §6/§10): a rule's dates are stepped through in FLOATING (naive) time only —
// no step ever sees a timezone, which is exactly the §10 wall-clock model — and temporal-polyfill
// localises each occurrence via tzid. UTC instants are derived here, never stored as truth.
//
// The steps are our own: the subset below is small, and a page may walk hundreds of series.
// rrule.js checks them, in the property tests.

// ---------------------------------------------------------------------------
// Validated RRULE subset (§10): FREQ in {DAILY,WEEKLY,MONTHLY,YEARLY}, INTERVAL,
// BYDAY, COUNT|UNTIL. Reject everything else loudly; widen deliberately, with tests.
// ---------------------------------------------------------------------------

const LOCAL_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;
const BYDAY = /^(-?[1-4])?(MO|TU|WE|TH|FR|SA|SU)$/;

export const rruleSubsetSchema = z
  .object({
    freq: z.enum(["DAILY", "WEEKLY", "MONTHLY", "YEARLY"]),
    interval: z.number().int().min(1).max(366).optional(),
    byday: z.array(z.string().regex(BYDAY, "invalid BYDAY entry")).min(1).optional(),
    count: z.number().int().min(1).max(1000).optional(),
    /** RFC 5545 UNTIL, kept wall-clock (zone-less) like every §10 local time. */
    until: z.string().regex(LOCAL_DATETIME, "UNTIL must be a local datetime").optional(),
  })
  .refine((r) => r.count === undefined || r.until === undefined, {
    message: "COUNT and UNTIL are mutually exclusive (RFC 5545)",
  })
  .refine(
    (r) =>
      r.byday === undefined ||
      r.freq === "MONTHLY" ||
      r.freq === "YEARLY" ||
      r.byday.every((d) => d.length === 2),
    { message: "ordinal BYDAY (e.g. 1MO) is only valid with FREQ=MONTHLY or YEARLY" },
  );

export type RRuleSubset = z.infer<typeof rruleSubsetSchema>;

const KNOWN_KEYS = new Set(["FREQ", "INTERVAL", "BYDAY", "COUNT", "UNTIL"]);

/**
 * Parse a verbatim RFC 5545 RRULE value into the validated subset.
 * Anything outside the subset (BYSETPOS, FREQ=HOURLY, UTC UNTIL, …) throws loudly.
 */
export function parseRRule(text: string): RRuleSubset {
  const record: Record<string, string> = {};
  for (const part of text.split(";")) {
    if (part === "") continue;
    const eq = part.indexOf("=");
    if (eq < 1) throw new Error(`malformed RRULE part: "${part}"`);
    const key = part.slice(0, eq).toUpperCase();
    const value = part.slice(eq + 1);
    if (!KNOWN_KEYS.has(key)) {
      throw new Error(`RRULE key outside the validated subset (§10): ${key}`);
    }
    if (key in record) throw new Error(`duplicate RRULE key: ${key}`);
    record[key] = value;
  }

  const untilRaw = record.UNTIL;
  let until: string | undefined;
  if (untilRaw !== undefined) {
    if (untilRaw.endsWith("Z")) {
      // Widening this means defining which zone's wall clock it bounds — do it
      // deliberately with the provider mapping (M1), not silently here.
      throw new Error("UTC UNTIL (…Z) is outside the validated subset; use a local datetime");
    }
    const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2}))?$/.exec(untilRaw);
    if (m === null) throw new Error(`malformed UNTIL: "${untilRaw}"`);
    until = `${m[1]}-${m[2]}-${m[3]}T${m[4] ?? "23"}:${m[5] ?? "59"}:${m[6] ?? "59"}`;
  }

  const parseIntStrict = (key: string): number | undefined => {
    const raw = record[key];
    if (raw === undefined) return undefined;
    if (!/^\d+$/.test(raw)) throw new Error(`malformed ${key}: "${raw}"`);
    return Number(raw);
  };

  return rruleSubsetSchema.parse({
    freq: record.FREQ,
    interval: parseIntStrict("INTERVAL"),
    byday: record.BYDAY?.split(","),
    count: parseIntStrict("COUNT"),
    until,
  });
}

/** Canonical serialization of the subset — the inverse of parseRRule. */
export function formatRRule(rule: RRuleSubset): string {
  const parts = [`FREQ=${rule.freq}`];
  if (rule.interval !== undefined) parts.push(`INTERVAL=${rule.interval}`);
  if (rule.byday !== undefined) parts.push(`BYDAY=${rule.byday.join(",")}`);
  if (rule.count !== undefined) parts.push(`COUNT=${rule.count}`);
  if (rule.until !== undefined) parts.push(`UNTIL=${rule.until.replaceAll(/[-:]/g, "")}`);
  return parts.join(";");
}

// ---------------------------------------------------------------------------
// Expansion
// ---------------------------------------------------------------------------

/** Hard ceiling on any single expansion, COUNT or not — a seatbelt, not a policy. */
export const MAX_OCCURRENCES = 500;

export interface ExpandInput {
  readonly startLocal: string; // §10 wall-clock, zone-less
  readonly endLocal: string;
  readonly tzid: string | null; // IANA TZID; null = floating (no instant derivable)
  readonly rrule: string | null;
  readonly exdates: readonly string[]; // cancelled occurrence starts, local datetimes
}

export interface Occurrence {
  readonly startLocal: string;
  readonly endLocal: string;
  /** Derived instant (ISO-8601 UTC), null when tzid is null. Never authoritative. */
  readonly startUtc: string | null;
  readonly endUtc: string | null;
}

/** Weeks begin on Monday: WKST is outside the subset. */
const WEEKDAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];

const storedDates = z.array(z.string().regex(LOCAL_DATETIME));

/**
 * The dates skipped of a series (DESIGN §10 rc79), from what an event keeps: each the start it
 * would have had. A skip is of a DAY, and a rule has one date a day at most, so each is given the
 * time the series has now: one moved to another hour or zone keeps its skips, and a skip on a day
 * it no longer has does nothing until it has that day again. An event that is once has none.
 */
export function exdatesOf(
  stored: string,
  e: { readonly startLocal: string; readonly rrule: string | null },
): string[] {
  if (e.rrule === null || stored === "[]") return [];
  let kept: unknown;
  try {
    kept = JSON.parse(stored);
  } catch {
    return [];
  }
  const dates = storedDates.safeParse(kept);
  if (!dates.success) return [];
  // A whole day's date is expanded as its midnight, and seconds are always written.
  const time = (e.startLocal.slice(10) || "T00:00").padEnd(9, ":00");
  return [...new Set(dates.data.map((d) => d.slice(0, 10)))].sort().map((day) => day + time);
}

/** Wall-clock string → a naive Date (UTC fields as plain fields). */
function toNaive(local: string): Date {
  const p = Temporal.PlainDateTime.from(local);
  return new Date(Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second));
}

/** The inverse: naive Date back to a §10 wall-clock string. */
function fromNaive(d: Date): string {
  return d.toISOString().slice(0, -5);
}

const DAY_MS = 86_400_000;

/** Days are counted from 1 January 1970, a Thursday. */
const dayNumber = (d: Date) => Math.floor(d.getTime() / DAY_MS);

const DATES = new Map<number, string>();

/** A day as "YYYY-MM-DD". Kept, up to some years of them: a page has the same few hundred again and again. */
function dateOf(day: number): string {
  let date = DATES.get(day);
  if (date === undefined) {
    if (DATES.size >= 4000) DATES.clear();
    date = fromNaive(new Date(day * DAY_MS)).slice(0, -9);
    DATES.set(day, date);
  }
  return date;
}

/** Its place in WEEKDAYS. */
const weekdayOf = (day: number) => (((day + 3) % 7) + 7) % 7;

/**
 * Whether a rule has no dates at all, whatever its end: every 7th day (or 14th, ...) from a
 * Monday, on Tuesdays. Nothing else in the subset can be
 * empty: any other daily step reaches every weekday within 7 steps, and the other frequencies
 * have the weekdays they name in every period.
 */
export function neverHappens(rule: RRuleSubset, startLocal: string): boolean {
  if (rule.freq !== "DAILY" || rule.byday === undefined || (rule.interval ?? 1) % 7 !== 0)
    return false;
  const weekday = WEEKDAYS[weekdayOf(dayNumber(toNaive(startLocal)))];
  return !rule.byday.some((day) => day === weekday);
}

/** The last day there is: 31 December 9999. */
const LAST_DAY = Date.UTC(9999, 11, 31) / DAY_MS;

/** The days in one month or year, `first` to before `end`, that BYDAY names, in order. */
function namedDays(byday: readonly string[], first: number, end: number): number[] {
  const days = new Set<number>();
  for (const entry of byday) {
    const weekday = WEEKDAYS.indexOf(entry.slice(-2));
    const nth = Number(entry.slice(0, -2));
    const one = first + ((weekday - weekdayOf(first) + 7) % 7);
    // How many of that weekday there are; the nth from the end is numbered from the start.
    const many = Math.ceil((end - one) / 7);
    if (nth === 0) for (let i = 0; i < many; i++) days.add(one + i * 7);
    else {
      const i = nth > 0 ? nth - 1 : many + nth;
      if (i >= 0 && i < many) days.add(one + i * 7);
    }
  }
  return [...days].sort((a, b) => a - b);
}

/**
 * The days a rule has in each of its periods in turn (a day, a week, a month or a year, every
 * INTERVAL of them), from the one `start` is in, or from the last to begin by `from`. The first
 * may have days before `start`.
 */
function* periods(rule: RRuleSubset, start: Date, from: number): Generator<readonly number[]> {
  const { freq, byday } = rule;
  const interval = rule.interval ?? 1;
  const first = dayNumber(start);
  if (freq === "DAILY" || freq === "WEEKLY") {
    const weekly = freq === "WEEKLY";
    const step = interval * (weekly ? 7 : 1);
    const begin = weekly ? first - weekdayOf(first) : first;
    const on = byday?.map((d) => WEEKDAYS.indexOf(d)) ?? (weekly ? [weekdayOf(first)] : null);
    const inWeek = [...new Set(on)].sort((a, b) => a - b);
    for (
      let day = begin + Math.max(0, Math.floor((from - begin) / step)) * step;
      day <= LAST_DAY;
      day += step
    ) {
      if (weekly) yield inWeek.map((d) => day + d);
      else if (on === null || on.includes(weekdayOf(day))) yield [day];
    }
    return;
  }
  const monthly = freq === "MONTHLY";
  const long = monthly ? 1 : 12;
  const step = interval * long;
  const year = start.getUTCFullYear();
  const begin = monthly ? start.getUTCMonth() : 0;
  const wanted = new Date(from * DAY_MS);
  const passed = (wanted.getUTCFullYear() - year) * 12 + wanted.getUTCMonth() - begin;
  const at = (month: number, date = 1) => Date.UTC(year, month, date) / DAY_MS;
  for (
    let month = begin + Math.max(0, Math.floor(passed / step)) * step;
    at(month) <= LAST_DAY;
    month += step
  ) {
    if (byday !== undefined) {
      yield namedDays(byday, at(month), at(month + long));
      continue;
    }
    // The start's own date, in the months that have it.
    const own = monthly ? month : month + start.getUTCMonth();
    const day = at(own, start.getUTCDate());
    if (day < at(own + 1)) yield [day];
  }
}

/**
 * A rule's dates, in order. With `notBefore` it may leave out dates before it: an old series has
 * thousands. One with a COUNT is walked from its start, being at most 1000 dates.
 */
function* datesOf(
  input: ExpandInput,
  rrule: string,
  notBefore = Number.NEGATIVE_INFINITY,
): Generator<Date> {
  const rule = parseRRule(rrule);
  if (neverHappens(rule, input.startLocal)) return;
  const start = toNaive(input.startLocal);
  const first = dayNumber(start);
  const time = start.getTime() - first * DAY_MS;
  const until = rule.until === undefined ? Number.POSITIVE_INFINITY : toNaive(rule.until).getTime();
  const from = rule.count !== undefined ? first : Math.max(first, Math.floor(notBefore / DAY_MS));
  let left = rule.count ?? Number.POSITIVE_INFINITY;
  for (const days of periods(rule, start, from)) {
    for (const day of days) {
      if (day < first) continue;
      const ms = day * DAY_MS + time;
      if (ms > until || day > LAST_DAY) return;
      yield new Date(ms);
      left--;
      if (left === 0) return;
    }
  }
}

function localise(startLocal: string, endLocal: string, tzid: string | null): Occurrence {
  if (tzid === null) return { startLocal, endLocal, startUtc: null, endUtc: null };
  const utc = (t: string) =>
    Temporal.PlainDateTime.from(t)
      .toZonedDateTime(tzid, { disambiguation: "compatible" })
      .toInstant()
      .toString();
  // Worked out when asked for, once: a zone's offset costs the polyfill most of a
  // millisecond, and most callers only want the wall clock (a feed read keeps 2000).
  let start: string | undefined;
  let end: string | undefined;
  return {
    startLocal,
    endLocal,
    get startUtc() {
      start ??= utc(startLocal);
      return start;
    },
    get endUtc() {
      end ??= utc(endLocal);
      return end;
    },
  };
}

/**
 * Expand an event into its first `limit` occurrences (capped at MAX_OCCURRENCES).
 *
 * DST correctness by construction (§10): iteration happens on naive local
 * datetimes, so every occurrence keeps the series' local time-of-day; each is
 * then localised via tzid ("compatible" disambiguation: a start falling into a
 * spring-forward gap keeps its authoritative startLocal, and its derived
 * instant shifts forward by the gap).
 */
export function expandOccurrences(input: ExpandInput, limit: number): Occurrence[] {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new Error(`limit must be a positive integer, got ${limit}`);
  }
  const cap = Math.min(limit, MAX_OCCURRENCES);

  const start = Temporal.PlainDateTime.from(input.startLocal);
  const duration = start.until(Temporal.PlainDateTime.from(input.endLocal));
  const exdates = new Set(input.exdates);

  const starts: Temporal.PlainDateTime[] = [];
  if (input.rrule === null) starts.push(start);
  else
    for (const d of datesOf(input, input.rrule)) {
      starts.push(Temporal.PlainDateTime.from(fromNaive(d)));
      if (starts.length >= cap) break;
    }

  const occurrences: Occurrence[] = [];
  for (const occStart of starts) {
    if (exdates.has(occStart.toString())) continue;
    occurrences.push(localise(occStart.toString(), occStart.add(duration).toString(), input.tzid));
  }
  return occurrences;
}

/**
 * How many starts upcomingOccurrences will walk, however long the window and whatever is deleted
 * in it, so this bounds the CPU a page view can spend (a Worker has ~10ms). The walk begins near
 * the window (periods), so the age of a series doesn't count towards it.
 */
export const MAX_SCAN = 2000;

/**
 * The next `limit` occurrences (capped at MAX_OCCURRENCES) that haven't ended by
 * `fromLocal` — a wall-clock time in the series' own zone — for "what's coming up".
 * Walks from just before then; past MAX_SCAN starts it returns what it found (perhaps
 * nothing) rather than spend unbounded work. With `beforeLocal`, it stops at the first start
 * that isn't before it — a window's end, so a rule with no end isn't walked for 38 years.
 */
export function upcomingOccurrences(
  input: ExpandInput,
  fromLocal: string,
  limit: number,
  beforeLocal?: string,
): Occurrence[] {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new Error(`limit must be a positive integer, got ${limit}`);
  }
  const cap = Math.min(limit, MAX_OCCURRENCES);
  const exdates = new Set(input.exdates);
  // The scan compares naive epoch numbers — the same wall-clock arithmetic the
  // walk is in — and builds no Temporal values at all for what it keeps: a polyfilled
  // Temporal per step costs ~0.15ms, which a Worker's CPU budget can't pay 20k times.
  const [startsAt, endsAt] = [toNaive(input.startLocal), toNaive(input.endLocal)];
  const lengthMs = endsAt.getTime() - startsAt.getTime();
  // Every date starts at the same time of day, and ends at the same one.
  const [startTime, endTime] = [fromNaive(startsAt).slice(-9), fromNaive(endsAt).slice(-9)];
  const fromMs = toNaive(fromLocal).getTime();
  const beforeMs =
    beforeLocal === undefined ? Number.POSITIVE_INFINITY : toNaive(beforeLocal).getTime();
  const found: Occurrence[] = [];
  const consider = (d: Date): boolean => {
    if (d.getTime() >= beforeMs) return false;
    if (d.getTime() + lengthMs > fromMs) {
      // Naive arithmetic: no zone, so a day is always 24 hours, as in a PlainDateTime.
      const occStart = dateOf(dayNumber(d)) + startTime;
      const occEnd = dateOf(dayNumber(new Date(d.getTime() + lengthMs))) + endTime;
      if (!exdates.has(occStart)) found.push(localise(occStart, occEnd, input.tzid));
    }
    return found.length < cap;
  };

  if (input.rrule === null) consider(startsAt);
  else {
    let scanned = 0;
    for (const d of datesOf(input, input.rrule, fromMs - lengthMs))
      if (++scanned > MAX_SCAN || !consider(d)) break;
  }
  return found;
}

/**
 * A series at its first date that is on, for a page that says when it is in one line: its own
 * times, unless that first date was skipped.
 */
export function firstOn<E extends ExpandInput & { readonly allDay: boolean }>(e: E): E {
  const day = e.startLocal.slice(0, 10);
  if (!e.exdates.some((d) => d.startsWith(day))) return e;
  const [next] = upcomingOccurrences(e, `${day}T00:00`, 1);
  if (next === undefined) return e;
  const local = (t: string) => (e.allDay ? t.slice(0, 10) : t);
  return { ...e, startLocal: local(next.startLocal), endLocal: local(next.endLocal) };
}

/**
 * Which of these times, wall clock in the series' own zone, the series starts at, less its
 * exdates. One walk for all of them, however many, from the first to the last and at most
 * MAX_SCAN starts.
 */
export function startsAmong(input: ExpandInput, times: ReadonlySet<string>): Set<string> {
  const found = new Set<string>();
  if (input.rrule === null || times.size === 0) return found;
  const wanted = new Map([...times].map((t) => [toNaive(t).getTime(), t]));
  let first = Number.POSITIVE_INFINITY;
  let last = Number.NEGATIVE_INFINITY;
  for (const ms of wanted.keys()) {
    first = Math.min(first, ms);
    last = Math.max(last, ms);
  }
  const exdates = new Set(input.exdates);
  let scanned = 0;
  for (const d of datesOf(input, input.rrule, first)) {
    if (++scanned > MAX_SCAN || d.getTime() > last) break;
    const time = wanted.get(d.getTime());
    if (time !== undefined && !exdates.has(time)) found.add(time);
  }
  return found;
}
