// SPDX-License-Identifier: AGPL-3.0-or-later
import { sql } from "drizzle-orm";
import {
  type AnySQLiteColumn,
  blob,
  check,
  foreignKey,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  unique,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

// DESIGN.md §10, transcribed. One SQLite dialect, two homes (D1 + SQLite file).
// Conventions: text PKs holding UUIDv7 generated in app code; enums as text + CHECK;
// time columns ISO-8601 text (instants UTC with Z; RFC 5545 wall-clock fields zone-less);
// JSON in text columns; booleans integer 0/1; created_at/updated_at set by app code.
// Note: §10 writes change_log.id as `bigserial` (a Postgres-ism); the SQLite-dialect
// rendering is INTEGER PRIMARY KEY AUTOINCREMENT — flagged for a design-deviation PR.

export const calendarConnection = sqliteTable(
  "calendar_connection",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id").notNull(),
    provider: text("provider").notNull().default("google"),
    accountEmail: text("account_email").notNull(),
    calendarId: text("calendar_id").notNull(),
    accessTokenEnc: text("access_token_enc").notNull(),
    refreshTokenEnc: text("refresh_token_enc").notNull(),
    tokenExpiry: text("token_expiry"),
    syncToken: text("sync_token"),
    // rc53 (T3): the push channel on this calendar — its id, the hash of its secret, Google's
    // id for it (to stop it), and when it expires. With no channel, watch_expires_at is when to
    // try making one again, after a failure.
    watchChannel: text("watch_channel"),
    watchTokenHash: text("watch_token_hash"),
    watchResourceId: text("watch_resource_id"),
    watchExpiresAt: text("watch_expires_at"),
    // rc40: 1 when WhenDoWe made the calendar, so disconnecting may offer to delete it.
    madeByUs: integer("made_by_us").notNull().default(0),
    // auth_error: revoked/expired grant (§12); worker skips its projections until reconnected.
    status: text("status").notNull().default("active"),
    // rc40: when the one "Reconnect Google Calendar" email went for this auth_error; cleared
    // on reconnecting, so the next loss mails again.
    reconnectMailedAt: text("reconnect_mailed_at"),
    // rc79 Q3: since when nothing has worked with this calendar, and when that was last seen;
    // both null while it works. After three days it is stopped: auth_error, failing_since kept.
    // retry_at: when to try again, set while no key to it can be had (§12's backoff).
    failingSince: text("failing_since"),
    failedAt: text("failed_at"),
    retryAt: text("retry_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    // One connection per target calendar; a duplicate would double-mirror every event.
    unique("calendar_connection_target_uq").on(t.ownerId, t.provider, t.calendarId),
    check(
      "calendar_connection_status_chk",
      sql`${t.status} IN ('active', 'auth_error', 'disconnected')`,
    ),
  ],
);

export const canonicalEvent = sqliteTable(
  "canonical_event",
  {
    id: text("id").primaryKey(),
    revision: integer("revision").notNull().default(1),
    origin: text("origin").notNull(),
    ownerId: text("owner_id").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    location: text("location"),
    // RFC 5545-native time model: wall-clock + TZID is AUTHORITATIVE;
    // UTC instants are derived, never stored as truth.
    startLocal: text("start_local").notNull(),
    endLocal: text("end_local").notNull(),
    tzid: text("tzid"), // IANA TZID; NULL only when all_day
    allDay: integer("all_day").notNull().default(0),
    rrule: text("rrule"), // verbatim RFC 5545 RRULE (validated subset at the zod boundary)
    exdates: text("exdates").notNull().default("[]"), // dates skipped (rc79), JSON local starts: recurrence.ts exdatesOf
    // The lifecycle, WORKFLOWS §5 verbatim (DESIGN §10 rc11). One column, one CHECK:
    // impossible pairs are unrepresentable. M0's 'active' became 'scheduled'.
    status: text("status").notNull().default("scheduled"),
    // The group the event was made for, if any: for LISTING a group's events. Access
    // is never derived from it — you see an event because you participate in it.
    groupId: text("group_id").references(() => personGroup.id, { onDelete: "set null" }),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    // rc21: purged this many days after it is past (§10 *Retention*); copied from its group.
    retainDays: integer("retain_days").notNull().default(365),
    // rc42: verified — answers count only from a mailed link or signed in. Null = not verified.
    verifiedAt: text("verified_at"),
    // rc56/rc59: an event you went to from a followed calendar, "<calendar_id>/<uid>", and the
    // revision its source last wrote (a number as text); it follows while that is its revision.
    followedFrom: text("followed_from"),
    followedUntil: text("followed_until"),
    // rc69 (DESIGN §10 *Who sees what of an event*), the editors' two settings, checked by zod
    // where they are read (no CHECK, so a later value needs no table rebuild).
    // Who sees who's coming: everyone | answered (Going or Maybe) | editors.
    peopleShown: text("people_shown").notNull().default("everyone"),
    // Bringing someone: anyone (who answered Going or Maybe) | suggest | off.
    bringing: text("bringing").notNull().default("anyone"),
    // The event's line, shown instead of "Busy" where an audience chose it. Null: "Busy".
    busyLine: text("busy_line"),
    // rc79 E2: deleted, and hidden everywhere from then on; purged once Undo is over
    // (privacy/deleting.ts). Null: not deleted.
    deletedAt: text("deleted_at"),
    // rc84: exactly one emoji, or none (src/emoji.ts).
    emoji: text("emoji"),
  },
  (t) => [
    index("canonical_event_group_idx").on(t.groupId),
    index("canonical_event_deleted_idx").on(t.deletedAt).where(sql`${t.deletedAt} IS NOT NULL`),
    // rc59: one event per person per followed event, so two taps of Going make one.
    uniqueIndex("canonical_event_followed_uq")
      .on(t.ownerId, t.followedFrom)
      .where(sql`${t.followedFrom} IS NOT NULL`),
    check(
      "canonical_event_origin_chk",
      sql`${t.origin} IN ('user_edit', 'imported_from_calendar')`,
    ),
    check(
      "canonical_event_status_chk",
      sql`${t.status} IN ('draft', 'proposed', 'scheduled', 'declined', 'withdrawn', 'cancelled')`,
    ),
    check("canonical_event_all_day_chk", sql`${t.allDay} IN (0, 1)`),
  ],
);

// RFC 5545 override components (RECURRENCE-ID). MVP: table EXISTS but stays EMPTY
// (seam, §5/§16) — no code path writes it yet. Phase 3 fills it; schema never moves.
export const eventOverride = sqliteTable(
  "event_override",
  {
    id: text("id").primaryKey(),
    canonicalEventId: text("canonical_event_id")
      .notNull()
      .references(() => canonicalEvent.id, { onDelete: "cascade" }),
    recurrenceId: text("recurrence_id").notNull(), // original occurrence DTSTART, wall-clock in parent tzid
    fieldOverrides: text("field_overrides").notNull(), // sparse {field: value}
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [unique("event_override_occurrence_uq").on(t.canonicalEventId, t.recurrenceId)],
);

export const projection = sqliteTable(
  "projection",
  {
    id: text("id").primaryKey(),
    canonicalEventId: text("canonical_event_id")
      .notNull()
      .references(() => canonicalEvent.id, { onDelete: "cascade" }),
    calendarConnectionId: text("calendar_connection_id")
      .notNull()
      .references(() => calendarConnection.id, { onDelete: "cascade" }),
    visibilityProfile: text("visibility_profile").notNull().default("FULL"),
    providerEventId: text("provider_event_id"), // null until first create
    providerEtag: text("provider_etag"),
    lastPushedHash: text("last_pushed_hash"), // hash of the FILTERED fieldset we last pushed
    recentWriteNonces: text("recent_write_nonces").notNull().default("[]"), // ring of last ~5 (§11)
    baseRevision: integer("base_revision"), // canonical revision last synced to this mirror
    state: text("state").notNull().default("pending_create"),
    lastError: text("last_error"),
    retryAt: text("retry_at"), // next retry for 'error' rows (capped backoff, §12)
    // rc40: when the copy was found deleted in the provider. From then on it is not put back
    // for this connection (the §10 deletion model's unsubscribe); null for a copy we removed.
    unsubscribedAt: text("unsubscribed_at"),
    // rc79 Q3: since when this copy, as it should be now (its hash; "" to be removed), has
    // failed. After a day it is left alone until that changes (decide.ts). Null when it hasn't.
    failingSince: text("failing_since"),
    failingHash: text("failing_hash"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    unique("projection_target_uq").on(t.canonicalEventId, t.calendarConnectionId),
    index("projection_state_idx").on(t.state), // worker scans by state
    index("projection_event_idx").on(t.canonicalEventId),
    check(
      "projection_state_chk",
      sql`${t.state} IN ('pending_create', 'synced', 'pending_update', 'pending_delete', 'deleted', 'error')`,
    ),
  ],
);

// Append-only; the UNIQUE (event, revision) makes the log a true serialization of history.
export const changeLog = sqliteTable(
  "change_log",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    canonicalEventId: text("canonical_event_id")
      .notNull()
      .references(() => canonicalEvent.id, { onDelete: "cascade" }),
    revision: integer("revision").notNull(),
    actor: text("actor").notNull(), // connection id / user id / 'system'
    source: text("source").notNull(), // 'ui' | 'inbound_sync'
    diff: text("diff").notNull(), // {field: {before, after}}
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    unique("change_log_revision_uq").on(t.canonicalEventId, t.revision),
    index("change_log_event_idx").on(t.canonicalEventId, t.revision),
    check("change_log_source_chk", sql`${t.source} IN ('ui', 'inbound_sync')`),
  ],
);

// --- People & login (MVP-1, DESIGN §10 rc7 sketch) ---------------------------------
// calendar_connection.owner_id will reference person.id; it gains no FK here because
// SQLite cannot add a constraint to an existing table without a rebuild, and §16's
// expand/contract rule forbids a destructive migration for it. The app enforces it.

export const person = sqliteTable("person", {
  id: text("id").primaryKey(),
  // Normalised (trimmed, lowercased) and verified: the identity key across login
  // methods, so a later "Sign in with Google" with the same address lands here.
  email: text("email").notNull().unique(),
  displayName: text("display_name"),
  createdAt: text("created_at").notNull(),
  // rc21: set on a TOMBSTONE — "a former member", standing in for an erased person in
  // one event, group or thread's history. Its address is '<id>@erased.invalid' (RFC 6761:
  // can never receive mail or sign in).
  erasedAt: text("erased_at"),
  // rc24: the first session. Null = never signed in, so the opt-out page may offer to delete
  // everything about the address without signing in (§10 *People who never signed up*).
  signedInAt: text("signed_in_at"),
  // rc25: set on a GUEST — someone who claimed a name from a shared link. Its address is
  // '<id>@guest.invalid' (RFC 6761): never mailed, can't sign in.
  guestAt: text("guest_at"),
});

export const loginToken = sqliteTable(
  "login_token",
  {
    id: text("id").primaryKey(),
    // SHA-256 of the emailed token; the token itself is never stored (§13).
    tokenHash: text("token_hash").notNull().unique(),
    // Keyed on email, not person: the first login creates the person.
    email: text("email").notNull(),
    expiresAt: text("expires_at").notNull(),
    consumedAt: text("consumed_at"),
    createdAt: text("created_at").notNull(),
    // rc30: the guest this link moves to the address it signs in (Confirm with email).
    guestId: text("guest_id").references(() => person.id, { onDelete: "set null" }),
    // rc51: the page that asked for sign-in, a path on this instance, checked when written
    // and again when read; the emailed link never carries it.
    nextPath: text("next_path"),
    // rc60: how the link was handed out — null when it was mailed; `console` when a shell in
    // the container printed it (sign-in-link). The session it makes says the same.
    via: text("via"),
  },
  (t) => [
    // Rate limiting counts recent tokens per address.
    index("login_token_email_idx").on(t.email, t.createdAt),
  ],
);

export const session = sqliteTable(
  "session",
  {
    id: text("id").primaryKey(),
    // SHA-256 of the cookie value; the cookie value itself is never stored (§13).
    tokenHash: text("token_hash").notNull().unique(),
    personId: text("person_id")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    createdAt: text("created_at").notNull(),
    expiresAt: text("expires_at").notNull(),
    revokedAt: text("revoked_at"),
    // rc42: how it was made (magic | google | invite). A record, not a gate; NULL = before rc42.
    via: text("via"),
  },
  (t) => [index("session_person_idx").on(t.personId)],
);

// --- Outbound mail cap (DESIGN §13 rc9) -------------------------------------------
// One row per RESERVED send slot (src/mail/capped.ts). Deliberately no recipient,
// subject, or purpose: a counter needs none of it, and this table would otherwise be
// a log of who was emailed when — personal data with no reason to exist.
export const mailSend = sqliteTable(
  "mail_send",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    day: text("day").notNull(), // YYYY-MM-DD, UTC
    month: text("month").notNull(), // YYYY-MM, UTC
    createdAt: text("created_at").notNull(),
    // rc21: 1 for mail that nobody signed in caused — a sign-in link. Those draw on a
    // smaller share of the daily cap of their own (DESIGN §13), so a script asking for
    // links to many addresses can't stop invites and answer links for the day.
    anonymous: integer("anonymous").notNull().default(0),
    // rc37: who caused it, for mail someone caused to another address; their share of
    // the cap counts these. Only who and when, never to whom or what; the rows go when
    // their month is over (privacy/purge.ts), and erasure nulls it at once.
    senderId: text("sender_id").references(() => person.id, { onDelete: "set null" }),
  },
  (t) => [
    index("mail_send_day_idx").on(t.day),
    index("mail_send_month_idx").on(t.month),
    index("mail_send_sender_day_idx").on(t.senderId, t.day),
    index("mail_send_sender_month_idx").on(t.senderId, t.month),
  ],
);

// --- What one account made (DESIGN §10 rc80) ----------------------------------------
// One row per thing made, or per few made at once (src/people/limits.ts): who, what kind, how many
// and when, never which. It outlives the thing, so making and deleting is still making; it goes
// after a day (privacy/purge.ts), and with the account.
export const accountMade = sqliteTable(
  "account_made",
  {
    id: text("id").primaryKey(),
    personId: text("person_id")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    // No CHECK, as held_action has none: a new kind then needs no rebuild (§16).
    kind: text("kind", { enum: ["events", "questions", "groups", "addresses"] }).notNull(),
    n: integer("n").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("account_made_person_idx").on(t.personId, t.kind, t.createdAt)],
);

// --- Groups (MVP-1 slice D, DESIGN §10 rc7 sketch, refined) -------------------------
// Refinement over the sketch: group_member gains `role`. The sketch could not say who
// may invite people or change the group; `organizer` can, `member` cannot.

export const personGroup = sqliteTable("person_group", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  createdBy: text("created_by")
    .notNull()
    .references(() => person.id),
  createdAt: text("created_at").notNull(),
  // rc21: how long its events are kept once past (§10 *Retention*); events copy it.
  retainDays: integer("retain_days").notNull().default(365),
  // rc42: events made from the group start verified (its organizers set it).
  defaultVerified: integer("default_verified").notNull().default(0),
  // rc84: one emoji, for its events that have none of their own.
  emoji: text("emoji"),
});

