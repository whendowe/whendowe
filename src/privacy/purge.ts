// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { apart, type Failed } from "../apart.js";
import { PHONES_OVER, phonesOverParams } from "../app-api/device.js";
import { type SqlStatement, type StoragePort, stmt } from "../db/port.js";
import {
  ASK_DRAFT_KEEP_DAYS,
  cutoff,
  DEFAULT_RETAIN_DAYS,
  isEventDue,
  isPlanDue,
  LEDGER_KEEP_DAYS,
} from "./retention.js";

// The purge pipeline (DESIGN §10 deletion model point 5, rc21 *Privacy basics*): the ONE
// place that hard-deletes an event, a group or a plan thread. User acts only ask for it —
// deleting an event, leaving the last, retention — and this does it.
//
// Each purge is one batch: every row that hangs off the thing, children before parents
// (so it never depends on whether a driver enforces foreign keys), the thing itself, and
// an erasure-ledger row naming it by id. The ledger is what lets a restore from backup
// put the purges back (reapplyLedger below) before the instance serves again.

export type PurgeKind = "event" | "group" | "thread";

function ledger(kind: PurgeKind, id: string, now: string): SqlStatement {
  return {
    sql: "INSERT INTO erasure_ledger (kind, id, erased_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING",
    params: [kind, id, now],
  };
}

/** Everything under an event, children first; written out, never built from names (§13). */
const EVENT_CHILDREN: readonly string[] = [
  "DELETE FROM projection WHERE canonical_event_id = ?",
  "DELETE FROM event_override WHERE canonical_event_id = ?",
  "DELETE FROM slot_response WHERE canonical_event_id = ?",
  "DELETE FROM event_candidate WHERE canonical_event_id = ?",
  "DELETE FROM event_feedback WHERE canonical_event_id = ?",
  "DELETE FROM receipt_unsent WHERE canonical_event_id = ?",
  "DELETE FROM mail_trail WHERE canonical_event_id = ?",
  "DELETE FROM verified_request_token WHERE request_id IN (SELECT id FROM verified_request WHERE canonical_event_id = ?)",
  "DELETE FROM verified_request_answer WHERE request_id IN (SELECT id FROM verified_request WHERE canonical_event_id = ?)",
  "DELETE FROM verified_request WHERE canonical_event_id = ?",
  "DELETE FROM response_token WHERE canonical_event_id = ?",
  "DELETE FROM event_change_proposal WHERE canonical_event_id = ?",
  "DELETE FROM event_participant_change WHERE canonical_event_id = ?",
  "DELETE FROM event_participation WHERE canonical_event_id = ?",
  "DELETE FROM guest_suggestion WHERE canonical_event_id = ?",
  "DELETE FROM answer_reader WHERE canonical_event_id = ?",
  "DELETE FROM told_hidden WHERE canonical_event_id = ?",
  "DELETE FROM change_log WHERE canonical_event_id = ?",
];

export function purgeEventStatements(eventId: string, now: string): SqlStatement[] {
  return [
    {
      sql: "UPDATE plan_event SET canonical_event_id = NULL WHERE canonical_event_id = ?",
      params: [eventId],
    },
    ...EVENT_CHILDREN.map((sql) => ({ sql, params: [eventId] })),
    { sql: "DELETE FROM canonical_event WHERE id = ?", params: [eventId] },
    ledger("event", eventId, now),
  ];
}

export function purgeGroupStatements(groupId: string, now: string): SqlStatement[] {
  return [
    // Events made from the group outlive it: group_id was only ever provenance (rc15).
    { sql: "UPDATE canonical_event SET group_id = NULL WHERE group_id = ?", params: [groupId] },
    { sql: "DELETE FROM group_invite WHERE group_id = ?", params: [groupId] },
    { sql: "DELETE FROM group_member WHERE group_id = ?", params: [groupId] },
    // An opt-out from this group has nothing left to stop (rc24).
    {
      sql: "DELETE FROM mail_suppression WHERE scope = 'group' AND scope_id = ?",
      params: [groupId],
    },
    { sql: "DELETE FROM person_group WHERE id = ?", params: [groupId] },
    ledger("group", groupId, now),
  ];
}

