// SPDX-License-Identifier: AGPL-3.0-or-later
import { type AddedEvent, type AppEvent, addedEventSchema, LIMITS } from "../contract";
import { DAY_MS, type Occurrence, wallClock } from "./dates";

// Between the instance's way of saying an event and the phone calendar's. Pure.

/** What a calendar entry says. Times are instants; all day, midnights in UTC, the end exclusive. */
export interface Details {
  readonly title: string;
  readonly place: string;
  readonly notes: string;
  readonly allDay: boolean;
  readonly start: number;
  readonly end: number;
  /** An IANA zone; null for all day, and where the calendar has none. */
  readonly zone: string | null;
}

export interface PhoneEntry extends Details {
  /** Android's id for it, never used again for another. */
  readonly id: string;
  /** Whether it repeats. What the app writes never does: each date is an entry of its own. */
  readonly repeats: boolean;
}

/** An event's date, as the app knows it: the event's id, and the day where it repeats. */
export function keyOf(event: string, date: string | null): string {
  return date === null ? event : `${event}@${date}`;
}
/** The event and the day a key is for. */
export function keyParts(key: string): { readonly event: string; readonly date: string | null } {
  const at = key.lastIndexOf("@");
  return at === -1
    ? { event: key, date: null }
    : { event: key.slice(0, at), date: key.slice(at + 1) };
}

/**
 * The link that ends the notes of an entry the app writes. By it an entry made just before the
 * app was stopped is known again. It is the event's own page, with the day after a # where there
 * are more; for one that only says Busy, which has no page to give, it is the instance's front
 * page, and after the # what tells the app which it is and nobody else anything.
 */
export function linkOf(home: string, e: AppEvent, date: string | null): string {
  if (e.url === null) return `${home}/#busy-${keyOf(e.id, date)}`;
  return date === null ? e.url : `${e.url}#${date}`;
}
export function lastLine(notes: string): string {
  return notes.trimEnd().split("\n").at(-1)?.trim() ?? "";
}
/** Whether a link is one linkOf makes, for any event: a copy of our entry, not somebody's own. */
export function isOurLink(home: string, link: string): boolean {
  return link.startsWith(`${home}/events/`) || link.startsWith(`${home}/#busy-`);
}

/** An event of the instance's on one of its dates, as its entry should be. */
export function detailsOf(home: string, e: AppEvent, on: Occurrence): Details {
  return {
    // Said in the title: Expo's calendar has no way to write Android's own mark for it.
    title: e.status === "cancelled" ? `Cancelled: ${e.title}` : e.title,
    place: e.location ?? "",
    notes: [e.description ?? "", linkOf(home, e, on.date)].filter((s) => s !== "").join("\n\n"),
    allDay: e.allDay,
    start: on.start,
    end: on.end,
    zone: e.allDay ? null : e.tzid,
  };
}

export function sameDetails(a: Details, b: Details): boolean {
  return (
    a.title === b.title &&
    a.place === b.place &&
    a.notes === b.notes &&
    a.allDay === b.allDay &&
    a.start === b.start &&
    a.end === b.end &&
    a.zone === b.zone
  );
}

const HOUR_MS = 3_600_000;

/** Cut to a length without leaving half of a character that takes two. */
export function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const last = text.charCodeAt(max - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
}

/** When an entry ends. One that ends as it starts is given an hour, or its day. */
export function endOf(e: Details): number {
  return e.end > e.start ? e.end : e.start + (e.allDay ? DAY_MS : HOUR_MS);
}

/**
 * An entry someone added, as the instance takes it: of a repeating one, its first date. A field
 * too long is cut. The link is the first in the notes, where apps put theirs. Null when there is
 * nothing to save it by: no title, or no time that can be told.
 */
export function addedOf(e: PhoneEntry, phoneZone: string): AddedEvent | null {
  const title = cut(e.title.trim(), LIMITS.title).trim();
  const end = endOf(e);
  const text = (s: string, max: number) => (s.trim() === "" ? null : cut(s.trim(), max));
  const link = /https?:\/\/[^\s<>"]+/i.exec(e.notes)?.[0].replace(/[).,;:!?\]]+$/, "") ?? null;
  const rest = {
    title,
    location: text(e.place, LIMITS.location),
    description: text(e.notes, LIMITS.description),
    url: link !== null && link.length <= LIMITS.url ? link : null,
    allDay: e.allDay,
  };
  for (const zone of e.allDay ? ["UTC"] : [e.zone, phoneZone]) {
    const startLocal = zone === null ? null : wallClock(e.start, zone);
    const endLocal = zone === null ? null : wallClock(end, zone);
    if (startLocal === null || endLocal === null) continue;
    const when = e.allDay
      ? { startLocal: startLocal.slice(0, 10), endLocal: endLocal.slice(0, 10), tzid: null }
      : { startLocal, endLocal, tzid: zone };
    const read = addedEventSchema.safeParse({ ...rest, ...when });
    return read.success ? read.data : null;
  }
  return null;
}

export function sameAdded(a: AddedEvent, b: AddedEvent): boolean {
  return (
    a.title === b.title &&
    a.location === b.location &&
    a.description === b.description &&
    a.url === b.url &&
    a.allDay === b.allDay &&
    a.startLocal === b.startLocal &&
    a.endLocal === b.endLocal &&
    a.tzid === b.tzid
  );
}
