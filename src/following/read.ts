// SPDX-License-Identifier: AGPL-3.0-or-later
import { Temporal } from "temporal-polyfill";
import { isTimeZone, LAST_YEAR, readable } from "../events/range.js";
import {
  MAX_OCCURRENCES,
  MAX_SCAN,
  parseRRule,
  startsAmong,
  upcomingOccurrences,
} from "../recurrence.js";

// Reading a followed calendar (DESIGN §10 rc56/rc57). Pure: RFC 5545 text -> the events in the
// window kept, today to KEEP_DAYS ahead, one row per occurrence. What comes back is data (§13):
// nothing here is obeyed, and every field is escaped where it is shown. Series go through
// recurrence.ts, as our own do; a feed's rule is read into that subset where it means the same
// (rc57). One event that can't be read is left out and counted; a feed with nothing readable,
// or that isn't a calendar at all, is unreadable — never half-applied.

/**
 * How far ahead a followed calendar's events are kept (rc76, in place of rc72's 62): the year
 * What's on reaches, this month and the eleven after it, at its longest.
 */
export const KEEP_DAYS = 366;

/** At most this many occurrences are kept per calendar; the rest count as left out. */
export const MAX_KEPT = 2000;

// What one calendar may cost to read, on the thread that answers everyone. Far above any real
// calendar; what is past them is left out and counted, the furthest dates and longest series first.
/** Events that don't repeat, read in full: more than are kept, as some turn out to be over. */
const MAX_SINGLES = 2 * MAX_KEPT;
/** Series, and dates moved or cancelled in one, read in full. */
const MAX_SERIES = 4000;
/** Deleted dates of series (EXDATE), all together. */
const MAX_EXDATES = 10_000;
/** Dates walked through in all series together (stepsTo). */
const MAX_STEPS = 120_000;
/** What starting on a series costs, in the same steps. */
const SERIES_STEPS = 30;

const MAX_TITLE = 300;
const MAX_LOCATION = 300;
const MAX_DESCRIPTION = 4000;
const MAX_URL = 2000;
const MAX_NAME = 200;

export interface FollowedEventRow {
  /** The feed's UID; for a date of a series, `UID/<its original start>`. */
  readonly uid: string;
  readonly title: string;
  readonly location: string | null;
  readonly description: string | null;
  readonly url: string | null;
  readonly startLocal: string;
  readonly endLocal: string;
  /** IANA zone; null = floating. A UTC time in the feed is kept in the feed's own zone (see place). */
  readonly tzid: string | null;
  readonly allDay: boolean;
  readonly status: "confirmed" | "cancelled";
}

export type ReadFeed =
  | {
      readonly ok: true;
      readonly name: string | null;
      readonly events: readonly FollowedEventRow[];
      readonly leftOut: number;
    }
  | { readonly ok: false };

// ---------------------------------------------------------------------------
// Content lines
// ---------------------------------------------------------------------------

interface Line {
  readonly name: string;
  readonly params: ReadonlyMap<string, string>;
  readonly value: string;
}

/** RFC 5545 §3.1: a line starting with a space or tab continues the one before it. */
function unfold(text: string): string[] {
  const lines: string[] = [];
  for (const raw of text.split(/\r\n|\n|\r/)) {
    const last = lines.length - 1;
    if ((raw.startsWith(" ") || raw.startsWith("\t")) && last >= 0) {
      lines[last] += raw.slice(1);
    } else if (raw !== "") {
      lines.push(raw);
    }
  }
  return lines;
}

/** `NAME;P=v;Q="a:b":value` — a colon inside quotes is part of a parameter. */
function parseLine(raw: string): Line | null {
  let i = 0;
  while (i < raw.length && raw[i] !== ";" && raw[i] !== ":") i++;
  const name = raw.slice(0, i).toUpperCase();
  const params = new Map<string, string>();
  while (raw[i] === ";") {
    const eq = raw.indexOf("=", i);
    if (eq < 0) return null;
    const key = raw.slice(i + 1, eq).toUpperCase();
    let j = eq + 1;
    let value = "";
    if (raw[j] === '"') {
      const close = raw.indexOf('"', j + 1);
      if (close < 0) return null;
      value = raw.slice(j + 1, close);
      j = close + 1;
    } else {
      while (j < raw.length && raw[j] !== ";" && raw[j] !== ":") j++;
      value = raw.slice(eq + 1, j);
    }
    params.set(key, value);
    i = j;
  }
  if (raw[i] !== ":") return null;
  return { name, params, value: raw.slice(i + 1) };
}

/** RFC 5545 §3.3.11 TEXT: `\n`, `\,`, `\;`, `\\`. */
function unescapeText(value: string): string {
  return value.replace(/\\([\\;,nN])/g, (_, c: string) => (c === "n" || c === "N" ? "\n" : c));
}

function capped(value: string | undefined, max: number): string | null {
  if (value === undefined) return null;
  const text = unescapeText(value).trim();
  return text === "" ? null : text.slice(0, max);
}

/** The tags Google Calendar's editor writes into a description. One of them makes it HTML. */
const HTML_TAG = /^\/?(?:a|b|i|u|em|strong|br|p|div|span|ul|ol|li|html|body)\b/i;
/** A link's address, in the inside of one tag. */
const HREF = /^a\b.*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/is;
const NAMED: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

