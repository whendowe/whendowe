// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import { apart, type Failed } from "../apart.js";
import { disconnectAllStatement } from "../app-api/device.js";
import { dropSignInStatement, dropWaitingSignInStatements } from "../app-api/sign-in.js";
import type { SqlStatement, StoragePort } from "../db/port.js";
import { transitionStatements } from "../events/event.js";
import { uuidv7 } from "../ids.js";
import { moveSharedLinks } from "../people/group.js";
import { forgetMadeStatement } from "../people/limits.js";
import { eraseReportsStatement } from "../people/problem.js";
import { hashToken, issueToken } from "../people/tokens.js";
import { copiesOn } from "../reconcile/tick.js";
import {
  collect,
  purgeEventStatements,
  purgeGroupStatements,
  purgeThreadStatements,
  reapplyLedger,
} from "./purge.js";

// Deleting an account (DESIGN §10 rc21 *Privacy basics*, GDPR Art. 17).
//
// Everything leaving does, for every event, group and thread the person is in — and in
// the ones they have left too, since their history is still there. Their own rows go:
// participation, answers, votes, notes, drafts, links, sessions, sign-in links, invites
// to their address, calendar connections. What OTHER people's history needs to read
// right — "who changed this", "who proposed that" — is moved to a TOMBSTONE: a person
// called "a former member", one per container, so an erased person can't be followed
// from one event to the next. Then the person row itself goes, and the ledger says so.
//
// One batch per container, then one for the person: a heavy user's thousand events must
// not be one statement list too long for a driver. Each batch is safe to run again.

/** What a tombstone is called, everywhere. */
export const FORMER_MEMBER = "a former member";

const tombstone = (id: string, now: string, exists: SqlStatement): SqlStatement => ({
  sql: `INSERT INTO person (id, email, display_name, created_at, erased_at)
        SELECT ?, ?, ?, ?, ? WHERE ${exists.sql}`,
  params: [id, `${id}@erased.invalid`, FORMER_MEMBER, now, now, ...exists.params],
});

const idsSchema = z.array(z.object({ id: z.string() }));

async function ids(storage: StoragePort, sql: string, params: readonly string[]) {
  return idsSchema.parse(await storage.query({ sql, params })).map((r) => r.id);
}

/**
 * Every container the person appears in — taking part now, or only in its history. One
 * query per place a person can be referenced, merged here: D1 caps how many SELECTs one
 * compound statement may UNION (the both-drivers contract suite found it).
 */
async function containersOf(storage: StoragePort, p: string) {
  const merged = async (queries: readonly (readonly [string, readonly string[]])[]) => {
    const found = new Set<string>();
    for (const [sql, params] of queries)
      for (const id of await ids(storage, sql, params)) found.add(id);
    return [...found].sort();
  };
  const events = await merged([
    ["SELECT canonical_event_id AS id FROM event_participation WHERE person_id = ?", [p]],
    ["SELECT canonical_event_id AS id FROM slot_response WHERE person_id = ?", [p]],
    ["SELECT canonical_event_id AS id FROM event_feedback WHERE person_id = ?", [p]],
    ["SELECT canonical_event_id AS id FROM response_token WHERE person_id = ?", [p]],
    [
      "SELECT canonical_event_id AS id FROM event_change_proposal WHERE proposed_by = ? OR decided_by = ?",
      [p, p],
    ],
    [
      "SELECT canonical_event_id AS id FROM event_participant_change WHERE person_id = ? OR actor_id = ?",
      [p, p],
    ],
    ["SELECT DISTINCT canonical_event_id AS id FROM change_log WHERE actor = ?", [p]],
    ["SELECT id FROM canonical_event WHERE owner_id = ?", [p]],
  ]);
  const groups = await merged([
    ["SELECT group_id AS id FROM group_member WHERE person_id = ?", [p]],
    ["SELECT id FROM person_group WHERE created_by = ?", [p]],
    ["SELECT DISTINCT group_id AS id FROM group_invite WHERE invited_by = ?", [p]],
  ]);
  const threads = await merged([
    ["SELECT thread_id AS id FROM plan_thread_member WHERE person_id = ?", [p]],
    ["SELECT id FROM plan_thread WHERE organizer_id = ?", [p]],
    ["SELECT DISTINCT thread_id AS id FROM plan WHERE author_id = ? OR decided_by = ?", [p, p]],
    ["SELECT DISTINCT thread_id AS id FROM plan_note WHERE author_id = ?", [p]],
    ["SELECT thread_id AS id FROM plan_vote_token WHERE person_id = ?", [p]],
    ["SELECT thread_id AS id FROM guest_claim WHERE person_id = ?", [p]],
    ["SELECT thread_id AS id FROM share_link WHERE created_by = ?", [p]],
    [
      "SELECT DISTINCT pl.thread_id AS id FROM plan_vote v JOIN plan pl ON pl.id = v.plan_id WHERE v.person_id = ?",
      [p],
    ],
  ]);
  return { events, groups, threads };
}

