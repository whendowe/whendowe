// SPDX-License-Identifier: AGPL-3.0-or-later
import { Temporal } from "temporal-polyfill";
import { z } from "zod";
import type { StoragePort } from "../db/port.js";
import { stmt } from "../db/port.js";
import { listUntil } from "../events/day-list.js";
import { readable } from "../events/range.js";
import { type ToldOpenEvent, toldGoingTo, toldOpenEvents } from "../events/tell.js";
import { type Busy, type OwnTime, ownBusy, ownTimes } from "../feeds/busy.js";
import { listKnownPeople } from "../people/known.js";
import { type AroundHere, aroundHere, aroundHereCalendar } from "./directory.js";
import { type FollowColour, followsFor } from "./follow.js";
import { followedKey, type Going, goingAll, goingTo } from "./going.js";
import { SAVED, savedFrom, savedRow, savedRows, siteOf } from "./saved.js";

// What's on when you're free (DESIGN §10 rc58): what the calendars you and your groups follow
// hold, from now to the end of next month (rc72) and by month for the year (rc76), at whatever
// time it is, each event once. What overlaps anything of yours is marked, and the page leaves it out unless clashes are shown. An overlap is
// between instants, so no zone is kept: a followed event's times are its calendar's wall clock
// in its own zone, and yours are asked for in UTC. An all-day event is days: it clashes with a
// whole day of yours and nothing shorter, and a timed one with a whole day of yours on its own
// date. A time a feed gives with no zone is read as UTC. What you saved from a page (rc61) is
// here too, under the same rules.

/**
 * How far ahead the page lists by day (rc72), before its months (rc76): to the end of next
 * month, in UTC days as the busy times are asked for. The instant the month after next begins; at most 62 days on.
 */
export function whatsOnUntil(now: string): string {
  const today = Temporal.Instant.from(now).toZonedDateTimeISO("UTC").toPlainDate();
  return today.with({ day: 1 }).add({ months: 2 }).toZonedDateTime("UTC").toInstant().toString();
}

/** The last day before `until`: the day it is in, or the one before if it is its midnight. */
const lastDayBefore = (until: Temporal.Instant) =>
  until.subtract({ nanoseconds: 1 }).toZonedDateTimeISO("UTC").toPlainDate();

/** A followed event as someone who follows its calendar sees it, or one they saved (rc61). */
export interface OnEvent {
  /** Its calendar's; SAVED for one you saved from a page, whose own id is its `uid`. */
  readonly calendarId: string;
  readonly uid: string;
  readonly title: string;
  readonly location: string | null;
  readonly description: string | null;
  readonly url: string | null;
  /** Its calendar's wall clock, in `tzid`; an all-day one's midnight, its end the day after. */
  readonly startLocal: string;
  readonly endLocal: string;
  readonly tzid: string | null;
  readonly allDay: boolean;
  /** Timed: the instants it runs between. All-day: null. */
  readonly startUtc: string | null;
  readonly endUtc: string | null;
  /** What its calendar is called here, and its colour: your own follow's first. */
  readonly calendarName: string;
  /** Null for one saved from a page: there is no calendar to follow. */
  readonly calendarUrl: string | null;
  readonly colour: FollowColour | typeof SAVED;
  /**
   * It overlaps something of yours. Never one you're going to (rc59): your event from it is
   * one of your busy times, and it would clash with itself.
   */
  readonly clashes: boolean;
  /** Your event from it, if you went (rc59). */
  readonly going: Going | null;
  /**
   * rc70: who told you they're going to it, by the name you know them by — only people whose
   * answer you may read (tell.ts `toldGoingTo`); never a count of anyone else.
   */
  readonly toldGoing: readonly string[];
  /**
   * rc70 T3b: from a calendar you don't follow — here only because someone told you they're
   * going, shown as their copy has it, with Follow this calendar and Not for me.
   */
  readonly toldOnly: boolean;
  /**
   * rc71 D4: from a listed calendar you don't follow, here because you asked what's around
   * here — shown by its listing's name, with Follow this calendar and Not for this calendar.
   */
  readonly aroundHere: boolean;
}

