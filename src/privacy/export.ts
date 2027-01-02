// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import { listPhones } from "../app-api/device.js";
import type { StoragePort } from "../db/port.js";
import { coversUploadedBy } from "../events/cover.js";
import { PARTY_RULE } from "../events/event.js";
import { canSee, canSeeField, shownEmailSql } from "../events/participation.js";
import { listFeeds, listKeptLinks, TIER_WORDS } from "../feeds/feed.js";
import { readTopics } from "../following/directory.js";
import { sentThisMonth } from "../mail/capped.js";
import { visibilitySchema } from "../people/invite.js";
import { listKnownPeople } from "../people/known.js";
import { madeLately } from "../people/limits.js";
import { accountPictureDataUrl, groupPictureForExport } from "../people/picture.js";
import { factLines, listReports } from "../people/problem.js";
import { exportAdded } from "../people/problem-added.js";
import { listSessions, MADE_BY } from "../people/session.js";
import { listAskDrafts } from "../plans/ask.js";
import { memberEmailSql } from "../plans/thread.js";
import { exdatesOf } from "../recurrence.js";
import { optOutsOf } from "./suppression.js";

// "Download your data" (DESIGN §10 rc21, GDPR Art. 15 and 20): one JSON document of the
// account, the groups, events and plans it is in, and what it said in them — events at
// the person's OWN tier, exactly as their pages show them (§9 visibility integrity).
// Other people appear by nothing at all: an export is yours, not a copy of theirs.
// Which tables are in it, and why the others aren't: tests/unit/export-tables.test.ts.
// A read: the route is a GET and this writes nothing.

const row = <T extends z.ZodRawShape>(shape: T) => z.object(shape);

async function all<T extends z.ZodRawShape>(
  storage: StoragePort,
  shape: T,
  sql: string,
  params: readonly string[],
) {
  return (await storage.query({ sql, params })).map((r) => row(shape).parse(r));
}

const nullable = z.string().nullable();

/** rc42: how an answer arrived; null from before it was recorded. Never who copied the link. */
const arrivedSchema = z.enum(["session", "mailed", "copied"]).nullable();
const ARRIVED = {
  session: "signed in",
  mailed: "by a link emailed to you",
  copied: "by a link someone copied for you",
} as const;
const arrived = (via: z.infer<typeof arrivedSchema>) => (via === null ? null : ARRIVED[via]);

/** rc42: what everyone in something verified was asked to agree to. */
const askedTo = (kind: "unverify" | "remove" | "shorten", days: number | null) =>
  kind === "unverify"
    ? "stop verifying answers"
    : kind === "remove"
      ? "remove it for good"
      : `keep it for ${days} days instead`;