function eventStatements(e: string, p: string, t: string, now: string): SqlStatement[] {
  const awaited = {
    sql: `EXISTS (SELECT 1 FROM event_participation WHERE canonical_event_id = ? AND person_id = ?
            AND response_kind = 'accept' AND (response_state IS NULL OR response_state = 'pending'))`,
    params: [e, p],
  };
  const referenced: SqlStatement = {
    sql: `(EXISTS (SELECT 1 FROM change_log WHERE canonical_event_id = ? AND actor = ?)
           OR EXISTS (SELECT 1 FROM event_participant_change
                      WHERE canonical_event_id = ? AND (person_id = ? OR actor_id = ?))
           OR EXISTS (SELECT 1 FROM event_change_proposal
                      WHERE canonical_event_id = ? AND (proposed_by = ? OR decided_by = ?))
           OR EXISTS (SELECT 1 FROM canonical_event WHERE id = ? AND owner_id = ?)
           OR ${awaited.sql})`,
    params: [e, p, e, p, p, e, p, p, e, p, ...awaited.params],
  };
  return [
    tombstone(t, now, referenced),
    // An event waiting for THEIR agreement can't happen now: it is declined, by them.
    ...transitionStatements({
      eventId: e,
      from: "proposed",
      to: "declined",
      actorId: t,
      now,
      afterPrevious: false,
      gate: awaited,
    }),
    {
      sql: "UPDATE change_log SET actor = ? WHERE canonical_event_id = ? AND actor = ?",
      params: [t, e, p],
    },
    {
      sql: "UPDATE event_participant_change SET person_id = ?, shown_as = NULL WHERE canonical_event_id = ? AND person_id = ?",
      params: [t, e, p],
    },
    {
      sql: "UPDATE event_participant_change SET actor_id = ? WHERE canonical_event_id = ? AND actor_id = ?",
      params: [t, e, p],
    },
    {
      sql: `UPDATE event_change_proposal SET status = 'withdrawn', decided_at = ?
            WHERE canonical_event_id = ? AND proposed_by = ? AND status = 'pending'`,
      params: [now, e, p],
    },
    {
      sql: "UPDATE event_change_proposal SET proposed_by = ? WHERE canonical_event_id = ? AND proposed_by = ?",
      params: [t, e, p],
    },
    {
      sql: "UPDATE event_change_proposal SET decided_by = ? WHERE canonical_event_id = ? AND decided_by = ?",
      params: [t, e, p],
    },
    {
      sql: "UPDATE canonical_event SET owner_id = ? WHERE id = ? AND owner_id = ?",
      params: [t, e, p],
    },
    {
      sql: "DELETE FROM response_token WHERE canonical_event_id = ? AND person_id = ?",
      params: [e, p],
    },
    {
      sql: "DELETE FROM slot_response WHERE canonical_event_id = ? AND person_id = ?",
      params: [e, p],
    },
    {
      sql: "DELETE FROM event_feedback WHERE canonical_event_id = ? AND person_id = ?",
      params: [e, p],
    },
    {
      sql: "DELETE FROM receipt_unsent WHERE canonical_event_id = ? AND person_id = ?",
      params: [e, p],
    },
    // rc51: the trail about their email goes; what their own email caused stays, unnamed.
    {
      sql: "DELETE FROM mail_trail WHERE canonical_event_id = ? AND person_id = ?",
      params: [e, p],
    },
    {
      sql: "UPDATE mail_trail SET caused_by = NULL WHERE canonical_event_id = ? AND caused_by = ?",
      params: [e, p],
    },
    {
      sql: "DELETE FROM event_participation WHERE canonical_event_id = ? AND person_id = ?",
      params: [e, p],
    },
  ];
}

function groupStatements(g: string, p: string, t: string, now: string): SqlStatement[] {
  return [
    // As leaving: an organizer hands the role to the longest-standing member.
    {
      sql: `UPDATE group_member SET role = 'organizer'
            WHERE group_id = ? AND person_id =
                (SELECT person_id FROM group_member WHERE group_id = ? AND person_id <> ?
                 ORDER BY joined_at, person_id LIMIT 1)
              AND NOT EXISTS (SELECT 1 FROM group_member
                              WHERE group_id = ? AND role = 'organizer' AND person_id <> ?)`,
      params: [g, g, p, g, p],
    },
    { sql: "DELETE FROM group_invite WHERE group_id = ? AND invited_by = ?", params: [g, p] },
    // The group calendar links they keep move to the organizer who takes over (rc36).
    moveSharedLinks(g, p),
    { sql: "DELETE FROM group_member WHERE group_id = ? AND person_id = ?", params: [g, p] },
    tombstone(t, now, {
      sql: "EXISTS (SELECT 1 FROM person_group WHERE id = ? AND created_by = ?)",
      params: [g, p],
    }),
    {
      sql: "UPDATE person_group SET created_by = ? WHERE id = ? AND created_by = ?",
      params: [t, g, p],
    },
  ];
}