const rowSchema = z.object({
  calendar_id: z.string(),
  uid: z.string(),
  title: z.string(),
  location: z.string().nullable(),
  description: z.string().nullable(),
  url: z.string().nullable(),
  start_local: z.string(),
  end_local: z.string(),
  tzid: z.string().nullable(),
  all_day: z.number(),
});

/** What a month's line reads of one (rc76): no name, place or description. */
const whenSchema = rowSchema.pick({
  calendar_id: true,
  uid: true,
  start_local: true,
  end_local: true,
  tzid: true,
  all_day: true,
});

/** The instant a wall-clock time in `zone` is (no zone: UTC). */
function instant(local: string, zone: string | null): Temporal.Instant {
  // A time a zone skips or repeats is read as Temporal's "compatible" default reads it.
  return Temporal.PlainDateTime.from(local)
    .toZonedDateTime(zone ?? "UTC")
    .toInstant();
}

/** Dates `[from, to]` (both included) and `[a, b]` share a day. */
const daysMeet = (from: string, to: string, a: string, b: string) => from <= b && a <= to;

/**
 * Whether an event overlaps any of `busy` — times as UTC wall clock to the minute, days as
 * dates. Touching ends don't overlap: something until 19:00 leaves a 19:00 class free.
 */
export function clashes(
  e: Pick<OnEvent, "allDay" | "startLocal" | "endLocal" | "startUtc" | "endUtc">,
  busy: readonly Busy[],
): boolean {
  if (e.allDay || e.startUtc === null || e.endUtc === null) {
    const first = e.startLocal.slice(0, 10);
    // The end is the midnight after its last day; a day with no length is still its day.
    const end = Temporal.PlainDate.from(e.endLocal).subtract({ days: 1 }).toString();
    const last = end < first ? first : end;
    return busy.some((b) => b.allDay && daysMeet(b.from, b.to, first, last));
  }
  const start = Temporal.Instant.from(e.startUtc);
  const end = Temporal.Instant.from(e.endUtc);
  const date = e.startLocal.slice(0, 10);
  return busy.some((b) => {
    if (b.allDay) return daysMeet(b.from, b.to, date, date);
    const bs = Temporal.Instant.from(`${b.start}Z`);
    const be = Temporal.Instant.from(`${b.end}Z`);
    // A moment with no length clashes with what is going on at that moment.
    if (Temporal.Instant.compare(start, end) === 0)
      return Temporal.Instant.compare(bs, start) <= 0 && Temporal.Instant.compare(start, be) < 0;
    return Temporal.Instant.compare(bs, end) < 0 && Temporal.Instant.compare(start, be) < 0;
  });
}

interface Calendar {
  readonly name: string;
  readonly url: string | null;
  readonly colour: FollowColour | typeof SAVED;
}

/** Each calendar `personId` sees, once: their own follow's name and colour before a group's. */
async function calendarsOf(storage: StoragePort, personId: string): Promise<Map<string, Calendar>> {
  const calendars = new Map<string, Calendar>();
  for (const f of await followsFor(storage, personId)) {
    if (calendars.has(f.calendarId)) continue;
    calendars.set(f.calendarId, {
      name: f.name ?? new URL(f.url).hostname,
      url: f.url,
      colour: f.colour,
    });
  }
  return calendars;
}

function onEvent(
  r: z.infer<typeof rowSchema>,
  c: Calendar,
  busy: readonly Busy[],
  going: Going | null,
): OnEvent {
  const allDay = r.all_day === 1;
  const timed = allDay
    ? { startUtc: null, endUtc: null }
    : {
        startUtc: instant(r.start_local, r.tzid).toString(),
        endUtc: instant(r.end_local, r.tzid).toString(),
      };
  const e = {
    calendarId: r.calendar_id,
    uid: r.uid,
    title: r.title,
    location: r.location,
    description: r.description,
    url: r.url,
    startLocal: r.start_local,
    endLocal: r.end_local,
    tzid: r.tzid,
    allDay,
    ...timed,
    calendarName: c.name,
    calendarUrl: c.url,
    colour: c.colour,
  };
  const goes = going !== null && !going.cancelled;
  // Nobody told, until the caller says who did (rc70).
  return {
    ...e,
    clashes: !goes && clashes(e, busy),
    going,
    toldGoing: [],
    toldOnly: false,
    aroundHere: false,
  };
}