export const groupMember = sqliteTable(
  "group_member",
  {
    groupId: text("group_id")
      .notNull()
      .references(() => personGroup.id, { onDelete: "cascade" }),
    personId: text("person_id")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    // Copied onto new events for this group (MVP-2); editable per event.
    defaultEditTier: text("default_edit_tier").notNull().default("view"),
    defaultVisibility: text("default_visibility").notNull().default("FULL"),
    joinedAt: text("joined_at").notNull(),
    // rc21 (DESIGN §10 *Privacy basics*): how this person appears here. NULL handle =
    // their account's handle; their address is shown to the others only if show_email = 1.
    handle: text("handle"),
    showEmail: integer("show_email").notNull().default(0),
    // rc42: the default for "only my own email answers for me" on what is made from the group.
    defaultOwnAnswersOnly: integer("default_own_answers_only").notNull().default(0),
    // rc68 (DESIGN §10 *An account's picture*): "No picture here", the initial in this group
    // even when the account has a picture. A flag, not a row in `picture`.
    noPicture: integer("no_picture").notNull().default(0),
    // rc69: how this group's events go into your own feed and Google calendar —
    // as_is | line | busy; null is as_is — and your line for them ("Rehearsal").
    calendarAs: text("calendar_as"),
    ownLine: text("own_line"),
  },
  (t) => [
    unique("group_member_uq").on(t.groupId, t.personId),
    index("group_member_person_idx").on(t.personId),
    check("group_member_role_chk", sql`${t.role} IN ('organizer', 'member')`),
    check("group_member_edit_tier_chk", sql`${t.defaultEditTier} IN ('edit', 'propose', 'view')`),
    check(
      "group_member_visibility_chk",
      sql`${t.defaultVisibility} IN ('FULL', 'DETAILS', 'BUSY', 'HIDDEN')`,
    ),
  ],
);

