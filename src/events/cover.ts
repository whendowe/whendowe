// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { bytesToBase64 } from "../crypto/base64.js";
import type { SqlStatement, StoragePort } from "../db/port.js";
import { visibilitySchema } from "../people/group.js";
import { newPictureId } from "../people/picture.js";
import type { PictureType } from "../people/picture-file.js";
import type { EventAccess } from "./event.js";
import { canSee } from "./participation.js";

// The picture on top of an event (DESIGN §10 *A picture and an emoji*, rc84 P1), kept as an
// account's is (people/picture.ts): checked first, never decoded, at a random address of its own.
//
// Whoever may change the event's name sets it. It marks the event and changes nothing of it: its
// history says so, and that is a revision, but nobody is asked to look again, and one that follows
// its calendar (rc59) goes on following it. The history never has the picture's address.

/** The default for EVENT_PICTURES_PER_ACCOUNT: how many one account has uploaded and not removed. */
export const DEFAULT_EVENT_PICTURES_PER_ACCOUNT = 50;

/** What a picture shows, in words: as long as a name at most. */
export const DESCRIBED_MAX = 200;

/** A picture that passed checkPicture. */
export interface Checked {
  readonly type: PictureType;
  readonly bytes: Uint8Array;
}

/** A picture on a page: its address's id, the small copy's, and what it shows. */
export interface Cover {
  readonly id: string;
  readonly smallId: string | null;
  readonly described: string | null;
}

/** They may still change its name: an editor, and not while its time is being agreed. */
const mayEdit = (access: EventAccess): SqlStatement => ({
  sql: `id = ? AND status <> 'proposed' AND EXISTS (SELECT 1 FROM event_participation ep
          WHERE ep.canonical_event_id = canonical_event.id AND ep.person_id = ? AND ep.edit_tier = 'edit')`,
  params: [access.event.id, access.participation.personId],
});

/**
 * The event's next revision and its line in the history, when `gate` holds: 1 for a picture that is
 * there, as words would say nothing more. The statement after it runs on changes() = 1.
 */
function marked(
  access: EventAccess,
  input: { readonly after: 1 | null; readonly gate: SqlStatement; readonly now: string },
): SqlStatement[] {
  const may = mayEdit(access);
  const { id } = access.event;
  return [
    {
      sql: `UPDATE canonical_event SET revision = revision + 1, updated_at = ?,
              followed_until = CASE WHEN followed_until = CAST(revision AS TEXT)
                THEN CAST(revision + 1 AS TEXT) ELSE followed_until END
            WHERE ${may.sql} AND ${input.gate.sql}`,
      params: [input.now, ...may.params, ...input.gate.params],
    },
    {
      sql: `INSERT INTO change_log (canonical_event_id, revision, actor, source, diff, created_at)
            SELECT e.id, e.revision, ?, 'ui',
              json_object('picture', json_object('before',
                (SELECT 1 FROM cover WHERE event_id = e.id), 'after', ?)), ?
            FROM canonical_event e WHERE e.id = ? AND changes() = 1`,
      params: [access.participation.personId, input.after, input.now, id],
    },
  ];
}

export type KeptCover = "kept" | "full" | "forbidden";

/**
 * Put this on top of the event, in place of the one it had, which goes at once. "full" when the
 * account has uploaded `limit` others that are still there; decided in the write itself, so two
 * uploads at once can't both take the last place.
 */
export async function keepEventCover(
  storage: StoragePort,
  access: EventAccess,
  picture: {
    readonly whole: Checked;
    readonly small: Checked | null;
    readonly described: string | null;
  },
  input: { readonly now: string; readonly limit: number },
): Promise<KeptCover> {
  const { whole, small, described } = picture;
  const me = access.participation.personId;
  const eventId = access.event.id;
  const id = newPictureId();
  const room: SqlStatement = {
    sql: `(SELECT count(*) FROM cover c WHERE c.uploaded_by = ? AND c.event_id IS NOT ?) < ?`,
    params: [me, eventId, input.limit],
  };
  await storage.batch([
    ...marked(access, { after: 1, gate: room, now: input.now }),
    {
      sql: `INSERT INTO cover (id, event_id, uploaded_by, type, bytes, small_id, small_type, small,
                               described, created_at)
            SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1
            ON CONFLICT (event_id) WHERE event_id IS NOT NULL
            DO UPDATE SET id = excluded.id, uploaded_by = excluded.uploaded_by, type = excluded.type,
              bytes = excluded.bytes, small_id = excluded.small_id, small_type = excluded.small_type,
              small = excluded.small, described = excluded.described, created_at = excluded.created_at`,
      params: [
        id,
        eventId,
        me,
        whole.type,
        whole.bytes,
        small === null ? null : newPictureId(),
        small?.type ?? null,
        small?.bytes ?? null,
        described,
        input.now,
      ],
    },
  ]);
  if ((await coverOfEvent(storage, eventId))?.id === id) return "kept";
  const rows = await storage.query({ sql: `SELECT ${room.sql} AS room`, params: room.params });
  return rows[0]?.room === 0 ? "full" : "forbidden";
}