function threadStatements(th: string, p: string, t: string, now: string): SqlStatement[] {
  const quoted = `"${p}"`;
  return [
    {
      sql: `UPDATE plan SET status = 'withdrawn', decided_at = ?, updated_at = ?
            WHERE thread_id = ? AND author_id = ? AND status = 'on_table'`,
      params: [now, now, th, p],
    },
    {
      sql: `DELETE FROM plan_event WHERE plan_id IN
              (SELECT id FROM plan WHERE thread_id = ? AND author_id = ? AND status = 'draft')`,
      params: [th, p],
    },
    {
      sql: "DELETE FROM plan WHERE thread_id = ? AND author_id = ? AND status = 'draft'",
      params: [th, p],
    },
    {
      sql: "DELETE FROM plan_vote WHERE person_id = ? AND plan_id IN (SELECT id FROM plan WHERE thread_id = ?)",
      params: [p, th],
    },
    { sql: "DELETE FROM plan_note WHERE thread_id = ? AND author_id = ?", params: [th, p] },
    { sql: "DELETE FROM receipt_unsent WHERE thread_id = ? AND person_id = ?", params: [th, p] },
    { sql: "DELETE FROM mail_trail WHERE thread_id = ? AND person_id = ?", params: [th, p] },
    {
      sql: "UPDATE mail_trail SET caused_by = NULL WHERE thread_id = ? AND caused_by = ?",
      params: [th, p],
    },
    { sql: "DELETE FROM plan_vote_token WHERE thread_id = ? AND person_id = ?", params: [th, p] },
    { sql: "DELETE FROM guest_claim WHERE thread_id = ? AND person_id = ?", params: [th, p] },
    { sql: "DELETE FROM share_link WHERE thread_id = ? AND created_by = ?", params: [th, p] },
    {
      sql: `UPDATE plan_thread SET organizer_id =
              (SELECT person_id FROM plan_thread_member WHERE thread_id = ? AND person_id <> ?
               ORDER BY created_at, person_id LIMIT 1)
            WHERE id = ? AND organizer_id = ?
              AND EXISTS (SELECT 1 FROM plan_thread_member WHERE thread_id = ? AND person_id <> ?)`,
      params: [th, p, th, p, th, p],
    },
    {
      sql: "DELETE FROM plan_thread_member WHERE thread_id = ? AND person_id = ?",
      params: [th, p],
    },
    tombstone(t, now, {
      sql: `(EXISTS (SELECT 1 FROM plan_thread WHERE id = ? AND organizer_id = ?)
             OR EXISTS (SELECT 1 FROM plan WHERE thread_id = ? AND (author_id = ? OR decided_by = ?))
             OR EXISTS (SELECT 1 FROM plan_event pe JOIN plan pl ON pl.id = pe.plan_id
                        WHERE pl.thread_id = ? AND instr(pe.who, ?) > 0))`,
      params: [th, p, th, p, p, th, quoted],
    }),
    {
      sql: "UPDATE plan_thread SET organizer_id = ? WHERE id = ? AND organizer_id = ?",
      params: [t, th, p],
    },
    {
      sql: "UPDATE plan SET author_id = ? WHERE thread_id = ? AND author_id = ?",
      params: [t, th, p],
    },
    {
      sql: "UPDATE plan SET decided_by = ? WHERE thread_id = ? AND decided_by = ?",
      params: [t, th, p],
    },
    // Who an event is for is a JSON list of member ids: the same swap, inside it.
    {
      sql: `UPDATE plan_event SET who = replace(who, ?, ?)
            WHERE plan_id IN (SELECT id FROM plan WHERE thread_id = ?) AND instr(who, ?) > 0`,
      params: [quoted, `"${t}"`, th, quoted],
    },
  ];
}

export interface ErasePreview {
  /** Events only they can edit: erasing deletes these, for this many other people. */
  readonly eventsDeleted: number;
  readonly peopleAffected: number;
  readonly groupsDeleted: number;
  readonly threadsDeleted: number;
}