// --- Group invites (MVP-1 slice D2) ----------------------------------------------
// An invite is ALSO a sign-in: the link was sent to that address, so following it
// proves ownership exactly as a magic link does. Token stored as a hash only (§13).
export const groupInvite = sqliteTable(
  "group_invite",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => personGroup.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    invitedBy: text("invited_by")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    editTier: text("edit_tier").notNull(),
    visibility: text("visibility").notNull(),
    expiresAt: text("expires_at").notNull(),
    acceptedAt: text("accepted_at"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("group_invite_group_idx").on(t.groupId, t.createdAt),
    check("group_invite_edit_tier_chk", sql`${t.editTier} IN ('edit', 'propose', 'view')`),
    check(
      "group_invite_visibility_chk",
      sql`${t.visibility} IN ('FULL', 'DETAILS', 'BUSY', 'HIDDEN')`,
    ),
  ],
);

// --- Event participation (MVP-2, DESIGN §10 rc7 sketch) ----------------------------
// The input desired() was always missing: who takes part in an event, what they may
// CHANGE (edit tier) and what they SEE (visibility) — two independent axes.
export const eventParticipation = sqliteTable(
  "event_participation",
  {
    canonicalEventId: text("canonical_event_id")
      .notNull()
      .references(() => canonicalEvent.id, { onDelete: "cascade" }),
    personId: text("person_id")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    editTier: text("edit_tier").notNull(),
    visibility: text("visibility").notNull(),
    // none | ack | accept | slot_vote — set by the organizer; filled in MVP-2 slice 2D.
    responseKind: text("response_kind").notNull().default("none"),
    responseState: text("response_state"),
    // going | maybe | not_going — any tier may state it (WORKFLOWS §3 rc7).
    attendance: text("attendance"),
    createdAt: text("created_at").notNull(),
    // When attendance was last stated (DESIGN §10 rc12: responses carry their own time).
    respondedAt: text("responded_at"),
    // When response_state last changed — "seen ✓ 14:02" (DESIGN §10 rc13, US-4).
    responseStateAt: text("response_state_at"),
    // rc21 (DESIGN §10 *Privacy basics*): how this person appears here. NULL handle =
    // their account's handle; their address is shown to the others only if show_email = 1.
    handle: text("handle"),
    showEmail: integer("show_email").notNull().default(0),
    // rc62 (DESIGN §10 *The person who added someone sees the address they typed*): who typed
    // this person's address. While set, `handle` is the name that adder gave, not the person's
    // own, and the adder sees the address. NULL once the person names themselves here.
    addedBy: text("added_by").references(() => person.id, { onDelete: "set null" }),
    // rc42 (DESIGN §10 *Who really answered*): how each answer in this row last arrived —
    // session | mailed | copied; NULL = before rc42, not recorded — and, for a copied
    // link, who copied it. A row holds two answers, so two pairs.
    attendanceVia: text("attendance_via"),
    attendanceViaBy: text("attendance_via_by").references(() => person.id, {
      onDelete: "set null",
    }),
    responseStateVia: text("response_state_via"),
    responseStateViaBy: text("response_state_via_by").references(() => person.id, {
      onDelete: "set null",
    }),
    // rc42: "only my own email answers for me" here; a person sets it, never an organizer.
    ownAnswersOnly: integer("own_answers_only").notNull().default(0),
    // rc40 (MVP-4 G3): 0 = "Don't put this in my calendar" — out of this person's feeds and
    // synced calendar; changes nothing for anyone else. A person sets it, never an organizer.
    inCalendar: integer("in_calendar").notNull().default(1),
    // rc69: at BUSY, 1 shows the event's line where it has one, 0 always "Busy". An editor sets it.
    showsLine: integer("shows_line").notNull().default(1),
    // rc69: how this event goes into this person's own feed and Google calendar — as_is | line |
    // busy; null takes the group's default — and their own line for it. A person sets these.
    calendarAs: text("calendar_as"),
    ownLine: text("own_line"),
    // rc68: 1 = shown without a picture here. Set when they leave the event's group, having
    // shown themselves there without their account's picture; while in it, the membership says.
    noPicture: integer("no_picture").notNull().default(0),
  },
  (t) => [
    unique("event_participation_uq").on(t.canonicalEventId, t.personId),
    index("event_participation_person_idx").on(t.personId),
    check("event_participation_edit_tier_chk", sql`${t.editTier} IN ('edit', 'propose', 'view')`),
    check(
      "event_participation_visibility_chk",
      sql`${t.visibility} IN ('FULL', 'DETAILS', 'BUSY', 'HIDDEN')`,
    ),
    check(
      "event_participation_response_kind_chk",
      sql`${t.responseKind} IN ('none', 'ack', 'accept', 'slot_vote')`,
    ),
    check(
      "event_participation_attendance_chk",
      sql`${t.attendance} IS NULL OR ${t.attendance} IN ('going', 'maybe', 'not_going')`,
    ),
  ],
);

// --- Time polls (MVP-2 slice 2C; WORKFLOWS §9 delta 3, US-13) -----------------------
// A `proposed` event carries candidate times; each participant answers per candidate.
// Candidates share the event's all_day/tzid (one poll, one kind of time) — stored per
// row anyway so confirm copies a self-contained time, exactly the event's shape.
export const eventCandidate = sqliteTable(
  "event_candidate",
  {
    canonicalEventId: text("canonical_event_id")
      .notNull()
      .references(() => canonicalEvent.id, { onDelete: "cascade" }),
    slotIndex: integer("slot_index").notNull(),
    allDay: integer("all_day").notNull(),
    startLocal: text("start_local").notNull(),
    endLocal: text("end_local").notNull(),
    tzid: text("tzid"),
  },
  (t) => [
    primaryKey({ name: "event_candidate_pk", columns: [t.canonicalEventId, t.slotIndex] }),
    check("event_candidate_slot_chk", sql`${t.slotIndex} >= 0`),
  ],
);

export const slotResponse = sqliteTable(
  "slot_response",
  {
    canonicalEventId: text("canonical_event_id").notNull(),
    slotIndex: integer("slot_index").notNull(),
    personId: text("person_id")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    answer: text("answer").notNull(),
    respondedAt: text("responded_at").notNull(),
  },
  (t) => [
    primaryKey({
      name: "slot_response_pk",
      columns: [t.canonicalEventId, t.slotIndex, t.personId],
    }),
    // A vote can only be for a candidate that exists; deleting the event cascades.
    foreignKey({
      name: "slot_response_candidate_fk",
      columns: [t.canonicalEventId, t.slotIndex],
      foreignColumns: [eventCandidate.canonicalEventId, eventCandidate.slotIndex],
    }).onDelete("cascade"),
    index("slot_response_person_idx").on(t.personId),
    check("slot_response_answer_chk", sql`${t.answer} IN ('yes', 'ifneedbe', 'no')`),
  ],
);

// --- Responses (MVP-2 slice 2D, DESIGN §10 rc12) -------------------------------------
// Feedback: append-only notes ("might be late"), attributed. Not change_log rows —
// those are keyed by revision and would turn every note into an edit conflict.
export const eventFeedback = sqliteTable(
  "event_feedback",
  {
    id: text("id").primaryKey(),
    canonicalEventId: text("canonical_event_id")
      .notNull()
      .references(() => canonicalEvent.id, { onDelete: "cascade" }),
    personId: text("person_id")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    createdAt: text("created_at").notNull(),
    // rc42: how the note arrived, as on event_participation.
    answeredVia: text("answered_via"),
    answeredViaBy: text("answered_via_by").references(() => person.id, { onDelete: "set null" }),
  },
  (t) => [index("event_feedback_event_idx").on(t.canonicalEventId, t.createdAt)],
);

// The account-less surface (DESIGN §13 token links): one action × one event × one
// person. Only the hash is stored; issuing again replaces the row (rotate on resend).
export const responseToken = sqliteTable(
  "response_token",
  {
    tokenHash: text("token_hash").primaryKey(),
    canonicalEventId: text("canonical_event_id")
      .notNull()
      .references(() => canonicalEvent.id, { onDelete: "cascade" }),
    personId: text("person_id")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    action: text("action").notNull(),
    expiresAt: text("expires_at").notNull(),
    createdAt: text("created_at").notNull(),
    // rc42: mailed (we sent it to the person's address) | copied (an organizer took it,
    // rc36), and for a copied link who copied it. NULL = issued before rc42.
    origin: text("origin"),
    issuedBy: text("issued_by").references(() => person.id, { onDelete: "set null" }),
  },
  (t) => [
    unique("response_token_scope_uq").on(t.canonicalEventId, t.personId, t.action),
    index("response_token_person_idx").on(t.personId),
    check("response_token_action_chk", sql`${t.action} IN ('vote', 'attend')`),
  ],
);

