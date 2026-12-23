// SPDX-License-Identifier: AGPL-3.0-or-later
import { Temporal } from "temporal-polyfill";
import { z } from "zod";
import { type SqlRow, type StoragePort, stmt } from "../db/port.js";
import { type EventFields, eventFieldsSchema } from "../events/event.js";
import { uuidv7 } from "../ids.js";

// Events saved from a page (DESIGN §10 *Saving an event from a page*, rc61): yours alone, a
// maybe in What's on beside what you follow. Like a followed event it isn't in your calendar or
// feeds, isn't busy, and asks nobody anything. Nothing here fetches the page. Every read and
// write names whose it is: someone else's saved event is not found, as one that never was.

/**
 * Where a saved event stands in What's on in place of a calendar's id: those are UUIDs, so
 * this is never one of them. Its own id is its `uid`.
 */
export const SAVED = "saved";

/** Its link, as long as a page's address gets, and its description. */
export const MAX_URL = 2000;
export const MAX_DESCRIPTION = 2000;

/** The page's address, if it is one to keep: https: or http: only; anything else is no link. */
export function pageUrl(text: string): string | null {
  try {
    const url = new URL(text.trim());
    const kept = url.protocol === "https:" || url.protocol === "http:";
    return kept && url.href.length <= MAX_URL ? url.href : null;
  } catch {
    return null;
  }
}

/** "facebook.com": the site a link is on, as people say it. */
export const siteOf = (url: string) => new URL(url).hostname.replace(/^www\./, "");

/** What a saved event is: an ordinary event's fields (events/event.ts), and the page's link. */
const savedSchema = z.object({
  fields: eventFieldsSchema,
  description: z
    .string()
    .max(MAX_DESCRIPTION, `The description can be at most ${MAX_DESCRIPTION} characters.`)
    .nullable(),
  url: z
    .string()
    .nullable()
    .transform((u) => (u === null ? null : pageUrl(u))),
});

export type SavedInput = Omit<z.input<typeof eventFieldsSchema>, "rrule"> & {
  readonly url: string | null;
};

/** Whether an event is over already, so that saving it would show nothing. */
function isOver(e: Pick<EventFields, "allDay" | "endLocal" | "tzid">, now: string): boolean {
  const end = e.allDay
    ? Temporal.PlainDate.from(e.endLocal).toZonedDateTime("UTC")
    : Temporal.PlainDateTime.from(e.endLocal).toZonedDateTime(e.tzid ?? "UTC");
  return Temporal.Instant.compare(end.toInstant(), Temporal.Instant.from(now)) <= 0;
}

/**
 * Save an event from a page, for `personId`: the same page at the same start again updates the
 * one saved before (a unique index holds it), and one without a link is always a new one. Its
 * id either way; null, and nothing saved, for one that is over. Throws ZodError for what can't
 * be an event.
 */
export async function saveEvent(
  storage: StoragePort,
  input: { readonly personId: string; readonly event: SavedInput; readonly now: string },
): Promise<string | null> {
  const { url, ...given } = input.event;
  const { fields, url: page } = savedSchema.parse({
    fields: given,
    description: given.description,
    url,
  });
  if (isOver(fields, input.now)) return null;
  const [row] = await storage.query(
    stmt(
      `INSERT INTO saved_event
         (id, person_id, title, location, description, url, start_local, end_local, tzid, all_day,
          created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (person_id, url, start_local) WHERE url IS NOT NULL DO UPDATE SET
         title = excluded.title, location = excluded.location, description = excluded.description,
         end_local = excluded.end_local, tzid = excluded.tzid, all_day = excluded.all_day
       RETURNING id`,
      uuidv7(),
      input.personId,
      fields.title,
      fields.location,
      fields.description,
      page,
      fields.startLocal,
      fields.endLocal,
      fields.tzid,
      fields.allDay ? 1 : 0,
      input.now,
    ),
  );
  return z.object({ id: z.string() }).parse(row).id;
}

/**
 * What `personId` saved that touches the days `window` bounds — a day before which it starts,
 * and one it ends on or after — as a followed event's row (whats-on.ts), under SAVED.
 */
export function savedRows(
  storage: StoragePort,
  personId: string,
  window: readonly [string, string],
): Promise<SqlRow[]> {
  return storage.query(
    stmt(
      `SELECT ? AS calendar_id, id AS uid, title, location, description, url,
              start_local, end_local, tzid, all_day
       FROM saved_event
       WHERE person_id = ? AND start_local < ? AND end_local >= ?`,
      SAVED,
      personId,
      ...window,
    ),
  );
}

/** What they saved that starts on or after a day, however far ahead, as savedRows gives them. */
export function savedFrom(storage: StoragePort, personId: string, day: string): Promise<SqlRow[]> {
  return storage.query(
    stmt(
      `SELECT ? AS calendar_id, id AS uid, title, location, description, url,
              start_local, end_local, tzid, all_day
       FROM saved_event WHERE person_id = ? AND start_local >= ?`,
      SAVED,
      personId,
      day,
    ),
  );
}

/** One of them, whenever it is; null when there's none, or it isn't theirs. */
export async function savedRow(
  storage: StoragePort,
  personId: string,
  id: string,
): Promise<SqlRow | null> {
  const [row] = await storage.query(
    stmt(
      `SELECT ? AS calendar_id, id AS uid, title, location, description, url,
              start_local, end_local, tzid, all_day
       FROM saved_event WHERE id = ? AND person_id = ?`,
      SAVED,
      id,
      personId,
    ),
  );
  return row ?? null;
}

/** Remove a saved event; nothing happens when it isn't there, or isn't theirs. */
export async function removeSaved(
  storage: StoragePort,
  personId: string,
  id: string,
): Promise<void> {
  await storage.batch([
    stmt("DELETE FROM saved_event WHERE id = ? AND person_id = ?", id, personId),
  ]);
}
