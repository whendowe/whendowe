// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Weekday } from "rrule";
import * as rruleModule from "rrule";
import { Temporal } from "temporal-polyfill";
import { z } from "zod";

// M1 recurrence spike (DESIGN.md §6/§15): rrule.js expands in FLOATING (naive) time
// only — it never sees a timezone, which is exactly the §10 wall-clock model — and
// temporal-polyfill localises each occurrence via tzid. UTC instants are derived
// here, never stored as truth.
//
// rrule ships two builds, and each runtime picks a different one:
//   - Node ESM loads the CJS `main` (a webpack bundle cjs-module-lexer can't read), so
//     the namespace has only `default` = module.exports;
//   - workerd (vite in tests, esbuild in wrangler) loads the ESM `module`, which has
//     only NAMED exports — `import x from "rrule"` is undefined there.
// A namespace import plus this guard is the one shape that works in both; the workers
// contract tests are what proves the second.
function isRRuleModule(value: unknown): value is Pick<typeof rruleModule, "RRule"> {
  return (
    typeof value === "object" && value !== null && typeof Reflect.get(value, "RRule") === "function"
  );
}
const rrulePkg = isRRuleModule(rruleModule) ? rruleModule : Reflect.get(rruleModule, "default");
if (!isRRuleModule(rrulePkg)) throw new Error("the rrule package exports no RRule");
const { RRule } = rrulePkg;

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

const FREQ_MAP = {
  DAILY: RRule.DAILY,
  WEEKLY: RRule.WEEKLY,
  MONTHLY: RRule.MONTHLY,
  YEARLY: RRule.YEARLY,
} as const;

const WEEKDAY_MAP: Record<string, Weekday> = {
  MO: RRule.MO,
  TU: RRule.TU,
  WE: RRule.WE,
  TH: RRule.TH,
  FR: RRule.FR,
  SA: RRule.SA,
  SU: RRule.SU,
};

/** By `Date.getUTCDay()`. */
const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;

/** Wall-clock string → the naive Date rrule iterates on (UTC fields as plain fields). */
function toNaive(local: string): Date {
  const p = Temporal.PlainDateTime.from(local);
  return new Date(Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second));
}

/** The inverse: naive Date back to a §10 wall-clock string. */
function fromNaive(d: Date): string {
  const pad = (n: number, w = 2): string => String(n).padStart(w, "0");
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(
    d.getUTCHours(),
  )}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

/** A weekday's most dates in one period: five in a month, 53 in a year. */
const MOST_IN = { DAILY: 1, WEEKLY: 1, MONTHLY: 5, YEARLY: 53 } as const;

/**
 * The days for rrule. "Every Saturday and the second Tuesday" (SA,2TU) is either of the two
 * (RFC 5545 §3.3.10), but given plain days beside numbered ones rrule wants both at once: it
 * loses dates, and where there are none it looks for one up to the year 9999. So beside a
 * numbered day a plain one is written out: the first, the second, and so on to the last there is.
 */
function toByWeekday(freq: RRuleSubset["freq"], byday: readonly string[]): Weekday[] {
  const numbered = byday.some((entry) => entry.length > 2);
  return byday.flatMap((entry) => {
    const m = BYDAY.exec(entry);
    if (m === null || m[2] === undefined) throw new Error(`invalid BYDAY entry: "${entry}"`);
    const weekday = WEEKDAY_MAP[m[2]];
    if (weekday === undefined) throw new Error(`invalid BYDAY weekday: "${entry}"`);
    if (m[1] !== undefined) return [weekday.nth(Number(m[1]))];
    if (!numbered) return [weekday];
    return Array.from({ length: MOST_IN[freq] }, (_, i) => weekday.nth(i + 1));
  });
}

/**
 * Whether a rule has no dates at all, whatever its end: every 7th day (or 14th, ...) from a
 * Monday, on Tuesdays. rrule looks for the first date of such a rule day by day up to the year
 * 9999, seconds of CPU that stop everyone on a Node instance. Nothing else in the subset can be
 * empty: any other daily step reaches every weekday within 7 steps, and the other frequencies
 * have the weekdays they name in every period.
 */
export function neverHappens(rule: RRuleSubset, startLocal: string): boolean {
  if (rule.freq !== "DAILY" || rule.byday === undefined || (rule.interval ?? 1) % 7 !== 0)
    return false;
  const weekday = WEEKDAYS[toNaive(startLocal).getUTCDay()];
  return !rule.byday.some((day) => day === weekday);
}

const DAY_MS = 86_400_000;

/** Where a walk begins: a start and what is left of the rule from there. */
interface Walk {
  readonly from: Date;
  /** Left of COUNT; null for a rule without one. */
  readonly count: number | null;
  readonly byweekday: Weekday[] | null;
  readonly bymonthday: number | null;
  readonly bymonth: number | null;
}

/**
 * A walk that begins just before `notBefore` instead of at the series' start, with the same dates
 * from there on: rrule takes every date before the ones wanted one by one, and an old series has
 * thousands. It begins at a whole period in step with INTERVAL, and says the day the start
 * implied, which the new one may not be. A COUNT is followed only where the dates passed by can be
 * counted; another is walked from its start, and is at most 1000 dates.
 */
