// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import type { SqlStatement, StoragePort } from "../db/port.js";
import { uuidv7 } from "../ids.js";
import {
  type Bringing,
  type CalendarAs,
  calendarAsSchema,
  type EditTier,
  editTierSchema,
  type GroupMembership,
  type PeopleShown,
  type Visibility,
  visibilitySchema,
} from "../people/group.js";
import { counted, LimitReachedError, type Making, refuseWhenFull } from "../people/limits.js";
import {
  addedBy,
  asTypedOnEvent,
  findOrCreatePerson,
  type Given,
  guestName,
  handleOnceOnEvent,
  nameOnEvent,
  normalizeEmail,
  type Shown,
  shownAs,
  shownRowSchema,
  type Typed,
} from "../people/person.js";
import { PARTICIPANT_PICTURE_ID } from "../people/picture.js";
import { collect } from "../privacy/purge.js";
import { isSuppressed } from "../privacy/suppression.js";
import type { EventAccess } from "./event.js";

// Who takes part in an event, and on what terms (DESIGN §10 rc7). Two independent
// axes per person: what they may CHANGE (edit tier) and what they SEE (visibility).

export const responseKindSchema = z.enum(["none", "ack", "accept", "slot_vote"]);
export type ResponseKind = z.infer<typeof responseKindSchema>;
/**
 * DESIGN §10 rc13. The column has no CHECK (SQLite can't add one without a rebuild,
 * §16), so THIS is the constraint: every read of response_state goes through it.
 */
export const responseStateSchema = z.enum([
  "pending",
  "accepted",
  "declined",
  "acknowledged",
  "reack",
]);
export type ResponseState = z.infer<typeof responseStateSchema>;

export interface Participation {
  readonly eventId: string;
  readonly personId: string;
  readonly editTier: EditTier;
  readonly visibility: Visibility;
  readonly attendance: "going" | "maybe" | "not_going" | null;
  /** What the organizer asked this person for, and their answer so far. */
  readonly responseKind: ResponseKind;
  readonly responseState: ResponseState | null;
  /** rc42: "only my own email answers for me" here: no copied link answers as them. */
  readonly ownAnswersOnly: boolean;
  /** rc40 (G3): false after "Don't put this in my calendar" — out of their feeds and Google. */
  readonly inCalendar: boolean;
  /** rc69: at `BUSY`, true shows the event's line where it has one; false always "Busy". */
  readonly showsLine: boolean;
  /** rc69: how it goes into their own calendar; null takes the group's default, else as is. */
  readonly calendarAs: CalendarAs | null;
  /** rc69: their own line for it there. */
  readonly ownLine: string | null;
}

/**
 * Whether a participant has answered a verified event by their own email or signed in (rc42,
 * rc82), as a SQL expression over their participation `alias`. An answer from before it was
 * verified was given without knowing that it shows their address, so it doesn't count.
 */
export function answeredVerifiedSql(alias: string): string {
  return `EXISTS (SELECT 1 FROM canonical_event ve WHERE ve.id = ${alias}.canonical_event_id
              AND ((${alias}.attendance_via IN ('session', 'mailed') AND ${alias}.responded_at >= ve.verified_at)
                OR (${alias}.response_state_via IN ('session', 'mailed')
                  AND ${alias}.response_state_at >= ve.verified_at)))`;
}

/**
 * Whether a participant's address is shown, as a SQL expression over their participation
 * `alias`: their own choice (rc21), or, on a verified event, once they have answered there
 * (rc82): a display name alone proves nothing there, and nobody's address is shown before they
 * did anything.
 */
export function shownEmailSql(alias: string): string {
  return `CASE WHEN ${alias}.show_email = 1 OR ${answeredVerifiedSql(alias)} THEN 1 ELSE 0 END`;
}

/**
 * rc82: what answering does to someone's address in what is verified, for the page to say before
 * they do: shows it (`first`), or shows it where an earlier answer didn't (`again`). Null where it
 * is shown already, or answering doesn't show it.
 */
export type AnsweringShows = "first" | "again" | null;

const answeringRowSchema = z.object({ shown: z.number(), answered: z.number() });

/** Read by a query of one row: `shown`, and whether they have `answered`. */
export function answeringShowsFrom(row: unknown): AnsweringShows {
  const r = answeringRowSchema.parse(row);
  if (r.shown === 1) return null;
  return r.answered === 1 ? "again" : "first";
}

/** What answering this event shows, for the person whose access it is. */
export async function answeringShows(
  storage: StoragePort,
  access: EventAccess,
): Promise<AnsweringShows> {
  if (access.event.verifiedAt === null) return null;
  const rows = await storage.query({
    sql: `SELECT ${shownEmailSql("ep")} AS shown,
            (ep.responded_at IS NOT NULL OR ep.response_state_at IS NOT NULL) AS answered
          FROM event_participation ep WHERE ep.canonical_event_id = ? AND ep.person_id = ?`,
    params: [access.event.id, access.participation.personId],
  });
  return rows[0] === undefined ? null : answeringShowsFrom(rows[0]);
}

