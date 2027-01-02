// SPDX-License-Identifier: AGPL-3.0-or-later
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import rrule from "rrule";
import { Temporal } from "temporal-polyfill";
import { test } from "vitest";
import {
  exdatesOf,
  expandOccurrences,
  formatRRule,
  neverHappens,
  parseRRule,
  type RRuleSubset,
  upcomingOccurrences,
} from "../../src/recurrence.js";
import { propertySettings } from "./budget.js";

// The §9 recurrence properties, scoped to the M1 spike:
// - Wall-clock stability: every expanded occurrence keeps the series' local
//   time-of-day in its TZID, across DST transitions.
// - Time-model round-trip: subset-rule → RRULE text → subset-rule is the identity.
// The full canonical → provider/ICS → canonical round-trip lands with the
// provider mapping (M1) and ICS serialization (post-M5).

const ZONES = ["Europe/Prague", "America/New_York", "Australia/Sydney", "Asia/Kolkata", "UTC"];
const WEEKDAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];

// Small draw helpers over the stable primitive (integers) so the suite is
// insulated from generator-API churn in the beta (DESIGN.md §6).
function drawInt(tc: hegel.TestCase, min: number, max: number): number {
  return tc.draw(gs.integers({ minValue: min, maxValue: max }));
}

function drawFrom<T>(tc: hegel.TestCase, items: readonly T[]): T {
  const item = items[drawInt(tc, 0, items.length - 1)];
  if (item === undefined) throw new Error("drawFrom: empty list");
  return item;
}