const ENTITY = /&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));/gi;

function entity(
  whole: string,
  hex: string | undefined,
  dec: string | undefined,
  name: string | undefined,
): string {
  if (name !== undefined) return NAMED[name.toLowerCase()] ?? whole;
  const n = hex !== undefined ? Number.parseInt(hex, 16) : Number(dec);
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
}

/** Text between tags, and the inside of each tag (`a href="x"`, `/a`), in order. */
type Piece = { readonly text: string } | { readonly tag: string };

/**
 * HTML as text and tags, in one pass: this is a stranger's text, and a pattern that looks for a
 * whole link at once can take minutes over one made for it. A `<` with no `>` before the next `<`
 * is text.
 */
function pieces(html: string): Piece[] {
  const [first = "", ...rest] = html.split("<");
  const found: Piece[] = [{ text: first }];
  for (const part of rest) {
    const end = part.indexOf(">");
    if (end < 0) found.push({ text: `<${part}` });
    else found.push({ tag: part.slice(0, end) }, { text: part.slice(end + 1) });
  }
  return found;
}

/** Each line without the spaces and tabs at its end. */
function trimLines(text: string): string {
  const trimmed = text.split("\n").map((line) => {
    let end = line.length;
    while (end > 0 && (line[end - 1] === " " || line[end - 1] === "\t")) end--;
    return line.slice(0, end);
  });
  return trimmed.join("\n");
}

/** What a tag other than a link leaves behind. */
function tagText(tag: string): string {
  if (/^br\s*\/?$/i.test(tag) || /^\/(?:p|div|li)\s*$/i.test(tag)) return "\n";
  return /^li\b/i.test(tag) ? "- " : "";
}

/**
 * A description as plain text. Google Calendar's feeds carry a description as the HTML its
 * editor wrote ("registrace zde: <a href=…>…</a>", "<br>"), which drawn as text shows the
 * markup. A link becomes its text and its address, a line break stays one, every other tag
 * goes, and entities are decoded. What comes out is still data, escaped wherever it is drawn
 * (§13). Text with none of those tags is left as written, so "a < b" stays.
 */
