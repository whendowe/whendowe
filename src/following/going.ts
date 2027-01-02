// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { diff } from "../changelog.js";
import { type SqlStatement, type StoragePort, stmt } from "../db/port.js";
import { leadingEmoji } from "../emoji.js";
import {
  createEvent,
  type EventFields,
  eventFieldsSchema,
  fieldEditStatements,
  findEventForParticipant,
  flatten,
} from "../events/event.js";
import { tellBackOpen, toldOpenEvents } from "../events/tell.js";
import type { AccountLimits } from "../people/limits.js";
import { purge } from "../privacy/purge.js";
import { followsFor, followsPrivately } from "./follow.js";
import { removeStatement, restoreStatement, SAVED, withLink } from "./saved.js";
import type { OnEvent } from "./whats-on.js";

// Going (DESIGN §10 *Following calendars*, rc56/rc59): a followed event made an ordinary event
// of yours, just you, nobody asked, remembering where it came from. One per person per followed
// event, which a unique index holds. It follows its source until you change it (F3b): a fetch
// that changes the followed event changes yours the same way, while its revision is still the
// one the source last wrote (`followed_until`). Giving it an emoji isn't changing it (rc84): it goes
// on following, and the emoji stays yours.

/** Where an event you went to came from: its calendar's id (a UUID, no "/") first. */
export const followedKey = (e: Pick<OnEvent, "calendarId" | "uid">) => `${e.calendarId}/${e.uid}`;

/** Your event from a followed event: its id, and whether you have since cancelled it. */
export interface Going {
  readonly eventId: string;
  readonly cancelled: boolean;
}

const goingRow = z.object({ id: z.string(), followed_from: z.string(), status: z.string() });

/** Your events from followed events, by where they came from. */
export async function goingAll(
  storage: StoragePort,
  personId: string,
): Promise<ReadonlyMap<string, Going>> {
  const rows = await storage.query(
    stmt(
      `SELECT id, followed_from, status FROM canonical_event
       WHERE owner_id = ? AND followed_from IS NOT NULL AND deleted_at IS NULL`,
      personId,
    ),
  );
  return new Map(
    rows.map((row) => {
      const r = goingRow.parse(row);
      return [r.followed_from, { eventId: r.id, cancelled: r.status === "cancelled" }];
    }),
  );
}

/** Your event from one followed event, if you went. */
export async function goingTo(
  storage: StoragePort,
  personId: string,
  e: Pick<OnEvent, "calendarId" | "uid">,
): Promise<Going | null> {
  const [row] = await storage.query(
    stmt(
      `SELECT id, followed_from, status FROM canonical_event
       WHERE owner_id = ? AND followed_from = ? AND deleted_at IS NULL`,
      personId,
      followedKey(e),
    ),
  );
  if (row === undefined) return null;
  const r = goingRow.parse(row);
  return { eventId: r.id, cancelled: r.status === "cancelled" };
}

/**
 * The fields an event of yours takes from a followed one: title, place, description and time
 * (rc59). A time with no zone is read as UTC, as What's on reads it (rc58). Null where they
 * can't be an event — a moment with no length, as an event ends after it starts. The place
 * and description fit as read (read.ts caps them at 300 and 4000); a title is cut to an
 * event's 200, and one a feed left empty is "An event".
 *
 * rc84: its emoji goes along: the one it was saved with, or the one its title begins with. The
 * title stays as its source has it.
 */
export function goingFields(
  e: Pick<
    OnEvent,
    "title" | "emoji" | "location" | "description" | "allDay" | "startLocal" | "endLocal" | "tzid"
  >,
): EventFields | null {
  const parsed = eventFieldsSchema.safeParse({
    title: e.title.trim().slice(0, 200) || "An event",
    emoji: e.emoji ?? leadingEmoji(e.title).emoji,
    location: e.location,
    description: e.description,
    allDay: e.allDay,
    startLocal: e.startLocal,
    endLocal: e.endLocal,
    tzid: e.allDay ? null : (e.tzid ?? "UTC"),
  });
  return parsed.success ? parsed.data : null;
}

export type GoResult =
  | { readonly kind: "made" | "already"; readonly eventId: string }
  | { readonly kind: "moment" };

/**
 * Go to a followed event: an event of yours made from it, or the one you made before. Two at
 * once make one: the second insert breaks the unique index, and finds the first. One you saved
 * from a page (rc61) is removed in the same batch, its link kept in the event's description.
 */