export async function exportPerson(storage: StoragePort, personId: string, now: string) {
  const [account] = await all(
    storage,
    { email: z.string(), display_name: nullable, created_at: z.string() },
    "SELECT email, display_name, created_at FROM person WHERE id = ?",
    [personId],
  );
  if (account === undefined) throw new Error("no such person");

  const groups = await all(
    storage,
    {
      group_id: z.string(),
      name: z.string(),
      role: z.string(),
      handle: nullable,
      show_email: z.number(),
      joined_at: z.string(),
      calendar_as: nullable,
      own_line: nullable,
      default_own_answers_only: z.number(),
      emoji: nullable,
    },
    `SELECT m.group_id, g.name, g.emoji, m.role, m.handle, m.show_email, m.joined_at, m.calendar_as, m.own_line,
            m.default_own_answers_only
     FROM group_member m JOIN person_group g ON g.id = m.group_id
     WHERE m.person_id = ? ORDER BY m.joined_at`,
    [personId],
  );

  // The events "Your events" lists: never one hidden from them, nor a proposal between others.
  const events = await all(
    storage,
    {
      id: z.string(),
      title: z.string(),
      emoji: nullable,
      description: nullable,
      location: nullable,
      all_day: z.number(),
      start_local: z.string(),
      end_local: z.string(),
      tzid: nullable,
      rrule: nullable,
      exdates: z.string(),
      status: z.string(),
      edit_tier: z.string(),
      visibility: visibilitySchema,
      attendance: nullable,
      response_kind: z.string(),
      response_state: nullable,
      handle: nullable,
      show_email: z.number(),
      in_calendar: z.number(),
      calendar_as: nullable,
      own_line: nullable,
      own_answers_only: z.number(),
      responded_at: nullable,
      attendance_via: arrivedSchema,
      response_state_at: nullable,
      response_state_via: arrivedSchema,
    },
    `SELECT e.id, e.title, e.emoji, e.description, e.location, e.all_day, e.start_local, e.end_local,
            e.tzid, e.rrule, e.exdates, e.status, ep.edit_tier, ep.visibility, ep.attendance,
            ep.response_kind, ep.response_state, ep.handle, ${shownEmailSql("ep")} AS show_email, ep.in_calendar,
            ep.calendar_as, ep.own_line, ep.own_answers_only, ep.responded_at, ep.attendance_via,
            ep.response_state_at, ep.response_state_via
     FROM event_participation ep JOIN canonical_event e ON e.id = ep.canonical_event_id
     WHERE ep.person_id = ? AND ep.visibility <> 'HIDDEN' AND ${PARTY_RULE} ORDER BY e.start_local`,
    [personId],
  );
  const notes = await all(
    storage,
    {
      canonical_event_id: z.string(),
      body: z.string(),
      created_at: z.string(),
      answered_via: arrivedSchema,
    },
    "SELECT canonical_event_id, body, created_at, answered_via FROM event_feedback WHERE person_id = ? ORDER BY created_at",
    [personId],
  );
  const votes = await all(
    storage,
    { canonical_event_id: z.string(), slot_index: z.number(), answer: z.string() },
    "SELECT canonical_event_id, slot_index, answer FROM slot_response WHERE person_id = ?",
    [personId],
  );

  // The changes you proposed (rc13): each field only as far as you may see it there now.
  const proposals = (
    await all(
      storage,
      {
        canonical_event_id: z.string(),
        fields: z.string(),
        status: z.string(),
        created_at: z.string(),
        decided_at: nullable,
      },
      // Waiting on a revision the event has passed is superseded, as its page says (proposal.ts).
      `SELECT p.canonical_event_id, p.fields, p.created_at, p.decided_at,
              CASE WHEN p.status = 'pending' AND p.base_revision <> e.revision
                THEN 'superseded' ELSE p.status END AS status
       FROM event_change_proposal p JOIN canonical_event e ON e.id = p.canonical_event_id
       WHERE p.proposed_by = ? ORDER BY p.created_at, p.id`,
      [personId],
    )
  ).map((p) => ({ ...p, fields: z.record(z.string(), z.unknown()).parse(JSON.parse(p.fields)) }));
  // What everyone had to agree to (rc42), and your answer: asking is a yes.
  const agreed = await all(
    storage,
    {
      canonical_event_id: nullable,
      thread_id: nullable,
      kind: z.enum(["unverify", "remove", "shorten"]),
      retain_days: z.number().nullable(),
      you_asked: z.number(),
      answer: z.string(),
      answered_at: z.string(),
      answered_via: arrivedSchema,
    },
    `SELECT r.canonical_event_id, r.thread_id, r.kind, r.retain_days,
            coalesce(r.asked_by = a.person_id, 0) AS you_asked, a.answer, a.answered_at, a.answered_via
     FROM verified_request_answer a JOIN verified_request r ON r.id = a.request_id
     WHERE a.person_id = ? ORDER BY a.answered_at, r.id`,
    [personId],
  );
  const agreedIn = (id: string) =>
    agreed
      .filter((a) => (a.canonical_event_id ?? a.thread_id) === id)
      .map((a) => ({
        to: askedTo(a.kind, a.retain_days),
        you_asked: a.you_asked === 1,
        answer: a.answer,
        at: a.answered_at,
        arrived: arrived(a.answered_via),
      }));

  // rc70: whom you told you're coming, never who told you. A person as the event's page names
  // them to you; a group by its name.
  const tells = await all(
    storage,
    {
      canonical_event_id: z.string(),
      reader_kind: z.enum(["person", "group", "event"]),
      reader_person_id: nullable,
      group_name: nullable,
    },
    `SELECT t.canonical_event_id, t.reader_kind, t.reader_person_id, g.name AS group_name
     FROM answer_reader t LEFT JOIN person_group g ON g.id = t.reader_group_id
     WHERE t.person_id = ? ORDER BY t.created_at, t.id`,
    [personId],
  );
  const known = new Map(
    tells.length === 0
      ? []
      : (await listKnownPeople(storage, personId)).map((k) => [k.personId, k.shown.name]),
  );
  const toldOn = (eventId: string) =>
    tells
      .filter((t) => t.canonical_event_id === eventId)
      .map((t) =>
        t.reader_kind === "event"
          ? { everyone_on_it: true }
          : t.reader_kind === "group"
            ? { group: t.group_name }
            : { person: known.get(t.reader_person_id ?? "") ?? "someone" },
      );

  const threads = await all(
    storage,
    {
      id: z.string(),
      name: z.string(),
      emoji: nullable,
      organizer_id: z.string(),
      handle: nullable,
      show_email: z.number(),
      own_answers_only: z.number(),
    },
    `SELECT t.id, t.name, t.emoji, t.organizer_id, m.handle, ${memberEmailSql("m")} AS show_email,
            m.own_answers_only
     FROM plan_thread_member m JOIN plan_thread t ON t.id = m.thread_id
     WHERE m.person_id = ? ORDER BY m.created_at`,
    [personId],
  );
  const plans = await all(
    storage,
    {
      id: z.string(),
      thread_id: z.string(),
      name: z.string(),
      status: z.string(),
      created_at: z.string(),
    },
    "SELECT id, thread_id, name, status, created_at FROM plan WHERE author_id = ? ORDER BY created_at",
    [personId],
  );
  const planEvents = await all(
    storage,
    { plan_id: z.string(), title: z.string(), start_local: z.string(), end_local: z.string() },
    `SELECT pe.plan_id, pe.title, pe.start_local, pe.end_local
     FROM plan_event pe JOIN plan p ON p.id = pe.plan_id WHERE p.author_id = ?
     ORDER BY pe.start_local`,
    [personId],
  );
  const planVotes = await all(
    storage,
    {
      thread_id: z.string(),
      plan: z.string(),
      answer: z.string(),
      responded_at: z.string(),
      answered_via: arrivedSchema,
    },
    `SELECT p.thread_id, p.name AS plan, v.answer, v.responded_at, v.answered_via FROM plan_vote v JOIN plan p ON p.id = v.plan_id
     WHERE v.person_id = ?`,
    [personId],
  );
  const planNotes = await all(
    storage,
    {
      thread_id: z.string(),
      first_day: z.string(),
      last_day: z.string(),
      body: z.string(),
      private: z.number(),
    },
    "SELECT thread_id, first_day, last_day, body, private FROM plan_note WHERE author_id = ?",
    [personId],
  );
  const connections = await all(
    storage,
    { id: z.string(), account_email: z.string(), calendar_id: z.string(), status: z.string() },
    "SELECT id, account_email, calendar_id, status FROM calendar_connection WHERE owner_id = ?",
    [personId],
  );
  // rc41: the calendars whose busy times count; the busy times themselves are never kept.
  const busyCalendars = await all(
    storage,
    { connection_id: z.string(), calendar_id: z.string() },
    `SELECT b.connection_id, b.calendar_id FROM busy_calendar b
       JOIN calendar_connection c ON c.id = b.connection_id
      WHERE c.owner_id = ? ORDER BY b.calendar_id`,
    [personId],
  );

  return {
    exported_at: now,
    account: {
      email: account.email,
      name: account.display_name,
      created_at: account.created_at,
      // rc68: the picture as it is kept (its metadata already removed), as a data: URL.
      picture: await accountPictureDataUrl(storage, personId),
    },
    // rc60: as the account page lists them: since when and how, never a token.
    signed_in: (await listSessions(storage, personId, now)).map((s) => ({
      since: s.createdAt,
      how: s.via === null ? null : MADE_BY[s.via],
    })),
    // rc24: kept by a hash of your address. One person is said, not named, as on the account page.
    emails_you_stopped: (await optOutsOf(storage, account.email)).map((o) => ({
      from:
        o.scope === "all"
          ? "anyone on WhenDoWe"
          : o.scope === "group"
            ? { group: o.groupName }
            : "one person",
      stopped_at: o.createdAt,
    })),
    // rc43: what whoever runs this instance allowed this account, and whether it runs it.
    allowed_to: (
      await all(
        storage,
        { capability: z.string(), since: z.string() },
        `SELECT capability, granted_at AS since FROM account_capability
         WHERE person_id = ? ORDER BY capability`,
        [personId],
      )
    ).map((c) => ({ ...c })),
    operator_since:
      (
        await all(
          storage,
          { added_at: z.string() },
          "SELECT added_at FROM instance_operator WHERE person_id = ?",
          [personId],
        )
      )[0]?.added_at ?? null,
    groups: await Promise.all(
      groups.map(async (g) => ({
        name: g.name,
        emoji: g.emoji,
        role: g.role,
        your_name_here: g.handle,
        email_shown_here: g.show_email === 1,
        // rc68 R5: "account", "none", or the picture there as a data: URL.
        your_picture_here: await groupPictureForExport(storage, personId, g.group_id),
        // rc69: how its events go into your own calendar, and your line for them.
        its_events_in_your_calendar_as: g.calendar_as ?? "as_is",
        your_line_here: g.own_line,
        // rc42: what you start with on its new events and questions.
        only_your_own_email_answers_for_you: g.default_own_answers_only === 1,
        joined_at: g.joined_at,
      })),
    ),
    events: events.map((e) => {
      const see = (part: Parameters<typeof canSee>[1]) => canSee(e.visibility, part);
      return {
        title: see("title") ? e.title : null,
        emoji: see("title") ? e.emoji : null,
        description: see("description") ? e.description : null,
        location: see("location") ? e.location : null,
        all_day: e.all_day === 1,
        start: e.start_local,
        end: e.end_local,
        time_zone: e.tzid,
        repeats: e.rrule,
        skipped: exdatesOf(e.exdates, { startLocal: e.start_local, rrule: e.rrule }).map((d) =>
          d.slice(0, 10),
        ),
        status: e.status,
        you: {
          can: e.edit_tier,
          see: e.visibility,
          attendance: e.attendance,
          asked_to: e.response_kind,
          answer: e.response_state,
          // rc42: when and how each of the two arrived.
          attendance_given: { at: e.responded_at, arrived: arrived(e.attendance_via) },
          answer_given: { at: e.response_state_at, arrived: arrived(e.response_state_via) },
          only_your_own_email_answers_for_you: e.own_answers_only === 1,
          your_name_here: e.handle,
          email_shown_here: e.show_email === 1,
          in_your_calendar: e.in_calendar === 1,
          // rc69: null follows the group's default.
          in_your_calendar_as: e.calendar_as,
          your_line_here: e.own_line,
        },
        your_notes: notes
          .filter((n) => n.canonical_event_id === e.id)
          .map((n) => ({ note: n.body, at: n.created_at, arrived: arrived(n.answered_via) })),
        your_votes: votes
          .filter((v) => v.canonical_event_id === e.id)
          .map((v) => ({ option: v.slot_index + 1, answer: v.answer })),
        // rc70: who reads your answer besides its defaults, as you told them.
        you_told: toldOn(e.id),
        changes_you_proposed: proposals
          .filter((p) => p.canonical_event_id === e.id)
          .map((p) => ({
            to: Object.fromEntries(
              Object.entries(p.fields).filter(([field]) => canSeeField(e.visibility, field)),
            ),
            status: p.status,
            at: p.created_at,
            decided_at: p.decided_at,
          })),
        everyone_was_asked_to_agree: agreedIn(e.id),
      };
    }),
    plans: threads.map((t) => ({
      name: t.name,
      emoji: t.emoji,
      you_organize: t.organizer_id === personId,
      your_name_here: t.handle,
      email_shown_here: t.show_email === 1,
      only_your_own_email_answers_for_you: t.own_answers_only === 1,
      your_plans: plans
        .filter((p) => p.thread_id === t.id)
        .map((p) => ({
          name: p.name,
          status: p.status,
          created_at: p.created_at,
          events: planEvents
            .filter((pe) => pe.plan_id === p.id)
            .map((pe) => ({ title: pe.title, start: pe.start_local, end: pe.end_local })),
        })),
      your_votes: planVotes
        .filter((v) => v.thread_id === t.id)
        .map((v) => ({
          plan: v.plan,
          answer: v.answer,
          at: v.responded_at,
          arrived: arrived(v.answered_via),
        })),
      your_notes: planNotes
        .filter((n) => n.thread_id === t.id)
        .map((n) => ({
          from: n.first_day,
          to: n.last_day,
          note: n.body,
          private: n.private === 1,
        })),
      everyone_was_asked_to_agree: agreedIn(t.id),
    })),
    calendar_connections: connections.map((c) => ({
      account_email: c.account_email,
      calendar_id: c.calendar_id,
      status: c.status,
      busy_times_from: busyCalendars
        .filter((b) => b.connection_id === c.id)
        .map((b) => b.calendar_id),
    })),
    // Which calendar feeds you have (rc34), never their secret links.
    calendar_feeds: (await listFeeds(storage, personId)).map((f) => ({
      feed: f.group === null ? "your events" : `events from ${f.group}`,
      made_at: f.createdAt,
    })),
    // The group calendar links you keep as an organizer (rc36), never the links themselves.
    calendar_links_you_keep: (await listKeptLinks(storage, personId)).map((k) => ({
      group: k.group,
      for: k.label,
      shows: TIER_WORDS[k.tier],
    })),
    // rc84: the pictures you put on top of events, as they are kept.
    pictures_you_added: await coversUploadedBy(storage, personId),
    // The calendars you follow yourself (rc56): their links and what you call them. What they
    // hold is a cache of someone else's calendar, never in an export as yours.
    calendars_you_follow: (
      await all(
        storage,
        {
          url: z.string(),
          address_known: z.number(),
          name: nullable,
          emoji: nullable,
          colour: z.string(),
          just_for_you: z.number(),
          since: z.string(),
        },
        `SELECT c.url, coalesce(f.name, c.name) AS name, f.emoji, f.colour,
                (f.pasted_by IS f.person_id OR EXISTS (SELECT 1 FROM directory_listing l
                                                       WHERE l.calendar_id = c.id)) AS address_known,
                f.private AS just_for_you, f.created_at AS since
         FROM calendar_follow f JOIN followed_calendar c ON c.id = f.calendar_id
         WHERE f.person_id = ? ORDER BY f.created_at, f.id`,
        [personId],
      )
    ).map(({ url, address_known, ...f }) => ({
      // rc82: the address where they pasted it or the directory lists it; the site in any case.
      link: address_known === 1 ? url : null,
      site: new URL(url).hostname,
      ...f,
      just_for_you: f.just_for_you === 1,
    })),
    // rc61: the events you saved from pages, whole: they are yours alone.
    events_you_saved: (
      await all(
        storage,
        {
          title: z.string(),
          emoji: nullable,
          description: nullable,
          location: nullable,
          link: nullable,
          all_day: z.number(),
          start: z.string(),
          end: z.string(),
          time_zone: nullable,
          saved_at: z.string(),
        },
        `SELECT title, emoji, description, location, url AS link, all_day, start_local AS start,
                end_local AS "end", tzid AS time_zone, created_at AS saved_at
         FROM saved_event WHERE person_id = ? ORDER BY start_local, id`,
        [personId],
      )
    ).map((e) => ({ ...e, all_day: e.all_day === 1 })),
    // rc74: the phones you connected, never their keys. What they added is among the saved events
    // above, or an event of yours since; of each, a random id and a day are kept.
    phones_connected: (await listPhones(storage, personId, now)).map((p) => ({
      name: p.name,
      connected_at: p.createdAt,
      last_used: p.usedOn,
    })),
    entries_your_phones_added: (
      await all(
        storage,
        { id: z.string(), kept_until: z.string() },
        `SELECT entry_id AS id, keep_until AS kept_until FROM app_entry
         WHERE person_id = ? ORDER BY keep_until, entry_id`,
        [personId],
      )
    ).map((e) => ({ ...e })),
    // rc71: the instance's directory — the calendars you added as their organizer, what you
    // asked for that still waits (a suggestion for a curator, or a code to be found), whether
    // you're named a curator, and the calendars you left out of your Around here. Never the
    // curators' log: it is the curators', and a decided suggestion no longer says it was yours.
    directory: {
      listed_by_you: (
        await all(
          storage,
          {
            link: z.string(),
            name: z.string(),
            area: nullable,
            topics: z.string(),
            listed_at: z.string(),
          },
          `SELECT c.url AS link, l.name, l.area, l.topics, l.listed_at
           FROM directory_listing l JOIN followed_calendar c ON c.id = l.calendar_id
           WHERE l.organizer_id = ? ORDER BY l.listed_at, l.calendar_id`,
          [personId],
        )
      ).map((l) => ({ ...l, topics: readTopics(l.topics) })),
      waiting: (
        await all(
          storage,
          {
            kind: z.enum(["suggest", "claim"]),
            link: z.string(),
            name: z.string(),
            area: nullable,
            topics: z.string(),
            code: nullable,
            created_at: z.string(),
          },
          `SELECT r.kind, c.url AS link, r.name, r.area, r.topics, r.code, r.created_at
           FROM directory_request r JOIN followed_calendar c ON c.id = r.calendar_id
           WHERE r.person_id = ? ORDER BY r.created_at, r.id`,
          [personId],
        )
      ).map((r) => ({
        what: r.kind === "claim" ? "a code to be found in it" : "a suggestion for a curator",
        link: r.link,
        name: r.name,
        area: r.area,
        topics: readTopics(r.topics),
        ...(r.code === null ? {} : { code: r.code }),
        asked_at: r.created_at,
      })),
      named_curator:
        (
          await all(
            storage,
            { created_at: z.string() },
            "SELECT created_at FROM directory_curator WHERE person_id = ?",
            [personId],
          )
        ).map((x) => x.created_at)[0] ?? null,
      left_out_of_around_here: (
        await all(
          storage,
          { link: z.string() },
          `SELECT c.url AS link FROM directory_hidden h JOIN followed_calendar c ON c.id = h.calendar_id
           WHERE h.person_id = ? ORDER BY c.url`,
          [personId],
        )
      ).map((h) => h.link),
    },
    // rc77: the problems you reported, as they are kept; never their links.
    problems_you_reported: await Promise.all(
      (await listReports(storage, personId)).map(async (r) => ({
        you_wrote: r.words,
        sent_with_it: Object.fromEntries(factLines(r.facts)),
        ...(r.facts.tab === undefined ? {} : { from_your_browser: r.facts.tab }),
        ...(await exportAdded(storage, r.id, r.added)),
        sent_at: r.createdAt,
        kept_until: r.expiresAt,
      })),
    ),
    // How many emails you caused this month (rc37): all the mail cap
    // keeps about you, and only until the month is over.
    emails_you_caused_this_month: await sentThisMonth(storage, personId, now),
    // What you made in the last day (rc80), as it is counted: what kind and when, never which.
    made_in_the_last_day: await madeLately(storage, personId),
    // Questions you started and haven't asked (rc46): only you ever saw them.
    unsent_questions: (await listAskDrafts(storage, personId)).map((d) => ({
      ...d.body,
      last_changed: d.updatedAt,
    })),
    // What you pressed that mails people and is waiting its minute, or ran in the last day
    // (rc46): kept only that long.
    held_actions: (
      await storage.query({
        sql: `SELECT h.kind, t.name AS thread, h.due_at, h.taken_at, h.outcome
              FROM held_action h LEFT JOIN plan_thread t ON t.id = h.thread_id
              WHERE h.actor_id = ? ORDER BY h.created_at, h.id`,
        params: [personId],
      })
    ).map((raw) => {
      const h = z
        .object({
          kind: z.string(),
          thread: z.string().nullable(),
          due_at: z.string(),
          taken_at: z.string().nullable(),
          outcome: z.string().nullable(),
        })
        .parse(raw);
      return {
        action:
          h.kind === "vote_links"
            ? "email answer links"
            : h.kind === "remind"
              ? "email a reminder"
              : h.kind,
        plan: h.thread,
        due_at: h.due_at,
        ran_at: h.taken_at,
        what_happened: h.outcome,
      };
    }),
  };
}