/**
 * The busy times the days from `now` to `until` are checked against, as a GET /busy query
 * (rc58): UTC days, with a day either side, as an event's own date may be a day off UTC's. The
 * page's script asks for the same range, for Google's part: at most MAX_BUSY_DAYS (rc72).
 */
export function busyRange(
  now: string,
  until: string,
): {
  readonly from: string;
  readonly to: string;
  readonly tz: "UTC";
} {
  const today = Temporal.Instant.from(now).toZonedDateTimeISO("UTC").toPlainDate();
  return {
    from: today.subtract({ days: 1 }).toString(),
    to: lastDayBefore(Temporal.Instant.from(until)).add({ days: 1 }).toString(),
    tz: "UTC",
  };
}

/**
 * The days an event is checked for clashes on, for its sheet: its own, however far ahead (rc76),
 * with a day either side, and none that is over. Null for times no list can hold.
 */
export function clashDays(
  e: { readonly startLocal: string; readonly endLocal: string },
  now: string,
): { readonly from: string; readonly to: string } | null {
  if (!readable(e)) return null;
  const day = (local: string, days: number) =>
    Temporal.PlainDate.from(local.slice(0, 10)).add({ days }).toString();
  const yesterday = day(now, -1);
  const before = day(e.startLocal, -1);
  const from = before < yesterday ? yesterday : before;
  const to = day(e.endLocal, 1);
  return to < from ? null : { from, to };
}

/** Your busy times around one event, in UTC. */
async function busyNear(
  storage: StoragePort,
  personId: string,
  r: { readonly start_local: string; readonly end_local: string },
  now: string,
): Promise<Busy[]> {
  const days = clashDays({ startLocal: r.start_local, endLocal: r.end_local }, now);
  return days === null ? [] : ownBusy(storage, personId, { ...days, tz: "UTC" }, now);
}

const WHEN_COLUMNS = "e.calendar_id, e.uid, e.start_local, e.end_local, e.tzid, e.all_day";
const EVENT_COLUMNS = `${WHEN_COLUMNS}, e.title, e.location, e.description, e.url`;

/** The calendars `personId` follows, themselves or through a group they're in. */
const FOLLOWED = `SELECT f.calendar_id FROM calendar_follow f
       LEFT JOIN group_member m ON m.group_id = f.group_id AND m.person_id = ?
       WHERE f.person_id = ? OR m.person_id IS NOT NULL`;

/** What stands for a calendar on an event saved from a page (rc61): "Saved · from meetup.com". */
const savedCalendar = (url: string | null): Calendar => ({
  name: url === null ? "Saved" : `Saved · from ${siteOf(url)}`,
  url: null,
  colour: SAVED,
});

/** A listed calendar as Around here shows it (rc71): by its listing's name. */
const aroundCalendar = (a: AroundHere): Calendar => ({ name: a.name, url: a.url, colour: "f6" });

/**
 * What followed calendars, and with `around` those of Around here, have on any of the days `window`
 * bounds, as savedRows takes them. `columns` is one of the two above.
 */
async function calendarRows(
  storage: StoragePort,
  personId: string,
  columns: typeof WHEN_COLUMNS | typeof EVENT_COLUMNS,
  window: readonly [string, string],
  around: ReadonlyMap<string, Calendar>,
) {
  const [followed, listed] = await Promise.all([
    storage.query(
      stmt(
        `SELECT ${columns} FROM followed_event e
         WHERE e.calendar_id IN (${FOLLOWED})
           AND e.status = 'confirmed'
           AND e.start_local < ? AND e.end_local >= ?
         ORDER BY e.start_local, e.calendar_id, e.uid`,
        personId,
        personId,
        ...window,
      ),
    ),
    around.size === 0
      ? Promise.resolve([])
      : storage.query(
          stmt(
            `SELECT ${columns} FROM followed_event e
             WHERE e.calendar_id IN (SELECT value FROM json_each(?))
               AND e.status = 'confirmed'
               AND e.start_local < ? AND e.end_local >= ?`,
            JSON.stringify([...around.keys()]),
            ...window,
          ),
        ),
  ]);
  return { followed, listed };
}