// The propose tier (DESIGN §10 rc13, MVP-2 slice 2E-2): an edit that waits for an `edit`
// participant to accept or reject it. `fields` is the full proposed field set; accepting
// applies it only at `base_revision`, so an accepted proposal is always revision
// base_revision + 1 — the join that names the proposer in history.
export const eventChangeProposal = sqliteTable(
  "event_change_proposal",
  {
    id: text("id").primaryKey(),
    canonicalEventId: text("canonical_event_id")
      .notNull()
      .references(() => canonicalEvent.id, { onDelete: "cascade" }),
    proposedBy: text("proposed_by")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    baseRevision: integer("base_revision").notNull(),
    fields: text("fields").notNull(),
    status: text("status").notNull(),
    decidedBy: text("decided_by").references(() => person.id, { onDelete: "set null" }),
    decidedAt: text("decided_at"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("event_change_proposal_event_idx").on(t.canonicalEventId, t.status),
    check(
      "event_change_proposal_status_chk",
      sql`${t.status} IN ('pending', 'accepted', 'rejected', 'withdrawn', 'superseded')`,
    ),
  ],
);

// Who was added to or removed from an event, by whom (DESIGN rc15, slice 2F). Not a
// revision: a change_log row would bump the revision and turn a concurrent field edit
// into a conflict. Append-only; shown in the event's one attributed trail.
export const eventParticipantChange = sqliteTable(
  "event_participant_change",
  {
    id: text("id").primaryKey(),
    canonicalEventId: text("canonical_event_id")
      .notNull()
      .references(() => canonicalEvent.id, { onDelete: "cascade" }),
    personId: text("person_id")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    action: text("action").notNull(),
    actorId: text("actor_id")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    createdAt: text("created_at").notNull(),
    // rc82: on a removal, the name of someone still shown as they were typed; null otherwise.
    shownAs: text("shown_as"),
  },
  (t) => [
    index("event_participant_change_event_idx").on(t.canonicalEventId, t.createdAt),
    check("event_participant_change_action_chk", sql`${t.action} IN ('added', 'removed')`),
  ],
);

// --- Plans (DESIGN §10 rc19, slice P1) ------------------------------------------------
// Several events proposed, compared and accepted as one. People plan in a thread with
// members and an organizer; a plan answers another plan (answers_id) and belongs to the
// question its chain of answers started (question_id). Accepting writes each plan event
// as a scheduled canonical_event and records the link in plan_event.canonical_event_id.
export const planThread = sqliteTable("plan_thread", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  organizerId: text("organizer_id")
    .notNull()
    .references(() => person.id, { onDelete: "cascade" }),
  tzid: text("tzid").notNull(),
  createdAt: text("created_at").notNull(),
  // rc27: the group it was started from, if any — accepting gives that group's BUSY
  // members the result, and the events take it as their provenance.
  groupId: text("group_id").references(() => personGroup.id, { onDelete: "set null" }),
  // rc29: when a shared link was first made. Set, the organizer decides however few
  // members there are, and it stays set, so who decides can't change between two votes.
  sharedAt: text("shared_at"),
  // rc42: verified — votes count only from a mailed link or signed in. Null = not verified.
  verifiedAt: text("verified_at"),
  // rc84: one emoji, which goes to the events it becomes.
  emoji: text("emoji"),
});

export const planThreadMember = sqliteTable(
  "plan_thread_member",
  {
    threadId: text("thread_id")
      .notNull()
      .references(() => planThread.id, { onDelete: "cascade" }),
    personId: text("person_id")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    createdAt: text("created_at").notNull(),
    // rc21 (DESIGN §10 *Privacy basics*): how this person appears here. NULL handle =
    // their account's handle; their address is shown to the others only if show_email = 1.
    handle: text("handle"),
    showEmail: integer("show_email").notNull().default(0),
    // rc62 (DESIGN §10 *The person who added someone sees the address they typed*): who typed
    // this person's address. While set, `handle` is the name that adder gave, not the person's
    // own, and the adder sees the address. NULL once the person names themselves here.
    addedBy: text("added_by").references(() => person.id, { onDelete: "set null" }),
    // rc42: "only my own email answers for me" in this thread; the person sets it.
    ownAnswersOnly: integer("own_answers_only").notNull().default(0),
    // rc68: as on an event's participation: 1 once they left the thread's group, where they were
    // shown without their account's picture.
    noPicture: integer("no_picture").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.threadId, t.personId] }),
    index("plan_thread_member_person_idx").on(t.personId),
  ],
);

export const plan = sqliteTable(
  "plan",
  {
    id: text("id").primaryKey(),
    threadId: text("thread_id")
      .notNull()
      .references(() => planThread.id, { onDelete: "cascade" }),
    authorId: text("author_id")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    message: text("message"),
    answersId: text("answers_id").references((): AnySQLiteColumn => plan.id),
    restOf: integer("rest_of").notNull().default(0),
    questionId: text("question_id").notNull(),
    status: text("status").notNull(),
    replacedBy: text("replaced_by").references((): AnySQLiteColumn => plan.id),
    decidedBy: text("decided_by").references(() => person.id, { onDelete: "set null" }),
    decisionId: text("decision_id"),
    sentAt: text("sent_at"),
    decidedAt: text("decided_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    index("plan_thread_idx").on(t.threadId, t.status),
    // At most one draft per author per thread: "Your draft" is a single thing.
    uniqueIndex("plan_one_draft_uq").on(t.threadId, t.authorId).where(sql`${t.status} = 'draft'`),
    check(
      "plan_status_chk",
      sql`${t.status} IN ('draft', 'on_table', 'accepted', 'replaced', 'withdrawn')`,
    ),
    check("plan_rest_of_chk", sql`${t.restOf} IN (0, 1)`),
  ],
);

export const planEvent = sqliteTable(
  "plan_event",
  {
    // Cascade only ever fires for a discarded draft: a sent plan is never deleted.
    planId: text("plan_id")
      .notNull()
      .references(() => plan.id, { onDelete: "cascade" }),
    sid: text("sid").notNull(),
    title: text("title").notNull(),
    allDay: integer("all_day").notNull(),
    startLocal: text("start_local").notNull(),
    endLocal: text("end_local").notNull(),
    who: text("who").notNull().default("[]"),
    // rc26: a poll's place and notes, copied to each time it offers. Escaped on render.
    location: text("location"),
    description: text("description"),
    canonicalEventId: text("canonical_event_id").references(() => canonicalEvent.id, {
      onDelete: "set null",
    }),
  },
  (t) => [
    primaryKey({ columns: [t.planId, t.sid] }),
    index("plan_event_canonical_idx").on(t.canonicalEventId),
    check("plan_event_all_day_chk", sql`${t.allDay} IN (0, 1)`),
  ],
);

export const planVote = sqliteTable(
  "plan_vote",
  {
    planId: text("plan_id")
      .notNull()
      .references(() => plan.id, { onDelete: "cascade" }),
    personId: text("person_id")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    answer: text("answer").notNull(),
    respondedAt: text("responded_at").notNull(),
    // rc42: how this vote arrived (session | mailed | copied | shared) and who copied the link.
    answeredVia: text("answered_via"),
    answeredViaBy: text("answered_via_by").references(() => person.id, { onDelete: "set null" }),
  },
  (t) => [
    primaryKey({ columns: [t.planId, t.personId] }),
    check("plan_vote_answer_chk", sql`${t.answer} IN ('yes', 'ifneedbe', 'no')`),
  ],
);

// Notes on days (slice P5): need no agreement, only attribution; private = author only.
export const planNote = sqliteTable(
  "plan_note",
  {
    id: text("id").primaryKey(),
    threadId: text("thread_id")
      .notNull()
      .references(() => planThread.id, { onDelete: "cascade" }),
    authorId: text("author_id")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    firstDay: text("first_day").notNull(),
    lastDay: text("last_day").notNull(),
    body: text("body").notNull(),
    private: integer("private").notNull().default(0),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("plan_note_thread_idx").on(t.threadId, t.firstDay),
    check("plan_note_private_chk", sql`${t.private} IN (0, 1)`),
  ],
);

export type CalendarConnectionRow = typeof calendarConnection.$inferSelect;
export type CanonicalEventRow = typeof canonicalEvent.$inferSelect;
export type EventOverrideRow = typeof eventOverride.$inferSelect;
export type ProjectionRow = typeof projection.$inferSelect;
export type ChangeLogRow = typeof changeLog.$inferSelect;
export type PersonRow = typeof person.$inferSelect;
export type LoginTokenRow = typeof loginToken.$inferSelect;
export type SessionRow = typeof session.$inferSelect;
export type EventParticipationRow = typeof eventParticipation.$inferSelect;

// --- Privacy basics (DESIGN §10 rc21) -------------------------------------------------
// What the purge pipeline removed, by id only — never an address or any content — kept
// for the backup window (35 days) so a restore can re-apply it before serving again.

export const erasureLedger = sqliteTable(
  "erasure_ledger",
  {
    kind: text("kind").notNull(), // person | event | group | thread
    id: text("id").notNull(),
    erasedAt: text("erased_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.kind, t.id] }),
    check("erasure_ledger_kind_chk", sql`${t.kind} IN ('person', 'event', 'group', 'thread')`),
  ],
);

// rc22: an account whose deletion was asked for, waiting 7 days. The emailed link (its
// hash here) keeps the account or deletes it at once; the cron's purge pass deletes it
// at erase_after. The row goes with the person.
export const accountDeletion = sqliteTable(
  "account_deletion",
  {
    personId: text("person_id")
      .primaryKey()
      .references(() => person.id, { onDelete: "cascade" }),
    requestedAt: text("requested_at").notNull(),
    eraseAfter: text("erase_after").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    // rc24: 1 = also stop anyone emailing the address, once it is erased (asked on the page).
    suppress: integer("suppress").notNull().default(0),
    // rc40: what happens to the copies in Google on the day — remove | keep | calendar.
    calendarCopies: text("calendar_copies").notNull().default("remove"),
  },
  (t) => [index("account_deletion_due_idx").on(t.eraseAfter)],
);

// rc24: opt-outs (§10 *People who never signed up*). No address is stored: the SHA-256 of
// the normalised address, scoped to everyone, one group, or one person who sends.
export const mailSuppression = sqliteTable(
  "mail_suppression",
  {
    addressHash: text("address_hash").notNull(),
    scope: text("scope").notNull(),
    scopeId: text("scope_id").notNull().default(""),
    createdAt: text("created_at").notNull(),
    // rc51: "Stop emails — {name} can send me the link". Changes only what that person reads.
    prefersLinks: integer("prefers_links").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.addressHash, t.scope, t.scopeId] }),
    check("mail_suppression_scope_chk", sql`${t.scope} IN ('all', 'group', 'person')`),
  ],
);

