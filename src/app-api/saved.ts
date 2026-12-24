// SPDX-License-Identifier: AGPL-3.0-or-later
import { ZodError, z } from "zod";
import { type SqlStatement, type StoragePort, stmt } from "../db/port.js";
import { type CheckedSaved, checkSaved, saveStatement } from "../following/saved.js";
import { uuidv7 } from "../ids.js";
import { addedEventSchema, type SavedResult, type savedRequestSchema } from "./contract.js";
import type { Phone } from "./device.js";

// POST /api/app/saved (DESIGN §10 rc74): what was added to the phone's WhenDoWe calendar, as
// events saved from a page are (rc61, following/saved.ts): the same checks, the same row. What
// is new is app_entry, which says what each of the phone's entries became, so that the same one
// again updates it, and one gone to or removed since is never brought back. That row outlives
// the saved event and holds nothing about it.

/** Entries one phone may add: a bound on what a key can write, far past what a person adds. */
export const MAX_PHONE_ENTRIES = 2000;

type Entry = z.infer<typeof savedRequestSchema>["entries"][number];

/** An entry this phone sent before: its saved event as it stands, or null when that is gone. */
const beforeRow = z.object({
  id: z.string().nullable(),
  title: z.string().nullable(),
  location: z.string().nullable(),
  description: z.string().nullable(),
  url: z.string().nullable(),
  start_local: z.string().nullable(),
  end_local: z.string().nullable(),
  tzid: z.string().nullable(),
  all_day: z.number().nullable(),
});

async function before(storage: StoragePort, phone: Phone, entryId: string) {
  const [row] = await storage.query(
    stmt(
      `SELECT s.id, s.title, s.location, s.description, s.url, s.start_local, s.end_local,
              s.tzid, s.all_day
       FROM app_entry e LEFT JOIN saved_event s ON s.id = e.saved_id AND s.person_id = ?
       WHERE e.device_id = ? AND e.entry_id = ?`,
      phone.personId,
      phone.id,
      entryId,
    ),
  );
  return row === undefined ? null : beforeRow.parse(row);
}

/** Another saved event of theirs from the same page at the same start (rc61's unique index). */
async function samePage(
  storage: StoragePort,
  phone: Phone,
  id: string,
  e: CheckedSaved,
): Promise<string | null> {
  if (e.url === null) return null;
  const [row] = await storage.query(
    stmt(
      "SELECT id FROM saved_event WHERE person_id = ? AND url = ? AND start_local = ? AND id <> ?",
      phone.personId,
      e.url,
      e.fields.startLocal,
      id,
    ),
  );
  return row === undefined ? null : z.string().parse(row.id);
}

/** The event as sent, checked as the save form's is; an empty place or description is none. */
function checkSent(event: unknown, now: string): CheckedSaved | null {
  const { location, description, ...rest } = addedEventSchema.parse(event);
  const text = (s: string | null) => (s === null || s.trim() === "" ? null : s);
  return checkSaved({ ...rest, location: text(location), description: text(description) }, now);
}

/** Only ever an UPDATE: an event gone to or removed a moment ago isn't there to change. */
function updateStatement(phone: Phone, id: string, { fields, url }: CheckedSaved): SqlStatement {
  return stmt(
    `UPDATE saved_event SET title = ?, location = ?, description = ?, url = ?, start_local = ?,
            end_local = ?, tzid = ?, all_day = ?
     WHERE id = ? AND person_id = ?`,
    fields.title,
    fields.location,
    fields.description,
    url,
    fields.startLocal,
    fields.endLocal,
    fields.tzid,
    fields.allDay ? 1 : 0,
    id,
    phone.personId,
  );
}