function drawSubsetRule(tc: hegel.TestCase): RRuleSubset {
  const freq = drawFrom(tc, ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"] as const);
  const rule: {
    freq: typeof freq;
    interval?: number;
    byday?: string[];
    count?: number;
    until?: string;
  } = { freq };

  if (drawInt(tc, 0, 1) === 1) rule.interval = drawInt(tc, 1, 6);

  if ((freq === "WEEKLY" || freq === "MONTHLY") && drawInt(tc, 0, 1) === 1) {
    const days = new Set<string>();
    const n = drawInt(tc, 1, 3);
    for (let i = 0; i < n; i++) days.add(drawFrom(tc, WEEKDAYS));
    rule.byday =
      freq === "MONTHLY" && drawInt(tc, 0, 1) === 1
        ? [...days].map((d) => `${drawInt(tc, 1, 4)}${d}`)
        : [...days];
  }

  // COUNT|UNTIL are mutually exclusive; sometimes neither (unbounded).
  const bound = drawInt(tc, 0, 2);
  if (bound === 0) rule.count = drawInt(tc, 1, 40);
  if (bound === 1) rule.until = `${drawInt(tc, 2027, 2030)}-06-15T12:00:00`;
  return rule;
}

function drawStartLocal(tc: hegel.TestCase): string {
  // Day clamped ≤ 28 so MONTHLY/YEARLY rules never skip months; minutes/seconds
  // exercised so time-of-day is a real (not round) value.
  const pad = (n: number): string => String(n).padStart(2, "0");
  const y = drawInt(tc, 2025, 2027);
  const mo = drawInt(tc, 1, 12);
  const d = drawInt(tc, 1, 28);
  const h = drawInt(tc, 0, 23);
  const mi = drawInt(tc, 0, 59);
  const s = drawInt(tc, 0, 59);
  return `${y}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}:${pad(s)}`;
}

test("round-trip: subset-rule → RRULE text → subset-rule is the identity", () =>
  hegel.test((tc) => {
    const rule = drawSubsetRule(tc);
    const text = formatRRule(rule);
    const reparsed = parseRRule(text);
    if (JSON.stringify(reparsed) !== JSON.stringify(rule)) {
      throw new Error(
        `round-trip drift: ${JSON.stringify(rule)} → "${text}" → ${JSON.stringify(reparsed)}`,
      );
    }
    // And serialization is canonical: a second trip is bit-identical.
    if (formatRRule(reparsed) !== text) {
      throw new Error(`non-canonical serialization: "${text}" vs "${formatRRule(reparsed)}"`);
    }
  }, propertySettings));

test("wall-clock stability: every occurrence keeps the local time-of-day, across DST", () =>
  hegel.test((tc) => {
    const rule = drawSubsetRule(tc);
    const startLocal = drawStartLocal(tc);
    const tzid = drawFrom(tc, ZONES);
    const start = Temporal.PlainDateTime.from(startLocal);

    const occurrences = expandOccurrences(
      {
        startLocal,
        endLocal: start.add({ minutes: drawInt(tc, 15, 480) }).toString(),
        tzid,
        rrule: formatRRule(rule),
        exdates: [],
      },
      50,
    );

    if (rule.count !== undefined && occurrences.length > rule.count) {
      throw new Error(`COUNT=${rule.count} exceeded: ${occurrences.length}`);
    }

    let previousInstant: Temporal.Instant | null = null;
    for (const occ of occurrences) {
      const local = Temporal.PlainDateTime.from(occ.startLocal);
      // THE §9 property: same local time-of-day as the series start, in every zone,
      // straddling every DST transition the expansion crosses.
      if (
        local.hour !== start.hour ||
        local.minute !== start.minute ||
        local.second !== start.second
      ) {
        throw new Error(
          `local time-of-day drifted: series starts ${startLocal}, occurrence at ${occ.startLocal} (${tzid})`,
        );
      }
      if (occ.startUtc === null) throw new Error("tzid was set; expected a derived instant");
      const instant = Temporal.Instant.from(occ.startUtc);
      if (previousInstant !== null && Temporal.Instant.compare(instant, previousInstant) <= 0) {
        throw new Error(`derived instants not strictly increasing at ${occ.startLocal} (${tzid})`);
      }
      previousInstant = instant;
    }
  }, propertySettings));

// A rule with no dates costs seconds to walk, so it is recognised instead (neverHappens). Checked
// against a week's worth of steps by hand: a daily step comes round to the same weekdays after 7.
test("neverHappens: exactly the rules none of whose dates fall on a weekday they name", () =>
  hegel.test((tc) => {
    const startLocal = drawStartLocal(tc);
    const interval = drawInt(tc, 1, 366);
    const byday = WEEKDAYS.filter(() => drawInt(tc, 0, 3) === 0);
    const freq = drawFrom(tc, ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"] as const);
    const rule: RRuleSubset = byday.length === 0 ? { freq, interval } : { freq, interval, byday };
    const start = Temporal.PlainDateTime.from(startLocal);
    const reached = Array.from(
      { length: 7 },
      (_, i) => WEEKDAYS[start.add({ days: i * interval }).dayOfWeek - 1],
    );
    const none =
      freq === "DAILY" &&
      byday.length > 0 &&
      !reached.some((d) => d !== undefined && byday.includes(d));
    if (neverHappens(rule, startLocal) !== none)
      throw new Error(`${formatRRule(rule)} from ${startLocal}: expected never=${none}`);
    const [first] = expandOccurrences(
      {
        startLocal,
        endLocal: start.add({ hours: 1 }).toString(),
        tzid: null,
        rrule: formatRRule(rule),
        exdates: [],
      },
      1,
    );
    if ((first === undefined) !== none)
      throw new Error(`${formatRRule(rule)} from ${startLocal}: first date ${first?.startLocal}`);
  }, propertySettings));

// upcomingOccurrences begins its walk near the dates asked for; expandOccurrences takes the series
// from its start. From any of its dates on, they say the same.
test("upcomingOccurrences: from any date on, the dates the whole series has there", () =>
  hegel.test((tc) => {
    const startLocal = drawStartLocal(tc);
    const rule = drawSubsetRule(tc);
    const series = {
      startLocal,
      endLocal: Temporal.PlainDateTime.from(startLocal)
        .add({ hours: drawInt(tc, 1, 72) })
        .toString(),
      tzid: null,
      rrule: formatRRule(rule),
      exdates: [],
    };
    const all = expandOccurrences(series, 120).map((o) => o.startLocal);
    if (all.length === 0) return;
    const at = drawInt(tc, 0, Math.min(all.length - 1, 100));
    const from = all[at];
    if (from === undefined) throw new Error("no such date");
    // A long one before it may still be on: compare from `from` on.
    const next = upcomingOccurrences(series, from, 12)
      .map((o) => o.startLocal)
      .filter((o) => o >= from)
      .slice(0, 5);
    const expected = all.slice(at, at + 5);
    if (next.join() !== expected.join())
      throw new Error(`${series.rrule} from ${startLocal}, at ${from}: ${next} is not ${expected}`);
  }, propertySettings));

// The steps from date to date are our own; rrule.js, the library calendars use most, says the same.
// Plain days beside numbered ones are left out: there rrule.js loses dates (unit tests have those).
test("expandOccurrences: the dates rrule.js has", () =>
  hegel.test((tc) => {
    const rule = drawSubsetRule(tc);
    // Any day of the month, unlike drawStartLocal: the 31st is skipped where there is none.
    const pad = (n: number): string => String(n).padStart(2, "0");
    const startLocal = `2028-${pad(drawInt(tc, 1, 12))}-${pad(drawInt(tc, 1, 29))}T18:30:00`;
    const last = Temporal.PlainDate.from(startLocal.slice(0, 10)).daysInMonth;
    const start =
      drawInt(tc, 0, 2) === 0 ? `${startLocal.slice(0, 8)}${last}T18:30:00` : startLocal;
    const text = formatRRule(rule);
    const ours = expandOccurrences(
      { startLocal: start, endLocal: start, tzid: null, rrule: text, exdates: [] },
      60,
    ).map((o) => o.startLocal);
    const options = rrule.RRule.parseString(text);
    const theirs = new rrule.RRule({ ...options, dtstart: new Date(`${start}Z`) })
      .all((_, i) => i < 60)
      .map((d) => d.toISOString().slice(0, 19));
    if (ours.join() !== theirs.join())
      throw new Error(`${text} from ${start}: ${ours.slice(0, 6)} is not ${theirs.slice(0, 6)}`);
  }, propertySettings));

// rc79: a skip is of a day. Whatever time the series had when it was skipped, and has now, that
// date alone is left out, and no other is added or lost.
test("a skipped date is left out, whatever time the series has since been given", () =>
  hegel.test((tc) => {
    const startLocal = drawStartLocal(tc);
    const rrule = formatRRule(drawSubsetRule(tc));
    const length = { minutes: drawInt(tc, 15, 480) };
    const series = (start: string, exdates: readonly string[]) => ({
      startLocal: start,
      endLocal: Temporal.PlainDateTime.from(start).add(length).toString(),
      tzid: drawFrom(tc, ZONES),
      rrule,
      exdates,
    });
    const before = expandOccurrences(series(startLocal, []), 30).map((o) => o.startLocal);
    const stored = before.filter(() => drawInt(tc, 0, 3) === 0);
    // UNTIL is at noon: the last day of a rule may go or come with the hour, so that day is out.
    const until = /UNTIL=(\d{4})(\d\d)(\d\d)/.exec(rrule)?.slice(1).join("-");
    const moved = `${startLocal.slice(0, 10)}T${drawStartLocal(tc).slice(11)}`;
    const exdates = exdatesOf(JSON.stringify(stored), { startLocal: moved, rrule });
    const days = (found: readonly { readonly startLocal: string }[]) =>
      found.map((o) => o.startLocal.slice(0, 10)).filter((d) => d !== until);
    const skipped = new Set(stored.map((d) => d.slice(0, 10)));
    const all = days(expandOccurrences(series(moved, []), 30));
    const expected = all.filter((d) => !skipped.has(d)).join();
    for (const found of [
      expandOccurrences(series(moved, exdates), 30),
      upcomingOccurrences(series(moved, exdates), moved, 30).slice(0, 30),
    ]) {
      const last = all.at(-1) ?? "";
      const got = days(found).filter((d) => d <= last);
      if (got.join() !== expected)
        throw new Error(`${rrule} from ${moved} less ${stored}: ${got} is not ${expected}`);
    }
  }, propertySettings));