/** The SQL column list toParticipation reads, aliased `ep`. */
export const PARTICIPATION_COLUMNS =
  "ep.canonical_event_id, ep.person_id, ep.edit_tier, ep.visibility, ep.attendance, ep.response_kind, ep.response_state, ep.own_answers_only, ep.in_calendar, ep.shows_line, ep.calendar_as, ep.own_line";

export interface ParticipantView extends Participation {
  /** As the event's people see them (DESIGN §10 rc21): a handle, an address only if shown. */
  readonly shown: Shown;
}

export interface GroupDefault {
  readonly personId: string;
  readonly editTier: EditTier;
  readonly visibility: Visibility;
  /**
   * rc62: their address was typed, not picked, with the name the adder gave (null: none). The
   * adder sees the address until the person has a name of their own.
   */
  readonly typed?: Given;
}

/** The typed among resolved people (resolveInvitees), for a thread's members. */
export function typedOf(people: readonly GroupDefault[]): Typed {
  return new Map(
    people.flatMap((p) => (p.typed === undefined ? [] : [[p.personId, p.typed] as const])),
  );
}

const defaultRowSchema = z.object({
  person_id: z.string(),
  default_edit_tier: editTierSchema,
  default_visibility: visibilitySchema,
});

/** The members of a group with their default tiers — for a PROVEN membership only. */
export async function groupDefaults(
  storage: StoragePort,
  membership: GroupMembership,
): Promise<GroupDefault[]> {
  const rows = await storage.query({
    sql: "SELECT person_id, default_edit_tier, default_visibility FROM group_member WHERE group_id = ?",
    params: [membership.group.id],
  });
  return rows.map((row) => {
    const r = defaultRowSchema.parse(row);
    return {
      personId: r.person_id,
      editTier: r.default_edit_tier,
      visibility: r.default_visibility,
    };
  });
}

export const participationRowSchema = z.object({
  canonical_event_id: z.string(),
  person_id: z.string(),
  edit_tier: editTierSchema,
  visibility: visibilitySchema,
  attendance: z.enum(["going", "maybe", "not_going"]).nullable(),
  response_kind: responseKindSchema,
  response_state: responseStateSchema.nullable(),
  own_answers_only: z.number(),
  in_calendar: z.number(),
  shows_line: z.number(),
  calendar_as: calendarAsSchema.nullable(),
  own_line: z.string().nullable(),
});

export function toParticipation(row: unknown): Participation {
  const r = participationRowSchema.parse(row);
  return {
    eventId: r.canonical_event_id,
    personId: r.person_id,
    editTier: r.edit_tier,
    visibility: r.visibility,
    attendance: r.attendance,
    responseKind: r.response_kind,
    responseState: r.response_state,
    ownAnswersOnly: r.own_answers_only === 1,
    inCalendar: r.in_calendar === 1,
    showsLine: r.shows_line === 1,
    calendarAs: r.calendar_as,
    ownLine: r.own_line,
  };
}

/**
 * rc69 (DESIGN §10 *In my calendar as*): how this event goes into this person's own feed and
 * Google calendar — as it is, as a line, or Busy; null takes their group's default — and their
 * own line for it. Like "Don't put this in my calendar", a fact about them only: no revision,
 * no history, nobody else's view. The push tick moves the Google copy within the minute.
 */
export async function setCalendarAs(
  storage: StoragePort,
  access: { readonly event: { readonly id: string }; readonly participation: Participation },
  as: CalendarAs | null,
  line: string | null,
): Promise<void> {
  await storage.batch([
    {
      sql: "UPDATE event_participation SET calendar_as = ?, own_line = ? WHERE canonical_event_id = ? AND person_id = ?",
      params: [as, line, access.event.id, access.participation.personId],
    },
  ]);
}

/**
 * "Don't put this in my calendar", and undoing it (DESIGN §10 *Google Calendar, one way*,
 * rc40): this person's own feeds and synced calendar leave the event out, or take it back.
 * A fact about them only — nobody else's view, feed or copy changes, and it is no edit of the
 * event, so no change_log row (the rc12 rule for per-person facts). The push tick removes or
 * restores the Google copy within the minute.
 */
export async function setInCalendar(
  storage: StoragePort,
  access: { readonly event: { readonly id: string }; readonly participation: Participation },
  inCalendar: boolean,
): Promise<void> {
  await storage.batch([
    {
      sql: "UPDATE event_participation SET in_calendar = ? WHERE canonical_event_id = ? AND person_id = ?",
      params: [inCalendar ? 1 : 0, access.event.id, access.participation.personId],
    },
  ]);
}

const participantRowSchema = participationRowSchema.extend(shownRowSchema.shape);

/**
 * Everyone taking part, as `viewerId` sees them, for someone who has already passed
 * findEventForParticipant.
 */
export async function listParticipants(
  storage: StoragePort,
  eventId: string,
  viewerId: string | null,
): Promise<ParticipantView[]> {
  return listParticipantsOn(storage, [eventId], viewerId);
}