/** Bring what an entry became up to date; nothing is written when it already is. */
async function update(
  storage: StoragePort,
  phone: Phone,
  entryId: string,
  was: z.infer<typeof beforeRow> & { readonly id: string },
  e: CheckedSaved,
): Promise<void> {
  const { fields, url } = e;
  if (
    was.title === fields.title &&
    was.location === fields.location &&
    was.description === fields.description &&
    was.url === url &&
    was.start_local === fields.startLocal &&
    was.end_local === fields.endLocal &&
    was.tzid === fields.tzid &&
    (was.all_day === 1) === fields.allDay
  )
    return;
  const other = await samePage(storage, phone, was.id, e);
  if (other === null) return storage.batch([updateStatement(phone, was.id, e)]);
  // It moved onto one they have from the same page at the same start: the two become that one,
  // as saving the page twice does. Its old one goes, unless another entry is still that.
  await storage.batch([
    stmt(
      `UPDATE app_entry SET saved_id = (SELECT id FROM saved_event WHERE id = ?)
       WHERE device_id = ? AND entry_id = ?`,
      other,
      phone.id,
      entryId,
    ),
    stmt(
      `DELETE FROM saved_event WHERE id = ? AND person_id = ?
         AND NOT EXISTS (SELECT 1 FROM app_entry WHERE saved_id = ?)`,
      was.id,
      phone.personId,
      was.id,
    ),
    updateStatement(phone, other, e),
  ]);
}

/** A first sending: the saved event, and what the entry became, together or not at all. */
async function add(
  storage: StoragePort,
  phone: Phone,
  entryId: string,
  e: CheckedSaved,
  now: string,
): Promise<void> {
  const id = uuidv7();
  await storage.batch([
    saveStatement(phone.personId, e.fields, e.url, now, id),
    // With a link it may have become one they had (the unique index); without, it is the new one.
    stmt(
      `INSERT INTO app_entry (device_id, entry_id, saved_id)
       SELECT ?, ?, id FROM saved_event
       WHERE person_id = ? AND (id = ? OR (url = ? AND start_local = ?))`,
      phone.id,
      entryId,
      phone.personId,
      id,
      e.url,
      e.fields.startLocal,
    ),
  ]);
}

async function saveOne(
  storage: StoragePort,
  phone: Phone,
  { entryId, event }: Entry,
  now: string,
): Promise<SavedResult> {
  // What became of it comes first: one that is gone stays gone, whatever is sent for it now.
  const was = await before(storage, phone, entryId);
  if (was !== null && was.id === null) return { entryId, result: "gone" };
  let checked: CheckedSaved | null;
  try {
    checked = checkSent(event, now);
  } catch (error) {
    if (error instanceof ZodError) return { entryId, result: "refused", why: "invalid" };
    throw error;
  }
  if (checked === null) return { entryId, result: "refused", why: "over" };
  if (was === null) {
    const [sent] = await storage.query(
      stmt("SELECT count(*) AS n FROM app_entry WHERE device_id = ?", phone.id),
    );
    if (z.number().parse(sent?.n) >= MAX_PHONE_ENTRIES)
      return { entryId, result: "refused", why: "full" };
    try {
      await add(storage, phone, entryId, checked, now);
      return { entryId, result: "saved" };
    } catch (error) {
      // The same entry, sent twice at once: the key refuses the second whole, and it is the
      // first one's to bring up to date.
      const raced = await before(storage, phone, entryId);
      if (raced === null) throw error;
      if (raced.id === null) return { entryId, result: "gone" };
      await update(storage, phone, entryId, { ...raced, id: raced.id }, checked);
      return { entryId, result: "saved" };
    }
  }
  if (was.id !== null) await update(storage, phone, entryId, { ...was, id: was.id }, checked);
  return { entryId, result: "saved" };
}

/** Each entry by itself, in order: one refused changes nothing for the rest. */
export async function saveFromPhone(
  storage: StoragePort,
  phone: Phone,
  entries: readonly Entry[],
  now: string,
): Promise<SavedResult[]> {
  const results: SavedResult[] = [];
  for (const entry of entries) results.push(await saveOne(storage, phone, entry, now));
  return results;
}