/** What deleting this account would take with it, for the confirmation page. */
export async function erasePreview(storage: StoragePort, p: string): Promise<ErasePreview> {
  const n = async (sql: string, params: readonly string[]) =>
    z.number().parse((await storage.query({ sql, params }))[0]?.n);
  const lonely = `SELECT ep.canonical_event_id FROM event_participation ep
    WHERE ep.person_id = ? AND ep.edit_tier = 'edit' AND NOT EXISTS
      (SELECT 1 FROM event_participation o WHERE o.canonical_event_id = ep.canonical_event_id
         AND o.person_id <> ? AND o.edit_tier = 'edit')`;
  return {
    eventsDeleted: await n(`SELECT count(*) AS n FROM (${lonely})`, [p, p]),
    peopleAffected: await n(
      `SELECT count(DISTINCT person_id) AS n FROM event_participation
       WHERE person_id <> ? AND canonical_event_id IN (${lonely})`,
      [p, p, p],
    ),
    groupsDeleted: await n(
      `SELECT count(*) AS n FROM group_member m WHERE m.person_id = ? AND NOT EXISTS
         (SELECT 1 FROM group_member o WHERE o.group_id = m.group_id AND o.person_id <> ?)`,
      [p, p],
    ),
    threadsDeleted: await n(
      `SELECT count(*) AS n FROM plan_thread_member m WHERE m.person_id = ? AND NOT EXISTS
         (SELECT 1 FROM plan_thread_member o WHERE o.thread_id = m.thread_id AND o.person_id <> ?)`,
      [p, p],
    ),
  };
}

/**
 * Whether nobody but the person holds a container up: no other editor of the event, and no copy
 * of it in anyone else's calendar (purge.ts would leave it for that); nobody else in the group or
 * thread.
 */
const theirsAlone = {
  event: (e: string, p: string): SqlStatement => ({
    sql: `SELECT 1 FROM canonical_event WHERE id = ?
      AND NOT EXISTS (SELECT 1 FROM event_participation
                      WHERE canonical_event_id = ? AND person_id <> ? AND edit_tier = 'edit')
      AND NOT EXISTS (SELECT 1 FROM projection pr
                      JOIN calendar_connection c ON c.id = pr.calendar_connection_id
                      WHERE pr.canonical_event_id = ? AND pr.state <> 'deleted' AND c.owner_id <> ?)`,
    params: [e, e, p, e, p],
  }),
  group: (g: string, p: string): SqlStatement => ({
    sql: `SELECT 1 FROM person_group WHERE id = ?
      AND NOT EXISTS (SELECT 1 FROM group_member WHERE group_id = ? AND person_id <> ?)`,
    params: [g, g, p],
  }),
  thread: (th: string, p: string): SqlStatement => ({
    sql: `SELECT 1 FROM plan_thread WHERE id = ?
      AND NOT EXISTS (SELECT 1 FROM plan_thread_member WHERE thread_id = ? AND person_id <> ?)`,
    params: [th, th, p],
  }),
};

/**
 * What is kept by an address alone, whoever typed it: sign-in links, invites, the opt-out links of
 * mail others caused (rc24), and suggestions to add it to an event (rc69). All of it goes with an
 * account, and when an address nobody has an account for asks for everything to go.
 */
export const addressStatements = (email: string): SqlStatement[] => [
  { sql: "DELETE FROM login_token WHERE email = ?", params: [email] },
  { sql: "DELETE FROM group_invite WHERE email = ?", params: [email] },
  { sql: "DELETE FROM opt_out_token WHERE email = ?", params: [email] },
  { sql: "DELETE FROM guest_suggestion WHERE email = ?", params: [email] },
];

/** A calendar connection to revoke at the provider before its tokens are deleted. */
export interface ConnectionToRevoke {
  readonly id: string;
  readonly ownerId: string;
  readonly refreshTokenEnc: string;
}

/** The person's calendar connections, so the caller can revoke them first (§10 rc21). */
export async function connectionsOf(
  storage: StoragePort,
  p: string,
): Promise<ConnectionToRevoke[]> {
  const rows = await storage.query({
    sql: "SELECT id, refresh_token_enc FROM calendar_connection WHERE owner_id = ?",
    params: [p],
  });
  return rows.map((r) => {
    const v = z.object({ id: z.string(), refresh_token_enc: z.string() }).parse(r);
    return { id: v.id, ownerId: p, refreshTokenEnc: v.refresh_token_enc };
  });
}

/**
 * Erase a person (§10 rc21). Their email must be read before: it goes with the person
 * row, and is what everything in addressStatements is found by.
 */
