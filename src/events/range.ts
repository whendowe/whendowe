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