/** The same for several events in one read, each row saying which event it is of (`eventId`). */
export async function listParticipantsOn(
  storage: StoragePort,
  eventIds: readonly string[],
  viewerId: string | null,
): Promise<ParticipantView[]> {
  const rows = await storage.query({
    sql: `SELECT ${PARTICIPATION_COLUMNS},
                 p.email, ${nameOnEvent("ep", "p")} AS display_name, ep.handle,
                 ${shownEmailSql("ep")} AS show_email, ep.added_by,
                 ${PARTICIPANT_PICTURE_ID} AS picture_id
          FROM event_participation ep JOIN person p ON p.id = ep.person_id
          WHERE ep.canonical_event_id IN (SELECT value FROM json_each(?))
          ORDER BY ep.edit_tier = 'edit' DESC, ep.created_at, ep.person_id`,
    params: [JSON.stringify(eventIds)],
  });
  return rows.map((row) => {
    const r = participantRowSchema.parse(row);
    return {
      ...toParticipation(row),
      shown: shownAs(r.person_id, r, r.canonical_event_id, viewerId),
    };
  });
}

const ownerRowSchema = shownRowSchema.extend({
  canonical_event_id: z.string(),
  person_id: z.string(),
});

/**
 * Whose each of these events is, in one read: the owner's name as `viewerId` sees it, by event.
 * For events whose people the viewer may see (`canSee`): one who organizes an event is named to
 * all of those, whatever its guest list (rc69, `namesFor`).
 */
export async function ownersOn(
  storage: StoragePort,
  eventIds: readonly string[],
  viewerId: string,
): Promise<Map<string, string>> {
  if (eventIds.length === 0) return new Map();
  const rows = await storage.query({
    sql: `SELECT ep.canonical_event_id, ep.person_id, p.email, ${nameOnEvent("ep", "p")} AS display_name, ep.handle,
                 ${shownEmailSql("ep")} AS show_email, ep.added_by
          FROM canonical_event e
            JOIN event_participation ep ON ep.canonical_event_id = e.id AND ep.person_id = e.owner_id
            JOIN person p ON p.id = ep.person_id
          WHERE ep.edit_tier = 'edit' AND e.id IN (SELECT value FROM json_each(?))`,
    params: [JSON.stringify(eventIds)],
  });
  return new Map(
    rows.map((row) => {
      const r = ownerRowSchema.parse(row);
      return [r.canonical_event_id, shownAs(r.person_id, r, r.canonical_event_id, viewerId).name];
    }),
  );
}

// --- What each visibility tier may see (WORKFLOWS §3, DESIGN §9 visibility integrity)
//
// THE single source of truth for "who sees what", used by every view: the event page,
// the group's event list AND the change history. History matters most — an entry
// "description: old → new" shown to a DETAILS viewer would leak exactly the private
// notes the tier exists to protect (WORKFLOWS US-6).

export type EventPart = "title" | "time" | "location" | "description" | "participants";

const VISIBLE: Record<Visibility, ReadonlySet<EventPart>> = {
  FULL: new Set<EventPart>(["title", "time", "location", "description", "participants"]),
  DETAILS: new Set<EventPart>(["title", "time", "location"]),
  BUSY: new Set<EventPart>(["time"]),
  HIDDEN: new Set<EventPart>(),
};

export function canSee(visibility: Visibility, part: EventPart): boolean {
  return VISIBLE[visibility].has(part);
}

/** The one of two tiers that sees less: each sees all that the one below it does. */
function lesser(a: Visibility, b: Visibility): Visibility {
  return VISIBLE[a].size <= VISIBLE[b].size ? a : b;
}

/**
 * Whether this person sees everyone on the event (DESIGN §10 rc69 *Who sees who's coming*): a
 * tier that sees people at all, and then its editors always; everyone else as the event's
 * setting says — always, once they answered Going or Maybe, or never. Someone who doesn't is
 * still shown its editors and themselves (`namesFor`), and how many are coming.
 */
export function seesEveryone(
  event: { readonly peopleShown: PeopleShown },
  participation: Pick<Participation, "visibility" | "editTier" | "attendance">,
): boolean {
  if (!canSee(participation.visibility, "participants")) return false;
  if (participation.editTier === "edit" || event.peopleShown === "everyone") return true;
  return (
    event.peopleShown === "answered" &&
    (participation.attendance === "going" || participation.attendance === "maybe")
  );
}

/**
 * Who this viewer may see named on the event (rc69), given everyone on it: everyone when
 * `seesEveryone`, else its editors and the viewer. The one predicate every section of the
 * event page names people through — Taking part, answers, notes, requests and the history.
 */