/** Take it off: its addresses answer 404 from now on, and it frees a place. */
export async function removeEventCover(
  storage: StoragePort,
  access: EventAccess,
  now: string,
): Promise<void> {
  const { id } = access.event;
  const gate = { sql: "EXISTS (SELECT 1 FROM cover WHERE event_id = ?)", params: [id] };
  await storage.batch([
    ...marked(access, { after: null, gate, now }),
    { sql: "DELETE FROM cover WHERE event_id = ? AND changes() = 1", params: [id] },
  ]);
}

/** What it shows, in other words; the picture stays, and so does the history. */
export async function describeEventCover(
  storage: StoragePort,
  access: EventAccess,
  described: string | null,
): Promise<void> {
  const may = mayEdit(access);
  await storage.batch([
    {
      sql: `UPDATE cover SET described = ?
            WHERE event_id IN (SELECT id FROM canonical_event WHERE ${may.sql})`,
      params: [described, ...may.params],
    },
  ]);
}

/**
 * An operator's answer to a report (§13): off whatever event it is on, with no line in the history,
 * which would name them to its people. Whether there was one.
 */
export async function takeDownEventCover(storage: StoragePort, eventId: string): Promise<boolean> {
  const there = await coverOfEvent(storage, eventId);
  await storage.batch([{ sql: "DELETE FROM cover WHERE event_id = ?", params: [eventId] }]);
  return there !== null;
}

/** The picture on top of an event, for whoever may see its name; the caller has checked. */
export async function coverOfEvent(storage: StoragePort, eventId: string): Promise<Cover | null> {
  const [row] = await storage.query({
    sql: "SELECT id, small_id, described FROM cover WHERE event_id = ?",
    params: [eventId],
  });
  if (row === undefined) return null;
  const r = z
    .object({
      id: z.string(),
      small_id: z.string().nullable(),
      described: z.string().nullable(),
    })
    .parse(row);
  return { id: r.id, smallId: r.small_id, described: r.described };
}

/** For the export: those this account uploaded, whole, and what each is on as far as they see it. */
export async function coversUploadedBy(storage: StoragePort, personId: string) {
  const rows = await storage.query({
    sql: `SELECT c.id, c.described, c.created_at, e.title, ep.visibility
          FROM cover c LEFT JOIN canonical_event e ON e.id = c.event_id
            LEFT JOIN event_participation ep ON ep.canonical_event_id = e.id AND ep.person_id = c.uploaded_by
          WHERE c.uploaded_by = ? ORDER BY c.created_at, c.id`,
    params: [personId],
  });
  const schema = z.object({
    id: z.string(),
    described: z.string().nullable(),
    created_at: z.string(),
    title: z.string().nullable(),
    visibility: visibilitySchema.nullable(),
  });
  const out = [];
  // One at a time: fifty whole pictures at once are more than a Worker should hold.
  for (const row of rows) {
    const r = schema.parse(row);
    const [file] = await storage.query({
      sql: "SELECT type, bytes FROM cover WHERE id = ?",
      params: [r.id],
    });
    const bytes = file?.bytes;
    if (!(bytes instanceof Uint8Array)) continue;
    out.push({
      on: r.visibility !== null && canSee(r.visibility, "title") ? r.title : null,
      described: r.described,
      added_at: r.created_at,
      picture: `data:${String(file?.type)};base64,${bytesToBase64(bytes)}`,
    });
  }
  return out;
}
