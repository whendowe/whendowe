// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { StoragePort } from "../../src/db/port.js";
import {
  createEvent,
  type EventAccess,
  type EventFieldsInput,
  findEventForParticipant,
  setCancelled,
} from "../../src/events/event.js";
import { issueResponseLinks, SHARED_LINK, SIGNED_IN } from "../../src/events/response.js";
import { createGroup, findGroupForMember } from "../../src/people/group.js";
import { createInvite } from "../../src/people/invite.js";
import { issueLoginToken } from "../../src/people/login.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { createSession } from "../../src/people/session.js";
import {
  acceptPlan,
  addDraftEvent,
  castVote,
  createPollThread,
  retractVote,
  sendDraft,
  startDraft,
  withdrawPlan,
} from "../../src/plans/plan.js";
import {
  claimName,
  issueShareLink,
  resolveClaim,
  resolveShareLink,
} from "../../src/plans/share.js";
import { createThread, findThreadForMember, setThreadVerified } from "../../src/plans/thread.js";
import { issueVoteLinks } from "../../src/plans/vote-link.js";
import { retentionPass } from "../../src/privacy/purge.js";
import { isSuppressed, suppress } from "../../src/privacy/suppression.js";

// Retention (DESIGN §10 rc21 *Retention*) on BOTH drivers: the date arithmetic that
// narrows candidates runs in SQL, which is exactly what must agree on D1 and libsql.
// Tests in one file share a database: each checks only its own rows.

const T0 = "2101-11-01T10:00:00.000Z";

const DINNER: EventFieldsInput = {
  title: "Rope jam",
  description: null,
  location: "The studio",
  allDay: false,
  startLocal: "2101-11-20T18:00",
  endLocal: "2101-11-20T20:00",
  tzid: "Europe/Prague",
};

async function access(port: StoragePort, eventId: string, personId: string): Promise<EventAccess> {
  const a = await findEventForParticipant(port, eventId, personId);
  if (a === null) throw new Error("expected access");
  return a;
}

async function exists(port: StoragePort, sql: string, id: string): Promise<boolean> {
  return (await port.query({ sql, params: [id] })).length > 0;
}
/** Something that happens in a question on `at`, so it is kept for a year from then. */
const noteOn = (port: StoragePort, threadId: string, authorId: string, at: string, day: string) =>
  port.batch([
    {
      sql: `INSERT INTO plan_note (id, thread_id, author_id, first_day, last_day, body, private, created_at)
            VALUES (?, ?, ?, ?, ?, 'later', 0, ?)`,
      params: [`later-${threadId}`, threadId, authorId, day, day, at],
    },
  ]);
const eventExists = (port: StoragePort, id: string) =>
  exists(port, "SELECT 1 FROM canonical_event WHERE id = ?", id);

const personExists = (port: StoragePort, id: string) =>
  exists(port, "SELECT 1 FROM person WHERE id = ?", id);
const ledgered = (port: StoragePort, id: string) =>
  exists(port, "SELECT 1 FROM erasure_ledger WHERE id = ?", id);

/** A question two people are asked, on 14 and 21 November, and the way in for each. */
async function question(port: StoragePort, tag: string) {
  const person = (n: string) =>
    findOrCreatePerson(port, `ret-${n}-${tag}@example.org`, { now: T0 });
  const [tom, ada, eve] = [await person("tom"), await person("ada"), await person("eve")];
  const { threadId, planIds } = await createPollThread(port, {
    creatorId: tom.id,
    group: null,
    fields: { title: "Picnic", description: null, location: null, allDay: true, tzid: null },
    candidates: [
      { startLocal: "2101-11-14", endLocal: "2101-11-15" },
      { startLocal: "2101-11-21", endLocal: "2101-11-22" },
    ],
    people: [ada.id, eve.id],
    now: T0,
  });
  const as = async (personId: string) => {
    const a = await findThreadForMember(port, threadId, personId);
    if (a === null) throw new Error("expected membership");
    return a;
  };
  const [first = "", second = ""] = planIds;
  const open = () => exists(port, "SELECT 1 FROM plan_thread WHERE id = ?", threadId);
  return { tom, ada, eve, threadId, first, second, as, open };
}