export function descriptionText(value: string): string {
  const all = pieces(value);
  if (!all.some((p) => "tag" in p && HTML_TAG.test(p.tag))) return value;
  const out: string[] = [];
  /** The link being read: its address, its words so far, and where in `out` it began. */
  let link: { readonly href: string; readonly words: string[]; readonly at: number } | null = null;
  for (const p of all) {
    if ("text" in p) {
      out.push(p.text);
      link?.words.push(p.text);
    } else if (link !== null && /^\/a\s*$/i.test(p.tag)) {
      const text = link.words.join("").trim();
      out.length = link.at;
      out.push(text === "" || text === link.href ? link.href : `${text} (${link.href})`);
      link = null;
    } else {
      const href: RegExpExecArray | null = link === null ? HREF.exec(p.tag) : null;
      if (href !== null) link = { href: href[1] ?? href[2] ?? "", words: [], at: out.length };
      out.push(tagText(p.tag));
    }
  }
  return trimLines(out.join("").replace(ENTITY, entity))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** A feed's DESCRIPTION, as plain text (descriptionText), capped once it is. */
function described(value: string | undefined): string | null {
  // Capped before too, so a long body costs the patterns above a bounded amount of work.
  const raw = capped(value, MAX_DESCRIPTION * 4);
  if (raw === null) return null;
  const text = descriptionText(raw);
  return text === "" ? null : text.slice(0, MAX_DESCRIPTION);
}

function webUrl(value: string | undefined): string | null {
  if (value === undefined || value.length > MAX_URL) return null;
  try {
    const url = new URL(value); // the parser trims spaces itself
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Times
// ---------------------------------------------------------------------------

/** Why an event is left out, said where it is refused; any error in one event leaves it out. */
class Unreadable extends Error {}

type Moment =
  | { readonly kind: "date"; readonly date: Temporal.PlainDate }
  | { readonly kind: "local"; readonly at: Temporal.PlainDateTime; readonly tzid: string | null }
  | { readonly kind: "utc"; readonly at: Temporal.Instant };

const DATE = /^(\d{4})(\d{2})(\d{2})$/;
const DATE_TIME = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/;

function moment(value: string, params: ReadonlyMap<string, string>): Moment {
  const d = DATE.exec(value);
  if (d !== null || params.get("VALUE") === "DATE") {
    if (d === null) throw new Unreadable("a date that isn't one");
    return {
      kind: "date",
      date: Temporal.PlainDate.from(
        { year: Number(d[1]), month: Number(d[2]), day: Number(d[3]) },
        { overflow: "reject" },
      ),
    };
  }
  const t = DATE_TIME.exec(value);
  if (t === null) throw new Unreadable("not a date-time");
  const at = Temporal.PlainDateTime.from(
    {
      year: Number(t[1]),
      month: Number(t[2]),
      day: Number(t[3]),
      hour: Number(t[4]),
      minute: Number(t[5]),
      second: Math.min(Number(t[6]), 59), // a leap second is the second before it
    },
    { overflow: "reject" },
  );
  if (t[7] === "Z") return { kind: "utc", at: at.toZonedDateTime("UTC").toInstant() };
  const tzid = params.get("TZID") ?? null;
  if (tzid !== null && !isTimeZone(tzid)) throw new Unreadable("a zone we don't know");
  return { kind: "local", at, tzid };
}

/** The zone an event's times are kept in: its own, or the feed's for a UTC time. */
function zoneOf(start: Moment, feedZone: string): string | null {
  if (start.kind === "local") return start.tzid;
  return start.kind === "utc" ? feedZone : null;
}

/** A moment as wall clock in `zone` (null = floating: a local time is kept as it is). */
function wallClock(m: Moment, zone: string | null): Temporal.PlainDateTime {
  switch (m.kind) {
    case "date":
      return m.date.toPlainDateTime();
    case "utc":
      return m.at.toZonedDateTimeISO(zone ?? "UTC").toPlainDateTime();
    case "local":
      if (m.tzid === null || zone === null || m.tzid === zone) return m.at;
      return m.at
        .toZonedDateTime(m.tzid, { disambiguation: "compatible" })
        .withTimeZone(zone)
        .toPlainDateTime();
  }
}

/** Wall clock in one zone as wall clock in another; a floating time stays as it is. */
function rezone(
  t: Temporal.PlainDateTime,
  from: string | null,
  to: string | null,
): Temporal.PlainDateTime {
  if (from === null || to === null || from === to) return t;
  return t
    .toZonedDateTime(from, { disambiguation: "compatible" })
    .withTimeZone(to)
    .toPlainDateTime();
}

/**
 * rezone for a wall clock as text, as occurrences come, for one read of a feed. One that stays
 * in its zone is used as it is, unparsed; one that moves is worked out once per time and zones,
 * as a feed's series share their times (40 daily classes at 19:00 are 60 times, not 2400) and a
 * zone's offset costs the polyfill most of a millisecond. It keeps up to 2000 occurrences.
 */
function rezoneText(
  local: string,
  from: string | null,
  to: string | null,
  seen: Map<string, string>,
): string {
  if (from === null || to === null || from === to) return local;
  const key = `${from} ${to} ${local}`;
  let found = seen.get(key);
  if (found === undefined) {
    found = rezone(Temporal.PlainDateTime.from(local), from, to).toString();
    seen.set(key, found);
  }
  return found;
}

/** An event's times as they are kept: wall clock in `zone` (null = floating). */
interface Placed {
  readonly start: string;
  readonly end: string;
  readonly zone: string | null;
}

/** The zone that always has the offset `zone` has at `at`; UTC for one not of whole hours. */
function fixedZone(at: Temporal.PlainDateTime, from: string, zone: string): string {
  const hours = at.toZonedDateTime(from).withTimeZone(zone).offsetNanoseconds / 3_600_000_000_000;
  if (hours === 0 || !Number.isInteger(hours)) return "UTC";
  return `Etc/GMT${hours > 0 ? "-" : "+"}${Math.abs(hours)}`; // the names have the sign reversed
}

/**
 * An event's times moved from the zone they are written in to the one they are kept in. The
 * night the clocks go back an hour comes twice, and its wall clock is read as the first of the
 * two: a start in the second would be an hour early, and an end there could be before its
 * start. Such an event is kept at the offset it starts with, where no hour comes twice.
 */
function place(
  start: string,
  end: string,
  from: string | null,
  to: string | null,
  seen: Map<string, string>,
): Placed {
  const placed = {
    start: rezoneText(start, from, to, seen),
    end: rezoneText(end, from, to, seen),
    zone: to,
  };
  if (from === null || to === null || from === to) return placed;
  const startsThen = rezoneText(placed.start, to, from, seen) === start;
  if (startsThen && (placed.end > placed.start || start === end)) return placed;
  return place(start, end, from, fixedZone(Temporal.PlainDateTime.from(start), from, to), seen);
}

function instantOf(local: Temporal.PlainDateTime, zone: string): Temporal.Instant {
  return local.toZonedDateTime(zone, { disambiguation: "compatible" }).toInstant();
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

const RULE_DATE_TIME = /^(\d{8})T(\d{6})Z$/;

/**
 * A feed's RRULE in the recurrence subset, where it means the same (rc57): WKST is dropped
 * when it can't move a date — not weekly, INTERVAL=1, or at most one BYDAY — and a UTC UNTIL
 * becomes the series' wall clock. "Every year on 25 December" and "every month on the 15th" are
 * what a rule without a day means when the series starts on that day, so there the day is dropped.
 * Anything else is left to parseRRule to refuse.
 */
export function feedRule(
  raw: string,
  zone: string | null,
  start?: { readonly month: number; readonly day: number },
): string {
  const parts = raw.split(";").filter((p) => p !== "");
  const get = (key: string) =>
    parts.find((p) => p.toUpperCase().startsWith(`${key}=`))?.slice(key.length + 1);
  const freq = get("FREQ")?.toUpperCase();
  const weekly = freq === "WEEKLY";
  const interval = get("INTERVAL");
  const days = get("BYDAY")?.split(",").length ?? 0;
  // Seven weekdays, each every week or as one of the first or last four: more say a day twice.
  if (days > 7 * 9) throw new Unreadable("a day named twice");
  const wkstHarmless = !weekly || interval === undefined || interval === "1" || days <= 1;
  // With BYDAY they pick among the days it gives (Friday the 13th, November's 4th Thursday); and a
  // yearly rule's day with no month is that day of every month.
  const [month, day] = [get("BYMONTH"), get("BYMONTHDAY")];
  const starts = (value: string | undefined, n: number | undefined) =>
    value !== undefined && /^\d{1,2}$/.test(value) && Number(value) === n;
  const onItsDay =
    days === 0 &&
    (freq === "YEARLY"
      ? starts(month, start?.month) && (day === undefined || starts(day, start?.day))
      : freq === "MONTHLY" && month === undefined && starts(day, start?.day));
  const kept: string[] = [];
  for (const part of parts) {
    const key = part.split("=", 1)[0]?.toUpperCase();
    if (key === "WKST" && wkstHarmless) continue;
    if (onItsDay && (key === "BYMONTH" || key === "BYMONTHDAY")) continue;
    if (key === "UNTIL") {
      const value = part.slice("UNTIL=".length);
      const utc = RULE_DATE_TIME.exec(value);
      if (utc !== null) {
        const local = wallClock(moment(value, new Map()), zone);
        // "Until 9999", as some calendars write no end: past anything ever kept, so it is none.
        if (local.year > LAST_YEAR) continue;
        kept.push(`UNTIL=${local.toString().replaceAll(/[-:]/g, "")}`);
        continue;
      }
    }
    kept.push(part);
  }
  const rule = kept.join(";");
  parseRRule(rule); // throws for a rule outside the subset
  return rule;
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

type Props = ReadonlyMap<string, readonly Line[]>;

interface Read {
  readonly uid: string;
  readonly recurrenceId: Moment | null;
  readonly rrule: string | null;
  /** Its deleted dates that could matter, in its rule's wall clock. */
  readonly exdates: readonly string[];
  /** The zone its rows are kept in: its own, or the feed's for a UTC time. */
  readonly zone: string | null;
  /**
   * The zone its rule repeats in, and its times there: a series given in UTC repeats in UTC
   * (RFC 5545 §3.3.10), so across a change of clocks its local time moves.
   */
  readonly ruleZone: string | null;
  readonly ruleStart: Temporal.PlainDateTime;
  readonly ruleEnd: Temporal.PlainDateTime;
  readonly allDay: boolean;
  readonly fields: Omit<FollowedEventRow, "uid" | "startLocal" | "endLocal" | "tzid" | "allDay">;
}

function one(props: Props, name: string): Line | undefined {
  return props.get(name)?.[0];
}

/** The day a time is written with, whatever its zone (YYYYMMDD); null for what isn't a time. */
function dayOf(value: string | undefined): string | null {
  return value !== undefined && /^\d{8}(?:T\d{6}Z?)?$/.test(value) ? value.slice(0, 8) : null;
}

/** An event to read. `exdatesFrom`: the day before which its deleted dates don't matter. */
function readEvent(
  props: Props,
  feedZone: string,
  exdatesFrom: string,
  spent: { exdates: number },
): Read {
  const uid = one(props, "UID")?.value.trim();
  if (uid === undefined || uid === "" || uid.length > 500) throw new Unreadable("no UID");
  if (props.has("RDATE")) throw new Unreadable("RDATE");
  const dtstart = one(props, "DTSTART");
  if (dtstart === undefined) throw new Unreadable("no start");
  const startMoment = moment(dtstart.value, dtstart.params);
  const allDay = startMoment.kind === "date";
  const zone = zoneOf(startMoment, feedZone);
  const ruleZone = startMoment.kind === "utc" ? "UTC" : zone;
  const ruleStart = wallClock(startMoment, ruleZone);

  const dtend = one(props, "DTEND");
  const duration = one(props, "DURATION");
  let ruleEnd: Temporal.PlainDateTime;
  if (dtend !== undefined) {
    const endMoment = moment(dtend.value, dtend.params);
    if ((endMoment.kind === "date") !== allDay)
      throw new Unreadable("start and end differ in kind");
    ruleEnd = wallClock(endMoment, ruleZone);
  } else if (duration !== undefined) {
    ruleEnd = ruleStart.add(Temporal.Duration.from(duration.value.replace(/^\+/, "")));
  } else {
    ruleEnd = allDay ? ruleStart.add({ days: 1 }) : ruleStart;
  }
  if (Temporal.PlainDateTime.compare(ruleEnd, ruleStart) < 0) {
    throw new Unreadable("ends before it starts");
  }
  if (!readable({ startLocal: ruleStart.toString(), endLocal: ruleEnd.toString() }))
    throw new Unreadable("a year no calendar shows");

  const recurrence = one(props, "RECURRENCE-ID");
  if (recurrence?.params.get("RANGE") !== undefined) throw new Unreadable("RANGE");
  const rule = one(props, "RRULE");
  const exdates: string[] = [];
  for (const line of props.get("EXDATE") ?? []) {
    for (const v of line.value.split(",")) {
      const value = v.trim();
      if ((dayOf(value) ?? exdatesFrom) < exdatesFrom) continue;
      if (++spent.exdates > MAX_EXDATES) throw new Unreadable("too many deleted dates");
      exdates.push(wallClock(moment(value, line.params), ruleZone).toString());
    }
  }

  return {
    uid,
    recurrenceId: recurrence === undefined ? null : moment(recurrence.value, recurrence.params),
    rrule: rule === undefined ? null : feedRule(rule.value, ruleZone, ruleStart),
    exdates,
    zone,
    ruleZone,
    ruleStart,
    ruleEnd,
    allDay,
    fields: {
      title: capped(one(props, "SUMMARY")?.value, MAX_TITLE) ?? "",
      location: capped(one(props, "LOCATION")?.value, MAX_LOCATION),
      description: described(one(props, "DESCRIPTION")?.value),
      url: webUrl(one(props, "URL")?.value),
      status:
        one(props, "STATUS")?.value.trim().toUpperCase() === "CANCELLED"
          ? "cancelled"
          : "confirmed",
    },
  };
}

interface Window {
  readonly from: Temporal.Instant;
  readonly before: Temporal.Instant;
  /** Wall clocks already moved between zones in this read (rezoneText). */
  readonly rezoned: Map<string, string>;
  /** `from` and `before` as wall clock, and a zone's offset at `from`, worked out once a zone. */
  readonly zones: Map<string, ZoneWindow>;
}

interface ZoneWindow {
  readonly from: string;
  /** `from` for a series whose dates have no length (occurrences). */
  readonly justBefore: string;
  readonly before: string;
  readonly offsetMs: number;
}

function windowIn(zone: string, w: Window): ZoneWindow {
  let found = w.zones.get(zone);
  if (found === undefined) {
    const local = (i: Temporal.Instant) => i.toZonedDateTimeISO(zone).toPlainDateTime().toString();
    const from = local(w.from);
    found = {
      from,
      justBefore: local(w.from.subtract({ milliseconds: 1 })),
      before: local(w.before),
      offsetMs: naiveMs(from) - w.from.epochMilliseconds,
    };
    w.zones.set(zone, found);
  }
  return found;
}

const DAY_MS = 86_400_000;

/** Wall clock as a number, as if it were UTC: for telling far from near without a zone's rules. */
function naiveMs(local: string): number {
  return Date.parse(`${local}Z`);
}

/** The day `days` from an instant, as a feed writes it. */
function dayFrom(at: Temporal.Instant, days: number): string {
  return new Date(at.epochMilliseconds + days * DAY_MS)
    .toISOString()
    .slice(0, 10)
    .replaceAll("-", "");
}

function inWindow(p: Placed, feedZone: string, w: Window): boolean {
  const zone = p.zone ?? feedZone;
  const s = instantOf(Temporal.PlainDateTime.from(p.start), zone);
  const e = instantOf(Temporal.PlainDateTime.from(p.end), zone);
  if (Temporal.Instant.compare(s, w.before) >= 0) return false;
  // Not over yet; an event with no length is kept until the moment it starts.
  return Temporal.Instant.compare(e, w.from) > 0 || Temporal.Instant.compare(s, w.from) >= 0;
}

function row(e: Read, uid: string, placed: Placed): FollowedEventRow {
  return {
    uid,
    ...e.fields,
    startLocal: placed.start,
    endLocal: placed.end,
    tzid: placed.zone,
    allDay: e.allDay,
  };
}

/** A date found, its times in its rule's zone: placed only once it is known to be wanted. */
interface Found {
  readonly uid: string;
  readonly e: Read;
  readonly start: string;
  readonly end: string;
  /** When it starts, to within a change of clocks: as an instant, and as the wall clock it is kept in. */
  readonly startsAt: number;
  readonly sortsAt: number;
  /** In the window for certain, or to be checked once placed. */
  readonly sure: boolean;
}

/** One date of an event, or null when it is well outside the window. */
function dateFound(
  e: Read,
  uid: string,
  start: string,
  end: string,
  inSeries: boolean,
  feedZone: string,
  w: Window,
): Found | null {
  const offset = windowIn(e.ruleZone ?? feedZone, w).offsetMs;
  const startsAt = naiveMs(start) - offset;
  const endsAt = naiveMs(end) - offset;
  const [from, before] = [w.from.epochMilliseconds, w.before.epochMilliseconds];
  // A day either way is more than any change of clocks since the offset was looked up.
  if (!inSeries && (startsAt >= before + DAY_MS || endsAt < from - DAY_MS)) return null;
  const sortsAt = startsAt + windowIn(e.zone ?? feedZone, w).offsetMs;
  const sure = inSeries || (startsAt >= from + DAY_MS && startsAt < before - DAY_MS);
  return { uid, e, start, end, startsAt, sortsAt, sure };
}

/** A series' occurrences in the window, less its EXDATEs and the dates overridden. */
function occurrences(
  master: Read,
  rrule: string,
  overridden: ReadonlySet<string>,
  feedZone: string,
  w: Window,
): Found[] {
  const zone = windowIn(master.ruleZone ?? feedZone, w);
  // The scan keeps what ends after `from`. A date with no length is kept until the moment it
  // starts, as inWindow has it: a millisecond earlier, the one starting now ends after it.
  const from = master.ruleStart.equals(master.ruleEnd) ? zone.justBefore : zone.from;
  const found = upcomingOccurrences(
    {
      startLocal: master.ruleStart.toString(),
      endLocal: master.ruleEnd.toString(),
      tzid: master.ruleZone,
      rrule,
      exdates: master.exdates,
    },
    from,
    MAX_OCCURRENCES,
    zone.before,
  );
  return found
    .filter((o) => !overridden.has(o.startLocal))
    .flatMap((o) => {
      const uid = `${master.uid}/${o.startLocal}`;
      return dateFound(master, uid, o.startLocal, o.endLocal, true, feedZone, w) ?? [];
    });
}

/** Which of these starts (its rule's wall clock) a series has, not deleted. */
function datesOf(master: Read, starts: ReadonlySet<string>): Set<string> {
  return startsAmong(
    {
      startLocal: master.ruleStart.toString(),
      endLocal: master.ruleEnd.toString(),
      tzid: master.ruleZone,
      rrule: master.rrule,
      exdates: master.exdates,
    },
    starts,
  );
}

const PERIOD_DAYS = { DAILY: 1, WEEKLY: 7, MONTHLY: 30, YEARLY: 365 } as const;

/**
 * About how many steps walking a series from `from` to `to` (wall clock) takes, before any is
 * taken; one with a COUNT may be walked from its start: a daily rule with weekdays looks at every day, a monthly or yearly one at every such
 * weekday, and a year is three steps by itself.
 */
function stepsTo(master: Read, rrule: string, from: number, to: number): number {
  const rule = parseRRule(rrule);
  const own = naiveMs(master.ruleStart.toString());
  const start = rule.count === undefined ? Math.max(own, from) : own;
  const end = Math.min(to, rule.until === undefined ? to : naiveMs(rule.until));
  if (end < start) return 0;
  const periods = 1 + (end - start) / DAY_MS / (PERIOD_DAYS[rule.freq] * (rule.interval ?? 1));
  const days = rule.byday?.length ?? 0;
  const each = {
    DAILY: 1,
    WEEKLY: Math.max(1, days),
    MONTHLY: Math.max(1, days * 5),
    YEARLY: 3 + days * 53,
  }[rule.freq];
  const looks = Math.min(rule.count ?? MAX_SCAN, MAX_SCAN) * 7;
  return Math.ceil(Math.min(periods * each, looks));
}

/** Whether a series ended, or starts, well outside the window, so there is nothing to walk for. */
function outsideWindow(master: Read, rrule: string, w: Window): boolean {
  const start = naiveMs(master.ruleStart.toString());
  if (start >= w.before.epochMilliseconds + DAY_MS) return true;
  const { until } = parseRRule(rrule);
  const length = naiveMs(master.ruleEnd.toString()) - start;
  return until !== undefined && naiveMs(until) + length < w.from.epochMilliseconds - DAY_MS;
}

// ---------------------------------------------------------------------------
// An organizer's code (rc71)
// ---------------------------------------------------------------------------

/**
 * The alphabet of an organizer's code: digits and capitals without the ones read alike (0/O,
 * 1/I/L, U/V). Twenty-nine, so eight of them are 29^8, about 5 × 10^11.
 */
export const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTWXYZ";
/** A code as the directory gives it, `whendowe-7KQ2-M9XD`, found in any case. */
const CODE = /\bwhendowe-([0-9a-z]{4})-([0-9a-z]{4})\b/gi;
/** Codes kept from one feed, at most: a feed full of them proves nothing more. */
export const MAX_CODES = 20;

/**
 * The organizer codes in a feed (DESIGN §10 rc71): in the calendar's description
 * (X-WR-CALDESC) or in any event's DESCRIPTION, wherever its date is, uppercased and each
 * once. Pure; a code is only a string here, and only the directory says whose it is.
 */
export function codesIn(text: string): string[] {
  const found = new Set<string>();
  for (const raw of unfold(text)) {
    const line = parseLine(raw);
    if (line === null || (line.name !== "X-WR-CALDESC" && line.name !== "DESCRIPTION")) continue;
    for (const m of line.value.slice(0, MAX_DESCRIPTION * 4).matchAll(CODE)) {
      found.add(`whendowe-${(m[1] ?? "").toUpperCase()}-${(m[2] ?? "").toUpperCase()}`);
      if (found.size >= MAX_CODES) return [...found];
    }
  }
  return [...found];
}

/** The feed's own zone, for its UTC times: X-WR-TIMEZONE when it is one we know, else UTC. */
function feedZoneOf(value: string | undefined): string {
  const zone = value?.trim();
  return zone !== undefined && isTimeZone(zone) ? zone : "UTC";
}

/** The day before one written YYYYMMDD; one that isn't a day stays as it is. */
function dayBefore(day: string): string {
  const at = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(4, 6)) - 1, Number(day.slice(6)));
  return new Date(at - DAY_MS).toISOString().slice(0, 10).replaceAll("-", "");
}

/** An event read, or one passed by: long over or far ahead, by the days it is written with. */
interface ReadOne {
  /** Its place in the feed. */
  readonly at: number;
  readonly uid: string;
  readonly e: Read | null;
}

/**
 * The feed's events read, in its order. What the text alone shows is long over or far ahead isn't
 * read at all: a calendar can hold years of it, and one event costs a millisecond or two.
 */
function readEvents(
  events: readonly Props[],
  feedZone: string,
  w: Window,
): { readonly read: ReadOne[]; readonly unreadable: number; readonly tooMany: number } {
  // Two days either way cover any zone the days are written in.
  const [over, today, ahead] = [dayFrom(w.from, -2), dayFrom(w.from, 0), dayFrom(w.before, 2)];
  // A date of a series may be long itself and still be on, so its own start says less.
  const longOver = dayFrom(w.from, -62);
  const read: ReadOne[] = [];
  const series: { readonly at: number; readonly props: Props }[] = [];
  const moved: { readonly at: number; readonly props: Props }[] = [];
  const singles: { readonly at: number; readonly props: Props; readonly day: string }[] = [];
  /** By UID, the first day a date of the series was moved from: its deleted dates matter from there. */
  const movedFrom = new Map<string, string>();
  for (const [at, props] of events.entries()) {
    const uid = one(props, "UID")?.value.trim() ?? "";
    const start = dayOf(one(props, "DTSTART")?.value);
    const end = props.has("DURATION")
      ? null
      : dayOf((one(props, "DTEND") ?? one(props, "DTSTART"))?.value);
    const isOver = start !== null && end !== null && end < over;
    if (props.has("RECURRENCE-ID")) {
      const from = dayOf(one(props, "RECURRENCE-ID")?.value);
      if (isOver && from !== null && from < longOver) {
        read.push({ at, uid, e: null });
        continue;
      }
      moved.push({ at, props });
      if (from !== null && from < (movedFrom.get(uid) ?? longOver)) movedFrom.set(uid, from);
    } else if (props.has("RRULE")) {
      series.push({ at, props });
    } else if (uid !== "" && !props.has("RDATE") && (isOver || (start ?? "") > ahead)) {
      read.push({ at, uid, e: null });
    } else {
      // Soonest first. One with only a DURATION may be long over: after those that aren't.
      const day = start === null || (end === null && start < over) ? "99999999" : start;
      singles.push({ at, props, day: day < today ? today : day });
    }
  }
  singles.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.at - b.at));

  const repeating = [...series, ...moved];
  const spent = { exdates: 0 };
  let unreadable = 0;
  for (const { at, props } of [
    ...repeating.slice(0, MAX_SERIES),
    ...singles.slice(0, MAX_SINGLES),
  ]) {
    // Whatever one event of untrusted text does wrong — a refusal here, or a value Temporal or
    // the rule reader won't take — it is that event that is left out, never the feed.
    try {
      // A day before, as the two may be written in different zones.
      const from = movedFrom.get(one(props, "UID")?.value.trim() ?? "");
      const e = readEvent(props, feedZone, from === undefined ? longOver : dayBefore(from), spent);
      read.push({ at, uid: e.uid, e });
    } catch {
      unreadable++;
    }
  }
  read.sort((a, b) => a.at - b.at);
  const tooMany =
    Math.max(0, repeating.length - MAX_SERIES) + Math.max(0, singles.length - MAX_SINGLES);
  return { read, unreadable, tooMany };
}

/** Whether the text is a calendar to its end: one cut off on the way would lose the rest of its events. */
function isWhole(lines: readonly string[]): boolean {
  const last = lines.findLastIndex((l) => /^BEGIN:/i.test(l));
  return lines.slice(last + 1).some((l) => /^END:VCALENDAR\s*$/i.test(l));
}

/** RFC 5545 text -> the events kept, now to KEEP_DAYS ahead (`now` an ISO instant). */
export function readFeed(text: string, now: string): ReadFeed {
  const lines = unfold(text);
  if (lines[0]?.toUpperCase() !== "BEGIN:VCALENDAR" || !isWhole(lines)) return { ok: false };

  const stack: string[] = [];
  const events: Map<string, Line[]>[] = [];
  const calendar = new Map<string, string>();
  for (const raw of lines) {
    const line = parseLine(raw);
    if (line === null) continue; // a line that isn't one is skipped, as RFC 5545 readers do
    if (line.name === "BEGIN") {
      const what = line.value.trim().toUpperCase();
      stack.push(what);
      if (what === "VEVENT" && stack.length === 2) events.push(new Map());
      continue;
    }
    if (line.name === "END") {
      stack.pop();
      continue;
    }
    if (stack.length === 1) calendar.set(line.name, line.value);
    const current = events[events.length - 1];
    if (stack.length === 2 && stack[1] === "VEVENT" && current !== undefined) {
      const same = current.get(line.name);
      if (same === undefined) current.set(line.name, [line]);
      else same.push(line);
    }
  }

  const feedZone = feedZoneOf(calendar.get("X-WR-TIMEZONE"));
  const from = Temporal.Instant.from(now);
  const w: Window = {
    from,
    before: from.add({ hours: 24 * KEEP_DAYS }),
    rezoned: new Map(),
    zones: new Map(),
  };

  const { read, unreadable, tooMany } = readEvents(events, feedZone, w);
  if (events.length > 0 && read.length === 0) return { ok: false };
  let leftOut = unreadable + tooMany;

  const masters = new Map<string, Read | null>();
  const overrides: { readonly e: Read; readonly recurrenceId: Moment }[] = [];
  for (const { at, uid, e } of read) {
    if (e?.recurrenceId != null) overrides.push({ e, recurrenceId: e.recurrenceId });
    else if (events[at]?.has("RECURRENCE-ID") !== true && !masters.has(uid)) masters.set(uid, e);
  }

  // The date each replaces, in its series' zone: that is the key its own occurrence had.
  const replacing = overrides.map(({ e, recurrenceId }) => ({
    e,
    key: wallClock(recurrenceId, masters.get(e.uid)?.ruleZone ?? e.ruleZone).toString(),
  }));
  // Asked of each series once, for all of its overrides: one may have thousands.
  const asked = new Map<string, Set<string>>();
  for (const { e, key } of replacing) asked.set(e.uid, (asked.get(e.uid) ?? new Set()).add(key));

  // The series there is time to walk, the cheapest first; the rest are left out whole.
  const walks: { readonly uid: string; readonly steps: number }[] = [];
  for (const [uid, master] of masters) {
    if (master === null || master.rrule === null) continue;
    let steps = 0;
    if (!outsideWindow(master, master.rrule, w)) {
      const length = naiveMs(master.ruleEnd.toString()) - naiveMs(master.ruleStart.toString());
      const since = w.from.epochMilliseconds - length;
      steps += SERIES_STEPS + stepsTo(master, master.rrule, since, w.before.epochMilliseconds);
    }
    const starts = asked.get(uid);
    if (starts !== undefined) {
      let first = Number.POSITIVE_INFINITY;
      let last = Number.NEGATIVE_INFINITY;
      for (const start of starts) {
        first = Math.min(first, naiveMs(start));
        last = Math.max(last, naiveMs(start));
      }
      steps += SERIES_STEPS + stepsTo(master, master.rrule, first, last);
    }
    walks.push({ uid, steps });
  }
  walks.sort((a, b) => a.steps - b.steps);
  let steps = 0;
  for (const walk of walks) {
    steps += walk.steps;
    if (steps <= MAX_STEPS) continue;
    masters.delete(walk.uid);
    leftOut++;
  }

  const dates = new Map<string, Set<string>>();
  for (const [uid, starts] of asked) {
    const master = masters.get(uid);
    // One passed by is a single event, which has no dates to replace.
    if (master !== undefined) dates.set(uid, master === null ? new Set() : datesOf(master, starts));
  }
  /** By key; a feed that names one date twice keeps the first it gave. */
  const found = new Map<string, Found>();
  const add = (f: Found | null) => {
    if (f !== null && !found.has(f.uid)) found.set(f.uid, f);
  };
  const itself = (e: Read, uid: string) =>
    dateFound(e, uid, e.ruleStart.toString(), e.ruleEnd.toString(), false, feedZone, w);
  const overriddenBy = new Map<string, Set<string>>();
  for (const { e: o, key } of replacing) {
    // An override counts only for a date its series has: one it doesn't (or has deleted) names
    // nothing, as Thunderbird's reader has it. With no series in the feed at all, it stands alone.
    if (dates.get(o.uid)?.has(key) === false) continue;
    overriddenBy.set(o.uid, (overriddenBy.get(o.uid) ?? new Set()).add(key));
    add(itself(o, `${o.uid}/${key}`));
  }
  for (const master of masters.values()) {
    if (master === null) continue;
    if (master.rrule === null) {
      add(itself(master, master.uid));
    } else if (!outsideWindow(master, master.rrule, w)) {
      const overridden = overriddenBy.get(master.uid) ?? new Set();
      for (const f of occurrences(master, master.rrule, overridden, feedZone, w)) add(f);
    }
  }

  // Placed soonest first, and only as many as are kept: moving a time between zones is the slow
  // part. A few turn out to be over; a feed of nothing but those is given up on.
  const soonest = [...found.values()].sort(
    (a, b) => a.sortsAt - b.sortsAt || (a.uid < b.uid ? -1 : 1),
  );
  const kept: FollowedEventRow[] = [];
  let next = 0;
  for (; next < soonest.length && next < 2 * MAX_KEPT && kept.length < MAX_KEPT; next++) {
    const f = soonest[next];
    if (f === undefined) break;
    const placed = place(f.start, f.end, f.e.ruleZone, f.e.zone, w.rezoned);
    if (f.sure || inWindow(placed, feedZone, w)) kept.push(row(f.e, f.uid, placed));
  }
  leftOut += soonest.slice(next).filter((f) => f.startsAt < w.before.epochMilliseconds).length;
  kept.sort((a, b) =>
    a.startLocal < b.startLocal ? -1 : a.startLocal > b.startLocal ? 1 : a.uid < b.uid ? -1 : 1,
  );
  const name = capped(calendar.get("X-WR-CALNAME"), MAX_NAME);
  return {
    ok: true,
    name,
    events: kept,
    leftOut,
  };
}