export function purgeThreadStatements(threadId: string, now: string): SqlStatement[] {
  return [
    { sql: "DELETE FROM plan_note WHERE thread_id = ?", params: [threadId] },
    { sql: "DELETE FROM receipt_unsent WHERE thread_id = ?", params: [threadId] },
    { sql: "DELETE FROM mail_trail WHERE thread_id = ?", params: [threadId] },
    { sql: "DELETE FROM held_action WHERE thread_id = ?", params: [threadId] },
    {
      sql: "DELETE FROM verified_request_token WHERE request_id IN (SELECT id FROM verified_request WHERE thread_id = ?)",
      params: [threadId],
    },
    {
      sql: "DELETE FROM verified_request_answer WHERE request_id IN (SELECT id FROM verified_request WHERE thread_id = ?)",
      params: [threadId],
    },
    { sql: "DELETE FROM verified_request WHERE thread_id = ?", params: [threadId] },
    {
      sql: "DELETE FROM plan_vote WHERE plan_id IN (SELECT id FROM plan WHERE thread_id = ?)",
      params: [threadId],
    },
    {
      sql: "DELETE FROM plan_event WHERE plan_id IN (SELECT id FROM plan WHERE thread_id = ?)",
      params: [threadId],
    },
    // Answers and replacements point between the thread's own plans: unlink, then delete.
    {
      sql: "UPDATE plan SET answers_id = NULL, replaced_by = NULL WHERE thread_id = ?",
      params: [threadId],
    },
    { sql: "DELETE FROM plan WHERE thread_id = ?", params: [threadId] },
    { sql: "DELETE FROM plan_thread_member WHERE thread_id = ?", params: [threadId] },
    { sql: "DELETE FROM plan_thread WHERE id = ?", params: [threadId] },
    ledger("thread", threadId, now),
  ];
}

const STATEMENTS: Readonly<Record<PurgeKind, (id: string, now: string) => SqlStatement[]>> = {
  event: purgeEventStatements,
  group: purgeGroupStatements,
  thread: purgeThreadStatements,
};

/**
 * Purge an event, group or thread now. An event still mirrored into someone's calendar
 * (a projection not yet 'deleted', MVP-4) is not purged — its mirrors would be orphaned
 * as unmanaged copies — and the answer says so; nothing exists to mirror before MVP-4.
 * `alongside` is written in the same batch (rc61: what Undo puts back), or not at all.
 */
export async function purge(
  storage: StoragePort,
  kind: PurgeKind,
  id: string,
  now: string,
  alongside: readonly SqlStatement[] = [],
): Promise<{ readonly kind: "purged" | "mirrored" }> {
  if (kind === "event") {
    const live = await storage.query({
      sql: "SELECT 1 FROM projection WHERE canonical_event_id = ? AND state <> 'deleted' LIMIT 1",
      params: [id],
    });
    if (live.length > 0) return { kind: "mirrored" };
  }
  await storage.batch([...STATEMENTS[kind](id, now), ...alongside]);
  return { kind: "purged" };
}

/** Hide an event everywhere, and let the tick take its copies out (rc79 E2); once is enough. */
export const markDeletedStatement = (eventId: string, now: string): SqlStatement =>
  stmt(
    "UPDATE canonical_event SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL",
    now,
    eventId,
  );

/**
 * Forget the Google copies of an event that belong to someone still on it: they stay in Google as
 * they are, the person's own from then on. A copy with no row here is never touched again.
 */
const leaveCopiesStatement = (eventId: string): SqlStatement =>
  stmt(
    `DELETE FROM projection WHERE canonical_event_id = ? AND calendar_connection_id IN
       (SELECT c.id FROM calendar_connection c
          JOIN event_participation ep ON ep.person_id = c.owner_id
        WHERE ep.canonical_event_id = ?)`,
    eventId,
    eventId,
  );

/**
 * Purge an event nobody deleted by hand: its time is up, or nobody can edit it. It stays in the
 * Google calendars of those on it (owner, 2026-12-30). A copy of someone who left is still to be
 * taken out: then the event is marked deleted, the tick removes that copy, and the scheduled pass
 * purges the event (deleting.ts), within a day whatever Google says. True if it is purged now.
 */
