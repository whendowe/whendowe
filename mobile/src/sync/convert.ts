// SPDX-License-Identifier: AGPL-3.0-or-later
import { type AddedEvent, type AppEvent, LIMITS } from "./instance";

// Between the instance's way of saying an event and the phone calendar's. Pure.

/** What a calendar entry says. Times are instants; all day, midnights in UTC, the end exclusive. */
export interface Details {
  readonly title: string;
  readonly place: string;
  readonly notes: string;
  readonly allDay: boolean;
  readonly start: number;
  readonly end: number;
  /** The zone a repeating one repeats in; null for all day. */
  readonly zone: string | null;
  readonly rrule: string | null;
  readonly removed: readonly string[];
  readonly cancelled: boolean;
}

export interface PhoneEntry extends Details {
  /** Android's id for it. */
  readonly id: string;
  /**
   * The event's id, on an entry the app wrote; null on one that another app or a person added.
   * It is written with the entry in one step, so an entry of ours is never taken for another's,
   * wherever a sync was cut off.
   */
  readonly mark: string | null;
}

/** An event of the instance's, as its entry should be. Its page's link has no field, so it ends the notes. */
export function detailsOf(e: AppEvent): Details {
  const at = (utc: string | null, local: string) =>
    Date.parse(e.allDay || utc === null ? `${local.slice(0, 10)}T00:00:00Z` : utc);
  return {
    title: e.title,
    place: e.location ?? "",
    notes: [e.description ?? "", e.url ?? ""].filter((s) => s !== "").join("\n\n"),
    allDay: e.allDay,
    start: at(e.startUtc, e.startLocal),
    end: at(e.endUtc, e.endLocal),
    zone: e.allDay ? null : e.tzid,
    rrule: e.rrule,
    removed: e.removed,
    cancelled: e.status === "cancelled",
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
    a.zone === b.zone &&
    a.rrule === b.rrule &&
    a.cancelled === b.cancelled &&
    a.removed.join() === b.removed.join()
  );
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** The wall clock in a zone at an instant, "2026-12-24T19:30:00"; null for a zone nobody knows. */
export function wallClock(at: number, zone: string): string | null {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).formatToParts(new Date(at));
    const of = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    const text = `${of("year")}-${of("month")}-${of("day")}T${of("hour")}:${of("minute")}:${of("second")}`;
    return /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(text) ? text : null;
  } catch {
    return null;
  }
}

/** Cut to a length without leaving half of a character that takes two. */
function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const last = text.charCodeAt(max - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
}

/**
 * An entry someone added, as the instance takes it: of a repeating one, its first date. A field
 * too long is cut. One that ends as it starts, which a calendar allows and the instance doesn't,
 * is given an hour, or its day. The link is the first in the notes, where apps put theirs. Null
 * when there is nothing to save it by: no title, or no time that can be told.
 */
export function addedOf(e: PhoneEntry, phoneZone: string): AddedEvent | null {
  const title = cut(e.title.trim(), LIMITS.title).trim();
  if (title === "" || !Number.isFinite(e.start) || !Number.isFinite(e.end)) return null;
  const end = e.end > e.start ? e.end : e.start + (e.allDay ? DAY_MS : HOUR_MS);
  const text = (s: string, max: number) => (s.trim() === "" ? null : cut(s.trim(), max));
  const link = /https?:\/\/[^\s<>"]+/i.exec(e.notes)?.[0].replace(/[).,;:!?\]]+$/, "") ?? null;
  const rest = {
    title,
    location: text(e.place, LIMITS.location),
    description: text(e.notes, LIMITS.description),
    url: link !== null && link.length <= LIMITS.url ? link : null,
    allDay: e.allDay,
  };
  if (e.allDay) {
    const from = wallClock(e.start, "UTC");
    const to = wallClock(end, "UTC");
    if (from === null || to === null) return null;
    return { ...rest, startLocal: from.slice(0, 10), endLocal: to.slice(0, 10), tzid: null };
  }
  for (const tzid of [e.zone, phoneZone]) {
    if (tzid === null) continue;
    const startLocal = wallClock(e.start, tzid);
    const endLocal = wallClock(end, tzid);
    if (startLocal !== null && endLocal !== null) return { ...rest, startLocal, endLocal, tzid };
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