export function namesFor(
  access: {
    readonly event: { readonly peopleShown: PeopleShown };
    readonly participation: Participation;
  },
  people: readonly { readonly personId: string; readonly editTier: EditTier }[],
  /** rc70: whose answers the viewer reads because they told them (tell.ts `toldBy`). */
  told: ReadonlySet<string> = new Set(),
): (personId: string) => boolean {
  if (seesEveryone(access.event, access.participation)) return () => true;
  const shown = new Set([
    ...people.filter((p) => p.editTier === "edit").map((p) => p.personId),
    ...told,
  ]);
  shown.add(access.participation.personId);
  return (personId) => shown.has(personId);
}

/**
 * Whether this person may bring someone as a guest (DESIGN §10 rc69 *Bringing someone*): on an
 * event that lets anyone coming bring someone, once they answered Going or Maybe, while it still
 * takes people. Editors add people as editors do; this is for everyone else.
 */
export function mayBring(
  event: { readonly bringing: Bringing; readonly status: string },
  participation: Pick<Participation, "visibility" | "attendance">,
): boolean {
  return event.bringing === "anyone" && coming(event, participation);
}

/**
 * rc69 V6: whether this person may suggest someone for its editors to invite — on an event
 * whose guests suggest, on the same terms as `mayBring`.
 */
export function maySuggest(
  event: { readonly bringing: Bringing; readonly status: string },
  participation: Pick<Participation, "visibility" | "attendance">,
): boolean {
  return event.bringing === "suggest" && coming(event, participation);
}

/** Answered Going or Maybe, on an event that still takes people, at a tier that sees it. */
function coming(
  event: { readonly status: string },
  participation: Pick<Participation, "visibility" | "attendance">,
): boolean {
  return (
    TAKES_PEOPLE.has(event.status) &&
    participation.visibility !== "HIDDEN" &&
    (participation.attendance === "going" || participation.attendance === "maybe")
  );
}

/** How someone the viewer may not see is named (rc69): never by name or picture. */
export const SOMEONE: Shown = { name: "someone", email: null };

/** What someone who may not see an event's title sees in its place, without a line. */
export const BUSY_LABEL = "Busy";

/**
 * An event's title as this person sees it (DESIGN §10 rc69 *A line instead of Busy*): the title
 * where their tier shows it; at `BUSY`, the event's line where it has one and they are shown
 * it; otherwise "Busy". The one rule for every page; feeds and the sync read the same columns.
 */
export function titleFor(
  event: { readonly title: string; readonly busyLine: string | null },
  participation: { readonly visibility: Visibility; readonly showsLine: boolean },
): string {
  if (canSee(participation.visibility, "title")) return event.title;
  return participation.visibility === "BUSY" && participation.showsLine && event.busyLine !== null
    ? event.busyLine
    : BUSY_LABEL;
}

/**
 * rc69: whether someone at `BUSY` is shown the event's line or "Busy" — a lever the event's
 * editors set per person, as they set the tiers. A fact about presentation, not an edit of the
 * event: no revision, no history. "forbidden", and nothing written, below the edit tier.
 */
export async function setShowsLine(
  storage: StoragePort,
  access: { readonly event: { readonly id: string }; readonly participation: Participation },
  personId: string,
  showsLine: boolean,
): Promise<"saved" | "forbidden"> {
  if (access.participation.editTier !== "edit") return "forbidden";
  await storage.batch([
    {
      sql: "UPDATE event_participation SET shows_line = ? WHERE canonical_event_id = ? AND person_id = ?",
      params: [showsLine ? 1 : 0, access.event.id, personId],
    },
  ]);
  return "saved";
}

/** Which part a change_log field belongs to; `status` is visible to every tier that sees anything. */
export function partOfField(field: string): EventPart | "status" | null {
  switch (field) {
    case "title":
    case "emoji": // rc84: whoever sees the name sees it, and nobody else
    case "picture": // rc84: and the same for a picture, and that there is one
      return "title";
    case "description":
      return "description";
    case "location":
      return "location";
    case "startLocal":
    case "endLocal":
    case "tzid":
    case "allDay":
    case "rrule": // which dates a series falls on is its time
    case "skipped": // rc79: and which one it isn't on
      return "time";
    // rc69: the line shown instead of "Busy" is seen in the history by those who see the
    // title. A BUSY reader sees the line itself as the title, not its changes, since someone
    // at BUSY may be shown "Busy" instead (shows_line).
    case "line":
      return "title";
    case "status":
    case "verified": // rc42: whether answers here are verified is for everyone on it
    case "guestList": // rc69: who sees who's coming is for everyone on it too
    case "bringing": // rc69: and whether those coming may bring someone
      return "status";
    default:
      // An unknown field is hidden from everyone below FULL: failing closed means a
      // field added later can never leak by default.
      return null;
  }
}

export function canSeeField(visibility: Visibility, field: string): boolean {
  if (visibility === "FULL") return true;
  if (visibility === "HIDDEN") return false;
  const part = partOfField(field);
  if (part === null) return false;
  return part === "status" || canSee(visibility, part);
}

// --- Adding and removing people on an existing event (DESIGN rc15, slice 2F) ---------
//
// Only `edit` participants may: who an event is for is not a field proposal. Each
// change is an attributed event_participant_change row, written in the SAME batch as
// the participation it records, and never a revision: adding someone must not turn a
// concurrent field edit into a conflict.