function walkFrom(rule: RRuleSubset, start: Date, notBefore: number): Walk {
  const byweekday = rule.byday === undefined ? null : toByWeekday(rule.freq, rule.byday);
  const count = rule.count ?? null;
  const whole: Walk = { from: start, count, byweekday, bymonthday: null, bymonth: null };
  if (notBefore <= start.getTime()) return whole;
  const interval = rule.interval ?? 1;
  switch (rule.freq) {
    case "DAILY": {
      const passed = Math.floor((notBefore - start.getTime()) / DAY_MS / interval);
      if (passed <= 0 || (count !== null && byweekday !== null)) return whole;
      return {
        ...whole,
        from: new Date(start.getTime() + passed * interval * DAY_MS),
        count: count === null ? null : count - passed,
      };
    }
    case "WEEKLY": {
      // Weeks begin on Monday (WKST is outside the subset): the first may have only some of its days.
      const since = (start.getUTCDay() + 6) % 7;
      const monday = start.getTime() - since * DAY_MS;
      const passed = Math.floor((notBefore - monday) / DAY_MS / 7 / interval);
      if (passed <= 0) return whole;
      const own = WEEKDAYS[start.getUTCDay()] ?? "MO";
      const days = [...new Set(rule.byday ?? [own])];
      const inFirst = days.filter((d) => (WEEKDAYS.findIndex((w) => w === d) + 6) % 7 >= since);
      return {
        ...whole,
        from: new Date(monday + passed * interval * 7 * DAY_MS),
        count: count === null ? null : count - inFirst.length - (passed - 1) * days.length,
        byweekday: toByWeekday(rule.freq, days),
      };
    }
    case "MONTHLY":
    case "YEARLY": {
      const to = new Date(notBefore);
      const years = to.getUTCFullYear() - start.getUTCFullYear();
      const yearly = rule.freq === "YEARLY";
      const periods = yearly ? years : years * 12 + to.getUTCMonth() - start.getUTCMonth();
      const passed = Math.floor(periods / interval) * interval;
      if (passed <= 0 || count !== null) return whole;
      const from = new Date(start);
      from.setUTCDate(1);
      if (yearly) from.setUTCFullYear(start.getUTCFullYear() + passed, 0);
      else from.setUTCMonth(start.getUTCMonth() + passed);
      if (byweekday !== null) return { ...whole, from };
      const bymonth = yearly ? start.getUTCMonth() + 1 : null;
      return { ...whole, from, bymonthday: start.getUTCDate(), bymonth };
    }
  }
}

/**
 * The rule for rrule to walk, or null when it has no dates to walk to. It may leave out dates
 * before `notBefore`.
 */
function toRRule(
  input: ExpandInput,
  rrule: string,
  notBefore = Number.NEGATIVE_INFINITY,
): InstanceType<typeof RRule> | null {
  const rule = parseRRule(rrule);
  if (neverHappens(rule, input.startLocal)) return null;
  const walk = walkFrom(rule, toNaive(input.startLocal), notBefore);
  if (walk.count !== null && walk.count <= 0) return null;
  return new RRule({
    freq: FREQ_MAP[rule.freq],
    dtstart: walk.from,
    interval: rule.interval ?? 1,
    byweekday: walk.byweekday,
    bymonthday: walk.bymonthday,
    bymonth: walk.bymonth,
    count: walk.count,
    until: rule.until === undefined ? null : toNaive(rule.until),
  });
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

  const starts =
    input.rrule === null
      ? [start]
      : (toRRule(input, input.rrule)?.all((_, i) => i < cap) ?? []).map((d) =>
          Temporal.PlainDateTime.from(fromNaive(d)),
        );

  const occurrences: Occurrence[] = [];
  for (const occStart of starts) {
    if (occurrences.length >= cap) break;
    if (exdates.has(occStart.toString())) continue;
    occurrences.push(localise(occStart.toString(), occStart.add(duration).toString(), input.tzid));
  }
  return occurrences;
}

/**
 * How many starts upcomingOccurrences will walk, however long the window and whatever is deleted
 * in it, so this bounds the CPU a page view can spend (a Worker has ~10ms). The walk begins near
 * the window (walkFrom), so the age of a series doesn't count towards it.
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
  // The scan compares naive epoch numbers — the same wall-clock arithmetic rrule
  // iterates in — and builds no Temporal values at all for what it keeps: a polyfilled
  // Temporal per step costs ~0.15ms, which a Worker's CPU budget can't pay 20k times.
  const lengthMs = toNaive(input.endLocal).getTime() - toNaive(input.startLocal).getTime();
  const fromMs = toNaive(fromLocal).getTime();
  const beforeMs =
    beforeLocal === undefined ? Number.POSITIVE_INFINITY : toNaive(beforeLocal).getTime();
  const found: Occurrence[] = [];
  const consider = (d: Date): boolean => {
    if (d.getTime() >= beforeMs) return false;
    if (d.getTime() + lengthMs > fromMs) {
      // Naive arithmetic, as rrule's: no zone, so a day is always 24 hours, as in a PlainDateTime.
      const occStart = fromNaive(d);
      const occEnd = fromNaive(new Date(d.getTime() + lengthMs));
      if (!exdates.has(occStart)) found.push(localise(occStart, occEnd, input.tzid));
    }
    return found.length < cap;
  };

  if (input.rrule === null) consider(toNaive(input.startLocal));
  else toRRule(input, input.rrule, fromMs - lengthMs)?.all((d, i) => i < MAX_SCAN && consider(d));
  return found;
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
  toRRule(input, input.rrule, first)?.all((d, i) => {
    if (i >= MAX_SCAN || d.getTime() > last) return false;
    const time = wanted.get(d.getTime());
    if (time !== undefined && !exdates.has(time)) found.add(time);
    return true;
  });
  return found;
}
