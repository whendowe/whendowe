// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  AlarmMethod,
  CalendarAccessLevel,
  createCalendar,
  EntityTypes,
  ExpoCalendar,
  ExpoCalendarEvent,
  getCalendarPermissions,
  requestCalendarPermissions,
} from "expo-calendar";
import type { Details, PhoneEntry } from "../sync/convert";
import type { Remind } from "../sync/remind";
import { entriesOf, entryOf } from "./entries";

// The WhenDoWe calendar on the phone (DESIGN §10 rc74), and the only file that touches the
// phone's calendars. Android's permission covers every calendar there; the rule is that the app
// reads and writes only the one it made, found by the id it kept, and an event only when it is in it. So expo-calendar's functions
// that take in more than one calendar (`listEvents`, which with no ids lists them all, and
// `getCalendars`) are never imported: tests/unit/phone.test.ts holds this file to that.

export const CALENDAR_TITLE = "WhenDoWe";
/** The colour of an action on the website (layout.ts --accent), as its light pages have it. */
const COLOR = "#c23a1f";

/** The app making the calendar: a test build beside the real one has a calendar of its own. */
export interface Maker {
  readonly id: string;
  readonly name: string;
}

export type Permission = "granted" | "can-ask" | "refused";

export async function permission(): Promise<Permission> {
  const now = await getCalendarPermissions();
  return now.granted ? "granted" : now.canAskAgain ? "can-ask" : "refused";
}

export async function askPermission(): Promise<Permission> {
  const now = await requestCalendarPermissions();
  return now.granted ? "granted" : now.canAskAgain ? "can-ask" : "refused";
}

/**
 * Make it, under Android's local account: it stays on this phone and is copied nowhere. OWNER is
 * the access that lets other apps offer it when they add an event.
 */
export async function makeCalendar(maker: Maker): Promise<string> {
  const made = await createCalendar({
    title: CALENDAR_TITLE,
    name: maker.id,
    color: COLOR,
    entityType: EntityTypes.EVENT,
    source: { name: maker.name, isLocalAccount: true, type: "LOCAL" },
    ownerAccount: maker.name,
    accessLevel: CalendarAccessLevel.OWNER,
    isVisible: true,
    isSynced: true,
  });
  return made.id;
}

/**
 * What is there under an id, or null. expo-calendar 58 answers null for one that isn't there, and
 * trips over it with a TypeError. Anything else is something that can't be read now, which is not
 * something that is gone.
 */
async function found<T>(get: () => Promise<T>): Promise<T | null> {
  try {
    return await get();
  } catch (error) {
    if (error instanceof TypeError) return null;
    throw error;
  }
}

/** The calendar of that id, if it is there and is the one this app made: Android reuses ids. */
async function own(id: string, maker: Maker): Promise<ExpoCalendar | null> {
  const calendar = await found(() => ExpoCalendar.get(id));
  if (calendar === null) return null;
  const { name, source } = calendar;
  const ours = name === maker.id && source.isLocalAccount === true && source.name === maker.name;
  return ours ? calendar : null;
}

/** An event of that calendar, by its id; null for one that isn't there, or is in another. */
async function eventIn(calendar: string, id: string): Promise<ExpoCalendarEvent | null> {
  const event = await found(() => ExpoCalendarEvent.get(id));
  return event === null || event.calendarId !== calendar ? null : event;
}

/** Its properties are Android's to give one by one: read into a plain object. */
const plain = (e: ExpoCalendarEvent) => ({
  id: e.id,
  title: e.title,
  location: e.location,
  notes: e.notes,
  startDate: e.startDate,
  endDate: e.endDate,
  allDay: e.allDay,
  timeZone: e.timeZone,
  recurrenceRule: e.recurrenceRule,
});

const YEAR_MS = 365 * 86_400_000;

export type Look =
  | { readonly kind: "gone" }
  /** Unticked in a calendar app. Android then lists nothing in it, which doesn't mean it's empty. */
  | { readonly kind: "hidden" }
  | { readonly kind: "there"; readonly entries: readonly PhoneEntry[] };

/**
 * What is in it: from a year back to five years ahead, and those of `remembered` that are there
 * outside of that.
 */
export async function look(
  id: string,
  maker: Maker,
  now: Date,
  remembered: readonly string[] = [],
): Promise<Look> {
  const calendar = await own(id, maker);
  if (calendar === null) return { kind: "gone" };
  if (calendar.isVisible === false) return { kind: "hidden" };
  const listed = await calendar.listEvents(
    new Date(now.getTime() - YEAR_MS),
    new Date(now.getTime() + 5 * YEAR_MS),
  );
  const entries: PhoneEntry[] = [];
  for (const entry of entriesOf(listed.map(plain))) {
    // Of one that repeats, the list has the dates in those years: its own start is its first.
    const first = entry.repeats ? await eventIn(id, entry.id) : null;
    if (first === null) entries.push(entry);
    else {
      const { start } = entryOf(plain(first));
      entries.push({ ...entry, start, end: start + entry.end - entry.start });
    }
  }
  const seen = new Set(entries.map((e) => e.id));
  for (const one of remembered) {
    if (seen.has(one)) continue;
    const event = await eventIn(id, one);
    if (event !== null) entries.push(entryOf(plain(event)));
  }
  // Hidden while it was being read: the list may be short, and must not be taken for whole.
  if ((await own(id, maker))?.isVisible !== true) return { kind: "hidden" };
  return { kind: "there", entries };
}

const fields = (d: Details) => ({
  title: d.title,
  location: d.place,
  notes: d.notes,
  startDate: new Date(d.start),
  endDate: new Date(d.end),
  allDay: d.allDay,
  // Android wants UTC for all day; without a zone it would take the phone's.
  timeZone: d.allDay ? "UTC" : (d.zone ?? "UTC"),
});

/** The reminder as Android keeps it, which its calendar app rings by; empty for none. */
const alarms = (minutes: number | null) =>
  minutes === null ? [] : [{ relativeOffset: -minutes, method: AlarmMethod.ALERT }];

/** The reminders of an entry, as somebody set them. */
async function alarmsOf(id: string, entry: string | null) {
  const event = entry === null ? null : await eventIn(id, entry);
  return (event?.alarms ?? []).flatMap((a) =>
    a.relativeOffset === undefined ? [] : alarms(-a.relativeOffset),
  );
}

/** Android's id for the entry made. With no reminder to write, it keeps those `like` has. */
export async function makeEntry(
  id: string,
  maker: Maker,
  details: Details,
  remind: Remind,
  like: string | null,
): Promise<string> {
  const calendar = await own(id, maker);
  if (calendar === null) throw new Error("the calendar is gone");
  const made = fields(details);
  const rings = typeof remind === "number" ? alarms(remind) : await alarmsOf(id, like);
  const event = await calendar.createEvent({ ...made, endTimeZone: made.timeZone, alarms: rings });
  return event.id;
}

/** Its reminders are only touched when there is something to write: undefined leaves them be. */
export async function changeEntry(
  id: string,
  entry: string,
  details: Details,
  remind: Remind,
): Promise<void> {
  const event = await eventIn(id, entry);
  if (event === null) throw new Error("the entry is gone");
  await event.update({
    ...fields(details),
    ...(remind === "leave" ? {} : { alarms: alarms(remind) }),
  });
}

export async function removeEntry(id: string, entry: string): Promise<void> {
  await (await eventIn(id, entry))?.delete();
}

/** Remove it with everything in it. Nothing to do when it is gone already. */
export async function removeCalendar(id: string, maker: Maker): Promise<void> {
  await (await own(id, maker))?.delete();
}