/** Adds per event per rolling day — bounds a runaway form and the mail budget, like group invites. */
export const ADDS_PER_EVENT_PER_DAY = 50;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Events that are over take no new people: there is nothing for them to answer. */
export const TAKES_PEOPLE: ReadonlySet<string> = new Set(["draft", "proposed", "scheduled"]);

export type AddResult =
  | { readonly kind: "added"; readonly personId: string; readonly email: string }
  | { readonly kind: "forbidden" | "closed" | "already" | "rate_limited" | "unreachable" }
  /** rc82: the adder named as many new addresses as they can in a day. */
  | { readonly kind: "full"; readonly why: LimitReachedError };

/**
 * Addresses that opted out of the person adding them, of the group, or of everyone (DESIGN
 * §10 rc24). The message says which addresses, never why.
 */
export class UnreachableAddressError extends Error {
  constructor(readonly emails: readonly string[]) {
    super(`Couldn't add ${emails.join(", ")}.`);
    this.name = "UnreachableAddressError";
  }
}

/**
 * Add a person by email to an event, at the given tiers. An address with no person yet
 * gets one (§2: a person exists with zero connections) — the event's people list is
 * its truth, whether or not they ever sign in. A poll's new person may vote, like
 * everyone else on it; on any other event they are asked nothing. rc69: an editor, or a guest
 * who may bring someone (`mayBring`) — then at `view`, at the guest's own visibility.
 */
export async function addParticipant(
  storage: StoragePort,
  access: EventAccess,
  input: {
    readonly email: string;
    readonly editTier: EditTier;
    readonly visibility: Visibility;
    /** Whose view bounds theirs, when not the editor's own: the guest's who suggested them (rc69). */
    readonly within?: Visibility;
    /**
     * rc62: the address was typed (not picked from the suggestions), with the name the adder
     * gave, if any: the adder sees the address until the person has a name of their own.
     */
    readonly typed?: Given;
    /** rc82: what naming this address counts (people/known.ts); absent, it isn't counted. */
    readonly naming?: Making | undefined;
    readonly now: string;
    readonly newId?: () => string;
  },
): Promise<AddResult> {
  const editor = access.participation.editTier === "edit";
  if (!editor && !mayBring(access.event, access.participation)) return { kind: "forbidden" };
  if (!TAKES_PEOPLE.has(access.event.status)) return { kind: "closed" };
  // rc69: someone a guest brings can change nothing, and sees no more than the guest does. Nor
  // does an editor show anyone more of the event than they see: the tiers are two axes (rc7).
  const within = input.within ?? access.participation.visibility;
  const terms = editor
    ? { editTier: input.editTier, visibility: lesser(input.visibility, within) }
    : { editTier: "view" as const, visibility: access.participation.visibility };
  const from = { senderId: access.participation.personId, groupId: access.event.groupId };
  if (await isSuppressed(storage, normalizeEmail(input.email), from))
    return { kind: "unreachable" };
  try {
    // Ahead of the person: a refused address creates no one.
    await refuseWhenFull(storage, input.naming);
    return await add(storage, access, { ...input, ...terms });
  } catch (error) {
    if (error instanceof LimitReachedError) return { kind: "full", why: error };
    throw error;
  }
}

/** addParticipant, once it may be done and on the terms it allows. */
async function add(
  storage: StoragePort,
  access: EventAccess,
  input: Omit<Parameters<typeof addParticipant>[2], "within">,
): Promise<AddResult> {
  const newId = input.newId ?? (() => uuidv7());
  const person = await findOrCreatePerson(storage, input.email, { now: input.now, newId });
  const eventId = access.event.id;
  const changeId = newId();
  // The change row is the reservation: inserted only if this person isn't taking part
  // and the day's adds are under the bound, in ONE statement, so concurrent adds can't
  // each see room. The participation, and the count of a new address, follow only if the change
  // row was written.
  const written = "EXISTS (SELECT 1 FROM event_participant_change WHERE id = ?)";
  const statements: SqlStatement[] = [
    {
      sql: `INSERT INTO event_participant_change (id, canonical_event_id, person_id, action, actor_id, created_at)
            SELECT ?, ?, ?, 'added', ?, ?
            WHERE NOT EXISTS (SELECT 1 FROM event_participation WHERE canonical_event_id = ? AND person_id = ?)
              AND (SELECT count(*) FROM event_participant_change
                   WHERE canonical_event_id = ? AND action = 'added' AND created_at > ?) < ?`,
      params: [
        changeId,
        eventId,
        person.id,
        access.participation.personId,
        input.now,
        eventId,
        person.id,
        eventId,
        new Date(Date.parse(input.now) - DAY_MS).toISOString(),
        ADDS_PER_EVENT_PER_DAY,
      ],
    },
    {
      // rc42: someone in the event's group brings their default for their own answers.
      sql: `INSERT INTO event_participation
              (canonical_event_id, person_id, edit_tier, visibility, response_kind, created_at, own_answers_only,
               handle, added_by)
            SELECT ?, ?, ?, ?, 'none', ?,
              coalesce((SELECT default_own_answers_only FROM group_member WHERE group_id = ? AND person_id = ?), 0),
              ?, ?
            WHERE ${written}`,
      params: [
        eventId,
        person.id,
        input.editTier,
        input.visibility,
        input.now,
        access.event.groupId,
        person.id,
        input.typed?.name ?? null,
        input.typed === undefined
          ? null
          : addedBy(input.typed, access.participation.personId, person.id),
        changeId,
      ],
    },
  ];
  await counted(storage, input.naming, (count) => storage.batch([...statements, ...count]), {
    sql: written,
    params: [changeId],
  });
  const added = await storage.query({
    sql: "SELECT 1 AS present FROM event_participant_change WHERE id = ?",
    params: [changeId],
  });
  if (added.length === 1) return { kind: "added", personId: person.id, email: person.email };
  const present = await storage.query({
    sql: "SELECT 1 AS present FROM event_participation WHERE canonical_event_id = ? AND person_id = ?",
    params: [eventId, person.id],
  });
  return { kind: present.length > 0 ? "already" : "rate_limited" };
}

