// SPDX-License-Identifier: AGPL-3.0-or-later
import { Temporal } from "temporal-polyfill";
import { z } from "zod";
import { type SqlRow, type SqlStatement, type StoragePort, stmt } from "../db/port.js";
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

/** Saves an event, or updates the one from the same page at the same start; gives its id. */
export function saveStatement(
  personId: string,
  fields: EventFields,
  url: string | null,
  now: string,
  id: string = uuidv7(),
): SqlStatement {
  return stmt(
    `INSERT INTO saved_event
       (id, person_id, title, location, description, url, start_local, end_local, tzid, all_day,
        created_at, emoji)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (person_id, url, start_local) WHERE url IS NOT NULL DO UPDATE SET
       title = excluded.title, location = excluded.location, description = excluded.description,
       end_local = excluded.end_local, tzid = excluded.tzid, all_day = excluded.all_day,
       -- rc84: read from the page again, it has no emoji, which isn't taking yours off.
       emoji = coalesce(excluded.emoji, emoji)
     RETURNING id`,
    id,
    personId,
    fields.title,
    fields.location,
    fields.description,
    url,
    fields.startLocal,
    fields.endLocal,
    fields.tzid,
    fields.allDay ? 1 : 0,
    now,
    fields.emoji,
  );
}

/** Whether an event is over already, so that saving it would show nothing. */
function isOver(e: Pick<EventFields, "allDay" | "endLocal" | "tzid">, now: string): boolean {
  const end = e.allDay
    ? Temporal.PlainDate.from(e.endLocal).toZonedDateTime("UTC")
    : Temporal.PlainDateTime.from(e.endLocal).toZonedDateTime(e.tzid ?? "UTC");
  return Temporal.Instant.compare(end.toInstant(), Temporal.Instant.from(now)) <= 0;
}

/** An event that may be saved: its fields checked, and its link if it is one to keep. */
export interface CheckedSaved {
  readonly fields: EventFields;
  readonly url: string | null;
}

/** Null for one that is over. Throws ZodError for what can't be an event. */
export function checkSaved(event: SavedInput, now: string): CheckedSaved | null {
  const { url, ...given } = event;
  const checked = savedSchema.parse({ fields: given, description: given.description, url });
  return isOver(checked.fields, now) ? null : { fields: checked.fields, url: checked.url };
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
  const checked = checkSaved(input.event, input.now);
  if (checked === null) return null;
  const [row] = await storage.query(
    saveStatement(input.personId, checked.fields, checked.url, input.now),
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
              start_local, end_local, tzid, all_day, emoji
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
              start_local, end_local, tzid, all_day, emoji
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
              start_local, end_local, tzid, all_day, emoji
       FROM saved_event WHERE id = ? AND person_id = ?`,
      SAVED,
      id,
      personId,
    ),
  );
  return row ?? null;
}

/** Remove a saved event, as a statement: Going removes it in the batch that makes yours. */
export const removeStatement = (personId: string, id: string): SqlStatement =>
  stmt("DELETE FROM saved_event WHERE id = ? AND person_id = ?", id, personId);

/** Remove a saved event; nothing happens when it isn't there, or isn't theirs. */
export async function removeSaved(
  storage: StoragePort,
  personId: string,
  id: string,
): Promise<void> {
  await storage.batch([removeStatement(personId, id)]);
}

/**
 * The description of the event Going makes (rc61): the saved one's, with the page's link under
 * it, as an event has no link of its own and nothing else would keep it.
 */
export function withLink(description: string | null, url: string | null): string | null {
  if (url === null) return description;
  return description === null ? url : `${description}\n\n${url}`;
}

/** withLink undone: the link on the last line, and what was above it. */
function apart(text: string | null): { description: string | null; url: string | null } {
  const cut = text?.lastIndexOf("\n\n") ?? -1;
  const last = text === null ? "" : cut < 0 ? text : text.slice(cut + 2);
  if (text === null || pageUrl(last) !== last) return { description: text, url: null };
  return { description: cut < 0 ? null : text.slice(0, cut), url: last };
}

/** The page's link in a description `withLink` made, or null when it ends in none. */
export const linkUnder = (text: string | null): string | null => apart(text).url;

/**
 * Save again what Going made an event of, as a statement: Undo (rc62) deletes the event, and
 * the saved one it came from is gone, so without this the person would lose both.
 */
export function restoreStatement(personId: string, made: EventFields, now: string): SqlStatement {
  const { description, url } = apart(made.description);
  return saveStatement(personId, { ...made, description }, url, now);
}
