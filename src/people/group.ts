// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import type { SqlStatement, StoragePort } from "../db/port.js";
import { emojiSchema } from "../emoji.js";
import { uuidv7 } from "../ids.js";
import { collect } from "../privacy/purge.js";
import { type AccountLimits, counted } from "./limits.js";
import { type Shown, shownAs, shownRowSchema } from "./person.js";
import { keepWithoutPicture, MEMBER_PICTURE_ID } from "./picture.js";

/**
 * What a person may change, and what they see (DESIGN §10 rc7). Here, with a group member's
 * defaults, and not with invites: participation.ts needs them too, and importing invites
 * from there closed an import cycle (invite → suppression → erasure → event →
 * participation → invite) that left these undefined when invites loaded first.
 */
export const editTierSchema = z.enum(["edit", "propose", "view"]);
export const visibilitySchema = z.enum(["FULL", "DETAILS", "BUSY", "HIDDEN"]);
export type EditTier = z.infer<typeof editTierSchema>;
export type Visibility = z.infer<typeof visibilitySchema>;

/** rc69: who sees who's coming — everyone on the event, those who answered, or only editors. */
export const peopleShownSchema = z.enum(["everyone", "answered", "editors"]);
export type PeopleShown = z.infer<typeof peopleShownSchema>;

/** rc69: bringing someone — anyone coming may, guests suggest and editors approve, or off. */
export const bringingSchema = z.enum(["anyone", "suggest", "off"]);
export type Bringing = z.infer<typeof bringingSchema>;

/** rc69: how an event goes into your own calendar — as your tier shows it, as a line, or Busy. */
export const calendarAsSchema = z.enum(["as_is", "line", "busy"]);
export type CalendarAs = z.infer<typeof calendarAsSchema>;

/**
 * rc69 (DESIGN §10 *In my calendar as*): your default for how this group's events go into your
 * own feed and Google calendar, and your line for them ("Rehearsal"). Null `as` is as your tier
 * shows them. Yours only: nobody else's view changes, and it is no edit of any event.
 */
export async function setGroupCalendarAs(
  storage: StoragePort,
  groupId: string,
  personId: string,
  as: CalendarAs | null,
  line: string | null,
): Promise<void> {
  await storage.batch([
    {
      sql: "UPDATE group_member SET calendar_as = ?, own_line = ? WHERE group_id = ? AND person_id = ?",
      params: [as, line, groupId, personId],
    },
  ]);
}

/** Your default for a group's events in your own calendar (rc69); nulls when you set none. */
export async function groupCalendarAs(
  storage: StoragePort,
  groupId: string,
  personId: string,
): Promise<{ readonly as: CalendarAs | null; readonly line: string | null }> {
  const rows = await storage.query({
    sql: "SELECT calendar_as, own_line FROM group_member WHERE group_id = ? AND person_id = ?",
    params: [groupId, personId],
  });
  const r = z
    .object({ calendar_as: calendarAsSchema.nullable(), own_line: z.string().nullable() })
    .optional()
    .parse(rows[0]);
  return { as: r?.calendar_as ?? null, line: r?.own_line ?? null };
}

// Groups (MVP-1 slice D): a reusable set of people — a household, a D&D table.
//
// AUTHORIZATION LIVES HERE, not in the routes: the only way to read a group is
// findGroupForMember(groupId, personId), which answers null both for "no such group"
// and "not your group". A route cannot forget the membership check, because there is
// no unchecked read to call (§13: an IDOR is an authorization bug, not a styling one).

export type GroupRole = "organizer" | "member";

export interface Group {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
}

export interface GroupMembership {
  readonly group: Group;
  readonly role: GroupRole;
}

export interface GroupSummary extends Group {
  readonly role: GroupRole;
  readonly memberCount: number;
}

export interface GroupMemberView {
  readonly personId: string;
  /** As the other members see them (DESIGN §10 rc21): a handle, an address only if shown. */
  readonly shown: Shown;
  readonly role: GroupRole;
}

const MAX_NAME = 80;

/** Trimmed, 1–80 characters. Throws with a user-presentable reason. */
export function normalizeGroupName(raw: string): string {
  const name = raw.trim().replace(/\s+/g, " ");
  if (name.length === 0) throw new Error("Give the group a name.");
  if (name.length > MAX_NAME) throw new Error(`Keep the name under ${MAX_NAME} characters.`);
  return name;
}

const roleSchema = z.enum(["organizer", "member"]);