export type RemoveResult = {
  readonly kind:
    | "removed"
    | "forbidden"
    | "creator"
    | "last_editor"
    | "awaited"
    | "not_taking_part"
    /** rc42: on a verified event nobody removes another; people leave by themselves. */
    | "verified";
};

/**
 * The answer links that end when a person is removed or leaves, once the change row `changeId`
 * is written: the one that answers as them, and those they copied for others (rc36), as whoever
 * holds a copied link reads and answers by it. A link mailed to someone is that person's own.
 */
const endLinks = (eventId: string, personId: string, changeId: string): SqlStatement => ({
  sql: `DELETE FROM response_token
        WHERE canonical_event_id = ? AND (person_id = ? OR (origin = 'copied' AND issued_by = ?))
          AND EXISTS (SELECT 1 FROM event_participant_change WHERE id = ?)`,
  params: [eventId, personId, personId, changeId],
});

/**
 * rc82: the name someone leaves an event under while still shown as typed, for its history; NULL
 * for anyone else. Params: their guest name, then the event's id and theirs.
 */
const SHOWN_AS_TYPED = `(SELECT CASE WHEN ${asTypedOnEvent("ep")} THEN coalesce(ep.handle, ?) END
  FROM event_participation ep WHERE ep.canonical_event_id = ? AND ep.person_id = ?)`;

/**
 * Remove a person from an event: their participation, their response links, the links they
 * copied for others and their poll votes go — they are no longer asked, and no longer counted.
 * Their feedback stays, attributed: it was said. The creator cannot be removed, and an event
 * always keeps at least one `edit` participant. Nor can someone whose agreement the event is
 * still waiting for: the proposal would wait on nobody. Withdraw it instead.
 */
export async function removeParticipant(
  storage: StoragePort,
  access: EventAccess,
  input: { readonly personId: string; readonly now: string; readonly newId?: () => string },
): Promise<RemoveResult> {
  if (access.participation.editTier !== "edit") return { kind: "forbidden" };
  const eventId = access.event.id;
  if (input.personId === access.event.ownerId) return { kind: "creator" };
  if (access.event.verifiedAt !== null && input.personId !== access.participation.personId)
    return { kind: "verified" };
  const changeId = (input.newId ?? (() => uuidv7()))();
  const taking = "SELECT 1 FROM event_participation WHERE canonical_event_id = ? AND person_id = ?";
  const anotherEditor = `SELECT 1 FROM event_participation
    WHERE canonical_event_id = ? AND person_id <> ? AND edit_tier = 'edit'`;
  const awaited = `SELECT 1 FROM event_participation ep JOIN canonical_event e ON e.id = ep.canonical_event_id
    WHERE ep.canonical_event_id = ? AND ep.person_id = ? AND ep.response_kind = 'accept' AND e.status = 'proposed'`;
  const recorded = "EXISTS (SELECT 1 FROM event_participant_change WHERE id = ?)";
  // As with adding, the change row decides: it is written only while the person takes
  // part and someone else can still edit, and everything else follows it.
  await storage.batch([
    {
      sql: `INSERT INTO event_participant_change (id, canonical_event_id, person_id, action, actor_id, created_at, shown_as)
            SELECT ?, ?, ?, 'removed', ?, ?, ${SHOWN_AS_TYPED}
            WHERE EXISTS (${taking}) AND EXISTS (${anotherEditor}) AND NOT EXISTS (${awaited})`,
      params: [
        changeId,
        eventId,
        input.personId,
        access.participation.personId,
        input.now,
        guestName(eventId, input.personId),
        eventId,
        input.personId,
        eventId,
        input.personId,
        eventId,
        input.personId,
        eventId,
        input.personId,
      ],
    },
    endLinks(eventId, input.personId, changeId),
    {
      sql: `DELETE FROM slot_response WHERE canonical_event_id = ? AND person_id = ? AND ${recorded}`,
      params: [eventId, input.personId, changeId],
    },
    {
      sql: `DELETE FROM event_participation WHERE canonical_event_id = ? AND person_id = ? AND ${recorded}`,
      params: [eventId, input.personId, changeId],
    },
  ]);
  const written = await storage.query({
    sql: "SELECT 1 AS present FROM event_participant_change WHERE id = ?",
    params: [changeId],
  });
  if (written.length === 1) return { kind: "removed" };
  if ((await storage.query({ sql: taking, params: [eventId, input.personId] })).length === 0)
    return { kind: "not_taking_part" };
  const waiting = await storage.query({ sql: awaited, params: [eventId, input.personId] });
  return { kind: waiting.length > 0 ? "awaited" : "last_editor" };
}