export async function eraseAccount(
  storage: StoragePort,
  personId: string,
  input: { readonly now: string; readonly newId?: () => string },
): Promise<{ readonly events: string[]; readonly groups: string[]; readonly threads: string[] }> {
  const newId = input.newId ?? (() => uuidv7());
  const now = input.now;
  const p = personId;
  const emailRows = await storage.query({
    sql: "SELECT email FROM person WHERE id = ?",
    params: [p],
  });
  const email = z.string().parse(emailRows[0]?.email);
  const where = await containersOf(storage, p);

  // The links they copied for others end, as when they leave (rc36): whoever holds one reads and
  // answers by it. First, while the rows still say who copied them. Mailed ones are the reader's.
  await storage.batch([
    { sql: "DELETE FROM response_token WHERE origin = 'copied' AND issued_by = ?", params: [p] },
    { sql: "DELETE FROM plan_vote_token WHERE origin = 'copied' AND issued_by = ?", params: [p] },
  ]);

  // What was theirs alone goes in the batch that takes them out of it: stopped anywhere, the rest
  // still names them, so erasing again finds it. Left for the end, it would be nobody's to find.
  const gone = { events: [] as string[], groups: [] as string[], threads: [] as string[] };
  const theirs = async (kind: keyof typeof theirsAlone, id: string) =>
    (await storage.query(theirsAlone[kind](id, p))).length > 0;
  for (const e of where.events) {
    const alone = await theirs("event", e);
    await storage.batch([
      ...eventStatements(e, p, newId(), now),
      ...(alone ? purgeEventStatements(e, now) : []),
    ]);
    if (alone) gone.events.push(e);
  }
  for (const g of where.groups) {
    const alone = await theirs("group", g);
    await storage.batch([
      ...groupStatements(g, p, newId(), now),
      ...(alone ? purgeGroupStatements(g, now) : []),
    ]);
    if (alone) gone.groups.push(g);
  }
  for (const th of where.threads) {
    const alone = await theirs("thread", th);
    await storage.batch([
      ...threadStatements(th, p, newId(), now),
      ...(alone ? purgeThreadStatements(th, now) : []),
    ]);
    if (alone) gone.threads.push(th);
  }

  await storage.batch([
    { sql: "DELETE FROM session WHERE person_id = ?", params: [p] },
    // rc46: everything they pressed that is waiting or ran in the last day, on any thread.
    { sql: "DELETE FROM held_action WHERE actor_id = ?", params: [p] },
    // rc46: their unsent questions, which nobody else ever saw.
    { sql: "DELETE FROM ask_draft WHERE author_id = ?", params: [p] },
    { sql: "DELETE FROM feed_token WHERE person_id = ?", params: [p] },
    ...addressStatements(email),
    {
      sql: "DELETE FROM projection WHERE calendar_connection_id IN (SELECT id FROM calendar_connection WHERE owner_id = ?)",
      params: [p],
    },
    // rc41: which calendars' busy times count. The cascade would; said here, as projection is.
    {
      sql: "DELETE FROM busy_calendar WHERE connection_id IN (SELECT id FROM calendar_connection WHERE owner_id = ?)",
      params: [p],
    },
    { sql: "DELETE FROM calendar_connection WHERE owner_id = ?", params: [p] },
    // Opt-outs from this person: nobody is left for them to stop (rc24).
    { sql: "DELETE FROM mail_suppression WHERE scope = 'person' AND scope_id = ?", params: [p] },
    // rc62, rc82: the addresses they typed are shown to nobody now; the names they gave stay, as
    // names given, until each person answers there or chooses one.
    { sql: "UPDATE event_participation SET added_by = person_id WHERE added_by = ?", params: [p] },
    { sql: "UPDATE plan_thread_member SET added_by = person_id WHERE added_by = ?", params: [p] },
    // rc82: a calendar they pasted for a group stays, its address shown to nobody for having done so.
    { sql: "UPDATE calendar_follow SET pasted_by = NULL WHERE pasted_by = ?", params: [p] },
    // rc71: the directory. What they asked for and hid goes, and their curator's place; a
    // calendar they listed as its organizer stays listed, which only curators can change now;
    // the log keeps what was done, by a former curator or its organizer. Deletes and clears
    // are said here, never left to the cascade (rc70 T4's rule).
    { sql: "DELETE FROM directory_request WHERE person_id = ?", params: [p] },
    { sql: "DELETE FROM directory_hidden WHERE person_id = ?", params: [p] },
    { sql: "DELETE FROM directory_curator WHERE person_id = ?", params: [p] },
    { sql: "UPDATE directory_listing SET organizer_id = NULL WHERE organizer_id = ?", params: [p] },
    { sql: "UPDATE directory_log SET actor_id = NULL WHERE actor_id = ?", params: [p] },
    // rc74: their phones, and what those added.
    disconnectAllStatement(p),
    { sql: "DELETE FROM app_entry WHERE person_id = ?", params: [p] },
    dropSignInStatement(p),
    // rc61: what they saved from pages, theirs alone.
    { sql: "DELETE FROM saved_event WHERE person_id = ?", params: [p] },
    // rc80: the count of what they made.
    forgetMadeStatement(p),
    // rc77: the problems they reported; the links answer 404 now.
    eraseReportsStatement(p),
    // rc68: their pictures, the account's and every group's; their addresses answer 404 now.
    // The cascade would; said here, as the others are.
    { sql: "DELETE FROM picture WHERE person_id = ?", params: [p] },
    // rc84: one they put on an event that stays is left there, as its words are, and is nobody's.
    { sql: "UPDATE cover SET uploaded_by = NULL WHERE uploaded_by = ?", params: [p] },
    { sql: "DELETE FROM person WHERE id = ?", params: [p] },
    {
      sql: "INSERT INTO erasure_ledger (kind, id, erased_at) VALUES ('person', ?, ?) ON CONFLICT DO NOTHING",
      params: [p, now],
    },
  ]);
  // And what others left meanwhile: nobody can edit it, or is in it, any more.
  const left = await collect(storage, where, now);
  return {
    events: [...gone.events, ...left.events],
    groups: [...gone.groups, ...left.groups],
    threads: [...gone.threads, ...left.threads],
  };
}

