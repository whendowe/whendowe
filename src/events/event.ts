// SPDX-License-Identifier: AGPL-3.0-or-later
import { Temporal } from "temporal-polyfill";
import { z } from "zod";
import { type Diff, diff } from "../changelog.js";
import type { SqlStatement, StoragePort } from "../db/port.js";
import { emojiSchema } from "../emoji.js";
import { uuidv7 } from "../ids.js";
import {
  type Bringing,
  bringingSchema,
  type GroupMembership,
  type PeopleShown,
  peopleShownSchema,
} from "../people/group.js";
import { visibilitySchema } from "../people/invite.js";
import { type AccountLimits, counted } from "../people/limits.js";
import {
  addedBy,
  handleOnceOnEvent,
  nameOnEvent,
  type Shown,
  shownAs,
  shownRowSchema,
} from "../people/person.js";
import { hashToken, issueToken } from "../people/tokens.js";
import { markDeleted, markDeletedAlone, nobodyElseOn } from "../privacy/deleting.js";
import { purge } from "../privacy/purge.js";
import {
  exdatesOf,
  expandOccurrences,
  formatRRule,
  neverHappens,
  parseRRule,
} from "../recurrence.js";
import {
  type GroupDefault,
  groupDefaults,
  PARTICIPATION_COLUMNS,
  type Participation,
  shownEmailSql,
  toParticipation,
} from "./participation.js";
import { endInRange, FIRST_YEAR, inRange, isTimeZone, LAST_YEAR } from "./range.js";

// Canonical events (MVP-2, DESIGN §10/§11). Every accepted change bumps `revision`
// and appends a change_log row IN THE SAME BATCH — the attribution feed and the
// serialisation of history (§10: UNIQUE(canonical_event_id, revision)).
//
// AUTHORIZATION LIVES HERE, as with groups: the only read is findEventForParticipant,
// which returns null for "no such event" and "not yours" alike, and the only write
// takes the access it returned. A route cannot skip a check it has no way around.

const statusSchema = z.enum([
  "draft",
  "proposed",
  "scheduled",
  "declined",
  "withdrawn",
  "cancelled",
]);
export type EventStatus = z.infer<typeof statusSchema>;
/** The lifecycle values, derived from the schema rather than asserted with a cast. */
export const EVENT_STATUSES = statusSchema.options;

/**
 * What a person can set on an event. Times are RFC 5545 wall clock (§10): a timed
 * event is `YYYY-MM-DDTHH:mm[:ss]` plus an IANA zone; an all-day event is a bare date
 * with no zone and an EXCLUSIVE end (the day after), exactly as RFC 5545 and Google do.
 */
export const eventFieldsSchema = z
  .object({
    title: z.string().trim().min(1, "Give the event a title.").max(200),
    /** rc84: one emoji, or none. An edit that doesn't say leaves it as it is (editEvent). */
    emoji: emojiSchema.default(null),
    description: z.string().trim().max(5000).nullable(),
    location: z.string().trim().max(500).nullable(),
    allDay: z.boolean(),
    startLocal: z.string(),
    endLocal: z.string(),
    tzid: z.string().nullable(),
    /**
     * A whole series (DESIGN §10 rc13, slice 2E-3): an RRULE in the validated subset of
     * src/recurrence.ts, stored in its canonical form. Absent = a single event.
     */
    rrule: z.string().trim().max(500).nullable().default(null),
  })
  .transform((v, ctx) => {
    const fail = (message: string) => {
      ctx.addIssue({ code: "custom", message });
      return z.NEVER;
    };
    let times: { startLocal: string; endLocal: string; tzid: string | null };
    try {
      if (v.allDay) {
        const start = Temporal.PlainDate.from(v.startLocal, { overflow: "reject" });
        const end = Temporal.PlainDate.from(v.endLocal, { overflow: "reject" });
        if (Temporal.PlainDate.compare(end, start) <= 0)
          return fail("An all-day event must end after it starts.");
        times = { startLocal: start.toString(), endLocal: end.toString(), tzid: null };
      } else {
        if (v.tzid === null || !isTimeZone(v.tzid)) return fail("Choose a valid time zone.");
        const start = Temporal.PlainDateTime.from(v.startLocal, { overflow: "reject" });
        const end = Temporal.PlainDateTime.from(v.endLocal, { overflow: "reject" });
        if (Temporal.PlainDateTime.compare(end, start) <= 0)
          return fail("The event must end after it starts.");
        const fmt = (t: Temporal.PlainDateTime) => t.toString({ smallestUnit: "second" });
        times = { startLocal: fmt(start), endLocal: fmt(end), tzid: v.tzid };
      }
    } catch {
      return fail("That isn't a valid date or time.");
    }
    const years = `Choose a year from ${FIRST_YEAR} to ${LAST_YEAR}.`;
    if (!inRange(times.startLocal) || !endInRange(times.endLocal)) return fail(years);
    let rrule: string | null = null;
    if (v.rrule !== null && v.rrule !== "") {
      try {
        const rule = parseRRule(v.rrule);
        if (rule.until !== undefined && !inRange(rule.until)) return fail(years);
        if (neverHappens(rule, times.startLocal))
          return fail("That repeat rule has no dates. Choose another.");
        rrule = formatRRule(rule);
      } catch {
        return fail("That repeat rule isn't supported.");
      }
      // A rule whose UNTIL is before the start would be a series with nothing in it.
      if (expandOccurrences({ ...times, rrule, exdates: [] }, 1).length === 0)
        return fail("The series must end after its first date.");
    }
    return { ...v, ...times, rrule };
  });

export type EventFieldsInput = z.input<typeof eventFieldsSchema>;
export type EventFields = z.output<typeof eventFieldsSchema>;

export interface CanonicalEvent extends EventFields {
  readonly id: string;
  readonly revision: number;
  /** rc79: the dates skipped of a series, as the starts they would have had (exdatesOf). */
  readonly exdates: readonly string[];
  readonly status: EventStatus;
  readonly ownerId: string;
  readonly groupId: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  /**
   * rc42: when it was made verified — answers count only from a link mailed to the person
   * or signed in; null when it isn't (DESIGN §10 *Who really answered*).
   */
  readonly verifiedAt: string | null;
  /** rc69: the line shown instead of "Busy" to those who see only busy time; null: "Busy". */
  readonly busyLine: string | null;
  /** rc69: who sees who's coming — everyone on it, those who answered, or only its editors. */
  readonly peopleShown: PeopleShown;
  /** rc69: whether those coming may bring someone — anyone, by suggesting, or not at all. */
  readonly bringing: Bringing;
  /**
   * rc59/rc70: where it was gone to from — a followed calendar's event, "<calendar_id>/<uid>" —
   * which makes it an open event: yours alone, public at its source. Null for any other.
   */
  readonly followedFrom: string | null;
}

/** Proof that a person participates in an event, with their terms. */
export interface EventAccess {
  readonly event: CanonicalEvent;
  readonly participation: Participation;
  /**
   * rc84: what it is marked with when it has no emoji of its own: its group's, else the one this
   * person, or a group they are in, gave the calendar it was gone to from.
   */
  readonly inheritedEmoji?: string | null;
}

const eventRowSchema = z.object({
  id: z.string(),
  revision: z.number(),
  status: statusSchema,
  owner_id: z.string(),
  group_id: z.string().nullable(),
  title: z.string(),
  description: z.string().nullable(),
  location: z.string().nullable(),
  all_day: z.number(),
  start_local: z.string(),
  end_local: z.string(),
  tzid: z.string().nullable(),
  rrule: z.string().nullable(),
  exdates: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
  verified_at: z.string().nullable(),
  busy_line: z.string().nullable(),
  people_shown: peopleShownSchema,
  bringing: bringingSchema,
  followed_from: z.string().nullable(),
  emoji: z.string().nullable(),
});

/**
 * WORKFLOWS §5 / US-3: a proposal is between its parties. While an event is `proposed`
 * — and after it was `declined` or `withdrawn` — only its creator and the people asked
 * to decide (agree, or vote on a poll) can see it; everyone else sees scheduled
 * reality only. And one deleted (rc79 E2) nobody sees, while its Undo lasts. Part of the
 * single access gate, so no page can forget it. A constant fragment, never built from input.
 */
export const PARTY_RULE = `(e.deleted_at IS NULL
  AND (e.status NOT IN ('proposed', 'declined', 'withdrawn')
    OR e.owner_id = ep.person_id OR ep.response_kind IN ('accept', 'slot_vote')))`;

const EVENT_COLUMNS = `e.id, e.revision, e.status, e.owner_id, e.group_id, e.title, e.description,
  e.location, e.all_day, e.start_local, e.end_local, e.tzid, e.rrule, e.exdates, e.created_at, e.updated_at, e.verified_at, e.busy_line, e.people_shown, e.bringing, e.followed_from, e.emoji`;