/** Name a guest in a question, by its shared link. */
async function guest(port: StoragePort, q: Awaited<ReturnType<typeof question>>, name: string) {
  const link = await issueShareLink(port, await q.as(q.tom.id), { now: T0 });
  if (link.kind !== "issued") throw new Error(link.kind);
  const shared = await resolveShareLink(port, link.token, T0);
  if (shared === null) throw new Error("link");
  const claimed = await claimName(port, shared, { name, now: T0 });
  if (claimed.kind !== "claimed") throw new Error(claimed.kind);
  return claimed;
}

/** A port where `first` happens just before the batch whose opening statement matches. */
function inBetween(port: StoragePort, matches: RegExp, first: () => Promise<unknown>): StoragePort {
  let done = false;
  return {
    query: (s) => port.query(s),
    batch: async (stmts) => {
      if (!done && matches.test(stmts[0]?.sql ?? "")) {
        done = true;
        await first();
      }
      await port.batch(stmts);
    },
  };
}

/** A port that counts every statement that could write. */
function counting(port: StoragePort): { port: StoragePort; writes: () => number } {
  let writes = 0;
  return {
    port: {
      query: (s) => {
        if (!/^\s*SELECT/i.test(s.sql)) writes += 1;
        return port.query(s);
      },
      batch: (stmts) => {
        writes += stmts.length;
        return port.batch(stmts);
      },
    },
    writes: () => writes,
  };
}