/**
 * After a restore from backup (§10 rc21 *the backup tail*): erase again every person the
 * ledger says was erased and the backup brought back, then purge the containers.
 */
export async function reapplyErasures(storage: StoragePort, now: string): Promise<number> {
  const people = await ids(
    storage,
    `SELECT l.id FROM erasure_ledger l JOIN person p ON p.id = l.id WHERE l.kind = 'person'`,
    [],
  );
  for (const p of people) await eraseAccount(storage, p, { now });
  return people.length + (await reapplyLedger(storage, now));
}

// --- The 7-day wait (DESIGN §10 rc22) -------------------------------------------------
// Confirming signs the account out everywhere and starts the wait; the emailed link
// keeps the account or deletes it at once; the cron's purge pass deletes it on the day.
// Nothing anyone else sees changes in between. The account_deletion row goes with the
// person, so the link stops working once the account is gone.

export const DELETION_WAIT_MS = 7 * 24 * 60 * 60 * 1000;

/** Accounts erased per purge pass: an erasure is many batches, and the cron runs each minute. */
export const ERASURES_PER_PASS = 1;

/** Accounts tried per purge pass, so that ones that can't be erased don't hold up the others. */
export const ERASURE_TRIES = 5;

/** Revoke these grants at the provider, before their tokens are deleted (app.ts builds it). */
export type RevokeCalendars = (connections: readonly ConnectionToRevoke[]) => Promise<void>;

/** What to do with the copies in Google, asked when disconnecting and when deleting (rc40). */
export const copiesSchema = z.enum(["remove", "keep", "calendar"]);
export type CalendarCopies = z.infer<typeof copiesSchema>;

/** The person's grants at Google, for erasure (app.ts builds it from the OAuth deps). */
export interface CalendarGrants {
  readonly revoke: RevokeCalendars;
  /** Delete the calendar WhenDoWe made for this person; false if it couldn't be. */
  readonly deleteMadeCalendar: (personId: string) => Promise<boolean>;
}

/**
 * How long past its day an erasure waits for Google: for the push tick to remove the copies
 * (rc40), or for a grant that can't be revoked (rc79), such as one whose key can't be read.
 * Past it, the account is erased anyway: being erased mustn't hang on Google.
 */
export const COPIES_GRACE_MS = 24 * 60 * 60 * 1000;

/**
 * Ask for the account to be deleted: one batch that records it and signs the person out
 * of every session, the asking one included — so a stolen session can't stay to watch,
 * or cancel. Asking again (after signing in during the wait) keeps the original day and
 * replaces the link. Returns the link's token, to email, and the day.
 */
export async function requestDeletion(
  storage: StoragePort,
  personId: string,
  now: string,
  options: {
    /** Also stop anyone emailing the address once it's erased (rc24); unchecked by default. */
    readonly suppress?: boolean;
    /** The copies in Google on the day (rc40); removed unless asked otherwise. */
    readonly copies?: CalendarCopies;
  } = {},
): Promise<{ readonly token: string; readonly eraseAfter: string }> {
  const { token, hash } = await issueToken();
  const eraseAfter = new Date(new Date(now).getTime() + DELETION_WAIT_MS).toISOString();
  await storage.batch([
    {
      sql: `INSERT INTO account_deletion
              (person_id, requested_at, erase_after, token_hash, suppress, calendar_copies)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT (person_id) DO UPDATE SET token_hash = excluded.token_hash,
                                                  suppress = excluded.suppress,
                                                  calendar_copies = excluded.calendar_copies`,
      params: [
        personId,
        now,
        eraseAfter,
        hash,
        options.suppress === true ? 1 : 0,
        options.copies ?? "remove",
      ],
    },
    {
      sql: "UPDATE session SET revoked_at = ? WHERE person_id = ? AND revoked_at IS NULL",
      params: [now, personId],
    },
    // rc74: its phones too, for the same reason; keeping the account, they are connected again.
    // And whatever would still sign someone in: the app's code, a link for another device.
    disconnectAllStatement(personId),
    ...dropWaitingSignInStatements(personId, now),
  ]);
  const day = await pendingDeletion(storage, personId);
  if (day === null) throw new Error("the deletion request did not record");
  return { token, eraseAfter: day };
}