/** What an event is marked with, for its viewer `ep`, without an emoji of its own (rc84). */
const INHERITED_EMOJI = `CASE WHEN e.emoji IS NULL THEN coalesce(
    (SELECT eg.emoji FROM person_group eg WHERE eg.id = e.group_id),
    CASE WHEN e.followed_from IS NOT NULL THEN
      (SELECT ef.emoji FROM calendar_follow ef
         LEFT JOIN group_member em ON em.group_id = ef.group_id AND em.person_id = ep.person_id
       WHERE ef.calendar_id = substr(e.followed_from, 1, instr(e.followed_from, '/') - 1)
         AND ef.emoji IS NOT NULL AND (ef.person_id = ep.person_id OR em.person_id IS NOT NULL)
       ORDER BY ef.person_id IS NULL, ef.id LIMIT 1) END) END AS inherited_emoji`;

const inheritedSchema = z.object({ inherited_emoji: z.string().nullable() });

const toAccess = (row: unknown): EventAccess => ({
  event: toEvent(row),
  participation: toParticipation(row),
  inheritedEmoji: inheritedSchema.parse(row).inherited_emoji,
});

function toEvent(row: unknown): CanonicalEvent {
  const r = eventRowSchema.parse(row);
  return {
    id: r.id,
    revision: r.revision,
    status: r.status,
    ownerId: r.owner_id,
    groupId: r.group_id,
    title: r.title,
    emoji: r.emoji,
    description: r.description,
    location: r.location,
    allDay: r.all_day === 1,
    startLocal: r.start_local,
    endLocal: r.end_local,
    tzid: r.tzid,
    rrule: r.rrule,
    exdates: exdatesOf(r.exdates, { startLocal: r.start_local, rrule: r.rrule }),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    verifiedAt: r.verified_at,
    busyLine: r.busy_line,
    peopleShown: r.people_shown,
    bringing: r.bringing,
    followedFrom: r.followed_from,
  };
}

/** The diffable, flat view of an event's fields (what the change log records). */
export function flatten(f: EventFields): Record<string, string | number | null> {
  return {
    title: f.title,
    emoji: f.emoji,
    description: f.description,
    location: f.location,
    allDay: f.allDay ? 1 : 0,
    startLocal: f.startLocal,
    endLocal: f.endLocal,
    tzid: f.tzid,
    rrule: f.rrule,
  };
}

function logRow(
  eventId: string,
  revision: number,
  actor: string,
  change: Diff,
  now: string,
): SqlStatement {
  return {
    sql: `INSERT INTO change_log (canonical_event_id, revision, actor, source, diff, created_at)
          VALUES (?, ?, ?, 'ui', ?, ?)`,
    params: [eventId, revision, actor, JSON.stringify(change), now],
  };
}

/**
 * Who takes part besides the creator: a group's members at their defaults — a COPY,
 * never a live link — and the people named directly, whose terms win. Once each.
 */
/**
 * An event made from a group COPIES each member's name and address choice there, as it
 * copies their tiers (DESIGN §10 rc21, rc15): a copy, never a live link.
 */
/** Whether a group's organizers make its events verified from birth (rc42). */
export async function groupDefaultVerified(
  storage: StoragePort,
  groupId: string,
): Promise<boolean> {
  const rows = await storage.query({
    sql: "SELECT default_verified FROM person_group WHERE id = ?",
    params: [groupId],
  });
  return rows[0]?.default_verified === 1;
}

function copyAppearance(eventId: string, groupId: string): SqlStatement {
  // rc62: a group nickname is the person's own name, so it replaces a name the adder gave, and
  // with it who typed the address; with no nickname, a name the adder gave stays.
  return {
    sql: `UPDATE event_participation
          SET handle = coalesce((SELECT m.handle FROM group_member m
                                 WHERE m.group_id = ? AND m.person_id = event_participation.person_id),
                                CASE WHEN added_by IS NULL THEN NULL ELSE handle END),
              added_by = CASE WHEN (SELECT m.handle FROM group_member m
                                    WHERE m.group_id = ? AND m.person_id = event_participation.person_id)
                              IS NULL THEN added_by ELSE NULL END,
              show_email = (SELECT m.show_email FROM group_member m
                            WHERE m.group_id = ? AND m.person_id = event_participation.person_id),
              -- rc42: and their default for "only my own email answers for me".
              own_answers_only = (SELECT m.default_own_answers_only FROM group_member m
                                  WHERE m.group_id = ? AND m.person_id = event_participation.person_id)
          WHERE canonical_event_id = ?
            AND person_id IN (SELECT person_id FROM group_member WHERE group_id = ?)`,
    params: [groupId, groupId, groupId, groupId, eventId, groupId],
  };
}

/** rc82: making an event verified shows the address of whoever does. */
const showOwnEmail = (eventId: string, personId: string): SqlStatement => ({
  sql: `UPDATE event_participation SET show_email = 1 WHERE canonical_event_id = ? AND person_id = ?`,
  params: [eventId, personId],
});

async function takingPart(
  storage: StoragePort,
  input: {
    readonly creatorId: string;
    readonly group: GroupMembership | null;
    readonly people?: readonly GroupDefault[];
  },
): Promise<GroupDefault[]> {
  const fromGroup = input.group === null ? [] : await groupDefaults(storage, input.group);
  const byPerson = new Map<string, GroupDefault>();
  for (const m of [...fromGroup, ...(input.people ?? [])]) byPerson.set(m.personId, m);
  byPerson.delete(input.creatorId);
  return [...byPerson.values()];
}

/**
 * Create an event, optionally for a group. The creator takes part with `edit` +
 * `FULL`; everyone else on the terms takingPart gives them. One batch: an event
 * nobody can see, or one with no history row, must never exist even briefly.
 */