async function letGo(storage: StoragePort, eventId: string, now: string): Promise<boolean> {
  await storage.batch([leaveCopiesStatement(eventId)]);
  if ((await purge(storage, "event", eventId, now)).kind === "purged") return true;
  await storage.batch([markDeletedStatement(eventId, now)]);
  return false;
}

/**
 * Garbage collection (rc21): an event nobody can edit any more, and a group or thread
 * with nobody in it, is purged. Called after anyone leaves; returns what went at once: an event
 * still in the Google calendar of someone who left goes once it is out of there (letGo).
 */
export async function collect(
  storage: StoragePort,
  candidates: {
    readonly events?: readonly string[];
    readonly groups?: readonly string[];
    readonly threads?: readonly string[];
  },
  now: string,
): Promise<{ readonly events: string[]; readonly groups: string[]; readonly threads: string[] }> {
  const gone = { events: [] as string[], groups: [] as string[], threads: [] as string[] };
  const orphan = async (sql: string, id: string) =>
    (await storage.query({ sql, params: [id] })).length > 0;
  for (const id of candidates.events ?? []) {
    const noEditor = await orphan(
      `SELECT 1 FROM canonical_event e WHERE e.id = ? AND NOT EXISTS
         (SELECT 1 FROM event_participation ep WHERE ep.canonical_event_id = e.id AND ep.edit_tier = 'edit')`,
      id,
    );
    if (noEditor && (await letGo(storage, id, now))) gone.events.push(id);
  }
  for (const id of candidates.groups ?? []) {
    const empty = await orphan(
      `SELECT 1 FROM person_group g WHERE g.id = ? AND NOT EXISTS
         (SELECT 1 FROM group_member m WHERE m.group_id = g.id)`,
      id,
    );
    if (empty) {
      await purge(storage, "group", id, now);
      gone.groups.push(id);
    }
  }
  for (const id of candidates.threads ?? []) {
    const empty = await orphan(
      `SELECT 1 FROM plan_thread t WHERE t.id = ? AND NOT EXISTS
         (SELECT 1 FROM plan_thread_member m WHERE m.thread_id = t.id)`,
      id,
    );
    if (empty) {
      await purge(storage, "thread", id, now);
      gone.threads.push(id);
    }
  }
  return gone;
}

const ledgerRowSchema = z.object({
  kind: z.enum(["person", "event", "group", "thread"]),
  id: z.string(),
});

/**
 * After a restore from backup: purge again whatever the ledger says was purged and is
 * back. Persons are re-erased by erasure.ts (R3); this handles the containers. Run before
 * the instance serves (DESIGN §10 rc21 *the backup tail*). An event's copies in calendars
 * don't hold it up, as they do in purge(): it was purged once, so they were gone by then,
 * and only the backup's rows still say otherwise.
 */
export async function reapplyLedger(storage: StoragePort, now: string): Promise<number> {
  const rows = (
    await storage.query({ sql: "SELECT kind, id FROM erasure_ledger", params: [] })
  ).map((r) => ledgerRowSchema.parse(r));
  const present: Readonly<Record<PurgeKind, string>> = {
    event: "SELECT 1 FROM canonical_event WHERE id = ?",
    group: "SELECT 1 FROM person_group WHERE id = ?",
    thread: "SELECT 1 FROM plan_thread WHERE id = ?",
  };
  let again = 0;
  for (const r of rows) {
    if (r.kind === "person") continue;
    if ((await storage.query({ sql: present[r.kind], params: [r.id] })).length === 0) continue;
    await storage.batch(STATEMENTS[r.kind](r.id, now));
    again += 1;
  }
  return again;
}

// --- Retention (DESIGN §10 rc21 *Retention*) ------------------------------------------
// The cron's purge pass runs this hourly (retention.ts `isRetentionHour`): past events
// and plans, then rows whose time is up. Chunked, and with nothing due it only reads
// (§16). Nothing here needs the ledger to survive a restore: a restored row that was
// due is still due, and the next pass takes it again. Events go through purge() anyway,
// which ledgers them.