export async function go(
  storage: StoragePort,
  input: {
    readonly personId: string;
    readonly event: OnEvent;
    readonly now: string;
    /** rc80: how many events a day; absent, it isn't counted. */
    readonly limits?: AccountLimits | undefined;
  },
): Promise<GoResult> {
  const before = await goingTo(storage, input.personId, input.event);
  // A tap after the first finds yours here, without an insert the index refuses. (Without
  // this, the catch below would find it too: the same answer, by a failed write.)
  if (before !== null) return { kind: "already", eventId: before.eventId };
  const { event } = input;
  const saved = event.calendarId === SAVED;
  // rc82: of a calendar followed privately, an event of yours has the title, time and place, as
  // others may be on it; the calendar's text stays where only you see it.
  const bare = !saved && (await followsPrivately(storage, input.personId, event.calendarId));
  const fields = goingFields(
    saved
      ? { ...event, description: withLink(event.description, event.url) }
      : bare
        ? { ...event, description: null }
        : event,
  );
  if (fields === null) return { kind: "moment" };
  // rc79 E2: one deleted, still waiting to be purged, lets go of it, or the index would refuse.
  await storage.batch([
    stmt(
      `UPDATE canonical_event SET followed_from = NULL
       WHERE owner_id = ? AND followed_from = ? AND deleted_at IS NOT NULL`,
      input.personId,
      followedKey(input.event),
    ),
  ]);
  try {
    const made = await createEvent(storage, {
      creatorId: input.personId,
      group: null,
      fields,
      now: input.now,
      followedFrom: followedKey(input.event),
      limits: input.limits,
      ...(saved ? { alongside: [removeStatement(input.personId, event.uid)] } : {}),
    });
    // rc70: whoever told you they're going to it reads yours back.
    await tellBackOpen(storage, {
      personId: input.personId,
      eventId: made.id,
      followedFrom: followedKey(input.event),
      now: input.now,
    });
    return { kind: "made", eventId: made.id };
  } catch (error) {
    const raced = await goingTo(storage, input.personId, input.event);
    if (raced === null) throw error;
    return { kind: "already", eventId: raced.eventId };
  }
}

/** Where a followed event came from, from its key: the calendar's id holds no "/". */
function fromKey(key: string): { readonly calendarId: string; readonly uid: string } {
  const cut = key.indexOf("/");
  return { calendarId: key.slice(0, cut), uid: key.slice(cut + 1) };
}

/**
 * Your event from a followed event, while Going can still be undone (rc62): its revision is
 * still the one its source last wrote (`followed_until`), so nothing of yours has changed it
 * (an emoji marks it, rc84, and goes with it),
 * and nobody else is on it. Adding someone writes no revision, so that is checked on its own.
 */
export async function undoable(
  storage: StoragePort,
  personId: string,
  eventId: string,
): Promise<{ readonly calendarId: string; readonly uid: string; readonly title: string } | null> {
  const [row] = await storage.query(
    stmt(
      `SELECT e.followed_from, e.title FROM canonical_event e
       WHERE e.id = ? AND e.owner_id = ? AND e.followed_from IS NOT NULL
         AND e.followed_until = CAST(e.revision AS TEXT)
         AND NOT EXISTS (SELECT 1 FROM event_participation p
                         WHERE p.canonical_event_id = e.id AND p.person_id <> ?)`,
      eventId,
      personId,
      personId,
    ),
  );
  if (row === undefined) return null;
  const r = z.object({ followed_from: z.string(), title: z.string() }).parse(row);
  return { ...fromKey(r.followed_from), title: r.title };
}

export type UndoResult = "undone" | "changed" | "mirrored" | "none";

/**
 * Undo Going (rc62): the event it made is deleted, while it is still undoable. In someone's
 * calendar already (MVP-4), it isn't purged here, as its copy would be left behind. One you had
 * saved from a page (rc61) is saved again; one someone told you about is theirs, and still told.
 */
export async function undoGoing(
  storage: StoragePort,
  input: {
    readonly personId: string;
    readonly event: Pick<OnEvent, "calendarId" | "uid">;
    readonly now: string;
  },
): Promise<UndoResult> {
  const going = await goingTo(storage, input.personId, input.event);
  if (going === null) return "none";
  if ((await undoable(storage, input.personId, going.eventId)) === null) return "changed";
  const back: SqlStatement[] = [];
  if (input.event.calendarId === SAVED) {
    const key = followedKey(input.event);
    const told = (await toldOpenEvents(storage, input.personId)).some((t) => t.key === key);
    const access = await findEventForParticipant(storage, going.eventId, input.personId);
    if (!told && access !== null)
      back.push(restoreStatement(input.personId, access.event, input.now));
  }
  const done = await purge(storage, "event", going.eventId, input.now, back);
  return done.kind === "purged" ? "undone" : "mirrored";
}

/** The actor of a change a followed calendar made to an event you went to (rc59). */
export const calendarActor = (calendarId: string) => `calendar:${calendarId}`;

const followingRow = z.object({
  id: z.string(),
  owner_id: z.string(),
  revision: z.number(),
  followed_until: z.string().nullable(),
  bare: z.number(),
});