// rc24: the opt-out link in every email someone else caused, one per send, for 90 days.
// Keyed by address: an invite or answer link may go to an address no person has yet.
export const optOutToken = sqliteTable(
  "opt_out_token",
  {
    tokenHash: text("token_hash").primaryKey(),
    email: text("email").notNull(),
    senderId: text("sender_id").references(() => person.id, { onDelete: "cascade" }),
    groupId: text("group_id").references(() => personGroup.id, { onDelete: "set null" }),
    createdAt: text("created_at").notNull(),
    expiresAt: text("expires_at").notNull(),
  },
  (t) => [index("opt_out_token_email_idx").on(t.email)],
);

// rc26: the account-less vote link for a thread — one person × one thread, re-answerable
// for 14 days; issuing again replaces it (§13 token links). Only the hash is stored.
export const planVoteToken = sqliteTable(
  "plan_vote_token",
  {
    tokenHash: text("token_hash").primaryKey(),
    threadId: text("thread_id")
      .notNull()
      .references(() => planThread.id, { onDelete: "cascade" }),
    personId: text("person_id")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    expiresAt: text("expires_at").notNull(),
    createdAt: text("created_at").notNull(),
    // rc42: mailed | copied, and who copied it.
    origin: text("origin"),
    issuedBy: text("issued_by").references(() => person.id, { onDelete: "set null" }),
  },
  (t) => [unique("plan_vote_token_thread_person_uq").on(t.threadId, t.personId)],
);

// rc25: one link for a whole question, pasted into a group chat; re-issuing replaces it.
// Only the hash is stored.
export const shareLink = sqliteTable("share_link", {
  tokenHash: text("token_hash").primaryKey(),
  threadId: text("thread_id")
    .notNull()
    .unique()
    .references(() => planThread.id, { onDelete: "cascade" }),
  createdBy: text("created_by")
    .notNull()
    .references(() => person.id, { onDelete: "cascade" }),
  expiresAt: text("expires_at").notNull(),
  createdAt: text("created_at").notNull(),
});

// rc25: "keep this link" — changes one guest's answers in one question. Only the hash.
export const guestClaim = sqliteTable(
  "guest_claim",
  {
    tokenHash: text("token_hash").primaryKey(),
    personId: text("person_id")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    threadId: text("thread_id")
      .notNull()
      .references(() => planThread.id, { onDelete: "cascade" }),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("guest_claim_thread_idx").on(t.threadId, t.createdAt)],
);

// rc34 (DESIGN §10 *Calendar feeds*): one secret link per person, per feed — their own
// (group_id NULL) or a group's. The hash is the lookup; the encrypted token is there only
// so its owner can be shown it again. Making a new link replaces the row.
// rc36 (*Group calendar links*): the same table holds a group's links for people outside
// it (kind 'shared'): labelled, at a tier, as many as wanted, kept by an organizer
// (person_id), who caps what they show; made_by remembers who made them.
export const feedToken = sqliteTable(
  "feed_token",
  {
    tokenHash: text("token_hash").primaryKey(),
    tokenEnc: text("token_enc").notNull(),
    personId: text("person_id")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    groupId: text("group_id").references(() => personGroup.id, { onDelete: "cascade" }),
    createdAt: text("created_at").notNull(),
    // feed | shared — checked by zod where it is read (SQLite can't add a CHECK by ALTER).
    kind: text("kind").notNull().default("feed"),
    // shared only: who it is for ("Grandparents") and what it shows (DETAILS | LINE | BUSY;
    // rc69 added LINE: the event's line where it has one, "Busy" where not).
    label: text("label"),
    tier: text("tier"),
    madeBy: text("made_by").references(() => person.id, { onDelete: "set null" }),
  },
  (t) => [
    // One feed per person per scope; NULLs are distinct in a UNIQUE constraint, so your
    // own feed has an index of its own. Shared links have no limit (rc36).
    uniqueIndex("feed_token_group_uq")
      .on(t.personId, t.groupId)
      .where(sql`${t.kind} = 'feed' AND ${t.groupId} IS NOT NULL`),
    uniqueIndex("feed_token_own_uq")
      .on(t.personId)
      .where(sql`${t.kind} = 'feed' AND ${t.groupId} IS NULL`),
    index("feed_token_shared_idx").on(t.groupId).where(sql`${t.kind} = 'shared'`),
  ],
);

// rc42 (§10 *Who really answered*): a receipt for an answer on a verified event or thread
// that did NOT go out — the address opted out, its share of the mail cap was used, or the
// provider refused — so the history can say so. Sent receipts leave no row: the mailbox is
// the record. Exactly one of the two containers is set.
export const receiptUnsent = sqliteTable(
  "receipt_unsent",
  {
    id: text("id").primaryKey(),
    canonicalEventId: text("canonical_event_id").references(() => canonicalEvent.id, {
      onDelete: "cascade",
    }),
    threadId: text("thread_id").references(() => planThread.id, { onDelete: "cascade" }),
    personId: text("person_id")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    reason: text("reason").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("receipt_unsent_event_idx").on(t.canonicalEventId),
    index("receipt_unsent_thread_idx").on(t.threadId),
    check(
      "receipt_unsent_one_chk",
      sql`(${t.canonicalEventId} IS NULL) <> (${t.threadId} IS NULL)`,
    ),
    check("receipt_unsent_reason_chk", sql`${t.reason} IN ('suppressed', 'capped', 'failed')`),
  ],
);