/** Events and plans purged per pass; candidates read per pass, at most. */
export const RETENTION_CHUNK = 50;
export const RETENTION_SCAN = 1000;
const PAGE = 100;

/** A plan and what hangs off it. Plans point at each other: unlink, then delete. */
export function purgePlanStatements(planId: string): SqlStatement[] {
  return [
    { sql: "DELETE FROM plan_vote WHERE plan_id = ?", params: [planId] },
    { sql: "DELETE FROM plan_event WHERE plan_id = ?", params: [planId] },
    { sql: "UPDATE plan SET answers_id = NULL WHERE answers_id = ?", params: [planId] },
    { sql: "UPDATE plan SET replaced_by = NULL WHERE replaced_by = ?", params: [planId] },
    { sql: "DELETE FROM plan WHERE id = ?", params: [planId] },
  ];
}

const eventRowSchema = z.object({
  id: z.string(),
  start_local: z.string(),
  end_local: z.string(),
  all_day: z.number(),
  tzid: z.string().nullable(),
  rrule: z.string().nullable(),
  status: z.string(),
  updated_at: z.string(),
  retain_days: z.number(),
});

/**
 * Past events, by retention.ts. The SQL only narrows, never further than the rule: an
 * event can't be due before its start (or, cancelled, the day it was cancelled) is older
 * than its period, and a series with no end that isn't cancelled never is. Keyset paging, so events that aren't due yet never crowd out ones that are.
 */
async function pastEvents(storage: StoragePort, now: string): Promise<string[]> {
  const due: string[] = [];
  let after = "";
  for (let read = 0; read < RETENTION_SCAN && due.length < RETENTION_CHUNK; read += PAGE) {
    const rows = await storage.query({
      sql: `SELECT id, start_local, end_local, all_day, tzid, rrule, status, updated_at, retain_days
            FROM canonical_event
            WHERE id > ? AND deleted_at IS NULL
              AND (substr(start_local, 1, 10) < date(?, '-' || (retain_days + 1) || ' days')
                   OR (status = 'cancelled'
                       AND substr(updated_at, 1, 10) < date(?, '-' || (retain_days + 1) || ' days')))
              AND (rrule IS NULL OR instr(rrule, 'COUNT=') > 0 OR instr(rrule, 'UNTIL=') > 0
                   OR status = 'cancelled')
            ORDER BY id LIMIT ?`,
      params: [after, now, now, PAGE],
    });
    for (const r of rows) {
      const e = eventRowSchema.parse(r);
      after = e.id;
      const isDue = isEventDue(
        {
          startLocal: e.start_local,
          endLocal: e.end_local,
          allDay: e.all_day === 1,
          tzid: e.tzid,
          rrule: e.rrule,
          status: e.status,
          updatedAt: e.updated_at,
          retainDays: e.retain_days,
        },
        now,
      );
      if (isDue && due.length < RETENTION_CHUNK) due.push(e.id);
    }
    if (rows.length < PAGE) break;
  }
  return due;
}

const planRowSchema = z.object({
  id: z.string(),
  created_at: z.string(),
  last_end: z.string().nullable(),
  all_day: z.number().nullable(),
  live: z.number(),
});

async function pastPlans(storage: StoragePort, now: string): Promise<string[]> {
  const rows = await storage.query({
    sql: `SELECT p.id, p.created_at, max(pe.end_local) AS last_end, max(pe.all_day) AS all_day,
                 count(pe.canonical_event_id) AS live
          FROM plan p LEFT JOIN plan_event pe ON pe.plan_id = p.id
          GROUP BY p.id
          HAVING live = 0
             -- An all-day end is exclusive, so this narrows a day less than the rule.
             AND coalesce(substr(max(pe.end_local), 1, 10), substr(p.created_at, 1, 10))
                 < date(?, ?)
          ORDER BY p.id LIMIT ?`,
    params: [now, `-${DEFAULT_RETAIN_DAYS} days`, RETENTION_CHUNK],
  });
  return rows
    .map((r) => planRowSchema.parse(r))
    .filter((p) =>
      isPlanDue(
        {
          lastEndLocal: p.last_end,
          allDay: p.all_day === 1,
          createdAt: p.created_at,
          liveEvents: p.live,
        },
        now,
      ),
    )
    .map((p) => p.id);
}