export async function createEvent(
  storage: StoragePort,
  input: {
    readonly creatorId: string;
    readonly group: GroupMembership | null;
    readonly fields: EventFieldsInput;
    readonly now: string;
    readonly newId?: () => string;
    /** rc42: made verified; a group whose organizers set its default makes it so anyway. */
    readonly verified?: boolean;
    /** rc69: who sees who's coming, chosen on the new-event form; everyone by default. */
    readonly peopleShown?: PeopleShown;
    /**
     * Who must agree ("accept") or should acknowledge ("ack") — DESIGN §10 rc13. Anyone
     * asked to agree makes the event a `proposed` one until the last of them accepts.
     * Ids that aren't taking part (or are the creator) are ignored.
     */
    readonly requests?: ReadonlyMap<string, "accept" | "ack">;
    /**
     * People named directly, at their own tiers (DESIGN rc15). With a group, they join its
     * members, and where someone is both, the terms named here win.
     */
    readonly people?: readonly GroupDefault[];
    /**
     * rc59: made by Going, from a followed event, "<calendar_id>/<uid>" (following/going.ts).
     * It follows that event while its revision is the one its source last wrote, 1 here.
     * A second for the same person and followed event is refused by a unique index.
     */
    readonly followedFrom?: string;
    /** rc61: written in the same batch, last: the saved event Going makes this one from. */
    readonly alongside?: readonly SqlStatement[];
    /** rc80: how many a day; absent, it isn't counted. */
    readonly limits?: AccountLimits | undefined;
  },
): Promise<CanonicalEvent> {
  const others = await takingPart(storage, input);
  const requests = new Map(
    [...(input.requests ?? new Map<string, "accept" | "ack">())].filter(
      ([id]) => others.some((m) => m.personId === id), // takingPart leaves the creator out
    ),
  );
  const status: EventStatus = [...requests.values()].includes("accept") ? "proposed" : "scheduled";
  const fields = eventFieldsSchema.parse(input.fields);
  const id = (input.newId ?? (() => uuidv7()))();
  const verified =
    input.verified === true ||
    (input.group !== null && (await groupDefaultVerified(storage, input.group.group.id)));

  const making = {
    personId: input.creatorId,
    kind: "events",
    now: input.now,
    limits: input.limits,
  } as const;
  await counted(storage, making, (count) =>
    storage.batch([
      ...count,
      {
        sql: `INSERT INTO canonical_event
              (id, revision, origin, owner_id, group_id, title, description, location, all_day,
               start_local, end_local, tzid, rrule, status, created_at, updated_at, retain_days,
               verified_at, followed_from, followed_until, people_shown, emoji)
            VALUES (?, 1, 'user_edit', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                    -- Kept as long as its group keeps events (§10 rc21 *Retention*).
                    coalesce((SELECT retain_days FROM person_group WHERE id = ?), 365), ?, ?, ?, ?, ?)`,
        params: [
          id,
          input.creatorId,
          input.group?.group.id ?? null,
          fields.title,
          fields.description,
          fields.location,
          fields.allDay ? 1 : 0,
          fields.startLocal,
          fields.endLocal,
          fields.tzid,
          fields.rrule,
          status,
          input.now,
          input.now,
          input.group?.group.id ?? null,
          verified ? input.now : null,
          input.followedFrom ?? null,
          input.followedFrom === undefined ? null : "1",
          input.peopleShown ?? "everyone",
          fields.emoji,
        ],
      },
      {
        sql: `INSERT INTO event_participation (canonical_event_id, person_id, edit_tier, visibility, response_kind, created_at)
            VALUES (?, ?, 'edit', 'FULL', 'none', ?)`,
        params: [id, input.creatorId, input.now],
      },
      ...others.map((m) => {
        const requested = requests.get(m.personId);
        return {
          // rc62: an address typed keeps who typed it, and the name they gave, as its handle.
          sql: `INSERT INTO event_participation
                (canonical_event_id, person_id, edit_tier, visibility, response_kind, response_state, created_at,
                 handle, added_by)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          params: [
            id,
            m.personId,
            m.editTier,
            m.visibility,
            requested ?? "none",
            requested === undefined ? null : "pending",
            input.now,
            m.typed?.name ?? null,
            m.typed === undefined ? null : addedBy(m.typed, input.creatorId, m.personId),
          ],
        };
      }),
      ...(input.group === null ? [] : [copyAppearance(id, input.group.group.id)]),
      // rc82: whoever makes it verified shows their own address by doing so, and is told.
      ...(verified ? [showOwnEmail(id, input.creatorId)] : []),
      logRow(
        id,
        1,
        input.creatorId,
        diff({}, { ...flatten(fields), status, ...(verified ? { verified: 1 } : {}) }),
        input.now,
      ),
      ...(input.alongside ?? []),
    ]),
  );

  return {
    ...fields,
    id,
    revision: 1,
    exdates: [],
    status,
    ownerId: input.creatorId,
    groupId: input.group?.group.id ?? null,
    createdAt: input.now,
    updatedAt: input.now,
    verifiedAt: verified ? input.now : null,
    busyLine: null,
    peopleShown: input.peopleShown ?? "everyone",
    bringing: "anyone",
    followedFrom: input.followedFrom ?? null,
  };
}

/**
 * Events of one person's own, as createEvent makes them with nobody else and no group: the
 * statements, three however many there are, for a batch that writes more than the events
 * (app-api/saved.ts, rc79 E3).
 */
export function ownEventStatements(
  personId: string,
  events: readonly { readonly id: string; readonly fields: EventFields }[],
  now: string,
): SqlStatement[] {
  if (events.length === 0) return [];
  const all = JSON.stringify(
    events.map(({ id, fields }) => {
      const flat = flatten(fields);
      return { ...flat, id, log: JSON.stringify(diff({}, { ...flat, status: "scheduled" })) };
    }),
  );
  return [
    {
      sql: `INSERT INTO canonical_event
              (id, revision, origin, owner_id, title, description, location, all_day, start_local,
               end_local, tzid, rrule, status, created_at, updated_at, retain_days, people_shown,
               emoji)
            SELECT json_extract(value, '$.id'), 1, 'user_edit', ?, json_extract(value, '$.title'),
                   json_extract(value, '$.description'), json_extract(value, '$.location'),
                   json_extract(value, '$.allDay'), json_extract(value, '$.startLocal'),
                   json_extract(value, '$.endLocal'), json_extract(value, '$.tzid'),
                   json_extract(value, '$.rrule'), 'scheduled', ?, ?, 365, 'everyone',
                   json_extract(value, '$.emoji')
            FROM json_each(?)`,
      params: [personId, now, now, all],
    },
    {
      sql: `INSERT INTO event_participation
              (canonical_event_id, person_id, edit_tier, visibility, response_kind, created_at)
            SELECT json_extract(value, '$.id'), ?, 'edit', 'FULL', 'none', ? FROM json_each(?)`,
      params: [personId, now, all],
    },
    {
      sql: `INSERT INTO change_log (canonical_event_id, revision, actor, source, diff, created_at)
            SELECT json_extract(value, '$.id'), 1, ?, 'ui', json_extract(value, '$.log'), ?
            FROM json_each(?)`,
      params: [personId, now, all],
    },
  ];
}

/**
 * Make an event verified (DESIGN §10 rc42): from now on an answer counts only from a link
 * mailed to the person or signed in. Any editor may; it is logged as a revision every tier
 * sees, like a status. Copied links (and links from before rc42 recorded how they were
 * made) are withdrawn in the same batch. Turning it off needs everyone, which comes later.
 */
export async function setVerified(
  storage: StoragePort,
  access: EventAccess,
  now: string,
): Promise<"verified" | "already" | "forbidden"> {
  if (access.participation.editTier !== "edit") return "forbidden";
  const eventId = access.event.id;
  await storage.batch([
    {
      sql: `UPDATE canonical_event SET verified_at = ?, revision = revision + 1, updated_at = ?
            WHERE id = ? AND verified_at IS NULL`,
      params: [now, now, eventId],
    },
    {
      sql: `INSERT INTO change_log (canonical_event_id, revision, actor, source, diff, created_at)
            SELECT ?, (SELECT revision FROM canonical_event WHERE id = ?), ?, 'ui', ?, ?
            WHERE changes() = 1`,
      params: [
        eventId,
        eventId,
        access.participation.personId,
        JSON.stringify(diff({ verified: 0 }, { verified: 1 })),
        now,
      ],
    },
    // Only if it was this that verified it: the row just logged is theirs.
    {
      sql: `UPDATE event_participation SET show_email = 1
            WHERE canonical_event_id = ? AND person_id = ? AND changes() = 1`,
      params: [eventId, access.participation.personId],
    },
    {
      sql: `DELETE FROM response_token
            WHERE canonical_event_id = ? AND (origin IS NULL OR origin <> 'mailed')`,
      params: [eventId],
    },
  ]);
  return access.event.verifiedAt === null ? "verified" : "already";
}

/**
 * Who sees who's coming (DESIGN §10 rc69): everyone on the event, those who answered Going or
 * Maybe, or only its editors. Its editors set it; everyone on it sees the result, and the
 * history says so to every tier (`partOfField`: "guestList" is a status), as `setVerified`.
 * Saving the same choice writes nothing.
 */
export async function setPeopleShown(
  storage: StoragePort,
  access: EventAccess,
  shown: PeopleShown,
  now: string,
): Promise<"saved" | "same" | "forbidden"> {
  if (access.participation.editTier !== "edit") return "forbidden";
  const before = access.event.peopleShown;
  if (before === shown) return "same";
  const eventId = access.event.id;
  await storage.batch([
    {
      sql: `UPDATE canonical_event SET people_shown = ?, revision = revision + 1, updated_at = ?
            WHERE id = ? AND people_shown = ?`,
      params: [shown, now, eventId, before],
    },
    {
      sql: `INSERT INTO change_log (canonical_event_id, revision, actor, source, diff, created_at)
            SELECT ?, (SELECT revision FROM canonical_event WHERE id = ?), ?, 'ui', ?, ?
            WHERE changes() = 1`,
      params: [
        eventId,
        eventId,
        access.participation.personId,
        JSON.stringify(diff({ guestList: before }, { guestList: shown })),
        now,
      ],
    },
  ]);
  return "saved";
}

/**
 * Bringing someone (DESIGN §10 rc69): whether those coming may add people themselves, suggest
 * them for an editor to invite, or neither. Its editors set it; an edit everyone on it sees in
 * the history ("bringing" is a status), as `setPeopleShown`.
 */
export async function setBringing(
  storage: StoragePort,
  access: EventAccess,
  bringing: Bringing,
  now: string,
): Promise<"saved" | "same" | "forbidden"> {
  if (access.participation.editTier !== "edit") return "forbidden";
  const before = access.event.bringing;
  if (before === bringing) return "same";
  const eventId = access.event.id;
  await storage.batch([
    {
      sql: `UPDATE canonical_event SET bringing = ?, revision = revision + 1, updated_at = ?
            WHERE id = ? AND bringing = ?`,
      params: [bringing, now, eventId, before],
    },
    {
      sql: `INSERT INTO change_log (canonical_event_id, revision, actor, source, diff, created_at)
            SELECT ?, (SELECT revision FROM canonical_event WHERE id = ?), ?, 'ui', ?, ?
            WHERE changes() = 1`,
      params: [
        eventId,
        eventId,
        access.participation.personId,
        JSON.stringify(diff({ bringing: before }, { bringing })),
        now,
      ],
    },
  ]);
  return "saved";
}

/** rc69: a line instead of Busy is at most as long as a title. */
export const busyLineSchema = z
  .string()
  .trim()
  .max(200, "Keep it to 200 characters.")
  .transform((v) => (v === "" ? null : v));

/**
 * The event's line, shown instead of "Busy" to those who see only busy time (DESIGN §10 rc69
 * *A line instead of Busy*). Its editors set it; null takes it away. An edit everyone may see
 * the result of, so a revision and a history entry, as `setVerified` (the history shows it to
 * those who see the title, `partOfField`). The revision also moves every copy in Google and
 * every feed, whose summary it is. Saving the same line again writes nothing.
 */
export async function setBusyLine(
  storage: StoragePort,
  access: EventAccess,
  line: string | null,
  now: string,
): Promise<"saved" | "same" | "forbidden"> {
  if (access.participation.editTier !== "edit") return "forbidden";
  const before = access.event.busyLine;
  if (before === line) return "same";
  const eventId = access.event.id;
  await storage.batch([
    {
      // Only over the line this page was drawn with, so two editors can't silently overwrite.
      sql: `UPDATE canonical_event SET busy_line = ?, revision = revision + 1, updated_at = ?
            WHERE id = ? AND busy_line IS ?`,
      params: [line, now, eventId, before],
    },
    {
      sql: `INSERT INTO change_log (canonical_event_id, revision, actor, source, diff, created_at)
            SELECT ?, (SELECT revision FROM canonical_event WHERE id = ?), ?, 'ui', ?, ?
            WHERE changes() = 1`,
      params: [
        eventId,
        eventId,
        access.participation.personId,
        JSON.stringify(diff({ line: before }, { line })),
        now,
      ],
    },
  ]);
  return "saved";
}

/** The event IF the person takes part in it; null for "missing" and "not yours" alike. */
export async function findEventForParticipant(
  storage: StoragePort,
  eventId: string,
  personId: string,
): Promise<EventAccess | null> {
  const rows = await storage.query({
    sql: `SELECT ${EVENT_COLUMNS}, ${INHERITED_EMOJI}, ${PARTICIPATION_COLUMNS}
          FROM canonical_event e JOIN event_participation ep ON ep.canonical_event_id = e.id
          WHERE e.id = ? AND ep.person_id = ? AND ${PARTY_RULE}`,
    params: [eventId, personId],
  });
  if (rows[0] === undefined) return null;
  return toAccess(rows[0]);
}

/**
 * The events a question's accepted options became, as this person is on each (DESIGN §10 rc73),
 * soonest first: only while scheduled — one cancelled or deleted asks nothing — and only those
 * they still take part in and may see. For a member of the question, or a link that is one's.
 */
export async function listAgreedEventsFor(
  storage: StoragePort,
  threadId: string,
  personId: string,
): Promise<EventAccess[]> {
  const rows = await storage.query({
    sql: `SELECT ${EVENT_COLUMNS}, ${INHERITED_EMOJI}, ${PARTICIPATION_COLUMNS}
          FROM canonical_event e JOIN event_participation ep ON ep.canonical_event_id = e.id
          WHERE ep.person_id = ? AND ep.visibility <> 'HIDDEN' AND e.status = 'scheduled'
            AND e.deleted_at IS NULL
            AND e.id IN (SELECT pe.canonical_event_id FROM plan_event pe
                           JOIN plan p ON p.id = pe.plan_id
                         WHERE p.thread_id = ? AND p.status = 'accepted')
          ORDER BY e.start_local, e.id`,
    params: [personId, threadId],
  });
  return rows.map(toAccess);
}

/**
 * A group page's events, soonest first (DESIGN rc15): those this person takes part in
 * that were created from this group (`group_id`, provenance), and any other they share
 * with at least one other current member — an event made by email with the same people
 * is here too. Not a feed of "the group's events": joining a group never adds you to
 * its earlier events, and an event you aren't on is never listed.
 *
 * Who else takes part is part of an event's `participants`, which not every tier may
 * see (WORKFLOWS US-6). So the shared-with-members rule applies only at FULL: the list
 * never tells a viewer about a member they couldn't see on the event's own page.
 *
 * Each WITH this person's participation, to render at their own tier.
 */
export async function listGroupEvents(
  storage: StoragePort,
  membership: GroupMembership,
  personId: string,
): Promise<EventAccess[]> {
  const rows = await storage.query({
    sql: `SELECT ${EVENT_COLUMNS}, ${INHERITED_EMOJI}, ${PARTICIPATION_COLUMNS}
          FROM canonical_event e JOIN event_participation ep ON ep.canonical_event_id = e.id
          WHERE ep.person_id = ? AND ep.visibility <> 'HIDDEN' AND ${PARTY_RULE}
            AND (e.group_id = ? OR (ep.visibility = 'FULL'
              AND EXISTS (SELECT 1 FROM event_participation o
                            JOIN group_member m ON m.person_id = o.person_id AND m.group_id = ?
                          WHERE o.canonical_event_id = e.id AND o.person_id <> ?)))
          ORDER BY e.start_local, e.id`,
    params: [personId, membership.group.id, membership.group.id, personId],
  });
  return rows.map(toAccess);
}

/**
 * Of the events made from a group, those `organizerId` may take `personId` off (DESIGN §10 rc80):
 * what removeParticipant allows, on events whose people they see. Each with the organizer's own
 * participation, in start order; the caller leaves out what is over.
 */
export async function eventsToRemoveFrom(
  storage: StoragePort,
  of: { readonly groupId: string; readonly organizerId: string; readonly personId: string },
): Promise<EventAccess[]> {
  const rows = await storage.query({
    sql: `SELECT ${EVENT_COLUMNS}, ${INHERITED_EMOJI}, ${PARTICIPATION_COLUMNS}
          FROM canonical_event e
            JOIN event_participation ep ON ep.canonical_event_id = e.id AND ep.person_id = ?
            JOIN event_participation them ON them.canonical_event_id = e.id AND them.person_id = ?
          WHERE e.group_id = ? AND ep.edit_tier = 'edit' AND ep.visibility = 'FULL' AND ${PARTY_RULE}
            AND e.owner_id <> them.person_id AND e.verified_at IS NULL
            AND e.status IN ('scheduled', 'proposed')
            AND NOT (e.status = 'proposed' AND them.response_kind = 'accept')
          ORDER BY e.start_local, e.id`,
    params: [of.organizerId, of.personId, of.groupId],
  });
  return rows.map(toAccess);
}

/**
 * Every event this person takes part in, at any visibility but HIDDEN, soonest first —
 * "Your events" (DESIGN rc15). The event is the primary object: this does not go
 * through groups, so an event someone was added to directly is here too. Each comes
 * WITH the person's participation, to render at their own tier.
 */
export async function listEventsFor(
  storage: StoragePort,
  personId: string,
): Promise<EventAccess[]> {
  const rows = await storage.query({
    sql: `SELECT ${EVENT_COLUMNS}, ${INHERITED_EMOJI}, ${PARTICIPATION_COLUMNS}
          FROM canonical_event e JOIN event_participation ep ON ep.canonical_event_id = e.id
          WHERE ep.person_id = ? AND ep.visibility <> 'HIDDEN' AND ${PARTY_RULE}
          ORDER BY e.start_local, e.id`,
    params: [personId],
  });
  return rows.map(toAccess);
}

/** Fields whose change alters someone's plans (DESIGN §10 rc13): not title, not notes. */
const MATERIAL_FIELDS: ReadonlySet<string> = new Set([
  "rrule",
  "skipped", // rc79: one date of it, skipped or put back
  "startLocal",
  "endLocal",
  "tzid",
  "allDay",
  "location",
]);

export function isMaterial(change: Diff): boolean {
  return Object.keys(change).some((field) => MATERIAL_FIELDS.has(field));
}

/** rc84: an emoji alone marks the event and changes nothing of it; one with a new name is an edit. */
const isMark = (change: Diff): boolean => Object.keys(change).every((field) => field === "emoji");

/**
 * What a mark sets besides, in the UPDATE that writes its revision (DESIGN §10 *A picture and an
 * emoji*): it isn't an edit, so an event still following its source (rc59) goes on following it.
 */
export const STILL_FOLLOWS = `, followed_until = CASE WHEN followed_until = CAST(revision AS TEXT)
  THEN CAST(revision + 1 AS TEXT) ELSE followed_until END`;

/**
 * After a mark's line in the history, when that was written: the changes someone suggested to the
 * event as it was just before wait on it as it is now, and can still be accepted (proposal.ts). One
 * that leaves the emoji alone takes the new one, or accepting it would put the old one back; one
 * that suggests an emoji of its own keeps that. One the mark has done already has nothing left to
 * change, and is left behind. A picture (cover.ts) is in no suggestion, so each waits as it is.
 */
export function carrySuggestions(
  eventId: string,
  emoji: { readonly before: string | null; readonly now: EventFields } | null = null,
): SqlStatement {
  if (emoji === null)
    return {
      sql: `UPDATE event_change_proposal SET base_revision = base_revision + 1
            WHERE canonical_event_id = ? AND status = 'pending'
              AND base_revision = (SELECT revision - 1 FROM canonical_event WHERE id = ?)
              AND changes() = 1`,
      params: [eventId, eventId],
    };
  return {
    sql: `UPDATE event_change_proposal
          SET base_revision = base_revision + 1,
              fields = CASE WHEN json_extract(fields, '$.emoji') IS ?
                THEN json_set(fields, '$.emoji', ?) ELSE fields END
          WHERE canonical_event_id = ? AND status = 'pending' AND fields <> ?
            AND base_revision = (SELECT revision - 1 FROM canonical_event WHERE id = ?)
            AND changes() = 1`,
    params: [emoji.before, emoji.now.emoji, eventId, JSON.stringify(emoji.now), eventId],
  };
}

export type EditResult =
  | { readonly kind: "updated"; readonly event: CanonicalEvent }
  | { readonly kind: "unchanged" }
  | { readonly kind: "forbidden" }
  | { readonly kind: "conflict" };

/**
 * The statements of one optimistic field edit, in order:
 *   UPDATE … SET …, revision = revision + 1 WHERE id = ? AND revision = expected [AND gate]
 *   INSERT INTO change_log … SELECT … WHERE changes() = 1
 *   …`afterLog`, each of which must itself be guarded by changes() = 1
 *   a material change's reack, guarded the same way; or, for an emoji alone, the suggestions
 *   still waiting, carried along
 * so every statement after the first happens exactly when the edit did. Shared by a
 * direct edit and an accepted change proposal (proposal.ts).
 */
export function fieldEditStatements(input: {
  readonly eventId: string;
  readonly expected: number;
  readonly fields: EventFields;
  readonly change: Diff;
  readonly actorId: string;
  readonly now: string;
  readonly gate?: SqlStatement;
  readonly afterLog?: readonly SqlStatement[];
  /** Where the change was made: here, or in a person's Google calendar (rc53). */
  readonly source?: ChangeSource;
}): SqlStatement[] {
  const { fields } = input;
  return [
    {
      sql: `UPDATE canonical_event SET title = ?, description = ?, location = ?, all_day = ?,
              start_local = ?, end_local = ?, tzid = ?, rrule = ?, emoji = ?,
              revision = revision + 1, updated_at = ?${isMark(input.change) ? STILL_FOLLOWS : ""}
            WHERE id = ? AND revision = ?${input.gate === undefined ? "" : ` AND ${input.gate.sql}`}`,
      params: [
        fields.title,
        fields.description,
        fields.location,
        fields.allDay ? 1 : 0,
        fields.startLocal,
        fields.endLocal,
        fields.tzid,
        fields.rrule,
        fields.emoji,
        input.now,
        input.eventId,
        input.expected,
        ...(input.gate?.params ?? []),
      ],
    },
    {
      sql: `INSERT INTO change_log (canonical_event_id, revision, actor, source, diff, created_at)
            SELECT ?, ?, ?, ?, ?, ? WHERE changes() = 1`,
      params: [
        input.eventId,
        input.expected + 1,
        input.actorId,
        input.source ?? "ui",
        JSON.stringify(input.change),
        input.now,
      ],
    },
    ...(input.afterLog ?? []),
    // A material change (time, date, place — DESIGN §10 rc13) asks everyone who had
    // agreed or acknowledged to look again. Guarded by changes() on the statement before,
    // so it happens exactly when the edit did.
    ...(isMaterial(input.change) ? [reackStatement(input.eventId)] : []),
    ...(isMark(input.change)
      ? [
          carrySuggestions(input.eventId, {
            before: input.change.emoji?.before?.toString() ?? null,
            now: fields,
          }),
        ]
      : []),
  ];
}

/** Everyone who had agreed or acknowledged is asked to look again, if the statement before wrote. */
export const reackStatement = (eventId: string): SqlStatement => ({
  sql: `UPDATE event_participation SET response_state = 'reack'
        WHERE canonical_event_id = ? AND response_state IN ('accepted', 'acknowledged')
          AND changes() = 1`,
  params: [eventId],
});

/**
 * Edit an event's fields, optimistically: only if nobody else changed it since the
 * caller read it (`access.event.revision`).
 *
 * One batch (fieldEditStatements), whose first two statements are:
 *   UPDATE … SET …, revision = revision + 1 WHERE id = ? AND revision = expected
 *   INSERT INTO change_log … SELECT … WHERE changes() = 1
 * The guard on the insert matters: without it, an UPDATE that matched nothing (someone
 * else got there first) could still write a log row for a change that never happened.
 * And if a rival DID write revision expected+1, change_log's UNIQUE(event, revision)
 * rejects ours and the batch rolls back. Either way the caller learns of the conflict
 * by reading back whose row sits at expected+1.
 *
 * An empty diff is a no-op: no revision bump, no log row (§11 idempotency).
 */
export async function editEvent(
  storage: StoragePort,
  access: EventAccess,
  input: {
    readonly fields: EventFieldsInput;
    readonly actorId: string;
    readonly now: string;
    /**
     * The revision the person SAW — carried in the edit form. Defaults to the access's
     * own revision, which is only right when the read and the write are one action. For
     * a form, checking against a revision re-read at save time would let two people
     * editing at once silently overwrite each other: each would pass the check.
     */
    readonly expectedRevision?: number;
  },
): Promise<EditResult> {
  // Only `edit` changes directly; `propose` makes a change proposal (proposal.ts).
  if (access.participation.editTier !== "edit") return { kind: "forbidden" };
  // A poll's time is decided by confirming a candidate (poll.ts), not by editing a
  // placeholder; changing candidates is slice 2E. A confirm that lands between this
  // check and the write bumps the revision, so the optimistic guard still catches it.
  if (access.event.status === "proposed") return { kind: "forbidden" };

  const fields = eventFieldsSchema.parse({ emoji: access.event.emoji, ...input.fields });
  const change = diff(flatten(access.event), flatten(fields));
  if (Object.keys(change).length === 0) return { kind: "unchanged" };

  const expected = input.expectedRevision ?? access.event.revision;
  const next = expected + 1;
  try {
    await storage.batch(
      fieldEditStatements({
        eventId: access.event.id,
        expected,
        fields,
        change,
        actorId: input.actorId,
        now: input.now,
      }),
    );
  } catch {
    // UNIQUE(event, revision): a rival committed revision `next` first.
    return { kind: "conflict" };
  }

  const written = await storage.query({
    sql: "SELECT actor, diff FROM change_log WHERE canonical_event_id = ? AND revision = ?",
    params: [access.event.id, next],
  });
  const row = written[0];
  if (row === undefined || row.actor !== input.actorId || row.diff !== JSON.stringify(change)) {
    return { kind: "conflict" };
  }
  return {
    kind: "updated",
    event: {
      ...access.event,
      ...fields,
      exdates: exdatesOf(JSON.stringify(access.event.exdates), fields),
      revision: next,
      updatedAt: input.now,
    },
  };
}

/** Where a change was made (rc53): here, or in a person's Google calendar. */
export type ChangeSource = "ui" | "inbound_sync";

export interface HistoryEntry {
  readonly revision: number;
  /** "inbound_sync": made in the actor's Google calendar and taken in (rc53). */
  readonly source: string;
  readonly actorId: string;
  /** As the event's people see the actor (DESIGN §10 rc21); null when it wasn't a person. */
  readonly actor: Shown | null;
  /** When this revision was an accepted change proposal: who proposed it (proposal.ts). */
  readonly proposedBy: Shown | null;
  /** rc69: their id, so a page that may not name them can say "someone" instead. */
  readonly proposedById: string | null;
  readonly change: Diff;
  readonly at: string;
}

const historyRowSchema = z.object({
  revision: z.number(),
  actor: z.string(),
  email: z.string().nullable(),
  display_name: z.string().nullable(),
  handle: z.string().nullable(),
  show_email: z.number().nullable(),
  added_by: z.string().nullable(),
  proposer_id: z.string().nullable(),
  proposer_email: z.string().nullable(),
  proposer_display_name: z.string().nullable(),
  proposer_handle: z.string().nullable(),
  proposer_show_email: z.number().nullable(),
  proposer_added_by: z.string().nullable(),
  source: z.string(),
  diff: z.string(),
  created_at: z.string(),
});

const diffSchema = z.record(
  z.string(),
  z.object({
    before: z.union([z.string(), z.number(), z.null()]),
    after: z.union([z.string(), z.number(), z.null()]),
  }),
);

/** Who changed what, newest first — for someone with proven access. */
export async function listHistory(
  storage: StoragePort,
  access: EventAccess,
): Promise<HistoryEntry[]> {
  const rows = await storage.query({
    // An accepted proposal is applied only at its base revision, so it IS revision
    // base_revision + 1 — exactly one per revision, no extra column needed.
    sql: `SELECT c.revision, c.actor, p.email, ${nameOnEvent("ap", "p")} AS display_name,
                 ${handleOnceOnEvent("ap", "c.canonical_event_id", "c.actor")} AS handle, ${shownEmailSql("ap")} AS show_email,
                 ap.added_by, ecp.proposed_by AS proposer_id, pp.email AS proposer_email,
                 ${nameOnEvent("xp", "pp")} AS proposer_display_name,
                 ${handleOnceOnEvent("xp", "c.canonical_event_id", "ecp.proposed_by")} AS proposer_handle,
                 ${shownEmailSql("xp")} AS proposer_show_email,
                 xp.added_by AS proposer_added_by, c.source, c.diff, c.created_at
          FROM change_log c LEFT JOIN person p ON p.id = c.actor
            LEFT JOIN event_participation ap
              ON ap.canonical_event_id = c.canonical_event_id AND ap.person_id = c.actor
            LEFT JOIN event_change_proposal ecp ON ecp.canonical_event_id = c.canonical_event_id
              AND ecp.status = 'accepted' AND ecp.base_revision + 1 = c.revision
            LEFT JOIN person pp ON pp.id = ecp.proposed_by
            LEFT JOIN event_participation xp
              ON xp.canonical_event_id = c.canonical_event_id AND xp.person_id = ecp.proposed_by
          WHERE c.canonical_event_id = ?
          ORDER BY c.revision DESC`,
    params: [access.event.id],
  });
  return rows.map((row) => {
    const r = historyRowSchema.parse(row);
    return {
      revision: r.revision,
      source: r.source,
      actorId: r.actor,
      actor:
        r.email === null
          ? null
          : shownAs(
              r.actor,
              {
                email: r.email,
                display_name: r.display_name,
                handle: r.handle,
                show_email: r.show_email,
                added_by: r.added_by,
              },
              access.event.id,
              access.participation.personId,
            ),
      proposedById: r.proposer_id,
      proposedBy:
        r.proposer_id === null || r.proposer_email === null
          ? null
          : shownAs(
              r.proposer_id,
              {
                email: r.proposer_email,
                display_name: r.proposer_display_name,
                handle: r.proposer_handle,
                show_email: r.proposer_show_email,
                added_by: r.proposer_added_by,
              },
              access.event.id,
              access.participation.personId,
            ),
      change: diffSchema.parse(JSON.parse(r.diff)),
      at: r.created_at,
    };
  });
}

/**
 * An event's fields as they were at `revision` (rc53): what a copy made then holds. Worked
 * back from the event now by undoing, newest first, every logged change after it, so no
 * second copy of an event's fields is kept. A revision at or past the current one is the
 * event as it is.
 */
export async function fieldsAtRevision(
  storage: StoragePort,
  event: CanonicalEvent,
  revision: number,
): Promise<EventFields> {
  const rows = await storage.query({
    sql: `SELECT diff FROM change_log WHERE canonical_event_id = ? AND revision > ?
          ORDER BY revision DESC`,
    params: [event.id, revision],
  });
  const flat = flatten(event);
  for (const row of rows) {
    const change = diffSchema.parse(JSON.parse(z.object({ diff: z.string() }).parse(row).diff));
    for (const [field, { before }] of Object.entries(change))
      if (field in flat) flat[field] = before;
  }
  const text = (v: string | number | null | undefined): string | null =>
    typeof v === "string" ? v : null;
  return {
    title: text(flat.title) ?? event.title,
    emoji: text(flat.emoji),
    description: text(flat.description ?? null),
    location: text(flat.location ?? null),
    allDay: flat.allDay === 1,
    startLocal: text(flat.startLocal) ?? event.startLocal,
    endLocal: text(flat.endLocal) ?? event.endLocal,
    tzid: text(flat.tzid ?? null),
    rrule: text(flat.rrule ?? null),
  };
}

// --- Lifecycle transitions (WORKFLOWS §5, DESIGN §10 rc13) ------------------------------

/**
 * The two statements every lifecycle transition ends with: flip the status — only from
 * `from`, only if `gate` — and log it, attributed, only if the flip happened. When a
 * caller puts a statement before these (an answer being recorded), the flip is further
 * gated on THAT having changed a row: no answer recorded, no transition.
 */
export function transitionStatements(input: {
  readonly eventId: string;
  readonly from: EventStatus;
  readonly to: EventStatus;
  readonly actorId: string;
  readonly now: string;
  readonly afterPrevious: boolean;
  readonly gate?: SqlStatement;
}): SqlStatement[] {
  const change = diff({ status: input.from }, { status: input.to });
  return [
    {
      sql: `UPDATE canonical_event SET status = ?, revision = revision + 1, updated_at = ?
            WHERE id = ? AND status = ?${input.afterPrevious ? " AND changes() = 1" : ""}${
              input.gate === undefined ? "" : ` AND ${input.gate.sql}`
            }`,
      params: [input.to, input.now, input.eventId, input.from, ...(input.gate?.params ?? [])],
    },
    {
      sql: `INSERT INTO change_log (canonical_event_id, revision, actor, source, diff, created_at)
            SELECT ?, (SELECT revision FROM canonical_event WHERE id = ?), ?, 'ui', ?, ?
            WHERE changes() = 1`,
      params: [input.eventId, input.eventId, input.actorId, JSON.stringify(change), input.now],
    },
  ];
}

export type TransitionResult =
  | { readonly kind: "done"; readonly status: EventStatus }
  | { readonly kind: "forbidden" }
  | { readonly kind: "closed" };

async function currentStatus(storage: StoragePort, eventId: string): Promise<EventStatus> {
  const rows = await storage.query({
    sql: "SELECT status FROM canonical_event WHERE id = ?",
    params: [eventId],
  });
  return statusSchema.parse(rows[0]?.status);
}

async function runTransition(
  storage: StoragePort,
  access: EventAccess,
  from: EventStatus,
  to: EventStatus,
  input: { readonly actorId: string; readonly now: string },
): Promise<TransitionResult> {
  if (access.event.status !== from) return { kind: "closed" };
  await storage.batch(
    transitionStatements({ eventId: access.event.id, from, to, ...input, afterPrevious: false }),
  );
  const status = await currentStatus(storage, access.event.id);
  return status === to ? { kind: "done", status } : { kind: "closed" };
}

/** The creator takes back a proposal (or a poll) nobody has settled yet. */
export async function withdrawProposal(
  storage: StoragePort,
  access: EventAccess,
  input: { readonly now: string },
): Promise<TransitionResult> {
  if (access.event.ownerId !== access.participation.personId) return { kind: "forbidden" };
  return runTransition(storage, access, "proposed", "withdrawn", {
    actorId: access.participation.personId,
    now: input.now,
  });
}

/** Editors cancel a scheduled event, or restore a cancelled one (US-9), attributed. */
export async function setCancelled(
  storage: StoragePort,
  access: EventAccess,
  input: { readonly cancelled: boolean; readonly now: string },
): Promise<TransitionResult> {
  if (access.participation.editTier !== "edit") return { kind: "forbidden" };
  const [from, to]: [EventStatus, EventStatus] = input.cancelled
    ? ["scheduled", "cancelled"]
    : ["cancelled", "scheduled"];
  return runTransition(storage, access, from, to, {
    actorId: access.participation.personId,
    now: input.now,
  });
}

// --- Deleting (DESIGN §10 rc21 *Privacy basics*) ---------------------------------------

/**
 * Whether an event is over: its end, in its own zone, has passed. A series never is. An
 * all-day event has no zone (a floating date), so it is over once its last day has
 * ended everywhere — the last zone on Earth, UTC−12.
 */
export function isOver(event: CanonicalEvent, now: string): boolean {
  if (event.rrule !== null) return false;
  const end = Temporal.PlainDateTime.from(event.endLocal).toZonedDateTime(
    event.tzid ?? "Etc/GMT+12",
  );
  return Temporal.Instant.compare(end.toInstant(), Temporal.Instant.from(now)) <= 0;
}

export type DeleteEventResult =
  | { readonly kind: "deleted" }
  /** rc79 E2: nobody else was on it: gone from every page and calendar, and Undo brings it back. */
  | { readonly kind: "undoable" }
  | { readonly kind: "forbidden" }
  /** Still ahead and still on: cancel it first, so its people are told (rc13). */
  | { readonly kind: "upcoming" }
  /** Mirrored into a calendar still (MVP-4): hidden now, purged once the mirrors are gone. */
  | { readonly kind: "mirrored" }
  /** rc42: a verified event is removed for good only when everyone agrees (slice 6). */
  | { readonly kind: "verified" };

/** Whether this event may be deleted now, by this participant — for the page's buttons. */
export function canDelete(
  access: EventAccess,
  now: string,
): "deleted" | "forbidden" | "upcoming" | "verified" {
  if (access.participation.editTier !== "edit") return "forbidden";
  if (access.event.verifiedAt !== null) return "verified";
  const live = access.event.status === "scheduled" || access.event.status === "proposed";
  return live && !isOver(access.event, now) ? "upcoming" : "deleted";
}

/** Whether this person may delete it in one step (rc79 E2): theirs to edit, and nobody else on it. */
export async function deletesAlone(storage: StoragePort, access: EventAccess): Promise<boolean> {
  const { event, participation } = access;
  if (participation.editTier !== "edit" || event.verifiedAt !== null) return false;
  return nobodyElseOn(storage, event.id, participation.personId);
}

/**
 * Delete an event for everyone: any editor, once it's over or no longer on (§10 rc21); at any
 * time, with Undo, when nobody else is on it (rc79 E2).
 */
export async function deleteEvent(
  storage: StoragePort,
  access: EventAccess,
  now: string,
): Promise<DeleteEventResult> {
  const { event, participation } = access;
  if (
    (await deletesAlone(storage, access)) &&
    (await markDeletedAlone(storage, event.id, participation.personId, now))
  )
    return { kind: "undoable" };
  const allowed = canDelete(access, now);
  if (allowed !== "deleted") return { kind: allowed };
  const done = await purge(storage, "event", event.id, now);
  if (done.kind === "purged") return { kind: "deleted" };
  await markDeleted(storage, event.id, now);
  return { kind: "mirrored" };
}

/** How long this event is kept after it ends (DESIGN §10 rc21 *Retention*). */
export async function eventRetention(storage: StoragePort, access: EventAccess): Promise<number> {
  const rows = await storage.query({
    sql: "SELECT retain_days FROM canonical_event WHERE id = ?",
    params: [access.event.id],
  });
  return z.object({ retain_days: z.number() }).parse(rows[0]).retain_days;
}

/**
 * Its editors set an event's period (rc23). Not a change to the event: no revision, no
 * history line, no sync — and `updated_at` stays, since retention reads it as the day an
 * endless series was cancelled. False, and nothing written, below the edit tier.
 */
export async function setEventRetention(
  storage: StoragePort,
  access: EventAccess,
  days: number,
): Promise<"saved" | "forbidden" | "verified"> {
  if (access.participation.editTier !== "edit") return "forbidden";
  // rc42: on a verified event, keeping it shorter is removing it sooner — that needs
  // everyone (slice 6). Longer is anyone's who may edit it. Checked in the statement too.
  const verified = access.event.verifiedAt !== null;
  if (verified && days < (await eventRetention(storage, access))) return "verified";
  await storage.batch([
    {
      sql: `UPDATE canonical_event SET retain_days = ?
            WHERE id = ? AND (verified_at IS NULL OR retain_days <= ?)`,
      params: [days, access.event.id, days],
    },
  ]);
  return "saved";
}

// --- Everyone agrees (DESIGN §10 rc42 *Who really answered*) ---------------------------
//
// A verified event stays as the record: stopping verifying, removing it for good and
// keeping it for less long each need everyone on it to agree. Anyone on it may ask; each
// other person answers yes or no, by a link mailed to them or signed in. Any "no" ends the
// request, and it lapses after 14 days. Everyone who sees the event must have said yes,
// including someone added meanwhile; someone who left is no longer asked.

export const VERIFIED_REQUEST_TTL_MS = 14 * 24 * 60 * 60 * 1000;

export const requestKindSchema = z.enum(["unverify", "remove", "shorten"]);
export type RequestKind = z.infer<typeof requestKindSchema>;
export type RequestOutcome = "agreed" | "refused" | "lapsed";

export interface RequestAnswer {
  readonly personId: string;
  readonly shown: Shown;
  readonly answer: "yes" | "no";
  readonly via: "session" | "mailed";
  readonly at: string;
}

export interface VerifiedRequest {
  readonly id: string;
  readonly kind: RequestKind;
  /** For `shorten`: the period asked for. */
  readonly retainDays: number | null;
  readonly askedBy: Shown | null;
  readonly askedById: string | null;
  readonly askedAt: string;
  readonly expiresAt: string;
  /** Null while open. `lapsed` also for one past its time that nobody has closed yet. */
  readonly outcome: RequestOutcome | null;
  readonly closedAt: string | null;
  readonly answers: readonly RequestAnswer[];
  /** Who still has to say yes, while it is open. */
  readonly waitingFor: readonly { readonly personId: string; readonly shown: Shown }[];
}

/** A link to answer a request, to mail to one person; never stored raw. */
export interface RequestLink {
  readonly personId: string;
  readonly email: string;
  readonly visibility: EventAccess["participation"]["visibility"];
  readonly token: string;
}

export type AskResult =
  | {
      readonly kind: "asked";
      readonly requestId: string;
      readonly links: readonly RequestLink[];
      /** Set when nobody else had to agree, so it was decided at once. */
      readonly outcome: "agreed" | null;
    }
  | { readonly kind: "forbidden" }
  | { readonly kind: "not_verified" }
  /** Another request is still open. */
  | { readonly kind: "open" }
  /** `shorten` to a period that isn't shorter. */
  | { readonly kind: "invalid" };

/** The people who must say yes: everyone on it who can see it. */
const MUST_AGREE = `SELECT ep.person_id FROM event_participation ep
  WHERE ep.canonical_event_id = ? AND ep.visibility <> 'HIDDEN'`;

/** Close a request past its time as lapsed; the next request may then be asked. */
function lapseStatement(eventId: string, now: string): SqlStatement {
  return {
    sql: `UPDATE verified_request SET closed_at = expires_at, outcome = 'lapsed'
          WHERE canonical_event_id = ? AND closed_at IS NULL AND expires_at <= ?`,
    params: [eventId, now],
  };
}

/** Ask everyone on a verified event to agree. The asker's own yes is the asking. */
export async function askEveryone(
  storage: StoragePort,
  access: EventAccess,
  input: {
    readonly kind: RequestKind;
    readonly retainDays?: number;
    readonly now: string;
    readonly newId?: () => string;
    readonly newToken?: () => Promise<{ readonly token: string; readonly hash: string }>;
  },
): Promise<AskResult> {
  const { event, participation } = access;
  if (participation.visibility === "HIDDEN") return { kind: "forbidden" };
  if (event.verifiedAt === null) return { kind: "not_verified" };
  const retainDays = input.kind === "shorten" ? (input.retainDays ?? null) : null;
  if (
    input.kind === "shorten" &&
    (retainDays === null || retainDays >= (await eventRetention(storage, access)))
  )
    return { kind: "invalid" };
  const id = (input.newId ?? (() => uuidv7()))();
  const expiresAt = new Date(Date.parse(input.now) + VERIFIED_REQUEST_TTL_MS).toISOString();
  await storage.batch([
    lapseStatement(event.id, input.now),
    {
      sql: `INSERT INTO verified_request
              (id, canonical_event_id, kind, retain_days, asked_by, asked_at, expires_at)
            SELECT ?, ?, ?, ?, ?, ?, ?
            WHERE NOT EXISTS (SELECT 1 FROM verified_request
                              WHERE canonical_event_id = ? AND closed_at IS NULL)`,
      params: [
        id,
        event.id,
        input.kind,
        retainDays,
        participation.personId,
        input.now,
        expiresAt,
        event.id,
      ],
    },
    {
      sql: `INSERT INTO verified_request_answer (request_id, person_id, answer, answered_at, answered_via)
            SELECT ?, ?, 'yes', ?, 'session' WHERE EXISTS (SELECT 1 FROM verified_request WHERE id = ?)`,
      params: [id, participation.personId, input.now, id],
    },
  ]);
  const made = await storage.query({
    sql: "SELECT 1 AS ok FROM verified_request WHERE id = ?",
    params: [id],
  });
  if (made.length === 0) return { kind: "open" };

  const others = (
    await storage.query({
      sql: `SELECT ep.person_id, p.email, ep.visibility
            FROM event_participation ep JOIN person p ON p.id = ep.person_id
            WHERE ep.canonical_event_id = ? AND ep.visibility <> 'HIDDEN' AND ep.person_id <> ?
              AND p.erased_at IS NULL
            ORDER BY p.email`,
      params: [event.id, participation.personId],
    })
  ).map((r) =>
    z.object({ person_id: z.string(), email: z.string(), visibility: visibilitySchema }).parse(r),
  );
  const links: RequestLink[] = [];
  const statements: SqlStatement[] = [];
  for (const o of others) {
    const issued = await (input.newToken ?? issueToken)();
    statements.push({
      sql: `INSERT INTO verified_request_token (token_hash, request_id, person_id, expires_at)
            VALUES (?, ?, ?, ?)`,
      params: [issued.hash, id, o.person_id, expiresAt],
    });
    links.push({
      personId: o.person_id,
      email: o.email,
      visibility: o.visibility,
      token: issued.token,
    });
  }
  if (statements.length > 0) await storage.batch(statements);
  const outcome = await decide(storage, access, id, input.now);
  return { kind: "asked", requestId: id, links, outcome: outcome === "agreed" ? "agreed" : null };
}

export type AnswerRequestResult =
  | { readonly kind: "recorded"; readonly outcome: RequestOutcome | null }
  | { readonly kind: "forbidden" }
  /** Decided, lapsed, or not this event's. */
  | { readonly kind: "closed" };

/**
 * Answer a request yes or no: signed in, or by the link mailed to you — never a copied
 * link. A "no" ends it at once; the last yes decides it, and what was asked happens.
 */
export async function answerRequest(
  storage: StoragePort,
  access: EventAccess,
  input: {
    readonly requestId: string;
    readonly answer: "yes" | "no";
    readonly via: "session" | "mailed";
    readonly now: string;
  },
): Promise<AnswerRequestResult> {
  if (access.participation.visibility === "HIDDEN") return { kind: "forbidden" };
  const written = await storage.query({
    sql: `INSERT INTO verified_request_answer (request_id, person_id, answer, answered_at, answered_via)
          SELECT r.id, ?, ?, ?, ? FROM verified_request r
          WHERE r.id = ? AND r.canonical_event_id = ? AND r.closed_at IS NULL AND r.expires_at > ?
          ON CONFLICT (request_id, person_id) DO UPDATE
            SET answer = excluded.answer, answered_at = excluded.answered_at,
                answered_via = excluded.answered_via
          RETURNING request_id`,
    params: [
      access.participation.personId,
      input.answer,
      input.now,
      input.via,
      input.requestId,
      access.event.id,
      input.now,
    ],
  });
  if (written.length === 0) return { kind: "closed" };
  return { kind: "recorded", outcome: await decide(storage, access, input.requestId, input.now) };
}

/**
 * Close the request if it is decided, and do what it asked. Each close is one guarded
 * UPDATE, so two last answers at once decide it once. Removing for good follows its close:
 * the event and everything under it go together (purge), unless its copies are still in a
 * calendar, as for any deletion (rc21).
 */
async function decide(
  storage: StoragePort,
  access: EventAccess,
  requestId: string,
  now: string,
): Promise<RequestOutcome | null> {
  const eventId = access.event.id;
  const refused = await storage.query({
    sql: `UPDATE verified_request SET closed_at = ?, outcome = 'refused'
          WHERE id = ? AND closed_at IS NULL
            AND EXISTS (SELECT 1 FROM verified_request_answer WHERE request_id = ? AND answer = 'no')
          RETURNING id`,
    params: [now, requestId, requestId],
  });
  if (refused.length > 0) return "refused";
  const agreed = await storage.query({
    sql: `UPDATE verified_request SET closed_at = ?, outcome = 'agreed'
          WHERE id = ? AND closed_at IS NULL
            AND NOT EXISTS (${MUST_AGREE} AND NOT EXISTS (
              SELECT 1 FROM verified_request_answer a
              WHERE a.request_id = ? AND a.person_id = ep.person_id AND a.answer = 'yes'))
          RETURNING kind, retain_days, asked_by`,
    params: [now, requestId, eventId, requestId],
  });
  const row = agreed[0];
  if (row === undefined) return null;
  const r = z
    .object({
      kind: requestKindSchema,
      retain_days: z.number().nullable(),
      asked_by: z.string().nullable(),
    })
    .parse(row);
  switch (r.kind) {
    case "unverify":
      await storage.batch([
        {
          sql: `UPDATE canonical_event SET verified_at = NULL, revision = revision + 1, updated_at = ?
                WHERE id = ? AND verified_at IS NOT NULL`,
          params: [now, eventId],
        },
        {
          sql: `INSERT INTO change_log (canonical_event_id, revision, actor, source, diff, created_at)
                SELECT ?, (SELECT revision FROM canonical_event WHERE id = ?), ?, 'ui', ?, ?
                WHERE changes() = 1`,
          params: [
            eventId,
            eventId,
            r.asked_by ?? access.participation.personId,
            JSON.stringify(diff({ verified: 1 }, { verified: 0 })),
            now,
          ],
        },
      ]);
      break;
    case "shorten":
      await storage.batch([
        {
          sql: "UPDATE canonical_event SET retain_days = ? WHERE id = ?",
          params: [r.retain_days ?? DEFAULT_RETAIN, eventId],
        },
      ]);
      break;
    case "remove":
      await purge(storage, "event", eventId, now);
      break;
    default: {
      const unreachable: never = r.kind;
      return unreachable;
    }
  }
  return "agreed";
}

const DEFAULT_RETAIN = 365;

const requestRowSchema = z.object({
  id: z.string(),
  kind: requestKindSchema,
  retain_days: z.number().nullable(),
  asked_by: z.string().nullable(),
  asked_at: z.string(),
  expires_at: z.string(),
  closed_at: z.string().nullable(),
  outcome: z.enum(["agreed", "refused", "lapsed"]).nullable(),
  email: z.string().nullable(),
  display_name: z.string().nullable(),
  handle: z.string().nullable(),
  show_email: z.number().nullable(),
  added_by: z.string().nullable(),
});

const requestAnswerRowSchema = z.object({
  request_id: z.string(),
  person_id: z.string(),
  answer: z.enum(["yes", "no"]),
  answered_via: z.enum(["session", "mailed"]),
  answered_at: z.string(),
  email: z.string(),
  display_name: z.string().nullable(),
  handle: z.string().nullable(),
  show_email: z.number().nullable(),
  added_by: z.string().nullable(),
});

/** Every request on this event, oldest first, with its answers; for its page and history. */
export async function listVerifiedRequests(
  storage: StoragePort,
  access: EventAccess,
  now: string,
): Promise<VerifiedRequest[]> {
  if (access.participation.visibility === "HIDDEN") return [];
  const eventId = access.event.id;
  const viewer = access.participation.personId;
  const requests = (
    await storage.query({
      sql: `SELECT r.id, r.kind, r.retain_days, r.asked_by, r.asked_at, r.expires_at, r.closed_at,
              r.outcome, p.email, ${nameOnEvent("ep", "p")} AS display_name,
                 ${handleOnceOnEvent("ep", "r.canonical_event_id", "r.asked_by")} AS handle, ${shownEmailSql("ep")} AS show_email,
              ep.added_by
            FROM verified_request r LEFT JOIN person p ON p.id = r.asked_by
              LEFT JOIN event_participation ep
                ON ep.canonical_event_id = r.canonical_event_id AND ep.person_id = r.asked_by
            WHERE r.canonical_event_id = ? ORDER BY r.asked_at, r.id`,
      params: [eventId],
    })
  ).map((row) => requestRowSchema.parse(row));
  const answers = (
    await storage.query({
      sql: `SELECT a.request_id, a.person_id, a.answer, a.answered_via, a.answered_at,
              p.email, ${nameOnEvent("ep", "p")} AS display_name,
                 ${handleOnceOnEvent("ep", "r.canonical_event_id", "a.person_id")} AS handle, ${shownEmailSql("ep")} AS show_email, ep.added_by
            FROM verified_request_answer a
              JOIN verified_request r ON r.id = a.request_id
              JOIN person p ON p.id = a.person_id
              LEFT JOIN event_participation ep
                ON ep.canonical_event_id = r.canonical_event_id AND ep.person_id = a.person_id
            WHERE r.canonical_event_id = ? ORDER BY a.answered_at, a.person_id`,
      params: [eventId],
    })
  ).map((row) => requestAnswerRowSchema.parse(row));
  const waiting = (
    await storage.query({
      sql: `SELECT ep.person_id, p.email, ${nameOnEvent("ep", "p")} AS display_name, ep.handle, ${shownEmailSql("ep")} AS show_email,
              ep.added_by
            FROM event_participation ep JOIN person p ON p.id = ep.person_id
            WHERE ep.canonical_event_id = ? AND ep.visibility <> 'HIDDEN'
            ORDER BY ep.created_at, ep.person_id`,
      params: [eventId],
    })
  ).map((row) => shownRowSchema.extend({ person_id: z.string() }).parse(row));
  return requests.map((r) => {
    const mine = answers.filter((a) => a.request_id === r.id);
    const open = r.closed_at === null && r.expires_at > now;
    return {
      id: r.id,
      kind: r.kind,
      retainDays: r.retain_days,
      askedById: r.asked_by,
      askedBy:
        r.asked_by === null || r.email === null
          ? null
          : shownAs(r.asked_by, { ...r, email: r.email }, eventId, viewer),
      askedAt: r.asked_at,
      expiresAt: r.expires_at,
      closedAt: r.closed_at ?? (open ? null : r.expires_at),
      outcome: r.outcome ?? (open ? null : "lapsed"),
      answers: mine.map((a) => ({
        personId: a.person_id,
        shown: shownAs(a.person_id, a, eventId, viewer),
        answer: a.answer,
        via: a.answered_via,
        at: a.answered_at,
      })),
      waitingFor: open
        ? waiting
            .filter((w) => !mine.some((a) => a.person_id === w.person_id && a.answer === "yes"))
            .map((w) => ({
              personId: w.person_id,
              shown: shownAs(w.person_id, w, eventId, viewer),
            }))
        : [],
    };
  });
}

/** The request and the person a mailed request link is for, or null. Read-only. */
export async function resolveRequestLink(
  storage: StoragePort,
  token: string,
  now: string,
): Promise<{ readonly access: EventAccess; readonly requestId: string } | null> {
  if (token === "") return null;
  const rows = await storage.query({
    sql: `SELECT t.request_id, t.person_id, r.canonical_event_id
          FROM verified_request_token t JOIN verified_request r ON r.id = t.request_id
          WHERE t.token_hash = ? AND t.expires_at > ? AND r.canonical_event_id IS NOT NULL`,
    params: [await hashToken(token), now],
  });
  if (rows[0] === undefined) return null;
  const r = z
    .object({ request_id: z.string(), person_id: z.string(), canonical_event_id: z.string() })
    .parse(rows[0]);
  const access = await findEventForParticipant(storage, r.canonical_event_id, r.person_id);
  if (access === null || access.participation.visibility === "HIDDEN") return null;
  return { access, requestId: r.request_id };
}