/** Create a group; its creator becomes its organizer — atomically, in one batch. */
export async function createGroup(
  storage: StoragePort,
  input: {
    readonly name: string;
    readonly creatorId: string;
    readonly now: string;
    readonly newId?: () => string;
    /** rc80: how many a day; absent, it isn't counted. */
    readonly limits?: AccountLimits | undefined;
  },
): Promise<Group> {
  const name = normalizeGroupName(input.name);
  const id = (input.newId ?? (() => uuidv7()))();
  // One batch: a group with no organizer would be unreachable by anyone, forever.
  const making = {
    personId: input.creatorId,
    kind: "groups",
    now: input.now,
    limits: input.limits,
  } as const;
  await counted(storage, making, (count) =>
    storage.batch([
      ...count,
      {
        sql: "INSERT INTO person_group (id, name, created_by, created_at) VALUES (?, ?, ?, ?)",
        params: [id, name, input.creatorId, input.now],
      },
      {
        sql: `INSERT INTO group_member (group_id, person_id, role, joined_at)
            VALUES (?, ?, 'organizer', ?)`,
        params: [id, input.creatorId, input.now],
      },
    ]),
  );
  return { id, name, createdAt: input.now };
}

const membershipRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  created_at: z.string(),
  role: roleSchema,
});

/** The group IF the person belongs to it; null for "missing" and "not yours" alike. */
export async function findGroupForMember(
  storage: StoragePort,
  groupId: string,
  personId: string,
): Promise<GroupMembership | null> {
  const rows = await storage.query({
    sql: `SELECT g.id, g.name, g.created_at, m.role
          FROM person_group g JOIN group_member m ON m.group_id = g.id
          WHERE g.id = ? AND m.person_id = ?`,
    params: [groupId, personId],
  });
  if (rows[0] === undefined) return null;
  const r = membershipRowSchema.parse(rows[0]);
  return { group: { id: r.id, name: r.name, createdAt: r.created_at }, role: r.role };
}

const summaryRowSchema = membershipRowSchema.extend({ member_count: z.number() });

export async function listGroupsFor(
  storage: StoragePort,
  personId: string,
): Promise<GroupSummary[]> {
  const rows = await storage.query({
    sql: `SELECT g.id, g.name, g.created_at, m.role,
                 (SELECT count(*) FROM group_member c WHERE c.group_id = g.id) AS member_count
          FROM person_group g JOIN group_member m ON m.group_id = g.id
          WHERE m.person_id = ?
          ORDER BY g.name COLLATE NOCASE, g.id`,
    params: [personId],
  });
  return rows.map((row) => {
    const r = summaryRowSchema.parse(row);
    return {
      id: r.id,
      name: r.name,
      createdAt: r.created_at,
      role: r.role,
      memberCount: r.member_count,
    };
  });
}

/** rc84: the group's emoji, for someone in it. */
export async function groupEmoji(
  storage: StoragePort,
  membership: GroupMembership,
): Promise<string | null> {
  const rows = await storage.query({
    sql: "SELECT emoji FROM person_group WHERE id = ?",
    params: [membership.group.id],
  });
  return z.object({ emoji: z.string().nullable() }).parse(rows[0]).emoji;
}

/**
 * rc84: give the group an emoji, or none with null: its organizers' to set. False, and nothing
 * written, for anyone else. Throws ZodError for what isn't one emoji.
 */
export async function setGroupEmoji(
  storage: StoragePort,
  membership: GroupMembership,
  typed: string | null,
): Promise<boolean> {
  if (membership.role !== "organizer") return false;
  await storage.batch([
    {
      sql: "UPDATE person_group SET emoji = ? WHERE id = ?",
      params: [emojiSchema.parse(typed), membership.group.id],
    },
  ]);
  return true;
}

const memberRowSchema = shownRowSchema.extend({
  person_id: z.string(),
  role: roleSchema,
});

/**
 * Members of a group, for someone who has ALREADY passed findGroupForMember — the
 * membership argument is that proof, so this cannot be called with a bare id.
 */
export async function listMembers(
  storage: StoragePort,
  membership: GroupMembership,
): Promise<GroupMemberView[]> {
  const rows = await storage.query({
    sql: `SELECT p.id AS person_id, p.email, p.display_name, m.handle, m.show_email,
                 NULL AS added_by, m.role, ${MEMBER_PICTURE_ID} AS picture_id
          FROM group_member m JOIN person p ON p.id = m.person_id
          WHERE m.group_id = ?
          ORDER BY m.role = 'organizer' DESC, m.joined_at, p.id`,
    params: [membership.group.id],
  });
  return rows.map((row) => {
    const r = memberRowSchema.parse(row);
    return {
      personId: r.person_id,
      // A group's members joined by accepting an invite: nobody else named them (rc62).
      shown: shownAs(r.person_id, r, membership.group.id, null),
      role: r.role,
    };
  });
}