/** The listed calendars of their Around here (rc71 D4), when the page shows them. */
async function aroundCalendars(
  storage: StoragePort,
  personId: string,
  wanted: boolean,
): Promise<Map<string, Calendar>> {
  const listed = wanted ? await aroundHere(storage, personId) : [];
  return new Map(listed.map((a) => [a.calendarId, aroundCalendar(a)]));
}

/**
 * What's on from `now`, or `since` when that is later (rc76: a month ahead), to `until` — home's
 * days by default (rc62) — from what `personId` follows and saved (rc61), by start; each event
 * once; cancelled ones left out. With `around` (rc71 D4), the listed calendars of their Around here too, unranked,
 * in the same order of time. Reads only.
 */
export async function whatsOn(
  storage: StoragePort,
  personId: string,
  now: string,
  options: { readonly around?: boolean; readonly since?: string; readonly until?: string } = {},
): Promise<OnEvent[]> {
  const starts = [now, options.since ?? now].map((i) => Temporal.Instant.from(i));
  const from = starts.reduce((a, b) => (Temporal.Instant.compare(a, b) < 0 ? b : a));
  const until = Temporal.Instant.from(options.until ?? listUntil(now));
  // Wall clocks differ by at most a day across zones, so a day's margin each way finds every
  // candidate by its stored text; each is then checked by its own instants.
  const utc = (i: Temporal.Instant) => i.toZonedDateTimeISO("UTC").toPlainDate();
  const window = [
    utc(until).add({ days: 2 }).toString(),
    utc(from).subtract({ days: 1 }).toString(),
  ] as const;
  const around = await aroundCalendars(storage, personId, options.around === true);
  const [calendars, busy, going, told, toldOpen, saved, rowsOf] = await Promise.all([
    calendarsOf(storage, personId),
    ownBusy(storage, personId, busyRange(from.toString(), until.toString()), now),
    goingAll(storage, personId),
    toldNames(storage, personId),
    toldOpenEvents(storage, personId),
    savedRows(storage, personId, window),
    calendarRows(storage, personId, EVENT_COLUMNS, window, around),
  ]);
  // rc70 T3b: what you were told about from calendars you don't follow, as the teller's copy has it.
  // One from a calendar in your Around here is shown from it, not again as told (each event once).
  const toldOnly = toldOpen.filter(
    (t) => !calendars.has(t.calendarId) && !around.has(t.calendarId),
  );
  const rows = [
    ...rowsOf.followed.map((row) => ({ row, from: "followed" as const })),
    ...toldOnly.map((t) => ({ row: toldRow(t), from: "told" as const })),
    ...rowsOf.listed.map((row) => ({ row, from: "around" as const })),
    ...saved.map((row) => ({ row, from: "saved" as const })),
  ];
  const toldCalendars = new Map(toldOnly.map((t) => [t.calendarId, toldCalendar(t)]));
  const today = from.toZonedDateTimeISO("UTC").toPlainDate();
  const events: OnEvent[] = [];
  for (const { row, from: source } of rows) {
    const r = rowSchema.parse(row);
    if (!readable({ startLocal: r.start_local, endLocal: r.end_local })) continue;
    const calendar =
      source === "saved"
        ? savedCalendar(r.url)
        : (source === "told" ? toldCalendars : source === "around" ? around : calendars).get(
            r.calendar_id,
          );
    if (calendar === undefined) continue;
    const key = followedKey({ calendarId: r.calendar_id, uid: r.uid });
    const e = {
      ...onEvent(r, calendar, busy, going.get(key) ?? null),
      toldGoing: told.get(key) ?? [],
      toldOnly: source === "told",
      aroundHere: source === "around",
    };
    if (startsAfter(e, until)) continue;
    if (e.startUtc !== null && e.endUtc !== null) {
      const s = Temporal.Instant.from(e.startUtc);
      const end = Temporal.Instant.from(e.endUtc);
      // Over already; one with no length is on until the moment it starts.
      if (Temporal.Instant.compare(end, from) <= 0 && Temporal.Instant.compare(s, from) < 0)
        continue;
    } else {
      // Days: over once its last day is past.
      if (Temporal.PlainDate.compare(Temporal.PlainDate.from(e.endLocal), today) <= 0) continue;
    }
    events.push(e);
  }
  return events.sort((a, b) => order(a).localeCompare(order(b)));
}