// rc51 (§10 *Mail that stops*): in a verified event or thread of exactly two people, the
// moments one of them stopped the other's email or took it back, and each email of the
// other's that then didn't go out. Never which opt-out did it. Exactly one container is set.
export const mailTrail = sqliteTable(
  "mail_trail",
  {
    id: text("id").primaryKey(),
    canonicalEventId: text("canonical_event_id").references(() => canonicalEvent.id, {
      onDelete: "cascade",
    }),
    threadId: text("thread_id").references(() => planThread.id, { onDelete: "cascade" }),
    // Whose email stopped, started again, or didn't go out.
    personId: text("person_id")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    // unsent: what the email was.
    what: text("what"),
    // unsent: whose email it was; a former member once they are erased.
    causedBy: text("caused_by").references(() => person.id, { onDelete: "set null" }),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("mail_trail_event_idx").on(t.canonicalEventId),
    index("mail_trail_thread_idx").on(t.threadId),
    check("mail_trail_one_chk", sql`(${t.canonicalEventId} IS NULL) <> (${t.threadId} IS NULL)`),
    check("mail_trail_kind_chk", sql`${t.kind} IN ('stopped', 'stopped_links', 'again', 'unsent')`),
    check("mail_trail_what_chk", sql`(${t.kind} = 'unsent') = (${t.what} IS NOT NULL)`),
  ],
);

// rc42 (§10 *Who really answered*): what a verified event or thread needs everyone on it to
// agree to — to stop verifying, to remove an event for good, or to keep it for less long
// (`retain_days`, the new period). One open at a time per container. Open while closed_at
// is null and expires_at is ahead; past it, it has lapsed, and is closed as such the next
// time anyone acts on it. Exactly one container is set.
export const verifiedRequest = sqliteTable(
  "verified_request",
  {
    id: text("id").primaryKey(),
    canonicalEventId: text("canonical_event_id").references(() => canonicalEvent.id, {
      onDelete: "cascade",
    }),
    threadId: text("thread_id").references(() => planThread.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    retainDays: integer("retain_days"),
    askedBy: text("asked_by").references(() => person.id, { onDelete: "set null" }),
    askedAt: text("asked_at").notNull(),
    expiresAt: text("expires_at").notNull(),
    closedAt: text("closed_at"),
    outcome: text("outcome"),
  },
  (t) => [
    uniqueIndex("verified_request_open_event_uq")
      .on(t.canonicalEventId)
      .where(sql`${t.closedAt} IS NULL AND ${t.canonicalEventId} IS NOT NULL`),
    uniqueIndex("verified_request_open_thread_uq")
      .on(t.threadId)
      .where(sql`${t.closedAt} IS NULL AND ${t.threadId} IS NOT NULL`),
    check(
      "verified_request_one_chk",
      sql`(${t.canonicalEventId} IS NULL) <> (${t.threadId} IS NULL)`,
    ),
    check("verified_request_kind_chk", sql`${t.kind} IN ('unverify', 'remove', 'shorten')`),
    check(
      "verified_request_outcome_chk",
      sql`${t.outcome} IS NULL OR ${t.outcome} IN ('agreed', 'refused', 'lapsed')`,
    ),
  ],
);

// Each person's answer to a request: by a link mailed to them, or signed in — never copied.
export const verifiedRequestAnswer = sqliteTable(
  "verified_request_answer",
  {
    requestId: text("request_id")
      .notNull()
      .references(() => verifiedRequest.id, { onDelete: "cascade" }),
    personId: text("person_id")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    answer: text("answer").notNull(),
    answeredAt: text("answered_at").notNull(),
    answeredVia: text("answered_via").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.requestId, t.personId] }),
    check("verified_request_answer_chk", sql`${t.answer} IN ('yes', 'no')`),
    check("verified_request_answer_via_chk", sql`${t.answeredVia} IN ('session', 'mailed')`),
  ],
);

// The link mailed to each person asked: one per person per request. Only the hash is
// stored; it lives as long as the request may.
export const verifiedRequestToken = sqliteTable(
  "verified_request_token",
  {
    tokenHash: text("token_hash").primaryKey(),
    requestId: text("request_id")
      .notNull()
      .references(() => verifiedRequest.id, { onDelete: "cascade" }),
    personId: text("person_id")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    expiresAt: text("expires_at").notNull(),
  },
  (t) => [unique("verified_request_token_uq").on(t.requestId, t.personId)],
);

// rc43 (§10 *Capabilities*): what an account may use where the instance limits it.
export const accountCapability = sqliteTable(
  "account_capability",
  {
    personId: text("person_id")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    capability: text("capability").notNull(),
    grantedAt: text("granted_at").notNull(),
    grantedBy: text("granted_by").references(() => person.id, { onDelete: "set null" }),
  },
  (t) => [
    primaryKey({ columns: [t.personId, t.capability] }),
    check(
      "account_capability_chk",
      sql`${t.capability} IN ('verify', 'calendar_sync', 'long_history')`,
    ),
  ],
);

// The operator page's log: every grant and revoke, and who did it.
export const capabilityChange = sqliteTable(
  "capability_change",
  {
    id: text("id").primaryKey(),
    personId: text("person_id").references(() => person.id, { onDelete: "set null" }),
    capability: text("capability").notNull(),
    action: text("action").notNull(),
    actorId: text("actor_id").references(() => person.id, { onDelete: "set null" }),
    createdAt: text("created_at").notNull(),
  },
  (t) => [check("capability_change_action_chk", sql`${t.action} IN ('granted', 'revoked')`)],
);