const dueSchema = z.object({ erase_after: z.string() });

/** When this person's account will be deleted, or null if it won't. */
export async function pendingDeletion(
  storage: StoragePort,
  personId: string,
): Promise<string | null> {
  const rows = await storage.query({
    sql: "SELECT erase_after FROM account_deletion WHERE person_id = ?",
    params: [personId],
  });
  return rows[0] === undefined ? null : dueSchema.parse(rows[0]).erase_after;
}

const linkSchema = z.object({ person_id: z.string(), email: z.string(), erase_after: z.string() });

/** Whose deletion an emailed link is for, WITHOUT acting on it (the GET page). */
export async function peekDeletion(
  storage: StoragePort,
  token: string,
): Promise<{
  readonly personId: string;
  readonly email: string;
  readonly eraseAfter: string;
} | null> {
  const rows = await storage.query({
    sql: `SELECT d.person_id, p.email, d.erase_after
          FROM account_deletion d JOIN person p ON p.id = d.person_id WHERE d.token_hash = ?`,
    params: [await hashToken(token)],
  });
  if (rows[0] === undefined) return null;
  const r = linkSchema.parse(rows[0]);
  return { personId: r.person_id, email: r.email, eraseAfter: r.erase_after };
}

/** Keep the account, from the emailed link. False if the link no longer works. */
export async function keepAccount(storage: StoragePort, token: string): Promise<boolean> {
  const rows = await storage.query({
    sql: "DELETE FROM account_deletion WHERE token_hash = ? RETURNING person_id",
    params: [await hashToken(token)],
  });
  return rows.length > 0;
}

/** Keep the account, signed in during the wait. */
export async function keepOwnAccount(storage: StoragePort, personId: string): Promise<void> {
  await storage.batch([
    { sql: "DELETE FROM account_deletion WHERE person_id = ?", params: [personId] },
  ]);
}

const leavingSchema = z.object({
  id: z.string(),
  status: z.string(),
  made_by_us: z.number(),
  calendar_copies: copiesSchema,
  erase_after: z.string(),
});

/**
 * The copies in Google first (rc40): asked to remove them, the connection is handed to the
 * push tick, which removes them and then forgets it (§11: one path to Google) — so the
 * erasure waits. A WhenDoWe calendar asked deleted is deleted here, or its events removed if
 * it can't be. True while the copies are still going and the grace isn't over.
 */
async function copiesFirst(
  storage: StoragePort,
  personId: string,
  input: { readonly now: string; readonly calendars?: CalendarGrants },
): Promise<boolean> {
  const [row] = await storage.query({
    sql: `SELECT c.id, c.status, c.made_by_us, d.calendar_copies, d.erase_after
          FROM calendar_connection c JOIN account_deletion d ON d.person_id = c.owner_id
          WHERE c.owner_id = ? AND c.provider = 'google'`,
    params: [personId],
  });
  if (row === undefined) return false;
  const conn = leavingSchema.parse(row);
  if (conn.status === "disconnected") {
    return Date.parse(input.now) < Date.parse(conn.erase_after) + COPIES_GRACE_MS;
  }
  // Refused by Google, or kept: nothing to remove from here.
  if (conn.status !== "active" || conn.calendar_copies === "keep") return false;
  if (
    conn.calendar_copies === "calendar" &&
    conn.made_by_us === 1 &&
    input.calendars !== undefined &&
    (await input.calendars.deleteMadeCalendar(personId))
  )
    return false;
  if ((await copiesOn(storage, conn.id)) === 0) return false;
  await storage.batch([
    {
      sql: `UPDATE calendar_connection SET status = 'disconnected', updated_at = ?
            WHERE id = ? AND status = 'active'`,
      params: [input.now, conn.id],
    },
    { sql: "DELETE FROM busy_calendar WHERE connection_id = ?", params: [conn.id] },
  ]);
  return true;
}

/** The person's Google connection as the deletion page asks about it (rc40); null without one. */
export async function googleCopiesOf(
  storage: StoragePort,
  personId: string,
): Promise<{
  readonly status: string;
  /** rc79: ended for want of any answer in three days, not refused. */
  readonly unreached: boolean;
  readonly madeByUs: boolean;
  readonly copies: number;
} | null> {
  const [row] = await storage.query({
    sql: `SELECT id, status, made_by_us, failing_since FROM calendar_connection
          WHERE owner_id = ? AND provider = 'google'`,
    params: [personId],
  });
  if (row === undefined) return null;
  const conn = z
    .object({
      id: z.string(),
      status: z.string(),
      made_by_us: z.number(),
      failing_since: z.string().nullable(),
    })
    .parse(row);
  return {
    status: conn.status,
    unreached: conn.failing_since !== null,
    madeByUs: conn.made_by_us === 1,
    copies: await copiesOn(storage, conn.id),
  };
}