/**
 * Leave a group (DESIGN §10 rc21). Events stay as they are: a group is an address book
 * (rc15). An organizer leaving hands the role to the longest-standing member; the last
 * member leaving deletes the group.
 */
export async function leaveGroup(
  storage: StoragePort,
  membership: GroupMembership,
  personId: string,
  now: string,
): Promise<{ readonly deleted: boolean }> {
  const groupId = membership.group.id;
  await storage.batch([
    {
      sql: `UPDATE group_member SET role = 'organizer'
            WHERE group_id = ? AND person_id =
                (SELECT person_id FROM group_member WHERE group_id = ? AND person_id <> ?
                 ORDER BY joined_at, person_id LIMIT 1)
              AND NOT EXISTS (SELECT 1 FROM group_member
                              WHERE group_id = ? AND role = 'organizer' AND person_id <> ?)`,
      params: [groupId, groupId, personId, groupId, personId],
    },
    // The group calendar links they keep move to the organizer who takes over (rc36).
    moveSharedLinks(groupId, personId),
    ...endMembership(groupId, personId),
  ]);
  const gone = await collect(storage, { groups: [groupId] }, now);
  return { deleted: gone.groups.length > 0 };
}

/** A condition added to a statement, as a constant and its parameters. */
interface Guard {
  readonly sql: string;
  readonly params: readonly string[];
}

/**
 * What ends when someone stops being in a group, leaving or removed: their link to its feed
 * (rc34), and the membership, whose row holds their nickname and carries their picture there with
 * it. What stays true of its events for them is kept first: how they show in their own calendar,
 * and that they are shown without a picture. The membership goes last, so a guard that reads it
 * holds for all of them.
 */
function endMembership(
  groupId: string,
  personId: string,
  guard: Guard = { sql: "1 = 1", params: [] },
): SqlStatement[] {
  const kept = [keepCalendarAs(groupId, personId), ...keepWithoutPicture(groupId, personId)];
  return [
    ...kept.map((s) => ({
      sql: `${s.sql} AND ${guard.sql}`,
      params: [...(s.params ?? []), ...guard.params],
    })),
    {
      sql: `DELETE FROM feed_token WHERE kind = 'feed' AND group_id = ? AND person_id = ?
              AND ${guard.sql}`,
      params: [groupId, personId, ...guard.params],
    },
    {
      sql: `DELETE FROM group_member WHERE group_id = ? AND person_id = ? AND ${guard.sql}
            RETURNING person_id`,
      params: [groupId, personId, ...guard.params],
    },
  ];
}

/** Whether, as the statement runs, the one organizes the group and the other is a member of it. */
const MAY_REMOVE = `EXISTS (SELECT 1 FROM group_member o
    JOIN group_member m ON m.group_id = o.group_id AND m.role = 'member'
  WHERE o.group_id = ? AND o.person_id = ? AND o.role = 'organizer' AND m.person_id = ?)`;

/**
 * An organizer removes a member (DESIGN §10 rc80): what leaving ends, and an invitation still open
 * for them. Never another organizer, nor themselves. False, and nothing written, for anyone else.
 * Nothing records it. Of two presses at once one is true, so whoever it is said to hears it once.
 */
export async function removeMember(
  storage: StoragePort,
  input: {
    readonly groupId: string;
    readonly organizerId: string;
    readonly personId: string;
    readonly now: string;
  },
): Promise<boolean> {
  const { groupId, organizerId, personId } = input;
  const guard = { sql: MAY_REMOVE, params: [groupId, organizerId, personId] };
  const ends = endMembership(groupId, personId, guard);
  const last = ends.pop();
  if (last === undefined) return false;
  await storage.batch([
    // Ended as if never sent, not deleted: the day's invites are still counted by these rows.
    {
      sql: `UPDATE group_invite SET expires_at = created_at
            WHERE group_id = ? AND accepted_at IS NULL AND expires_at > ?
              AND email = (SELECT email FROM person WHERE id = ?) AND ${guard.sql}`,
      params: [groupId, input.now, personId, ...guard.params],
    },
    ...ends,
  ]);
  // On its own for what it returns. Failing between the two leaves a member, to remove again.
  return (await storage.query(last)).length > 0;
}

