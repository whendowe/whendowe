// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { apart, type Failed } from "../apart.js";
import { type StoragePort, stmt } from "../db/port.js";
import { purge, purgeEventStatements } from "./purge.js";

// Deleting an event in one step, with Undo (DESIGN §10 *A calendar of your own*, rc79 E2). Such
// an event is marked, which hides it everywhere at once: pages, feeds, the phone, and Google,
// whose copy the next tick removes. Undo takes the mark off. After UNDO_MS the scheduled pass
// purges it. An event of several people that is still in someone's Google calendar is marked the
// same way, with no Undo: it was cancelled or is over, and its page asked first.

/** How long Undo works. */
export const UNDO_MS = 10 * 60_000;
/** An event is purged once its copies are gone from Google, or after this long whatever is wrong. */
export const COPIES_WAIT_MS = 24 * 60 * 60_000;
/** At most this many per pass; the rest wait for the next minute. */
const CHUNK = 50;

const before = (now: string, ms: number) => new Date(Date.parse(now) - ms).toISOString();

/** Nobody but `person_id` = ? is on the event `e`. A constant fragment. */
const NOBODY_ELSE = `NOT EXISTS (SELECT 1 FROM event_participation o
  WHERE o.canonical_event_id = canonical_event.id AND o.person_id <> ?)`;

/** Whether nobody else is on this event, however little they'd see of it. */
export async function nobodyElseOn(
  storage: StoragePort,
  eventId: string,
  personId: string,
): Promise<boolean> {
  const rows = await storage.query(
    stmt(`SELECT 1 FROM canonical_event WHERE id = ? AND ${NOBODY_ELSE}`, eventId, personId),
  );
  return rows.length > 0;
}

/** Mark it deleted, only while nobody else is on it. False: someone was added meanwhile. */
export async function markDeletedAlone(
  storage: StoragePort,
  eventId: string,
  personId: string,
  now: string,
): Promise<boolean> {
  const rows = await storage.query(
    stmt(
      `UPDATE canonical_event SET deleted_at = ?
       WHERE id = ? AND deleted_at IS NULL AND ${NOBODY_ELSE} RETURNING id`,
      now,
      eventId,
      personId,
    ),
  );
  return rows.length > 0;
}

/** Mark an event of several people deleted, until it is out of their Google calendars. */
export async function markDeleted(
  storage: StoragePort,
  eventId: string,
  now: string,
): Promise<void> {
  await storage.batch([
    stmt(
      "UPDATE canonical_event SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL",
      now,
      eventId,
    ),
  ]);
}

/** What Undo may still bring back: marked less than UNDO_MS ago, theirs to edit and theirs alone. */
const UNDOABLE = `id = ? AND deleted_at > ? AND ${NOBODY_ELSE}
  AND EXISTS (SELECT 1 FROM event_participation m
              WHERE m.canonical_event_id = canonical_event.id AND m.person_id = ?
                AND m.edit_tier = 'edit')`;

/** The title of the event `personId` just deleted, while Undo still works; otherwise null. */
export async function justDeleted(
  storage: StoragePort,
  eventId: string,
  personId: string,
  now: string,
): Promise<string | null> {
  const [row] = await storage.query(
    stmt(
      `SELECT title FROM canonical_event WHERE ${UNDOABLE}`,
      eventId,
      before(now, UNDO_MS),
      personId,
      personId,
    ),
  );
  return row === undefined ? null : z.object({ title: z.string() }).parse(row).title;
}

/** Undo: it is back as it was. False when it is too late, or it was never theirs. */
export async function undoDelete(
  storage: StoragePort,
  eventId: string,
  personId: string,
  now: string,
): Promise<boolean> {
  const rows = await storage.query(
    stmt(
      `UPDATE canonical_event SET deleted_at = NULL WHERE ${UNDOABLE} RETURNING id`,
      eventId,
      before(now, UNDO_MS),
      personId,
      personId,
    ),
  );
  return rows.length > 0;
}

/**
 * The scheduled pass's part: purge what was deleted UNDO_MS ago, once no copy of it is left in a
 * Google calendar, or after COPIES_WAIT_MS. With nothing due this is one indexed read (§6).
 */
export async function purgeDeleted(
  storage: StoragePort,
  now: string,
  failed?: Failed,
): Promise<number> {
  const waited = before(now, COPIES_WAIT_MS);
  const due = await storage.query(
    stmt(
      `SELECT e.id, e.deleted_at FROM canonical_event e
       WHERE e.deleted_at <= ?
         AND (e.deleted_at <= ?
              OR NOT EXISTS (SELECT 1 FROM projection p
                             WHERE p.canonical_event_id = e.id AND p.state <> 'deleted'))
       ORDER BY e.deleted_at, e.id LIMIT ?`,
      before(now, UNDO_MS),
      waited,
      CHUNK,
    ),
  );
  let gone = 0;
  for (const raw of due) {
    const row = z.object({ id: z.string(), deleted_at: z.string() }).parse(raw);
    await apart(failed, async () => {
      if (row.deleted_at <= waited) await storage.batch(purgeEventStatements(row.id, now));
      else if ((await purge(storage, "event", row.id, now)).kind === "mirrored") return;
      gone += 1;
    });
  }
  return gone;
}