export function runRetentionContract(makePort: () => Promise<StoragePort>): void {
  describe("retention (DESIGN §10 rc21)", () => {
    it("past events go after their period — a group's own, or twelve months — and no sooner", async () => {
      const port = await makePort();
      const mara = await findOrCreatePerson(port, "ret-mara@example.org", { now: T0 });
      const group = await createGroup(port, { name: "Jams", creatorId: mara.id, now: T0 });
      // The group keeps a month (R4b gives organizers the setting).
      await port.batch([
        { sql: "UPDATE person_group SET retain_days = 30 WHERE id = ?", params: [group.id] },
      ]);
      const membership = await findGroupForMember(port, group.id, mara.id);
      const make = (fields: EventFieldsInput, inGroup: boolean) =>
        createEvent(port, {
          creatorId: mara.id,
          group: inGroup ? membership : null,
          fields,
          now: T0,
        });
      const monthly = await make(DINNER, true); // copies 30 days
      const yearly = await make(DINNER, false);
      const series = await make({ ...DINNER, rrule: "FREQ=WEEKLY;COUNT=3" }, false); // to Dec 4
      const endless = await make({ ...DINNER, rrule: "FREQ=WEEKLY" }, false);
      const stopped = await make({ ...DINNER, rrule: "FREQ=WEEKLY" }, false);
      await setCancelled(port, await access(port, stopped.id, mara.id), {
        cancelled: true,
        now: T0,
      });

      const at = async (now: string) => {
        await retentionPass(port, now);
        return {
          monthly: await eventExists(port, monthly.id),
          yearly: await eventExists(port, yearly.id),
          series: await eventExists(port, series.id),
          endless: await eventExists(port, endless.id),
          stopped: await eventExists(port, stopped.id),
        };
      };
      const all = { monthly: true, yearly: true, series: true, endless: true, stopped: true };
      expect(await at("2101-12-21T23:00:00.000Z")).toEqual(all);
      expect(await at("2101-12-22T00:00:00.000Z")).toEqual({ ...all, monthly: false });
      // Cancelled Nov 1: a year and a day later. The one-off a year after Nov 20.
      expect(await at("2102-11-03T00:00:00.000Z")).toEqual({
        ...all,
        monthly: false,
        stopped: false,
      });
      expect(await at("2102-11-22T00:00:00.000Z")).toEqual({
        ...all,
        monthly: false,
        stopped: false,
        yearly: false,
      });
      expect(await at("2102-12-06T00:00:00.000Z")).toEqual({
        monthly: false,
        stopped: false,
        yearly: false,
        series: false,
        endless: true, // never, until it's cancelled or given an end
      });
      // Purged events go through the pipeline: the ledger knows them.
      expect(
        await exists(
          port,
          "SELECT 1 FROM erasure_ledger WHERE kind = 'event' AND id = ?",
          yearly.id,
        ),
      ).toBe(true);
    });

    it("a plan that was never accepted goes twelve months after its last day", async () => {
      const port = await makePort();
      const tom = await findOrCreatePerson(port, "ret-tom@example.org", { now: T0 });
      const ada = await findOrCreatePerson(port, "ret-ada@example.org", { now: T0 });
      const thread = await createThread(port, {
        name: "Season",
        tzid: "Europe/Prague",
        creatorId: tom.id,
        memberIds: [ada.id],
        now: T0,
      });
      const gate = await findThreadForMember(port, thread.id, tom.id);
      if (gate === null) throw new Error("member");
      await startDraft(port, gate, { fromId: null, rest: false, replace: false, now: T0 });
      await addDraftEvent(port, gate, {
        title: "Week away",
        allDay: true,
        startLocal: "2101-11-07",
        endLocal: "2101-11-14",
        who: [tom.id],
        now: T0,
      });
      const sent = await sendDraft(port, gate, { now: T0 });
      if (sent.kind !== "sent") throw new Error(sent.kind);
      const planExists = () => exists(port, "SELECT 1 FROM plan WHERE id = ?", sent.planId);

      // Something happened later in the question, so only the plan is due.
      await noteOn(port, thread.id, tom.id, "2102-01-10T10:00:00.000Z", "2102-01-10");
      await retentionPass(port, "2102-11-14T12:00:00.000Z");
      expect(await planExists()).toBe(true);
      await retentionPass(port, "2102-11-15T00:00:00.000Z");
      expect(await planExists()).toBe(false);
      expect(await exists(port, "SELECT 1 FROM plan_event WHERE plan_id = ?", sent.planId)).toBe(
        false,
      );
      // The thread and its people stay while it has something newer.
      expect(await findThreadForMember(port, thread.id, ada.id)).not.toBeNull();
    });

    it("in a question that is kept, an accepted plan stays while its events do, however old the plan", async () => {
      const port = await makePort();
      const tom = await findOrCreatePerson(port, "ret-tom2@example.org", { now: T0 });
      const ada = await findOrCreatePerson(port, "ret-ada2@example.org", { now: T0 });
      const thread = await createThread(port, {
        name: "Agreed",
        tzid: "Europe/Prague",
        creatorId: tom.id,
        memberIds: [ada.id],
        now: T0,
      });
      const t = await findThreadForMember(port, thread.id, tom.id);
      const a = await findThreadForMember(port, thread.id, ada.id);
      if (t === null || a === null) throw new Error("member");
      await startDraft(port, t, { fromId: null, rest: false, replace: false, now: T0 });
      await addDraftEvent(port, t, {
        title: "Week away",
        allDay: true,
        startLocal: "2101-11-07",
        endLocal: "2101-11-14",
        who: [tom.id],
        now: T0,
      });
      const sent = await sendDraft(port, t, { now: T0 });
      if (sent.kind !== "sent") throw new Error(sent.kind);
      const voted = await castVote(port, a, {
        planId: sent.planId,
        answer: "yes",
        now: T0,
        arrival: SIGNED_IN,
      });
      expect(voted.kind).toBe("accepted");
      // Its event is kept two years (an editor's choice, R4b).
      await port.batch([
        {
          sql: `UPDATE canonical_event SET retain_days = 730
                WHERE id IN (SELECT canonical_event_id FROM plan_event WHERE plan_id = ?)`,
          params: [sent.planId],
        },
      ]);
      const planExists = () => exists(port, "SELECT 1 FROM plan WHERE id = ?", sent.planId);
      await noteOn(port, thread.id, tom.id, "2103-01-10T10:00:00.000Z", "2103-01-10");
      await retentionPass(port, "2102-11-15T00:00:00.000Z");
      expect(await planExists()).toBe(true); // a year on, but its event is still here
      await retentionPass(port, "2103-11-15T00:00:00.000Z");
      expect(await planExists()).toBe(false); // the event went, and the plan with it
    });

    it("a question goes as a whole a year after its last day; the event it became stays", async () => {
      const port = await makePort();
      const q = await question(port, "whole");
      const kestrel = await guest(port, q, "Kestrel");
      await castVote(port, await q.as(q.ada.id), {
        planId: q.first,
        answer: "yes",
        now: T0,
        arrival: SIGNED_IN,
      });
      await issueVoteLinks(port, await q.as(q.tom.id), { now: T0 });
      const agreed = await acceptPlan(port, await q.as(q.tom.id), { planId: q.first, now: T0 });
      if (agreed.kind !== "accepted") throw new Error(agreed.kind);
      const [row] = await port.query({
        sql: "SELECT canonical_event_id AS id FROM plan_event WHERE plan_id = ?",
        params: [q.first],
      });
      const eventId = String(row?.id);
      await port.batch([
        { sql: "UPDATE canonical_event SET retain_days = 730 WHERE id = ?", params: [eventId] },
      ]);
      const before = await access(port, eventId, q.ada.id);

      // The last day is the 21st, of the option that wasn't taken.
      await retentionPass(port, "2102-11-22T23:59:00.000Z");
      expect(await q.open()).toBe(true);
      await retentionPass(port, "2102-11-23T00:00:00.000Z");
      expect(await q.open()).toBe(false);
      expect(await ledgered(port, q.threadId)).toBe(true);
      const [left] = await port.query({
        sql: `SELECT (SELECT count(*) FROM plan WHERE thread_id = ?) +
                     (SELECT count(*) FROM plan_thread_member WHERE thread_id = ?) +
                     (SELECT count(*) FROM share_link WHERE thread_id = ?) +
                     (SELECT count(*) FROM guest_claim WHERE thread_id = ?) +
                     (SELECT count(*) FROM plan_vote_token WHERE thread_id = ?) AS n`,
        params: [q.threadId, q.threadId, q.threadId, q.threadId, q.threadId],
      });
      expect(left?.n).toBe(0);
      expect(await resolveClaim(port, kestrel.token, q.threadId)).toBeNull();
      // The event is as it was, and so are the people on it.
      expect(await access(port, eventId, q.ada.id)).toEqual(before);
      expect(await personExists(port, q.ada.id)).toBe(true);
    });

    it("something that happened later keeps the whole question, whenever its days were", async () => {
      const port = await makePort();
      const q = await question(port, "late");
      await castVote(port, await q.as(q.ada.id), {
        planId: q.first,
        answer: "yes",
        now: "2102-06-10T10:00:00.000Z",
        arrival: SIGNED_IN,
      });
      await retentionPass(port, "2103-06-11T23:59:00.000Z");
      expect(await q.open()).toBe(true);
      expect(await exists(port, "SELECT 1 FROM plan WHERE id = ?", q.first)).toBe(true);
      await retentionPass(port, "2103-06-12T00:00:00.000Z");
      expect(await q.open()).toBe(false);
    });

    it("a question with no days goes a year after the last thing in it", async () => {
      const port = await makePort();
      const tom = await findOrCreatePerson(port, "ret-tom-none@example.org", { now: T0 });
      const thread = await createThread(port, {
        name: "Nothing yet",
        tzid: "Europe/Prague",
        creatorId: tom.id,
        memberIds: [(await findOrCreatePerson(port, "ret-ada-none@example.org", { now: T0 })).id],
        now: T0,
      });
      const open = () => exists(port, "SELECT 1 FROM plan_thread WHERE id = ?", thread.id);
      await retentionPass(port, "2102-11-02T23:59:00.000Z");
      expect(await open()).toBe(true);
      await retentionPass(port, "2102-11-03T00:00:00.000Z");
      expect(await open()).toBe(false);
    });

    it("an answer given as a question is being taken keeps all of it", async () => {
      const port = await makePort();
      const q = await question(port, "race");
      const now = "2102-11-23T00:00:00.000Z";
      const answering = inBetween(port, /erasure_ledger[\s\S]*'thread'/, async () =>
        castVote(port, await q.as(q.ada.id), {
          planId: q.first,
          answer: "yes",
          now,
          arrival: SIGNED_IN,
        }),
      );
      await retentionPass(answering, now);
      const a = await q.as(q.ada.id);
      expect(a.members).toHaveLength(3);
      expect(await exists(port, "SELECT 1 FROM plan_event WHERE plan_id = ?", q.first)).toBe(true);
      expect(await exists(port, "SELECT 1 FROM plan_vote WHERE plan_id = ?", q.first)).toBe(true);
      expect(await ledgered(port, q.threadId)).toBe(false);
    });

    it("someone who never signed in goes once nothing uses their address, and no sooner", async () => {
      const port = await makePort();
      const make = (n: string, now = T0) =>
        findOrCreatePerson(port, `ret-use-${n}@example.org`, { now });
      const mara = await make("mara");
      await createSession(port, mara.id, { now: T0, via: "magic" });
      const unused = await make("unused");
      const invited = await make("invited");
      const signing = await make("signing");
      const onEvent = await make("event");
      const fresh = await make("fresh", "2101-11-02T12:00:00.000Z");
      const group = await createGroup(port, { name: "Jams", creatorId: mara.id, now: T0 });
      const membership = await findGroupForMember(port, group.id, mara.id);
      if (membership === null) throw new Error("membership");
      const invite = await createInvite(port, membership, {
        email: invited.email,
        invitedBy: mara.id,
        editTier: "view",
        visibility: "FULL",
        now: T0,
      });
      if (!invite.ok) throw new Error(invite.reason);
      await issueLoginToken(port, signing.email, { now: "2101-11-02T12:00:00.000Z" });
      const event = await createEvent(port, {
        creatorId: mara.id,
        group: null,
        fields: DINNER,
        now: T0,
        people: [{ personId: onEvent.id, editTier: "view", visibility: "FULL" }],
      });
      await suppress(port, unused.email, { kind: "all" }, T0);
      const here = async () => {
        const all = { mara, unused, invited, signing, onEvent, fresh };
        const left: string[] = [];
        for (const [name, p] of Object.entries(all))
          if (await personExists(port, p.id)) left.push(name);
        return left;
      };

      await retentionPass(port, "2101-11-02T09:59:00.000Z");
      expect(await here()).toContain("unused"); // not a day old yet
      await retentionPass(port, "2101-11-02T13:00:00.000Z");
      expect(await here()).toEqual(["mara", "invited", "signing", "onEvent", "fresh"]);
      expect(await ledgered(port, unused.id)).toBe(true);
      // The opt-out is a hash, and holds for the address when someone adds it again.
      expect(await isSuppressed(port, unused.email, { senderId: mara.id, groupId: null })).toBe(
        true,
      );
      // The invite and the sign-in link are over, and nothing ever used the newest.
      await retentionPass(port, "2101-11-10T13:00:00.000Z");
      expect(await here()).toEqual(["mara", "onEvent"]);
      // The event's year is over: its people go with it, but never an account.
      await retentionPass(port, "2102-11-22T00:00:00.000Z");
      expect(await eventExists(port, event.id)).toBe(false);
      expect(await here()).toEqual(["mara"]);
    });

    it("someone added as the unused are being taken stays, with what they were added to", async () => {
      const port = await makePort();
      const mara = await findOrCreatePerson(port, "ret-adder@example.org", { now: T0 });
      await createSession(port, mara.id, { now: T0, via: "magic" });
      const late = await findOrCreatePerson(port, "ret-added@example.org", { now: T0 });
      const gone = await findOrCreatePerson(port, "ret-gone@example.org", { now: T0 });
      const now = "2101-11-03T10:00:00.000Z";
      let eventId = "";
      const adding = inBetween(port, /erasure_ledger[\s\S]*'person'/, async () => {
        const event = await createEvent(port, {
          creatorId: mara.id,
          group: null,
          fields: DINNER,
          now,
          people: [{ personId: late.id, editTier: "view", visibility: "FULL" }],
        });
        eventId = event.id;
      });
      await retentionPass(adding, now);
      expect(await personExists(port, gone.id)).toBe(false);
      expect(await personExists(port, late.id)).toBe(true);
      expect(await ledgered(port, late.id)).toBe(false);
      expect((await access(port, eventId, late.id)).participation.personId).toBe(late.id);
    });

    it("a guest with no answers left goes once nothing there can be answered", async () => {
      const port = await makePort();
      const q = await question(port, "guests");
      const vote = { planId: q.first, answer: "yes", now: T0, arrival: SHARED_LINK } as const;
      const answered = await guest(port, q, "Kestrel");
      await castVote(port, answered.access, vote);
      const tookBack = await guest(port, q, "Heron");
      await castVote(port, tookBack.access, vote);
      await retractVote(port, tookBack.access, { planId: q.first, arrival: SHARED_LINK });
      const now = "2101-11-03T10:00:00.000Z";
      // Open: they may still come back to it.
      await retentionPass(port, now);
      expect(await resolveClaim(port, tookBack.token, q.threadId)).not.toBeNull();
      for (const planId of [q.first, q.second])
        await withdrawPlan(port, await q.as(q.tom.id), { planId, now });
      await retentionPass(port, now);
      expect(await personExists(port, tookBack.access.personId)).toBe(false);
      expect(await ledgered(port, tookBack.access.personId)).toBe(true);
      expect(await personExists(port, answered.access.personId)).toBe(true);
      expect((await q.as(q.tom.id)).members).toHaveLength(4);

      // In a verified question a guest stays listed (rc42).
      const v = await question(port, "guests-ver");
      const silent = await guest(port, v, "Plover");
      await setThreadVerified(port, await v.as(v.tom.id), T0);
      for (const planId of [v.first, v.second])
        await withdrawPlan(port, await v.as(v.tom.id), { planId, now });
      await retentionPass(port, now);
      expect(await personExists(port, silent.access.personId)).toBe(true);
    });

    it("expired links, sessions and invites go a day after they expire; this month's mail counts stay", async () => {
      const port = await makePort();
      const lena = await findOrCreatePerson(port, "ret-lena@example.org", { now: T0 });
      const group = await createGroup(port, { name: "Picnic", creatorId: lena.id, now: T0 });
      const membership = await findGroupForMember(port, group.id, lena.id);
      if (membership === null) throw new Error("membership");
      await issueLoginToken(port, lena.email, { now: T0 });
      // Older rows elsewhere, so each sweep runs while Lena's are still too new for it.
      await issueLoginToken(port, "ret-old@example.org", { now: "2101-10-30T10:00:00.000Z" });
      await createSession(port, lena.id, { now: T0, via: "magic" });
      const invite = await createInvite(port, membership, {
        email: "ret-guest@example.org",
        invitedBy: lena.id,
        editTier: "view",
        visibility: "FULL",
        now: T0,
      });
      if (!invite.ok) throw new Error(invite.reason);
      const event = await createEvent(port, {
        creatorId: lena.id,
        group: null,
        fields: DINNER,
        now: T0,
        people: [
          {
            personId: (await findOrCreatePerson(port, "ret-ana@example.org", { now: T0 })).id,
            editTier: "view",
            visibility: "FULL",
          },
        ],
      });
      await issueResponseLinks(port, await access(port, event.id, lena.id), { now: T0 });
      await port.batch([
        {
          sql: "INSERT INTO mail_send (day, month, created_at, anonymous) VALUES (?, ?, ?, 0)",
          params: ["2101-11-01", "2101-11", T0],
        },
        {
          sql: "INSERT INTO mail_send (day, month, created_at, anonymous) VALUES (?, ?, ?, 0)",
          params: ["2101-10-31", "2101-10", "2101-10-31T10:00:00.000Z"],
        },
      ]);
      const count = async (table: string, sql: string, id: string) => {
        const rows = await port.query({ sql, params: [id] });
        return { [table]: rows.length };
      };
      const left = async () => ({
        ...(await count("login", "SELECT 1 FROM login_token WHERE email = ?", lena.email)),
        ...(await count("session", "SELECT 1 FROM session WHERE person_id = ?", lena.id)),
        ...(await count("invite", "SELECT 1 FROM group_invite WHERE group_id = ?", group.id)),
        ...(await count(
          "answer",
          "SELECT 1 FROM response_token WHERE canonical_event_id = ?",
          event.id,
        )),
        ...(await count("mail", "SELECT 1 FROM mail_send WHERE month = ?", "2101-11")),
      });

      // Two hours on, the sign-in link has expired but still counts towards the hour's
      // limit on links to that address: it stays.
      await retentionPass(port, "2101-11-01T12:00:00.000Z");
      expect(await left()).toEqual({ login: 1, session: 1, invite: 1, answer: 1, mail: 1 });
      // The older ones went in that pass.
      expect(
        await exists(port, "SELECT 1 FROM login_token WHERE email = ?", "ret-old@example.org"),
      ).toBe(false);
      expect(await exists(port, "SELECT 1 FROM mail_send WHERE month = ?", "2101-10")).toBe(false);
      // A day after it expired, it goes; the rest are still live.
      await retentionPass(port, "2101-11-02T10:16:00.000Z");
      expect(await left()).toEqual({ login: 0, session: 1, invite: 1, answer: 1, mail: 1 });
      // Invites last 7 days, answer links 14, sessions 30; November's mail count, until December.
      await retentionPass(port, "2101-11-09T10:01:00.000Z");
      expect(await left()).toEqual({ login: 0, session: 1, invite: 0, answer: 1, mail: 1 });
      await retentionPass(port, "2101-11-30T10:01:00.000Z");
      expect(await left()).toEqual({ login: 0, session: 1, invite: 0, answer: 0, mail: 1 });
      await retentionPass(port, "2101-12-02T10:01:00.000Z");
      expect(await left()).toEqual({ login: 0, session: 0, invite: 0, answer: 0, mail: 0 });
    });

    it("a note in a plan stays twelve months after its last day, and a day for the zones, then goes", async () => {
      const port = await makePort();
      const lena = await findOrCreatePerson(port, "ret-note@example.org", { now: T0 });
      const thread = await createThread(port, {
        name: "Season",
        tzid: "Europe/Prague",
        creatorId: lena.id,
        memberIds: [(await findOrCreatePerson(port, "ret-note-2@example.org", { now: T0 })).id],
        now: T0,
      });
      for (const day of ["2101-11-01", "2101-10-31"])
        await port.batch([
          {
            sql: `INSERT INTO plan_note (id, thread_id, author_id, first_day, last_day, body, private, created_at)
                  VALUES (?, ?, ?, ?, ?, 'away', 0, ?)`,
            params: [`ret-note-${day}`, thread.id, lena.id, day, day, T0],
          },
        ]);
      await retentionPass(port, "2102-11-02T10:00:00.000Z");
      const kept = await port.query({
        sql: "SELECT last_day FROM plan_note WHERE thread_id = ?",
        params: [thread.id],
      });
      expect(kept).toEqual([{ last_day: "2101-11-01" }]);
    });

    it("who reads your answer, and Not for me, go once the event is over; the event stays", async () => {
      const port = await makePort();
      const kim = await findOrCreatePerson(port, "ret-kim@example.org", { now: T0 });
      const lou = await findOrCreatePerson(port, "ret-lou@example.org", { now: T0 });
      const make = (fields: EventFieldsInput) =>
        createEvent(port, { creatorId: kim.id, group: null, fields, now: T0 });
      const once = await make(DINNER); // Nov 20
      const endless = await make({ ...DINNER, rrule: "FREQ=WEEKLY" });
      await port.batch(
        [once.id, endless.id].flatMap((id) => [
          {
            sql: `INSERT INTO answer_reader (id, canonical_event_id, person_id, reader_kind, reader_person_id, reader_group_id, created_at)
                  VALUES (?, ?, ?, 'person', ?, NULL, ?)`,
            params: [`ret-tell-${id}`, id, kim.id, lou.id, T0],
          },
          {
            sql: "INSERT INTO told_hidden (person_id, canonical_event_id) VALUES (?, ?)",
            params: [lou.id, id],
          },
        ]),
      );
      const told = async (id: string) => ({
        tell: await exists(port, "SELECT 1 FROM answer_reader WHERE canonical_event_id = ?", id),
        hidden: await exists(port, "SELECT 1 FROM told_hidden WHERE canonical_event_id = ?", id),
      });
      const both = { tell: true, hidden: true };
      // A day's margin for zones, as retention counts days.
      await retentionPass(port, "2101-11-21T23:00:00.000Z");
      expect(await told(once.id)).toEqual(both);
      await retentionPass(port, "2101-11-22T00:00:00.000Z");
      expect(await told(once.id)).toEqual({ tell: false, hidden: false });
      expect(await eventExists(port, once.id)).toBe(true);
      // A series with no end is never over.
      expect(await told(endless.id)).toEqual(both);
    });

    it("the erasure ledger is kept 35 days", async () => {
      const port = await makePort();
      await port.batch([
        {
          sql: "INSERT INTO erasure_ledger (kind, id, erased_at) VALUES ('person', ?, ?)",
          params: ["ret-ledger", T0],
        },
      ]);
      const kept = () => exists(port, "SELECT 1 FROM erasure_ledger WHERE id = ?", "ret-ledger");
      await retentionPass(port, "2101-12-05T09:00:00.000Z"); // 34 days, 23 hours
      expect(await kept()).toBe(true);
      await retentionPass(port, "2101-12-06T11:00:00.000Z");
      expect(await kept()).toBe(false);
    });

    it("with nothing due, a pass writes nothing (§16), and a second pass after a busy one neither", async () => {
      const port = await makePort();
      const zed = await findOrCreatePerson(port, "ret-zed@example.org", { now: T0 });
      await createEvent(port, { creatorId: zed.id, group: null, fields: DINNER, now: T0 });
      await issueLoginToken(port, zed.email, { now: T0 });
      const quiet = counting(port);
      await retentionPass(quiet.port, T0);
      expect(quiet.writes()).toBe(0);

      const later = "2999-01-01T10:07:00.000Z";
      // Everything this file made is long due; a pass takes at most a chunk, so run to empty.
      for (let i = 0; i < 20; i += 1) {
        const r = await retentionPass(port, later);
        if (Object.values(r).every((n) => n === 0)) break;
      }
      const after = counting(port);
      await retentionPass(after.port, later);
      expect(after.writes()).toBe(0);
    });
  });
}