/** Not yet on by `until`: a timed one by its instant, whole days by the last day before it. */
function startsAfter(e: OnEvent, until: Temporal.Instant): boolean {
  return e.startUtc === null
    ? Temporal.PlainDate.compare(Temporal.PlainDate.from(e.startLocal), lastDayBefore(until)) > 0
    : Temporal.Instant.compare(Temporal.Instant.from(e.startUtc), until) >= 0;
}

/**
 * What `personId` saved from pages that whatsOn leaves out as past `until` (rc61), soonest
 * first: often months ahead, and nothing else would lead to it. Your events aren't looked at
 * here, so none is said to clash; home looks (rc76). Reads only.
 */
export async function savedAhead(
  storage: StoragePort,
  personId: string,
  until: string,
): Promise<OnEvent[]> {
  const end = Temporal.Instant.from(until);
  const from = end.toZonedDateTimeISO("UTC").toPlainDate().subtract({ days: 2 }).toString();
  return (await savedFrom(storage, personId, from))
    .map((row) => rowSchema.parse(row))
    .filter((r) => readable({ startLocal: r.start_local, endLocal: r.end_local }))
    .map((r) => onEvent(r, savedCalendar(r.url), [], null))
    .filter((e) => startsAfter(e, end))
    .sort((a, b) => order(a).localeCompare(order(b)));
}

/** Something on in a month of the year, as the month's line counts it (rc76). */
export interface LaterOn {
  /** The month it starts in, by its own wall clock: "2027-03". */
  readonly month: string;
  /** As OnEvent's: it overlaps something of yours, and you aren't going to it. */
  readonly clashes: boolean;
  /** You saved it from a page. */
  readonly saved: boolean;
  /** Someone whose answer you may read is going to it (rc70). */
  readonly told: boolean;
}

/**
 * What's on past the days (rc76), only to be counted: what whatsOn would give that starts on the
 * day `first` or after, and before the day `before`. Reads only.
 */
export async function whatsOnLater(
  storage: StoragePort,
  personId: string,
  now: string,
  options: { readonly around: boolean; readonly first: string; readonly before: string },
): Promise<LaterOn[]> {
  const { first, before } = options;
  const window = [before, first] as const;
  const around = await aroundCalendars(storage, personId, options.around);
  const [follows, going, told, toldOpen, saved, rowsOf, yours] = await Promise.all([
    followsFor(storage, personId),
    goingAll(storage, personId),
    toldGoingTo(storage, personId),
    toldOpenEvents(storage, personId),
    savedRows(storage, personId, window),
    calendarRows(storage, personId, WHEN_COLUMNS, window, around),
    // A day either side, as yours may be in another zone.
    ownTimes(storage, personId, { from: dayFrom(first, -1), to: before }, now),
  ]);
  const followed = new Set(follows.map((f) => f.calendarId));
  const rows = [
    ...rowsOf.followed,
    ...rowsOf.listed,
    ...toldOpen
      .filter((t) => !followed.has(t.calendarId) && !around.has(t.calendarId))
      .map(toldRow),
  ];
  const meets = meetsAny(yours);
  const later = (row: unknown, isSaved: boolean): LaterOn[] => {
    const r = whenSchema.parse(row);
    const e = {
      allDay: r.all_day === 1,
      startLocal: r.start_local,
      endLocal: r.end_local,
      tzid: r.tzid,
    };
    const day = e.startLocal.slice(0, 10);
    if (!readable(e) || day < first || day >= before) return [];
    const key = followedKey({ calendarId: r.calendar_id, uid: r.uid });
    const mine = going.get(key);
    return [
      {
        month: day.slice(0, 7),
        clashes: !(mine !== undefined && !mine.cancelled) && meets(e),
        saved: isSaved,
        told: (told.get(key) ?? []).length > 0,
      },
    ];
  };
  return [...rows.flatMap((r) => later(r, false)), ...saved.flatMap((r) => later(r, true))];
}