/**
 * Revoke their grants. False if that failed and the grace isn't over: it is tried again. Each
 * failure is told, and once the grace is over the grant stays at Google, for them to remove.
 */
async function revoked(
  storage: StoragePort,
  personId: string,
  input: {
    readonly now: string;
    readonly calendars?: CalendarGrants;
    readonly failed?: Failed;
  },
): Promise<boolean> {
  try {
    await input.calendars?.revoke(await connectionsOf(storage, personId));
    return true;
  } catch (error) {
    input.failed?.(error);
    const due = await pendingDeletion(storage, personId);
    return due === null || Date.parse(input.now) >= Date.parse(due) + COPIES_GRACE_MS;
  }
}

/** What erasing came to: already gone, erased, or waiting for Google (rc40, rc79). */
export type Erased = "gone" | "erased" | "removing";

/**
 * Revoke the person's grants, then erase them; nothing if they're already gone (a link
 * clicked twice, or a pass that overlapped one).
 */
async function eraseWithGrants(
  storage: StoragePort,
  personId: string,
  input: {
    readonly now: string;
    readonly calendars?: CalendarGrants;
    readonly failed?: Failed;
  },
): Promise<Erased> {
  const exists = await storage.query({
    sql: "SELECT 1 FROM person WHERE id = ?",
    params: [personId],
  });
  if (exists.length === 0) return "gone";
  if (await copiesFirst(storage, personId, input)) return "removing";
  if (!(await revoked(storage, personId, input))) return "removing";
  // Asked for on the deletion page: the address is opted out before it goes, since the
  // address is what the opt-out is kept by (hashed; rc24).
  const asked = await storage.query({
    sql: `SELECT p.email FROM account_deletion d JOIN person p ON p.id = d.person_id
          WHERE d.person_id = ? AND d.suppress = 1`,
    params: [personId],
  });
  if (asked[0] !== undefined) {
    await storage.batch([
      {
        sql: `INSERT INTO mail_suppression (address_hash, scope, scope_id, created_at)
              VALUES (?, 'all', '', ?) ON CONFLICT DO NOTHING`,
        params: [await hashToken(z.string().parse(asked[0].email)), input.now],
      },
    ]);
  }
  await eraseAccount(storage, personId, { now: input.now });
  return "erased";
}

/**
 * Delete now, from the emailed link. The request is made due first, so if the erasure
 * stops part-way — or waits for its copies in Google — the purge pass finishes it. "gone"
 * if the link no longer works.
 */
export async function deleteNow(
  storage: StoragePort,
  token: string,
  input: { readonly now: string; readonly calendars?: CalendarGrants },
): Promise<Erased> {
  const rows = await storage.query({
    sql: "UPDATE account_deletion SET erase_after = ? WHERE token_hash = ? RETURNING person_id",
    params: [input.now, await hashToken(token)],
  });
  const personId = rows[0] === undefined ? null : z.string().parse(rows[0].person_id);
  if (personId === null) return "gone";
  return eraseWithGrants(storage, personId, input);
}

/**
 * The purge pass's first job: erase the accounts whose wait is over, a bounded number
 * per run. One whose copies in Google are still being removed is passed over until they
 * are, or its grace is over, so it can't hold up the rest. With none due it is one read
 * and writes nothing (§16).
 *
 * One that fails is told to `failed` and the next is tried. It stays due, so it is tried, and
 * told, again. Should more than ERASURE_TRIES be due, each minute starts further down the
 * list, so any number that always fail still leave everyone a turn.
 */
export async function eraseDue(
  storage: StoragePort,
  input: {
    readonly now: string;
    readonly calendars?: CalendarGrants;
    readonly failed?: Failed;
  },
): Promise<number> {
  const graceOver = new Date(Date.parse(input.now) - COPIES_GRACE_MS).toISOString();
  const due = await ids(
    storage,
    `SELECT d.person_id AS id FROM account_deletion d WHERE d.erase_after <= ?
            AND (d.erase_after <= ? OR NOT EXISTS
              (SELECT 1 FROM calendar_connection c
               WHERE c.owner_id = d.person_id AND c.status = 'disconnected'))
          ORDER BY d.erase_after, d.person_id`,
    [input.now, graceOver],
  );
  const minute = Math.floor(Date.parse(input.now) / 60_000);
  const start = due.length > ERASURE_TRIES ? (minute * ERASURE_TRIES) % due.length : 0;
  const turn = [...due.slice(start), ...due.slice(0, start)].slice(0, ERASURE_TRIES);
  let erased = 0;
  for (const personId of turn) {
    const came = await apart(input.failed, () => eraseWithGrants(storage, personId, input));
    if (came === "erased") erased += 1;
    if (erased === ERASURES_PER_PASS) break;
  }
  return erased;
}
