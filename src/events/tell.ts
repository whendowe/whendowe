// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import type { StoragePort } from "../db/port.js";
import { uuidv7 } from "../ids.js";
import type { EventAccess } from "./event.js";

// Who reads your answer (DESIGN §10 rc70, *Tell, one event at a time*). A tell is a permission
// to read your Going or Maybe, given by you, on top of the event's defaults (its editors, and
// its guests as *who sees who's coming* allows, rc69). It reveals you, never the event: on an
// event you were invited to, only people on it read it. Checks are made when read, never copied:
// a reader must still be on the event, and the answer must still be Going or Maybe. Tells are not
// in the history, never mailed, and go when the event is over (the purge, T4).

export const readerKindSchema = z.enum(["person", "group", "event"]);
export type ReaderKind = z.infer<typeof readerKindSchema>;

/** Answered Going or Maybe: what a tell lets someone read, and when you may tell. */
const COMING = "('going', 'maybe')";

/** A tell of yours on this event, as you see it on its page. */
export interface Tell {
  readonly id: string;
  readonly kind: ReaderKind;
  /** The reader, for a tell to one person. */
  readonly readerId: string | null;
}

const tellRowSchema = z.object({
  id: z.string(),
  reader_kind: readerKindSchema,
  reader_person_id: z.string().nullable(),
});

/** Whether you may tell anyone yet: once you've answered Going or Maybe, at a tier that sees it. */
export function mayTell(access: EventAccess): boolean {
  const { participation } = access;
  return (
    participation.visibility !== "HIDDEN" &&
    (participation.attendance === "going" || participation.attendance === "maybe")
  );
}

export type TellResult = "told" | "already" | "forbidden";

/**
 * Tell someone on this event that you're coming, or everyone on it (rc70 T2). Only once you've
 * answered Going or Maybe, and only people on it: telling anyone else is bringing or suggesting.
 */
export async function tellOn(
  storage: StoragePort,
  access: EventAccess,
  reader: { readonly kind: "event" } | { readonly kind: "person"; readonly personId: string },
  input: { readonly now: string; readonly newId?: () => string },
): Promise<TellResult> {
  if (!mayTell(access)) return "forbidden";
  const me = access.participation.personId;
  const eventId = access.event.id;
  if (reader.kind === "person") {
    if (reader.personId === me) return "forbidden";
    const on = await storage.query({
      sql: `SELECT 1 FROM event_participation
            WHERE canonical_event_id = ? AND person_id = ? AND visibility <> 'HIDDEN'`,
      params: [eventId, reader.personId],
    });
    if (on.length === 0) return "forbidden";
  }
  const id = (input.newId ?? (() => uuidv7()))();
  await storage.batch([
    {
      sql: `INSERT INTO answer_reader
              (id, canonical_event_id, person_id, reader_kind, reader_person_id, reader_group_id, created_at)
            VALUES (?, ?, ?, ?, ?, NULL, ?)
            ON CONFLICT DO NOTHING`,
      params: [
        id,
        eventId,
        me,
        reader.kind,
        reader.kind === "person" ? reader.personId : null,
        input.now,
      ],
    },
  ]);
  const made = await storage.query({
    sql: "SELECT 1 FROM answer_reader WHERE id = ?",
    params: [id],
  });
  return made.length === 1 ? "told" : "already";
}

/** Your tells on this event, newest last; only ever your own. */
export async function listTells(storage: StoragePort, access: EventAccess): Promise<Tell[]> {
  const rows = await storage.query({
    sql: `SELECT id, reader_kind, reader_person_id FROM answer_reader
          WHERE canonical_event_id = ? AND person_id = ? ORDER BY created_at, id`,
    params: [access.event.id, access.participation.personId],
  });
  return rows.map((raw) => {
    const r = tellRowSchema.parse(raw);
    return { id: r.id, kind: r.reader_kind, readerId: r.reader_person_id };
  });
}

/** Take a tell back: its reader no longer reads your answer. Only your own tells. */
export async function takeBack(
  storage: StoragePort,
  access: EventAccess,
  tellId: string,
): Promise<void> {
  await storage.batch([
    {
      sql: "DELETE FROM answer_reader WHERE id = ? AND canonical_event_id = ? AND person_id = ?",
      params: [tellId, access.event.id, access.participation.personId],
    },
  ]);
}

/**
 * Whose answers on this event `viewerId` may read because they were told (rc70): tells to them,
 * to a group both are in, or to everyone on it — while the viewer is on the event, and the
 * teller's answer is still Going or Maybe. The event page names them whatever its guest list.
 */
export async function toldBy(
  storage: StoragePort,
  eventId: string,
  viewerId: string,
): Promise<ReadonlySet<string>> {
  const rows = await storage.query({
    sql: `SELECT DISTINCT r.person_id FROM answer_reader r
            JOIN event_participation teller
              ON teller.canonical_event_id = r.canonical_event_id AND teller.person_id = r.person_id
            JOIN event_participation me
              ON me.canonical_event_id = r.canonical_event_id AND me.person_id = ?
          WHERE r.canonical_event_id = ? AND r.person_id <> ?
            AND me.visibility <> 'HIDDEN'
            AND teller.attendance IN ${COMING}
            AND (r.reader_kind = 'event'
              OR (r.reader_kind = 'person' AND r.reader_person_id = ?)
              OR (r.reader_kind = 'group'
                  AND EXISTS (SELECT 1 FROM group_member gm WHERE gm.group_id = r.reader_group_id AND gm.person_id = ?)
                  AND EXISTS (SELECT 1 FROM group_member gt WHERE gt.group_id = r.reader_group_id AND gt.person_id = r.person_id)))`,
    params: [viewerId, eventId, viewerId, viewerId, viewerId],
  });
  return new Set(rows.map((r) => z.object({ person_id: z.string() }).parse(r).person_id));
}

/**
 * The reply (rc70): when someone answers Going or Maybe, everyone who told them about this event
 * reads their answer back — a tell of theirs like any other, which they see and can take back.
 * Called where an answer is saved; nothing for any other answer.
 */
export async function tellBack(
  storage: StoragePort,
  access: EventAccess,
  attendance: string,
  input: { readonly now: string; readonly newId?: () => string },
): Promise<void> {
  if (attendance !== "going" && attendance !== "maybe") return;
  const me = access.participation.personId;
  const tellers = await toldBy(storage, access.event.id, me);
  const newId = input.newId ?? (() => uuidv7());
  await storage.batch(
    [...tellers].map((teller) => ({
      sql: `INSERT INTO answer_reader
              (id, canonical_event_id, person_id, reader_kind, reader_person_id, reader_group_id, created_at)
            VALUES (?, ?, ?, 'person', ?, NULL, ?)
            ON CONFLICT DO NOTHING`,
      params: [newId(), access.event.id, me, teller, input.now],
    })),
  );
}