export interface ParticipantChange {
  readonly action: "added" | "removed";
  readonly personId: string;
  readonly actorId: string;
  /** Both as the event's people see them (DESIGN §10 rc21). */
  readonly person: Shown;
  readonly actor: Shown;
  readonly at: string;
}

const participantChangeRowSchema = z.object({
  action: z.enum(["added", "removed"]),
  person_id: z.string(),
  person_email: z.string(),
  person_name: z.string().nullable(),
  person_handle: z.string().nullable(),
  person_show_email: z.number().nullable(),
  person_added_by: z.string().nullable(),
  actor_id: z.string(),
  actor_email: z.string(),
  actor_name: z.string().nullable(),
  actor_handle: z.string().nullable(),
  actor_show_email: z.number().nullable(),
  actor_added_by: z.string().nullable(),
  created_at: z.string(),
});

/**
 * Who was added and removed, by whom, newest first — for someone with proven access who
 * may see the event's people (`canSee(…, "participants")`): the trail names them.
 */
export async function listParticipantChanges(
  storage: StoragePort,
  access: EventAccess,
): Promise<ParticipantChange[]> {
  const rows = await storage.query({
    sql: `SELECT c.action, c.person_id, p.email AS person_email, ${nameOnEvent("px", "p")} AS person_name,
                 ${handleOnceOnEvent("px", "c.canonical_event_id", "c.person_id")} AS person_handle, ${shownEmailSql("px")} AS person_show_email,
                 px.added_by AS person_added_by, c.actor_id, a.email AS actor_email, ${nameOnEvent("ax", "a")} AS actor_name,
                 ${handleOnceOnEvent("ax", "c.canonical_event_id", "c.actor_id")} AS actor_handle, ${shownEmailSql("ax")} AS actor_show_email,
                 ax.added_by AS actor_added_by, c.created_at
          FROM event_participant_change c JOIN person p ON p.id = c.person_id
            JOIN person a ON a.id = c.actor_id
            LEFT JOIN event_participation px
              ON px.canonical_event_id = c.canonical_event_id AND px.person_id = c.person_id
            LEFT JOIN event_participation ax
              ON ax.canonical_event_id = c.canonical_event_id AND ax.person_id = c.actor_id
          WHERE c.canonical_event_id = ?
          ORDER BY c.created_at DESC, c.id DESC`,
    params: [access.event.id],
  });
  return rows.map((row) => {
    const r = participantChangeRowSchema.parse(row);
    return {
      action: r.action,
      personId: r.person_id,
      actorId: r.actor_id,
      person: shownAs(
        r.person_id,
        {
          email: r.person_email,
          display_name: r.person_name,
          handle: r.person_handle,
          show_email: r.person_show_email,
          added_by: r.person_added_by,
        },
        access.event.id,
        access.participation.personId,
      ),
      actor: shownAs(
        r.actor_id,
        {
          email: r.actor_email,
          display_name: r.actor_name,
          handle: r.actor_handle,
          show_email: r.actor_show_email,
          added_by: r.actor_added_by,
        },
        access.event.id,
        access.participation.personId,
      ),
      at: r.created_at,
    };
  });
}

/** People named on one new event, at most — the same bound as a day's adds to one. */
export const MAX_INVITEES = ADDS_PER_EVENT_PER_DAY;

/**
 * The people for addresses typed into a new event's form, each on its own terms; an
 * address with no person yet gets one (§2). Call only once the rest of the form is
 * valid, so a refused form creates no one. Repeats keep their last terms.
 */