const dayFrom = (day: string, days: number) =>
  Temporal.PlainDate.from(day).add({ days }).toString();

const DAY_MS = 24 * 60 * 60 * 1000;

/** A wall clock, or a date's midnight, as a number, as if it were UTC's. */
const wallMs = (local: string) => Date.parse(`${local.length === 10 ? `${local}T00:00` : local}Z`);

/**
 * `instant` as milliseconds, for many times: a zone's offset costs the polyfill most of a
 * millisecond, so it is asked for once for each day of a zone, and used for the times of that day
 * when the next begins with the same one. A day its clocks change is worked out time by time.
 */
function instants(): (local: string, zone: string | null) => number {
  const offsets = new Map<string, number>();
  const exact = (local: string, zone: string) => instant(local, zone).epochMilliseconds;
  const offsetAt = (day: string, zone: string) => {
    const key = `${zone} ${day}`;
    const known = offsets.get(key);
    if (known !== undefined) return known;
    const offset = wallMs(day) - exact(day, zone);
    offsets.set(key, offset);
    return offset;
  };
  return (local, zone) => {
    const wall = wallMs(local);
    if (zone === null || zone === "UTC") return wall;
    const day = local.slice(0, 10);
    const next = new Date(wallMs(day) + DAY_MS).toISOString().slice(0, 10);
    const offset = offsetAt(day, zone);
    return offset === offsetAt(next, zone) ? wall - offset : exact(local, zone);
  };
}

/** Whether a time overlaps any of yours, by the rules of `clashes`: a year of each is many pairs. */
function meetsAny(yours: readonly OwnTime[]): (e: OwnTime) => boolean {
  const at = instants();
  // Whole days are the same days wherever you are; one with no length is still its day.
  const days = (t: OwnTime) => {
    const from = wallMs(t.startLocal.slice(0, 10));
    return { from, to: Math.max(from + DAY_MS, wallMs(t.endLocal.slice(0, 10))) };
  };
  const whole = yours.filter((t) => t.allDay).map(days);
  const timed = yours
    .filter((t) => !t.allDay)
    .map((t) => ({ from: at(t.startLocal, t.tzid), to: at(t.endLocal, t.tzid) }));
  return (e) => {
    if (e.allDay) {
      const { from, to } = days(e);
      return whole.some((b) => b.from < to && from < b.to);
    }
    const date = wallMs(e.startLocal.slice(0, 10));
    if (whole.some((b) => b.from <= date && date < b.to)) return true;
    if (timed.length === 0) return false;
    const from = at(e.startLocal, e.tzid);
    const to = at(e.endLocal, e.tzid);
    return timed.some((b) =>
      from === to ? b.from <= from && from < b.to : b.from < to && from < b.to,
    );
  };
}

/** A told event (rc70 T3b) as a followed event's row: the teller's copy, under its key. */
function toldRow(t: ToldOpenEvent): z.input<typeof rowSchema> {
  return {
    calendar_id: t.calendarId,
    uid: t.key.slice(t.calendarId.length + 1),
    title: t.title,
    location: t.location,
    description: t.description,
    url: null,
    start_local: t.startLocal,
    end_local: t.endLocal,
    tzid: t.tzid,
    all_day: t.allDay ? 1 : 0,
  };
}

