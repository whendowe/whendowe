// SPDX-License-Identifier: AGPL-3.0-or-later

// The dates and time zones an event may have (DESIGN §10). Temporal and Intl take far more than a
// calendar can be written with: years of six digits, and offsets in place of a zone's name.

/** The years a date typed, asked or saved may be in: those the date picker offers (§9 rc17). */
export const FIRST_YEAR = 1900;
export const LAST_YEAR = 2200;

function yearWithin(local: string, last: number): boolean {
  const year = /^(\d{4})-/.exec(local)?.[1];
  return year !== undefined && Number(year) >= FIRST_YEAR && Number(year) <= last;
}

/** Whether a date or wall clock, as Temporal writes it, is in those years. */
export function inRange(local: string): boolean {
  return yearWithin(local, LAST_YEAR);
}

/** The same for an end, which may run into the next year: a whole day ends as the next begins. */
export function endInRange(local: string): boolean {
  return yearWithin(local, LAST_YEAR + 1);
}

/**
 * Whether one option's events, from the first start to the last end, take at most a year (§10): a
 * question draws every week an option covers. Whole days end as the next begins, so a year from
 * 1 March ends on 1 March.
 */
export function withinYear(
  events: readonly { readonly startLocal: string; readonly endLocal: string }[],
): boolean {
  // As wall clocks to the minute, which order as text; a whole day begins and ends at midnight.
  const minute = (local: string) => (local.length === 10 ? `${local}T00:00` : local.slice(0, 16));
  const first = events.map((e) => minute(e.startLocal)).sort()[0];
  if (first === undefined) return true;
  const latest = `${String(Number(first.slice(0, 4)) + 1).padStart(4, "0")}${first.slice(4)}`;
  return events.every((e) => minute(e.endLocal) <= latest);
}

/**
 * Whether what is stored or read elsewhere has times a list can hold: years of four digits, with
 * room to count a day either way. Wider than inRange, as a followed birthday may repeat from 1604.
 * A list leaves out what isn't readable, so that one event never costs the rest.
 */
export function readable(e: { readonly startLocal: string; readonly endLocal: string }): boolean {
  const year = /^(?!0|9999)\d{4}-/;
  return year.test(e.startLocal) && year.test(e.endLocal);
}

/** A time zone by its IANA name; never a bare offset ("+05:00"), which Intl takes too. */
export function isTimeZone(tzid: string): boolean {
  if (!/^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/.test(tzid)) return false;
  try {
    // Throws RangeError for an unknown zone, identically on Node and workerd.
    new Intl.DateTimeFormat("en", { timeZone: tzid });
    return true;
  } catch {
    return false;
  }
}