/** rc71: how long an organizer's code waits to be found (following/organizer.ts). */
export const CODE_DAYS = 7;

/** rc71: how long the curators' log keeps a line (DESIGN §10 *Around here*: a year). */
export const DIRECTORY_LOG_DAYS = 365;

/**
 * The calendars still wanted (rc56, rc71): followed by someone, listed in the instance's
 * directory, or waited for by a suggestion or an organizer's code. A constant fragment.
 */
export const WANTED_CALENDARS = `SELECT calendar_id FROM calendar_follow
  UNION SELECT calendar_id FROM directory_listing
  UNION SELECT calendar_id FROM directory_request`;

/**
 * An event saved from a page (rc61) that is over: its last day, with a day's margin for zones,
 * as retention counts days (retention.ts `dueAfter`). An all-day end is the day after its last.
 * A constant fragment, taking the time now.
 */
const SAVED_OVER = `substr(end_local, 1, 10)
  < date(?, CASE all_day WHEN 1 THEN '+0 days' ELSE '-1 days' END)`;

/**
 * Rows whose time is up, within a day: sign-in links (every address ever typed into the
 * form), sessions, answer and vote links and invites a day after they expire or were revoked —
 * the day keeps the per-address and per-group rate windows whole — mail_send rows from
 * before this month (the cap counts this month only), opt-out links once they expire
 * (they hold the address; rc24), notes on days past their
 * retention, unsent questions untouched for 90 days and held actions a day after they ran
 * (rc46), events saved from a page once over (rc61), and the erasure ledger after the
 * backup window. One read says which have
 * anything to delete; only those statements run.
 */
/**
 * Delete every followed calendar nobody follows any more (rc56), with its events: after a stop,
 * and in the retention pass, since a person's or group's deletion takes their follows by cascade.
 * rc71: one the directory lists, or a suggestion or code waits for, is still wanted.
 */
export function unfollowedSweep(): SqlStatement {
  return stmt(`DELETE FROM followed_calendar WHERE id NOT IN (${WANTED_CALENDARS})`);
}