/** The calendar a told event came from, as someone who doesn't follow it sees it. */
function toldCalendar(t: ToldOpenEvent): Calendar {
  // rc61: one they saved from a page; its link, if it had one, is in their copy's description.
  if (t.calendarUrl === null) return { name: "From a page", url: null, colour: SAVED };
  return {
    name: t.calendarName ?? new URL(t.calendarUrl).hostname,
    url: t.calendarUrl,
    colour: "f6",
  };
}

/** rc70: who told this person they're going, by followed key, as the names they know them by. */
async function toldNames(
  storage: StoragePort,
  personId: string,
): Promise<ReadonlyMap<string, readonly string[]>> {
  const told = await toldGoingTo(storage, personId);
  if (told.size === 0) return told;
  const known = new Map(
    (await listKnownPeople(storage, personId)).map((k) => [k.personId, k.shown.name]),
  );
  return new Map([...told].map(([key, ids]) => [key, ids.map((id) => known.get(id) ?? "Someone")]));
}

/** By its own day; within a day, all-day first, then by the moment it starts. */
const order = (e: OnEvent) =>
  `${e.startLocal.slice(0, 10)}${e.allDay ? "0" : `1${e.startUtc ?? ""}`}${e.calendarId}${e.uid}`;

/**
 * One followed event, for its sheet: only to someone who follows its calendar, themselves or
 * through a group; otherwise null. A cancelled one is still found, and says so on its sheet.
 * One saved from a page (rc61) only to who saved it, and to whom they told they're going (rc70).
 */
export async function followedEvent(
  storage: StoragePort,
  personId: string,
  calendarId: string,
  uid: string,
  now: string,
): Promise<(OnEvent & { readonly cancelled: boolean }) | null> {
  if (calendarId === SAVED) {
    const saved = await savedRow(storage, personId, uid);
    if (saved !== null) {
      const r = rowSchema.parse(saved);
      const busy = await busyNear(storage, personId, r, now);
      return { ...onEvent(r, savedCalendar(r.url), busy, null), cancelled: false };
    }
  }
  const calendars = await calendarsOf(storage, personId);
  // rc71 D4: a listed calendar in your Around here, which you don't follow, is read from as one.
  const listed = calendars.has(calendarId)
    ? null
    : await aroundHereCalendar(storage, personId, calendarId);
  const calendar =
    calendars.get(calendarId) ?? (listed === null ? undefined : aroundCalendar(listed));
  if (calendar === undefined) {
    // rc70 T3b: a calendar you don't follow, when someone told you they're going to this one.
    const key = followedKey({ calendarId, uid });
    const t = (await toldOpenEvents(storage, personId)).find((x) => x.key === key);
    if (t === undefined) return null;
    const r = rowSchema.parse(toldRow(t));
    const [busy, going, told] = await Promise.all([
      busyNear(storage, personId, r, now),
      goingTo(storage, personId, { calendarId, uid }),
      toldNames(storage, personId),
    ]);
    return {
      ...onEvent(r, toldCalendar(t), busy, going),
      toldGoing: told.get(key) ?? [],
      toldOnly: true,
      aroundHere: false,
      cancelled: false,
    };
  }
  const [row] = await storage.query(
    stmt(
      `SELECT ${EVENT_COLUMNS}, e.status FROM followed_event e
       WHERE e.calendar_id = ? AND e.uid = ?`,
      calendarId,
      uid,
    ),
  );
  if (row === undefined) return null;
  const r = rowSchema.extend({ status: z.enum(["confirmed", "cancelled"]) }).parse(row);
  const [busy, going, told] = await Promise.all([
    busyNear(storage, personId, r, now),
    goingTo(storage, personId, { calendarId, uid }),
    toldNames(storage, personId),
  ]);
  return {
    ...onEvent(r, calendar, busy, going),
    toldGoing: told.get(followedKey({ calendarId, uid })) ?? [],
    aroundHere: listed !== null,
    cancelled: r.status === "cancelled",
  };
}