/**
 * How a group's events show in someone's own calendar (rc69) is a default on their membership,
 * read for each event with no choice of its own. When the membership ends, its events so far
 * stay with them, so each takes the default as its own choice: what a calendar says of them, to
 * whoever sees it, is unchanged. Run it before the membership goes.
 */
function keepCalendarAs(groupId: string, personId: string): SqlStatement {
  return {
    sql: `UPDATE event_participation AS ep
          SET calendar_as = coalesce(ep.calendar_as, gm.calendar_as),
              own_line = coalesce(ep.own_line, gm.own_line)
          FROM group_member gm
          WHERE gm.group_id = ? AND gm.person_id = ? AND ep.person_id = gm.person_id
            AND (gm.calendar_as IS NOT NULL OR gm.own_line IS NOT NULL)
            AND ep.canonical_event_id IN (SELECT e.id FROM canonical_event e WHERE e.group_id = gm.group_id)`,
    params: [groupId, personId],
  };
}

/**
 * When `personId` stops being an organizer of a group (they leave, or are erased), the
 * group calendar links they keep there move to the organizer who remains or has just
 * taken over (DESIGN §10 rc36), and are capped by that person's view from then on. Run it
 * after the role is handed on; if nobody remains, the group goes and its links with it.
 */
export function moveSharedLinks(groupId: string, personId: string): SqlStatement {
  return {
    sql: `UPDATE feed_token SET person_id =
            (SELECT person_id FROM group_member
             WHERE group_id = ? AND role = 'organizer' AND person_id <> ?
             ORDER BY joined_at, person_id LIMIT 1)
          WHERE kind = 'shared' AND group_id = ? AND person_id = ?
            AND EXISTS (SELECT 1 FROM group_member
                        WHERE group_id = ? AND role = 'organizer' AND person_id <> ?)`,
    params: [groupId, personId, groupId, personId, groupId, personId],
  };
}

/** How long events made from this group are kept after they end (DESIGN §10 rc23). */
export async function groupRetention(storage: StoragePort, groupId: string): Promise<number> {
  const rows = await storage.query({
    sql: "SELECT retain_days FROM person_group WHERE id = ?",
    params: [groupId],
  });
  return z.object({ retain_days: z.number() }).parse(rows[0]).retain_days;
}

/**
 * Its organizers set the group's period; it applies to events made from it afterwards
 * (rc23) — the earlier ones keep theirs, since an organizer may not be able to edit them.
 * False, and nothing written, for anyone else.
 */
export async function setGroupRetention(
  storage: StoragePort,
  membership: GroupMembership,
  days: number,
): Promise<boolean> {
  if (membership.role !== "organizer") return false;
  await storage.batch([
    {
      sql: "UPDATE person_group SET retain_days = ? WHERE id = ?",
      params: [days, membership.group.id],
    },
  ]);
  return true;
}

/**
 * Whether events made from the group start verified (DESIGN §10 rc42). Its organizers
 * set it; it changes nothing already made.
 */
export async function setGroupDefaultVerified(
  storage: StoragePort,
  membership: GroupMembership,
  on: boolean,
): Promise<boolean> {
  if (membership.role !== "organizer") return false;
  await storage.batch([
    {
      sql: "UPDATE person_group SET default_verified = ? WHERE id = ?",
      params: [on ? 1 : 0, membership.group.id],
    },
  ]);
  return true;
}

/**
 * A member's default for "only my own email answers for me" (DESIGN §10 rc42), copied onto
 * the events made from the group afterwards. Their own, so no one else's: the caller is
 * the member, by their membership.
 */
export async function setDefaultOwnAnswersOnly(
  storage: StoragePort,
  membership: GroupMembership,
  personId: string,
  on: boolean,
): Promise<void> {
  await storage.batch([
    {
      sql: "UPDATE group_member SET default_own_answers_only = ? WHERE group_id = ? AND person_id = ?",
      params: [on ? 1 : 0, membership.group.id, personId],
    },
  ]);
}

/** Whether this member's default is on, for the group page's form. */
export async function defaultOwnAnswersOnly(
  storage: StoragePort,
  groupId: string,
  personId: string,
): Promise<boolean> {
  const rows = await storage.query({
    sql: "SELECT default_own_answers_only AS on_ FROM group_member WHERE group_id = ? AND person_id = ?",
    params: [groupId, personId],
  });
  return rows[0]?.on_ === 1;
}
