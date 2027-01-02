// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { bytesToBase64Url } from "../crypto/base64.js";
import type { CanonicalEventRow } from "../db/schema.js";
import { BUSY_SUMMARY, type FeedEntry, ruleOut } from "../feeds/ics.js";
import type { EventFields } from "../providers/base.js";
import { exdatesOf } from "../recurrence.js";
import { assertNever } from "./actions.js";

// project(event, profile) -> fields (DESIGN.md §5 seam). MVP: FULL (identity) only;
// PUBLIC/INVITED/CONFIRMED tiers arrive behind this same signature. The §9
// visibility-integrity property holds trivially for FULL and becomes load-bearing
// the day a second profile appears. The push hash is computed over THIS filtered
// fieldset, never over raw canonical (§16).

export const visibilityProfileSchema = z.enum(["FULL"]);
export type VisibilityProfile = z.infer<typeof visibilityProfileSchema>;

/** Parse the stored text column at the storage boundary (zod at every I/O boundary). */
export function parseVisibilityProfile(value: string): VisibilityProfile {
  return visibilityProfileSchema.parse(value);
}

/** The dates skipped of a series (rc79), written as its start is; no field at all with none. */
function skipped(allDay: boolean, exdates: readonly string[]): Pick<EventFields, "exdates"> {
  if (exdates.length === 0) return {};
  return { exdates: allDay ? exdates.map((d) => d.slice(0, 10)) : exdates };
}

export function project(event: CanonicalEventRow, profile: VisibilityProfile): EventFields {
  switch (profile) {
    case "FULL":
      return {
        title: event.title,
        description: event.description,
        location: event.location,
        startLocal: event.startLocal,
        endLocal: event.endLocal,
        tzid: event.tzid,
        allDay: event.allDay === 1,
        rrule: event.rrule,
        ...skipped(event.allDay === 1, exdatesOf(event.exdates, event)),
        sourceUrl: null,
      };
    default:
      return assertNever(profile);
  }
}

/**
 * The line a copy's description begins with (§10 rc40, rc53): where it came from, and that it
 * can be changed in either place now that changes made in Google come back. A repeating event
 * adds that a change to one date isn't kept (rc55): WhenDoWe edits whole series only (rc13).
 * fromCopy (conflict.ts) takes the line off whatever its wording, so changing it is safe.
 */
export function fromWhenDoWeLine(url: string, repeating = false): string {
  const line = `From WhenDoWe — change it here or there: ${url}.`;
  return repeating ? `${line} Changes to one date aren't kept: change the whole series.` : line;
}

/** The copy's rule, as the feed writes it; one stored that can't be written goes as it is. */
function copyRule(entry: FeedEntry): string | null {
  if (entry.rrule === null) return null;
  try {
    return ruleOut(entry.rrule, entry.allDay ? null : entry.tzid);
  } catch {
    return entry.rrule; // Google refuses that one event, and the rest of the tick goes on.
  }
}

/**
 * A feed entry as its copy in a calendar (§10 rc40): exactly what the feed shows, at the
 * reader's tier. `BUSY` is "Busy" — or the event's line (rc69) — with no place, notes or link,
 * since a link would name the event; any other tier carries the line and the link.
 */
export function projectEntry(entry: FeedEntry): EventFields {
  const times = {
    startLocal: entry.startLocal,
    endLocal: entry.endLocal,
    tzid: entry.tzid,
    allDay: entry.allDay,
    rrule: copyRule(entry),
    ...skipped(entry.allDay, entry.exdates),
  };
  if (entry.visibility === "BUSY" || entry.url === null) {
    // rc69: a BUSY copy is titled with the event's line where its reader is shown one.
    const title = (entry.visibility === "BUSY" ? entry.busyLine : null) ?? BUSY_SUMMARY;
    return { title, description: null, location: null, ...times, sourceUrl: null };
  }
  const line = fromWhenDoWeLine(entry.url, entry.rrule !== null);
  return {
    title: entry.title,
    description: entry.description === null ? line : `${line}\n\n${entry.description}`,
    location: entry.location,
    ...times,
    sourceUrl: entry.url,
  };
}

/**
 * The push hash (§11): over the fields sent, never the raw event, so a change the copy
 * doesn't show (a tier that hides it) pushes nothing. Keys in a fixed order.
 */
export async function fieldsHash(fields: EventFields): Promise<string> {
  const ordered = [
    fields.title,
    fields.description,
    fields.location,
    fields.startLocal,
    fields.endLocal,
    fields.tzid,
    fields.allDay,
    fields.rrule,
    fields.sourceUrl,
    // Only when there are any, so that no copy made before rc79 is written again.
    ...(fields.exdates === undefined ? [] : [fields.exdates]),
  ];
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(ordered)),
  );
  return bytesToBase64Url(new Uint8Array(digest));
}