// rc41 (DESIGN §10 *Busy times while you pick*): the Google calendars whose busy times shade
// this person's picker. Only the ids; the busy times themselves are never stored.
export const busyCalendar = sqliteTable(
  "busy_calendar",
  {
    connectionId: text("connection_id")
      .notNull()
      .references(() => calendarConnection.id, { onDelete: "cascade" }),
    calendarId: text("calendar_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.connectionId, t.calendarId] })],
);

// rc46 (DESIGN §10 *Asking when*), slice A0: an action that mails other people waits a
// minute, with Undo while it can still be held back. The scheduled pass claims it
// (taken_at, Undo gone) and runs it at most once; outcome is shown to the actor for a day.
export const heldAction = sqliteTable(
  "held_action",
  {
    id: text("id").primaryKey(),
    actorId: text("actor_id")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    threadId: text("thread_id").references(() => planThread.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    args: text("args").notNull().default("{}"),
    dueAt: text("due_at").notNull(),
    takenAt: text("taken_at"),
    outcome: text("outcome"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("held_action_due").on(t.dueAt).where(sql`${t.takenAt} IS NULL`),
    index("held_action_thread_idx").on(t.threadId, t.actorId),
    // rc46 (2026-11-16): the kind is checked by the app on every read, not a CHECK here —
    // SQLite can't change a CHECK in place (DESIGN §16's transient-table exception, 0041).
  ],
);

// rc46 (DESIGN §10 *Asking when*), slice A2: an Ask when question nobody has been asked yet,
// saved as you go. Kept apart from plans so plan drafts are untouched; asking turns it into a
// thread and deletes it in one batch. Untouched for 90 days, the purge pass removes it.
export const askDraft = sqliteTable(
  "ask_draft",
  {
    id: text("id").primaryKey(),
    authorId: text("author_id")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    groupId: text("group_id").references(() => personGroup.id, { onDelete: "set null" }),
    body: text("body").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [index("ask_draft_author").on(t.authorId, t.updatedAt)],
);

// rc56 (DESIGN §10 *Following calendars*), slice F1: a calendar someone follows by its iCal
// link. One row per link however many follow it; what it holds is a cache (followed_event),
// and the row goes when nobody follows it any more. etag/last_modified are what the last
// fetch gave, for a conditional request; fetched_at is when what's kept last changed (rc57).
export const followedCalendar = sqliteTable(
  "followed_calendar",
  {
    id: text("id").primaryKey(),
    url: text("url").notNull().unique(),
    name: text("name"),
    etag: text("etag"),
    lastModified: text("last_modified"),
    fetchedAt: text("fetched_at"),
    status: text("status").notNull().default("ok"),
    leftOut: integer("left_out").notNull().default(0),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    check("followed_calendar_status_chk", sql`${t.status} IN ('ok', 'unreadable', 'refused')`),
  ],
);

// Who follows a calendar: a person for themselves, or a group (exactly one of the two), with
// the name and colour this follower gave it.
export const calendarFollow = sqliteTable(
  "calendar_follow",
  {
    id: text("id").primaryKey(),
    calendarId: text("calendar_id")
      .notNull()
      .references(() => followedCalendar.id, { onDelete: "cascade" }),
    personId: text("person_id").references(() => person.id, { onDelete: "cascade" }),
    groupId: text("group_id").references(() => personGroup.id, { onDelete: "cascade" }),
    name: text("name"),
    colour: text("colour").notNull(),
    createdAt: text("created_at").notNull(),
    // rc82: 1 = followed just for themselves: nobody else is shown the calendar's name, address
    // or text. Only ever a person's own follow.
    private: integer("private").notNull().default(0),
    // rc82: who pasted its address, and so is shown it. NULL: followed by its id, or not known.
    pastedBy: text("pasted_by").references(() => person.id, { onDelete: "set null" }),
    // rc84: one emoji, chosen by whoever follows it, for its events that have none of their own.
    emoji: text("emoji"),
  },
  (t) => [
    check("calendar_follow_one_chk", sql`(${t.personId} IS NULL) <> (${t.groupId} IS NULL)`),
    uniqueIndex("calendar_follow_person_uq")
      .on(t.personId, t.calendarId)
      .where(sql`${t.personId} IS NOT NULL`),
    uniqueIndex("calendar_follow_group_uq")
      .on(t.groupId, t.calendarId)
      .where(sql`${t.groupId} IS NOT NULL`),
    index("calendar_follow_calendar_idx").on(t.calendarId),
  ],
);

// A followed calendar's events in the window kept (today to KEEP_DAYS ahead), one row per
// occurrence: uid is the feed's UID, and for a date of a series its original start too.
// Wall-clock times as everywhere (§10); a UTC time in the feed is kept in the feed's zone.
export const followedEvent = sqliteTable(
  "followed_event",
  {
    calendarId: text("calendar_id")
      .notNull()
      .references(() => followedCalendar.id, { onDelete: "cascade" }),
    uid: text("uid").notNull(),
    title: text("title").notNull(),
    location: text("location"),
    description: text("description"),
    url: text("url"),
    startLocal: text("start_local").notNull(),
    endLocal: text("end_local").notNull(),
    tzid: text("tzid"),
    allDay: integer("all_day").notNull(),
    status: text("status").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.calendarId, t.uid] }),
    index("followed_event_start_idx").on(t.calendarId, t.startLocal),
    check("followed_event_status_chk", sql`${t.status} IN ('confirmed', 'cancelled')`),
  ],
);

// rc60 (DESIGN §10 *Running without email*): the setup link that makes an instance's first
// owner. At most one is live: making one deletes the rest. Only the SHA-256 is kept (§13).
export const setupToken = sqliteTable("setup_token", {
  id: text("id").primaryKey(),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: text("expires_at").notNull(),
  consumedAt: text("consumed_at"),
  createdAt: text("created_at").notNull(),
});

// rc60: operators kept by the instance, beside OPERATOR_EMAILS (rc43); either makes one.
export const instanceOperator = sqliteTable("instance_operator", {
  personId: text("person_id")
    .primaryKey()
    .references(() => person.id, { onDelete: "cascade" }),
  addedAt: text("added_at").notNull(),
  // Null: the setup link made them.
  addedBy: text("added_by").references(() => person.id, { onDelete: "set null" }),
});

// rc68 (DESIGN §10 *An account's picture*): a photo, its metadata already removed
// (src/people/picture-file.ts). One row for the account (group_id NULL) and one per group
// that has its own. The id is random and new on every upload: it is the address the
// picture is served at, and the only permission to see it.
export const picture = sqliteTable(
  "picture",
  {
    id: text("id").primaryKey(),
    personId: text("person_id")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    groupId: text("group_id"),
    type: text("type").notNull(),
    bytes: blob("bytes", { mode: "buffer" }).notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    // A group's picture goes with the membership: leaving, removal and deleting the group.
    foreignKey({
      name: "picture_member_fk",
      columns: [t.groupId, t.personId],
      foreignColumns: [groupMember.groupId, groupMember.personId],
    }).onDelete("cascade"),
    uniqueIndex("picture_account_uq").on(t.personId).where(sql`${t.groupId} IS NULL`),
    uniqueIndex("picture_group_uq").on(t.personId, t.groupId).where(sql`${t.groupId} IS NOT NULL`),
    check("picture_type_chk", sql`${t.type} IN ('image/jpeg', 'image/png', 'image/webp')`),
  ],
);

// rc69 (DESIGN §10 *Who sees what of an event*): someone a guest suggests bringing, waiting for
// an editor. The person suggested hears nothing until an editor invites them; the row is
// deleted when an editor decides, and goes with the event and with the suggester.
export const guestSuggestion = sqliteTable(
  "guest_suggestion",
  {
    id: text("id").primaryKey(),
    canonicalEventId: text("canonical_event_id")
      .notNull()
      .references(() => canonicalEvent.id, { onDelete: "cascade" }),
    // Never mailed, and shown to the event's editors only.
    email: text("email").notNull(),
    // The name the guest gave, as the people picker asks.
    name: text("name"),
    // 1 = chosen by name from people the guest knows, not typed: the editors see no address.
    picked: integer("picked").notNull().default(0),
    suggestedBy: text("suggested_by")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    createdAt: text("created_at").notNull(),
  },
  (t) => [unique("guest_suggestion_uq").on(t.canonicalEventId, t.email)],
);

// rc70 (DESIGN §10 *Who reads your answer*): who else may read someone's answer to an event,
// besides its defaults — a tell. A person, a group (its members as they are when they look), or
// everyone on the event. Read checks are made when read, never copied (src/events/tell.ts).
// `reader_kind` is checked by zod where it is read, as rc69's settings are.
export const answerReader = sqliteTable(
  "answer_reader",
  {
    id: text("id").primaryKey(),
    canonicalEventId: text("canonical_event_id")
      .notNull()
      .references(() => canonicalEvent.id, { onDelete: "cascade" }),
    // Whose answer.
    personId: text("person_id")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    readerKind: text("reader_kind").notNull(),
    readerPersonId: text("reader_person_id").references(() => person.id, { onDelete: "cascade" }),
    readerGroupId: text("reader_group_id").references(() => personGroup.id, {
      onDelete: "cascade",
    }),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("answer_reader_person_uq")
      .on(t.canonicalEventId, t.personId, t.readerPersonId)
      .where(sql`${t.readerKind} = 'person'`),
    uniqueIndex("answer_reader_group_uq")
      .on(t.canonicalEventId, t.personId, t.readerGroupId)
      .where(sql`${t.readerKind} = 'group'`),
    uniqueIndex("answer_reader_event_uq")
      .on(t.canonicalEventId, t.personId)
      .where(sql`${t.readerKind} = 'event'`),
    // What's on asks what a person may read: by reader.
    index("answer_reader_reader_idx").on(t.readerPersonId),
  ],
);

// rc70: "Not for me" on a told event, for this reader only. Nobody else is told.
export const toldHidden = sqliteTable(
  "told_hidden",
  {
    personId: text("person_id")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    canonicalEventId: text("canonical_event_id")
      .notNull()
      .references(() => canonicalEvent.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.personId, t.canonicalEventId] })],
);

// rc71 (DESIGN §10 *Around here*): the instance's directory of public calendars. A listing is a
// followed_calendar (rc56) the instance's accounts may find in Around here; it keeps the
// calendar fetched while nobody follows it. `added_by` (organizer | member), `kind`, `action` and
// `actor` are checked by zod where they are read, as rc69's settings are. Who an organizer or
// curator was is kept only while their account lasts.
export const directoryListing = sqliteTable("directory_listing", {
  calendarId: text("calendar_id")
    .primaryKey()
    .references(() => followedCalendar.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  area: text("area"),
  // A JSON array of at most 3 topics.
  topics: text("topics").notNull().default("[]"),
  addedBy: text("added_by").notNull(),
  organizerId: text("organizer_id").references(() => person.id, { onDelete: "set null" }),
  listedAt: text("listed_at").notNull(),
});

// rc71: a member's suggestion waiting for a curator, or an organizer's code waiting to be found
// in the calendar's feed. One suggestion per calendar; one code per calendar and person.
export const directoryRequest = sqliteTable(
  "directory_request",
  {
    id: text("id").primaryKey(),
    kind: text("kind").notNull(),
    calendarId: text("calendar_id")
      .notNull()
      .references(() => followedCalendar.id, { onDelete: "cascade" }),
    personId: text("person_id")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    area: text("area"),
    topics: text("topics").notNull().default("[]"),
    // A claim's code; a suggestion has none.
    code: text("code"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("directory_suggest_uq").on(t.calendarId).where(sql`${t.kind} = 'suggest'`),
    uniqueIndex("directory_claim_uq").on(t.calendarId, t.personId).where(sql`${t.kind} = 'claim'`),
    // A member's waiting suggestions are counted (at most 10).
    index("directory_request_person_idx").on(t.personId),
  ],
);

// rc71: curators named by an operator, beside the operators, who are curators anyway.
export const directoryCurator = sqliteTable("directory_curator", {
  personId: text("person_id")
    .primaryKey()
    .references(() => person.id, { onDelete: "cascade" }),
  createdAt: text("created_at").notNull(),
});

// rc71: "Not for this calendar" in your Around here, for you only. Nobody else is told.
export const directoryHidden = sqliteTable(
  "directory_hidden",
  {
    personId: text("person_id")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    calendarId: text("calendar_id")
      .notNull()
      .references(() => followedCalendar.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.personId, t.calendarId] })],
);