async function expired(storage: StoragePort, now: string): Promise<number> {
  const dayAgo = cutoff(now, 1);
  const month = now.slice(0, 7);
  const ledgerBefore = cutoff(now, LEDGER_KEEP_DAYS);
  const sweeps: readonly { readonly flag: string; readonly stmt: SqlStatement }[] = [
    {
      flag: "login",
      stmt: { sql: "DELETE FROM login_token WHERE expires_at < ?", params: [dayAgo] },
    },
    {
      flag: "session",
      stmt: {
        sql: "DELETE FROM session WHERE expires_at < ? OR revoked_at < ?",
        params: [dayAgo, dayAgo],
      },
    },
    {
      flag: "answer",
      stmt: { sql: "DELETE FROM response_token WHERE expires_at < ?", params: [dayAgo] },
    },
    {
      flag: "vote",
      stmt: { sql: "DELETE FROM plan_vote_token WHERE expires_at < ?", params: [dayAgo] },
    },
    {
      flag: "share",
      stmt: { sql: "DELETE FROM share_link WHERE expires_at < ?", params: [dayAgo] },
    },
    {
      flag: "invite",
      stmt: { sql: "DELETE FROM group_invite WHERE expires_at < ?", params: [dayAgo] },
    },
    { flag: "mail", stmt: { sql: "DELETE FROM mail_send WHERE month < ?", params: [month] } },
    {
      flag: "optout",
      stmt: { sql: "DELETE FROM opt_out_token WHERE expires_at < ?", params: [now] },
    },
    {
      flag: "note",
      stmt: {
        sql: "DELETE FROM plan_note WHERE last_day < date(?, ?)",
        params: [now, `-${DEFAULT_RETAIN_DAYS + 1} days`],
      },
    },
    {
      flag: "ask",
      stmt: {
        sql: "DELETE FROM ask_draft WHERE updated_at < ?",
        params: [cutoff(now, ASK_DRAFT_KEEP_DAYS)],
      },
    },
    {
      flag: "held",
      stmt: { sql: "DELETE FROM held_action WHERE taken_at < ?", params: [dayAgo] },
    },
    {
      flag: "ledger",
      stmt: { sql: "DELETE FROM erasure_ledger WHERE erased_at < ?", params: [ledgerBefore] },
    },
    // rc71: an organizer's code goes after CODE_DAYS unfound; before the calendars' sweep, which
    // then takes a calendar only the code wanted.
    {
      flag: "claim",
      stmt: {
        sql: "DELETE FROM directory_request WHERE kind = 'claim' AND created_at < ?",
        params: [cutoff(now, CODE_DAYS)],
      },
    },
    // rc71: the curators' log keeps a year.
    {
      flag: "dirlog",
      stmt: {
        sql: "DELETE FROM directory_log WHERE at < ?",
        params: [cutoff(now, DIRECTORY_LOG_DAYS)],
      },
    },
    // rc56: a followed calendar nobody follows any more — its last follower's account or group
    // went by cascade — goes, with its events (a cache).
    { flag: "followed", stmt: unfollowedSweep() },
    // rc61: an event saved from a page goes once it is over.
    { flag: "saved", stmt: stmt(`DELETE FROM saved_event WHERE ${SAVED_OVER}`, now) },
    // rc74: a phone not used for 180 days, or that never finished connecting.
    {
      flag: "phone",
      stmt: stmt(`DELETE FROM app_device WHERE ${PHONES_OVER}`, ...phonesOverParams(now)),
    },
    // rc74: what a phone added and is gone, once its event's day is past: sent again, it would be
    // refused as over.
    {
      flag: "entry",
      stmt: stmt("DELETE FROM app_entry WHERE saved_id IS NULL AND keep_until < date(?)", now),
    },
    // rc74: a code for Continue in the app that nobody used.
    {
      flag: "signin",
      stmt: { sql: "DELETE FROM app_sign_in WHERE code_until < ?", params: [dayAgo] },
    },
    // rc77: a problem report, thirty days after it was sent.
    {
      flag: "problem",
      stmt: stmt("DELETE FROM problem_report WHERE expires_at <= ?", now),
    },
    // rc80: what an account made, once it no longer counts.
    { flag: "made", stmt: stmt("DELETE FROM account_made WHERE created_at < ?", dayAgo) },
  ];
  const [flags] = await storage.query({
    sql: `SELECT
            EXISTS (SELECT 1 FROM login_token WHERE expires_at < ?) AS login,
            EXISTS (SELECT 1 FROM session WHERE expires_at < ? OR revoked_at < ?) AS session,
            EXISTS (SELECT 1 FROM response_token WHERE expires_at < ?) AS answer,
            EXISTS (SELECT 1 FROM plan_vote_token WHERE expires_at < ?) AS vote,
            EXISTS (SELECT 1 FROM share_link WHERE expires_at < ?) AS share,
            EXISTS (SELECT 1 FROM group_invite WHERE expires_at < ?) AS invite,
            EXISTS (SELECT 1 FROM mail_send WHERE month < ?) AS mail,
            EXISTS (SELECT 1 FROM opt_out_token WHERE expires_at < ?) AS optout,
            EXISTS (SELECT 1 FROM plan_note WHERE last_day < date(?, ?)) AS note,
            EXISTS (SELECT 1 FROM ask_draft WHERE updated_at < ?) AS ask,
            EXISTS (SELECT 1 FROM held_action WHERE taken_at < ?) AS held,
            EXISTS (SELECT 1 FROM erasure_ledger WHERE erased_at < ?) AS ledger,
            EXISTS (SELECT 1 FROM directory_request WHERE kind = 'claim' AND created_at < ?)
              AS claim,
            EXISTS (SELECT 1 FROM directory_log WHERE at < ?) AS dirlog,
            EXISTS (SELECT 1 FROM followed_calendar WHERE id NOT IN (${WANTED_CALENDARS}))
              AS followed,
            EXISTS (SELECT 1 FROM saved_event WHERE ${SAVED_OVER}) AS saved,
            EXISTS (SELECT 1 FROM app_device WHERE ${PHONES_OVER}) AS phone,
            EXISTS (SELECT 1 FROM app_entry WHERE saved_id IS NULL AND keep_until < date(?))
              AS entry,
            EXISTS (SELECT 1 FROM app_sign_in WHERE code_until < ?) AS signin,
            EXISTS (SELECT 1 FROM problem_report WHERE expires_at <= ?) AS problem,
            EXISTS (SELECT 1 FROM account_made WHERE created_at < ?) AS made`,
    params: [
      dayAgo,
      dayAgo,
      dayAgo,
      dayAgo,
      dayAgo,
      dayAgo,
      dayAgo,
      month,
      now,
      now,
      `-${DEFAULT_RETAIN_DAYS + 1} days`,
      cutoff(now, ASK_DRAFT_KEEP_DAYS),
      dayAgo,
      ledgerBefore,
      cutoff(now, CODE_DAYS),
      cutoff(now, DIRECTORY_LOG_DAYS),
      now,
      ...phonesOverParams(now),
      now,
      dayAgo,
      now,
      dayAgo,
    ],
  });
  // A code going may leave its calendar unwanted: the calendars' sweep runs after it too.
  const due = sweeps
    .filter((s) => flags?.[s.flag] === 1 || (s.flag === "followed" && flags?.claim === 1))
    .map((s) => s.stmt);
  if (due.length > 0) await storage.batch(due);
  return due.length;
}

