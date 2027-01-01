// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import type { StoragePort } from "../db/port.js";
import { isPrivateAddress } from "../following/link.js";
import { linkUnder } from "../following/saved.js";
import { uuidv7 } from "../ids.js";
import { listKnownPeople } from "../people/known.js";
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
  /** The group, for a tell to a group. */
  readonly groupId: string | null;
}

const tellRowSchema = z.object({
  id: z.string(),
  reader_kind: readerKindSchema,
  reader_person_id: z.string().nullable(),
  reader_group_id: z.string().nullable(),
});

/**
 * An open event (rc70): your own, gone to from a followed calendar's event (rc59) or from one
 * saved from a page (rc61). Its answer is
 * the event itself — going while it is scheduled — and it is told to people you know and your
 * groups. Every other event is one you were invited to, told only to people on it.
 */
export function isOpen(event: EventAccess["event"]): boolean {
  return event.followedFrom !== null;
}

/**
 * Whether you may tell anyone yet: on an event you were invited to, once you've answered Going
 * or Maybe, at a tier that sees it; on an open event of yours, while it is scheduled.
 */
export function mayTell(access: EventAccess): boolean {
  const { event, participation } = access;
  if (isOpen(event))
    return event.ownerId === participation.personId && event.status === "scheduled";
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
  reader:
    | { readonly kind: "event" }
    | { readonly kind: "person"; readonly personId: string }
    | { readonly kind: "group"; readonly groupId: string },
  input: { readonly now: string; readonly newId?: () => string },
): Promise<TellResult> {
  if (!mayTell(access)) return "forbidden";
  const me = access.participation.personId;
  const eventId = access.event.id;
  if (isOpen(access.event)) {
    // An open event: people you know, and groups you're in — never "everyone on it" (just you).
    if (reader.kind === "event") return "forbidden";
    if (reader.kind === "person") {
      if (reader.personId === me) return "forbidden";
      const known = await listKnownPeople(storage, me);
      if (!known.some((k) => k.personId === reader.personId)) return "forbidden";
    } else {
      const member = await storage.query({
        sql: "SELECT 1 FROM group_member WHERE group_id = ? AND person_id = ?",
        params: [reader.groupId, me],
      });
      if (member.length === 0) return "forbidden";
    }
  } else if (reader.kind === "group") {
    return "forbidden";
  } else if (reader.kind === "person") {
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
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT DO NOTHING`,
      params: [
        id,
        eventId,
        me,
        reader.kind,
        reader.kind === "person" ? reader.personId : null,
        reader.kind === "group" ? reader.groupId : null,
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
    sql: `SELECT id, reader_kind, reader_person_id, reader_group_id FROM answer_reader
          WHERE canonical_event_id = ? AND person_id = ? ORDER BY created_at, id`,
    params: [access.event.id, access.participation.personId],
  });
  return rows.map((raw) => {
    const r = tellRowSchema.parse(raw);
    return {
      id: r.id,
      kind: r.reader_kind,
      readerId: r.reader_person_id,
      groupId: r.reader_group_id,
    };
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

/** A tell on an open event reaches `viewer`: to them, or to a group they and the teller are in. */
const READS_OPEN = `(r.reader_kind = 'person' AND r.reader_person_id = ?)
  OR (r.reader_kind = 'group'
      AND EXISTS (SELECT 1 FROM group_member gm WHERE gm.group_id = r.reader_group_id AND gm.person_id = ?)
      AND EXISTS (SELECT 1 FROM group_member gt WHERE gt.group_id = r.reader_group_id AND gt.person_id = r.person_id))`;

/** Not hidden by this viewer's "Not for me" (rc70 T3b): over `e`, the teller's event. */
const NOT_HIDDEN = `NOT EXISTS (SELECT 1 FROM told_hidden th
  WHERE th.person_id = ? AND th.canonical_event_id = e.id)`;

/**
 * A followed event someone told you they're going to (rc70 T3b): the title, time and place their
 * own copy has, and the link it came from. Their copy's description isn't here: they can write in
 * it, and a tell shows that they're coming, nothing else of theirs.
 */
export interface ToldOpenEvent {
  /** "<calendar_id>/<uid>" (rc59). */
  readonly key: string;
  readonly calendarId: string;
  readonly calendarName: string | null;
  /**
   * Null for one its teller saved from a page (rc61): there is no calendar to follow. And, with its
   * name and text, where the teller follows it just for themselves (rc82), or no more, and the
   * directory hasn't it: then only the title, time and place are told.
   */
  readonly calendarUrl: string | null;
  readonly title: string;
  readonly location: string | null;
  /** The calendar's own text about it, never the teller's; null for one saved from a page. */
  readonly description: string | null;
  /** Where it came from: the calendar's link for it, or the page it was saved from. */
  readonly url: string | null;
  readonly startLocal: string;
  readonly endLocal: string;
  readonly tzid: string | null;
  readonly allDay: boolean;
}

const toldOpenRowSchema = z.object({
  followed_from: z.string(),
  calendar_name: z.string().nullable(),
  calendar_url: z.string().nullable(),
  open: z.number(),
  title: z.string(),
  location: z.string().nullable(),
  description: z.string().nullable(),
  url: z.string().nullable(),
  made_with: z.string().nullable(),
  start_local: z.string(),
  end_local: z.string(),
  tzid: z.string().nullable(),
  all_day: z.number(),
});

/**
 * The followed events people told `viewerId` they're going to, each once, as the first teller's
 * own copy has it (DESIGN §10 rc70: an open invitation says where anyway) — while its calendar is
 * still followed by someone, which is where Follow this calendar and Going come from. One the
 * teller saved from a page (rc61) has no calendar: its link is the one Going wrote under the
 * description of the event it made (`withLink`), read from how the event was made, not from what
 * the teller has written since. Not the ones the viewer said Not for me to.
 */
export async function toldOpenEvents(
  storage: StoragePort,
  viewerId: string,
): Promise<ToldOpenEvent[]> {
  const rows = await storage.query({
    sql: `SELECT e.followed_from, fc.name AS calendar_name,
                 fc.url AS calendar_url, e.title, e.location, s.description, s.url,
                 CASE WHEN fc.id IS NULL THEN json_extract(made.diff, '$.description.after') END
                   AS made_with,
                 e.start_local, e.end_local, e.tzid, e.all_day,
                 (EXISTS (SELECT 1 FROM directory_listing l WHERE l.calendar_id = fc.id)
                  OR EXISTS (SELECT 1 FROM calendar_follow f
                             LEFT JOIN group_member m
                               ON m.group_id = f.group_id AND m.person_id = r.person_id
                             WHERE f.calendar_id = fc.id AND f.private = 0
                               AND (f.person_id = r.person_id OR m.person_id IS NOT NULL))) AS open
          FROM answer_reader r
            JOIN canonical_event e ON e.id = r.canonical_event_id
            LEFT JOIN followed_calendar fc
              ON fc.id = substr(e.followed_from, 1, instr(e.followed_from, '/') - 1)
            LEFT JOIN followed_event s
              ON s.calendar_id = fc.id AND s.uid = substr(e.followed_from, instr(e.followed_from, '/') + 1)
            LEFT JOIN change_log made ON made.canonical_event_id = e.id AND made.revision = 1
          WHERE (fc.id IS NOT NULL OR instr(e.followed_from, 'saved/') = 1)
            AND e.status = 'scheduled' AND e.deleted_at IS NULL
            AND e.owner_id = r.person_id AND r.person_id <> ?
            AND (${READS_OPEN})
            AND ${NOT_HIDDEN}
          ORDER BY open DESC, r.created_at, r.id`,
    params: [viewerId, viewerId, viewerId, viewerId],
  });
  const seen = new Map<string, ToldOpenEvent>();
  for (const raw of rows) {
    const r = toldOpenRowSchema.parse(raw);
    if (seen.has(r.followed_from)) continue;
    const saved = r.followed_from.startsWith("saved/");
    const open = r.calendar_url !== null && r.open === 1 && !isPrivateAddress(r.calendar_url);
    seen.set(r.followed_from, {
      key: r.followed_from,
      calendarId: r.followed_from.slice(0, r.followed_from.indexOf("/")),
      calendarName: open ? r.calendar_name : null,
      calendarUrl: open ? r.calendar_url : null,
      title: r.title,
      location: r.location,
      description: open ? r.description : null,
      url: saved ? linkUnder(r.made_with) : open ? r.url : null,
      startLocal: r.start_local,
      endLocal: r.end_local,
      tzid: r.tzid,
      allDay: r.all_day === 1,
    });
  }
  return [...seen.values()];
}

/**
 * "Not for me" on a told event (rc70 T3b): for this viewer only, every tell they read about it
 * now is hidden — nobody is told, and nothing else changes.
 */
export async function hideTold(storage: StoragePort, viewerId: string, key: string): Promise<void> {
  await storage.batch([
    {
      sql: `INSERT INTO told_hidden (person_id, canonical_event_id)
            SELECT DISTINCT ?, e.id FROM answer_reader r
              JOIN canonical_event e ON e.id = r.canonical_event_id
            WHERE e.followed_from = ? AND e.owner_id = r.person_id AND r.person_id <> ?
              AND (${READS_OPEN})
            ON CONFLICT DO NOTHING`,
      params: [viewerId, key, viewerId, viewerId, viewerId],
    },
  ]);
}

/**
 * Who told `viewerId` they're going to which followed event (rc70 T3): by its followed key
 * ("<calendar_id>/<uid>", rc59), the people whose open event from it is still scheduled and told
 * to them. What's on names them on the event's row.
 */
export async function toldGoingTo(
  storage: StoragePort,
  viewerId: string,
): Promise<ReadonlyMap<string, readonly string[]>> {
  const rows = await storage.query({
    sql: `SELECT DISTINCT e.followed_from, r.person_id FROM answer_reader r
            JOIN canonical_event e ON e.id = r.canonical_event_id
          WHERE e.followed_from IS NOT NULL AND e.status = 'scheduled' AND e.deleted_at IS NULL
            AND e.owner_id = r.person_id AND r.person_id <> ?
            AND (${READS_OPEN})
            AND ${NOT_HIDDEN}
          ORDER BY r.created_at`,
    params: [viewerId, viewerId, viewerId, viewerId],
  });
  const told = new Map<string, string[]>();
  for (const raw of rows) {
    const r = z.object({ followed_from: z.string(), person_id: z.string() }).parse(raw);
    told.set(r.followed_from, [...(told.get(r.followed_from) ?? []), r.person_id]);
  }
  return told;
}

/**
 * The reply on an open event (rc70): when someone goes to a followed event that people told them
 * about, each of them reads theirs back — a tell to that person, on the event just made.
 */
export async function tellBackOpen(
  storage: StoragePort,
  input: {
    readonly personId: string;
    readonly eventId: string;
    readonly followedFrom: string;
    readonly now: string;
    readonly newId?: () => string;
  },
): Promise<void> {
  const tellers = (await toldGoingTo(storage, input.personId)).get(input.followedFrom) ?? [];
  const newId = input.newId ?? (() => uuidv7());
  await storage.batch(
    tellers.map((teller) => ({
      sql: `INSERT INTO answer_reader
              (id, canonical_event_id, person_id, reader_kind, reader_person_id, reader_group_id, created_at)
            VALUES (?, ?, ?, 'person', ?, NULL, ?)
            ON CONFLICT DO NOTHING`,
      params: [newId(), input.eventId, input.personId, teller, input.now],
    })),
  );
}