// rc71: the curators' log, seen only by curators and kept a year. Never who asked for a removal,
// and never who suggested what: the calendar, what happened, and who did it.
export const directoryLog = sqliteTable(
  "directory_log",
  {
    id: text("id").primaryKey(),
    at: text("at").notNull(),
    action: text("action").notNull(),
    actor: text("actor").notNull(),
    actorId: text("actor_id").references(() => person.id, { onDelete: "set null" }),
    calendarUrl: text("calendar_url").notNull(),
    name: text("name").notNull(),
  },
  // The retention pass deletes by age.
  (t) => [index("directory_log_at_idx").on(t.at)],
);

// rc61 (DESIGN §10 *Saving an event from a page*): an event someone saved from a page — theirs
// alone, a maybe in What's on until they go, remove it, or it is over. `url` is the page it was
// saved from, https: or http: only. Times as canonical_event's: wall clock and an IANA zone, or
// bare dates, the end the day after, and no zone.
export const savedEvent = sqliteTable(
  "saved_event",
  {
    id: text("id").primaryKey(),
    personId: text("person_id")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    location: text("location"),
    description: text("description"),
    url: text("url"),
    startLocal: text("start_local").notNull(),
    endLocal: text("end_local").notNull(),
    tzid: text("tzid"),
    allDay: integer("all_day").notNull(),
    createdAt: text("created_at").notNull(),
    // rc84: exactly one emoji, or none (src/emoji.ts).
    emoji: text("emoji"),
  },
  // Saving the same page at the same start again updates the row.
  (t) => [
    uniqueIndex("saved_event_page_uq")
      .on(t.personId, t.url, t.startLocal)
      .where(sql`${t.url} IS NOT NULL`),
  ],
);

// rc74 (DESIGN §10 *An app for the phone*): a phone let in to the calendar part of the app. Its
// key and its one-time code are kept only as hashes; `code_hash`, `challenge` and `code_until`
// are set while it is being connected and cleared once the code is exchanged for the key.
export const appDevice = sqliteTable(
  "app_device",
  {
    id: text("id").primaryKey(),
    personId: text("person_id")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    keyHash: text("key_hash").unique(),
    codeHash: text("code_hash").unique(),
    challenge: text("challenge"),
    codeUntil: text("code_until"),
    createdAt: text("created_at").notNull(),
    // The day it was last used, so that using it writes at most once a day.
    usedOn: text("used_on"),
    // The session Connect was pressed in: signing it out disconnects the phone. No foreign key:
    // the session ends long before the phone does, and its id then names nothing.
    sessionId: text("session_id"),
  },
  (t) => [index("app_device_person_idx").on(t.personId)],
);

// rc74: Continue in the app — a one-time code that signs the app in, waiting to be used. A table of
// its own, so that no code for a calendar key is ever found here, nor the other way round. One
// waits per account: asking again replaces it, and using it deletes it.
export const appSignIn = sqliteTable("app_sign_in", {
  personId: text("person_id")
    .primaryKey()
    .references(() => person.id, { onDelete: "cascade" }),
  codeHash: text("code_hash").notNull().unique(),
  challenge: text("challenge").notNull(),
  codeUntil: text("code_until").notNull(),
});

// rc74: what a person's phones added, and the saved event each became. Null once that was gone to,
// removed or over, so the same entry sent again brings nothing back. It is the person's, not one
// connection's, so a phone connected again still finds what became of what it added. The id is one
// the phone made at random; `keep_until`, the day its event was over, is when a gone one goes.
export const appEntry = sqliteTable(
  "app_entry",
  {
    personId: text("person_id")
      .notNull()
      .references(() => person.id, { onDelete: "cascade" }),
    entryId: text("entry_id").notNull(),
    savedId: text("saved_id").references(() => savedEvent.id, { onDelete: "set null" }),
    keepUntil: text("keep_until").notNull(),
  },
  // Every saved event that goes looks its entries up here, to clear them.
  (t) => [
    primaryKey({ columns: [t.personId, t.entryId] }),
    index("app_entry_saved_idx").on(t.savedId),
  ],
);

// rc77 (DESIGN §10 *Report a problem*): what someone reported, and the facts the form showed them
// (people/problem.ts), as JSON. Null person: someone without an account. Only the hash of its link.
export const problemReport = sqliteTable(
  "problem_report",
  {
    id: text("id").primaryKey(),
    personId: text("person_id").references(() => person.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    code: text("code"),
    words: text("words").notNull(),
    facts: text("facts").notNull(),
    // B4: what the reporter ticked to add (people/problem-added.ts), as JSON; null: nothing.
    added: text("added"),
    createdAt: text("created_at").notNull(),
    expiresAt: text("expires_at").notNull(),
  },
  (t) => [
    index("problem_report_expires_ix").on(t.expiresAt),
    index("problem_report_person_ix").on(t.personId, t.createdAt),
  ],
);

// rc77 B4: a report's pictures, at most three, their metadata already removed as an account's is
// (people/picture-file.ts). They go with the report.
export const problemPicture = sqliteTable(
  "problem_picture",
  {
    id: text("id").primaryKey(),
    reportId: text("report_id")
      .notNull()
      .references(() => problemReport.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    data: blob("data", { mode: "buffer" }).notNull(),
  },
  (t) => [
    index("problem_picture_report_ix").on(t.reportId),
    check("problem_picture_type_chk", sql`${t.type} IN ('image/jpeg', 'image/png', 'image/webp')`),
  ],
);

// rc84 (DESIGN §10 *A picture and an emoji*): the picture on top of an event, a question, a group,
// a calendar you follow or a saved event, and its small copy for lists. It belongs to exactly one
// of them and goes with it. Each of the two is served at its own random id, as an account's is
// (picture, above). P1 uses event_id alone.
export const cover = sqliteTable(
  "cover",
  {
    id: text("id").primaryKey(),
    eventId: text("event_id").references(() => canonicalEvent.id, { onDelete: "cascade" }),
    threadId: text("thread_id").references(() => planThread.id, { onDelete: "cascade" }),
    groupId: text("group_id").references(() => personGroup.id, { onDelete: "cascade" }),
    followId: text("follow_id").references(() => calendarFollow.id, { onDelete: "cascade" }),
    savedId: text("saved_id").references(() => savedEvent.id, { onDelete: "cascade" }),
    // Forgotten when they delete their account; the picture stays with what it is on.
    uploadedBy: text("uploaded_by").references(() => person.id, { onDelete: "set null" }),
    type: text("type").notNull(),
    bytes: blob("bytes", { mode: "buffer" }).notNull(),
    smallId: text("small_id").unique("cover_small_uq"),
    smallType: text("small_type"),
    small: blob("small", { mode: "buffer" }),
    described: text("described"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    // One each, and found by what it is on.
    uniqueIndex("cover_event_uq").on(t.eventId).where(sql`${t.eventId} IS NOT NULL`),
    uniqueIndex("cover_thread_uq").on(t.threadId).where(sql`${t.threadId} IS NOT NULL`),
    uniqueIndex("cover_group_uq").on(t.groupId).where(sql`${t.groupId} IS NOT NULL`),
    uniqueIndex("cover_follow_uq").on(t.followId).where(sql`${t.followId} IS NOT NULL`),
    uniqueIndex("cover_saved_uq").on(t.savedId).where(sql`${t.savedId} IS NOT NULL`),
    index("cover_uploaded_ix").on(t.uploadedBy),
    check(
      "cover_owner_chk",
      sql`(${t.eventId} IS NOT NULL) + (${t.threadId} IS NOT NULL) + (${t.groupId} IS NOT NULL)
        + (${t.followId} IS NOT NULL) + (${t.savedId} IS NOT NULL) = 1`,
    ),
    check("cover_type_chk", sql`${t.type} IN ('image/jpeg', 'image/png', 'image/webp')`),
    check("cover_small_type_chk", sql`${t.smallType} IN ('image/jpeg', 'image/png', 'image/webp')`),
  ],
);