export async function resolveInvitees(
  storage: StoragePort,
  rows: readonly {
    readonly email: string;
    readonly editTier: EditTier;
    readonly visibility: Visibility;
    readonly typed?: Given;
  }[],
  options: {
    readonly now: string;
    /** Who is adding them, and through which group: an opt-out from either refuses (rc24). */
    readonly from: { readonly senderId: string; readonly groupId: string | null };
    /** rc82: what naming these counts (people/known.ts); absent, it isn't counted. */
    readonly naming?: Making | undefined;
  },
): Promise<(GroupDefault & { readonly email: string })[]> {
  if (rows.length > MAX_INVITEES) throw new Error(`At most ${MAX_INVITEES} people at once.`);
  // All checked before anyone is created: a refused form creates no one.
  const refused: string[] = [];
  for (const row of rows) {
    const email = normalizeEmail(row.email);
    if (!refused.includes(email) && (await isSuppressed(storage, email, options.from)))
      refused.push(email);
  }
  if (refused.length > 0) throw new UnreachableAddressError(refused);
  // rc82: counted ahead of them, so a LimitReachedError creates no one.
  await counted(storage, options.naming, async (count) => {
    if (count.length > 0) await storage.batch(count);
  });
  const byPerson = new Map<string, GroupDefault & { readonly email: string }>();
  for (const row of rows) {
    const person = await findOrCreatePerson(storage, row.email, { now: options.now });
    byPerson.set(person.id, {
      personId: person.id,
      email: person.email,
      editTier: row.editTier,
      visibility: row.visibility,
      ...(row.typed === undefined ? {} : { typed: row.typed }),
    });
  }
  return [...byPerson.values()];
}

export type LeaveEventResult =
  | { readonly kind: "left"; readonly deleted: boolean }
  /** Someone must agree before it happens, and it's you: answer instead (rc13). */
  | { readonly kind: "awaited" }
  | { readonly kind: "not_taking_part" };

/**
 * Leave an event (DESIGN §10 rc21): your participation, answers, votes, notes and links
 * go, those you copied for others too, and your pending proposals are withdrawn. Your past
 * changes in its history stay yours (WORKFLOWS US-12). The change row decides, as with removal, and records "left".
 * If nobody can edit it any more, it is deleted for everyone (garbage collection).
 */
export async function leaveEvent(
  storage: StoragePort,
  access: EventAccess,
  input: { readonly now: string; readonly newId?: () => string },
): Promise<LeaveEventResult> {
  const eventId = access.event.id;
  const me = access.participation.personId;
  const changeId = (input.newId ?? (() => uuidv7()))();
  const taking = "SELECT 1 FROM event_participation WHERE canonical_event_id = ? AND person_id = ?";
  const awaited = `SELECT 1 FROM event_participation ep JOIN canonical_event e ON e.id = ep.canonical_event_id
    WHERE ep.canonical_event_id = ? AND ep.person_id = ? AND ep.response_kind = 'accept' AND e.status = 'proposed'`;
  const recorded = "EXISTS (SELECT 1 FROM event_participant_change WHERE id = ?)";
  await storage.batch([
    {
      sql: `INSERT INTO event_participant_change (id, canonical_event_id, person_id, action, actor_id, created_at, shown_as)
            SELECT ?, ?, ?, 'removed', ?, ?, ${SHOWN_AS_TYPED}
            WHERE EXISTS (${taking}) AND NOT EXISTS (${awaited})`,
      params: [
        changeId,
        eventId,
        me,
        me,
        input.now,
        guestName(eventId, me),
        eventId,
        me,
        eventId,
        me,
        eventId,
        me,
      ],
    },
    endLinks(eventId, me, changeId),
    {
      sql: `DELETE FROM slot_response WHERE canonical_event_id = ? AND person_id = ? AND ${recorded}`,
      params: [eventId, me, changeId],
    },
    {
      sql: `DELETE FROM event_feedback WHERE canonical_event_id = ? AND person_id = ? AND ${recorded}`,
      params: [eventId, me, changeId],
    },
    {
      sql: `UPDATE event_change_proposal SET status = 'withdrawn', decided_at = ?
            WHERE canonical_event_id = ? AND proposed_by = ? AND status = 'pending' AND ${recorded}`,
      params: [input.now, eventId, me, changeId],
    },
    {
      sql: `DELETE FROM event_participation WHERE canonical_event_id = ? AND person_id = ? AND ${recorded}`,
      params: [eventId, me, changeId],
    },
  ]);
  const written = await storage.query({
    sql: "SELECT 1 AS present FROM event_participant_change WHERE id = ?",
    params: [changeId],
  });
  if (written.length === 0) {
    const still = await storage.query({ sql: taking, params: [eventId, me] });
    return { kind: still.length === 0 ? "not_taking_part" : "awaited" };
  }
  const gone = await collect(storage, { events: [eventId] }, input.now);
  return { kind: "left", deleted: gone.events.length > 0 };
}

/** The other editors an event has: 0 means leaving deletes it, for this many people. */
export async function othersAfterLeaving(
  storage: StoragePort,
  access: EventAccess,
): Promise<{ readonly editors: number; readonly people: number }> {
  const rows = await storage.query({
    sql: `SELECT sum(edit_tier = 'edit') AS editors, count(*) AS people
          FROM event_participation WHERE canonical_event_id = ? AND person_id <> ?`,
    params: [access.event.id, access.participation.personId],
  });
  const r = z.object({ editors: z.number().nullable(), people: z.number() }).parse(rows[0]);
  return { editors: r.editors ?? 0, people: r.people };
}