/**
 * A followed event changed in a fetch (F3b, rc59): each event gone to from it that its source
 * still has — whose revision is the one its source last wrote — changes the same way, by the
 * same optimistic edit as yours, logged as taken in from the calendar. An edit of yours landing
 * first wins, and the event is only yours from then on. A cancelled source changes nothing, nor
 * does a change that leaves nothing an event could be. Returns how many it changed.
 */
export async function followSource(
  storage: StoragePort,
  input: {
    readonly calendarId: string;
    readonly source: Parameters<typeof goingFields>[0] & {
      readonly uid: string;
      readonly status: string;
    };
    readonly now: string;
  },
): Promise<number> {
  if (input.source.status !== "confirmed") return 0;
  const whole = goingFields(input.source);
  if (whole === null) return 0;
  const rows = await storage.query(
    stmt(
      // rc82: bare, without the calendar's text, for whoever follows it privately, and for who
      // went because one of them told them: nobody follows it openly, and the directory hasn't it.
      `SELECT e.id, e.owner_id, e.revision, e.followed_until,
         (EXISTS (SELECT 1 FROM calendar_follow f
                  WHERE f.calendar_id = ? AND f.person_id = e.owner_id AND f.private = 1)
          OR NOT (EXISTS (SELECT 1 FROM calendar_follow f WHERE f.calendar_id = ? AND f.private = 0)
                  OR EXISTS (SELECT 1 FROM directory_listing l WHERE l.calendar_id = ?))) AS bare
       FROM canonical_event e WHERE e.followed_from = ? ORDER BY e.id`,
      input.calendarId,
      input.calendarId,
      input.calendarId,
      followedKey({ calendarId: input.calendarId, uid: input.source.uid }),
    ),
  );
  let moved = 0;
  for (const row of rows) {
    const r = followingRow.parse(row);
    if (r.followed_until !== String(r.revision)) continue;
    const access = await findEventForParticipant(storage, r.id, r.owner_id);
    if (access === null) continue;
    const { title, emoji: now } = access.event;
    // rc84: an emoji other than the one its name gave it was put there, or taken off, by its person.
    const emoji = now === leadingEmoji(title).emoji ? whole.emoji : now;
    const fields = { ...whole, emoji, ...(r.bare === 1 ? { description: null } : {}) };
    const change = diff(flatten(access.event), flatten(fields));
    if (Object.keys(change).length === 0) continue;
    try {
      await storage.batch(
        fieldEditStatements({
          eventId: r.id,
          expected: r.revision,
          fields,
          change,
          actorId: calendarActor(input.calendarId),
          now: input.now,
          source: "inbound_sync",
          afterLog: [
            stmt(
              "UPDATE canonical_event SET followed_until = ? WHERE id = ? AND changes() = 1",
              String(r.revision + 1),
              r.id,
            ),
          ],
        }),
      );
    } catch {
      continue; // UNIQUE(event, revision): an edit of yours landed first, and it is yours now
    }
    // An edit of yours that landed since the read leaves the UPDATE matching nothing, and so
    // nothing written after it: who wrote the next revision says whose it was.
    const [written] = await storage.query(
      stmt(
        "SELECT actor FROM change_log WHERE canonical_event_id = ? AND revision = ?",
        r.id,
        r.revision + 1,
      ),
    );
    if (written?.actor === calendarActor(input.calendarId)) moved++;
  }
  return moved;
}

/**
 * The calendar that cancelled an event `personId` went to (rc59), by the name they follow it
 * under: only while they follow it and the source is there, cancelled. Null otherwise —
 * an event not gone to, a calendar no longer followed, or a source that simply dropped out of
 * the feed, which may only have ended.
 */
export async function cancelledBy(
  storage: StoragePort,
  personId: string,
  eventId: string,
): Promise<string | null> {
  const [row] = await storage.query(
    stmt(
      `SELECT e.followed_from, s.calendar_id, s.status FROM canonical_event e
       JOIN followed_event s ON e.followed_from = s.calendar_id || '/' || s.uid
       WHERE e.id = ?`,
      eventId,
    ),
  );
  if (row === undefined) return null;
  const r = z.object({ calendar_id: z.string(), status: z.string() }).parse(row);
  if (r.status !== "cancelled") return null;
  return calendarNameFor(storage, personId, r.calendar_id);
}

/** A calendar's name for the history (rc59): as `personId` follows it, or null if they don't. */
export async function calendarNameFor(
  storage: StoragePort,
  personId: string,
  calendarId: string,
): Promise<string | null> {
  const follow = (await followsFor(storage, personId)).find((f) => f.calendarId === calendarId);
  return follow === undefined ? null : (follow.name ?? new URL(follow.url).hostname);
}