/**
 * rc70: who reads your answer, and Not for me, last only until the event is over — not its
 * retention. Its last day, with a day's margin for zones, as retention counts days; a series
 * with no end, until it is cancelled or given one. The SQL only narrows: nothing ends before
 * it starts. With nothing over, this only reads.
 */
async function tellsOver(storage: StoragePort, now: string): Promise<number> {
  const rows = await storage.query({
    sql: `SELECT id, start_local, end_local, all_day, tzid, rrule, status, updated_at, retain_days
          FROM canonical_event
          WHERE id IN (SELECT canonical_event_id FROM answer_reader
                       UNION SELECT canonical_event_id FROM told_hidden)
            AND substr(start_local, 1, 10) < date(?, '-1 days')
          ORDER BY id LIMIT ?`,
    params: [now, RETENTION_SCAN],
  });
  const over = rows
    .map((r) => eventRowSchema.parse(r))
    .filter((e) =>
      isEventDue(
        {
          startLocal: e.start_local,
          endLocal: e.end_local,
          allDay: e.all_day === 1,
          tzid: e.tzid,
          rrule: e.rrule,
          status: e.status,
          updatedAt: e.updated_at,
          retainDays: 0,
        },
        now,
      ),
    )
    .slice(0, RETENTION_CHUNK)
    .map((e) => e.id);
  if (over.length === 0) return 0;
  await storage.batch(
    over.flatMap((id) => [
      stmt("DELETE FROM answer_reader WHERE canonical_event_id = ?", id),
      stmt("DELETE FROM told_hidden WHERE canonical_event_id = ?", id),
    ]),
  );
  return over.length;
}

/** What one retention pass removed. */
export interface Retained {
  readonly events: number;
  readonly plans: number;
  readonly sweeps: number;
  /** rc70: events whose tells went, being over. */
  readonly told: number;
}

/** One event, plan or sweep that fails is told to `failed`, and the rest still go. */
export async function retentionPass(
  storage: StoragePort,
  now: string,
  failed?: Failed,
): Promise<Retained> {
  let events = 0;
  for (const id of (await apart(failed, () => pastEvents(storage, now))) ?? []) {
    if ((await apart(failed, () => letGo(storage, id, now))) === true) events += 1;
  }
  let plans = 0;
  for (const id of (await apart(failed, () => pastPlans(storage, now))) ?? []) {
    await apart(failed, async () => {
      await storage.batch(purgePlanStatements(id));
      plans += 1;
    });
  }
  return {
    events,
    plans,
    sweeps: (await apart(failed, () => expired(storage, now))) ?? 0,
    told: (await apart(failed, () => tellsOver(storage, now))) ?? 0,
  };
}
