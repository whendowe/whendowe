// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";
import type { StoragePort } from "../../src/db/port.js";
import { editEvent, findEventForParticipant, listEventsFor } from "../../src/events/event.js";
import { listParticipants } from "../../src/events/participation.js";
import {
  type Arrival,
  listResponses,
  MAILED_LINK,
  SHARED_LINK,
  SIGNED_IN,
} from "../../src/events/response.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { diffPlans } from "../../src/plans/diff.js";
import {
  acceptPlan,
  addDraftEvent,
  agreedEvents,
  castVote,
  clipDraft,
  discardDraft,
  findDraft,
  listPlans,
  type Plan,
  retractVote,
  sendDraft,
  startDraft,
  updateDraftEvent,
  withdrawPlan,
} from "../../src/plans/plan.js";
import { createThread, findThreadForMember, type ThreadAccess } from "../../src/plans/thread.js";

// Plans on BOTH drivers (DESIGN §10 rc19). The accept batch leans on INSERT … SELECT …
// WHERE EXISTS guards, json_each and a partial unique index — SQLite surface where D1
// and libsql could differ, so it is proven on each. Residue-tolerant: every test uses
// its own people.

const T0 = "2101-10-01T10:00:00.000Z";
const T1 = "2101-10-01T11:00:00.000Z";
const T2 = "2101-10-01T12:00:00.000Z";

async function people(port: StoragePort, tag: string, names: readonly string[]) {
  return Promise.all(
    names.map((n) => findOrCreatePerson(port, `plan-${n}-${tag}@example.org`, { now: T0 })),
  );
}

async function gate(port: StoragePort, threadId: string, personId: string) {
  const access = await findThreadForMember(port, threadId, personId);
  if (access === null) throw new Error("expected membership");
  return access;
}

function week(title: string, monday: string, nextMonday: string, who: string[]) {
  return { title, allDay: true, startLocal: monday, endLocal: nextMonday, who, now: T0 };
}

async function sentPlan(port: StoragePort, access: ThreadAccess, id: string): Promise<Plan> {
  const plan = (await listPlans(port, access)).find((p) => p.id === id);
  if (plan === undefined) throw new Error("expected the plan");
  return plan;
}

/** What became of an accepted plan's events (rc73): by title, each person's attendance. */
async function attendanceOf(port: StoragePort, planId: string) {
  const rows = await port.query({
    sql: `SELECT e.title, ep.person_id, ep.attendance, ep.responded_at, ep.attendance_via, ep.attendance_via_by
          FROM plan_event pe JOIN canonical_event e ON e.id = pe.canonical_event_id
            JOIN event_participation ep ON ep.canonical_event_id = e.id
          WHERE pe.plan_id = ?`,
    params: [planId],
  });
  const out: Record<string, Record<string, unknown>> = {};
  for (const r of rows)
    out[String(r.title)] = {
      ...out[String(r.title)],
      [String(r.person_id)]:
        r.attendance === null && r.responded_at === null && r.attendance_via === null
          ? null
          : [r.attendance, r.responded_at, r.attendance_via, r.attendance_via_by],
    };
  return out;
}

export function runPlansContract(makePort: () => Promise<StoragePort>): void {
  describe("plans contract", () => {
    it("only members reach a thread, and a draft only its author", async () => {
      const port = await makePort();
      const [adam, mara, stranger] = await people(port, "gate", ["adam", "mara", "stranger"]);
      if (adam === undefined || mara === undefined || stranger === undefined) throw new Error();
      const thread = await createThread(port, {
        name: "Kiddo's weeks",
        tzid: "Europe/Prague",
        creatorId: adam.id,
        memberIds: [mara.id],
        now: T0,
      });
      expect(await findThreadForMember(port, thread.id, stranger.id)).toBeNull();
      const a = await gate(port, thread.id, adam.id);
      expect(a.members.map((m) => m.personId).sort()).toEqual([adam.id, mara.id].sort());

      expect(
        (await startDraft(port, a, { fromId: null, rest: false, replace: false, now: T0 })).kind,
      ).toBe("started");
      await addDraftEvent(port, a, week("With Adam", "2101-11-07", "2101-11-14", [adam.id]));
      const m = await gate(port, thread.id, mara.id);
      expect(await listPlans(port, m)).toEqual([]);
      expect(await findDraft(port, a)).not.toBeNull();
    });

    it("two people: a suggested change, then both yeses accept it and replace the first", async () => {
      const port = await makePort();
      const [adam, mara] = await people(port, "pair", ["adam", "mara"]);
      if (adam === undefined || mara === undefined) throw new Error();
      const thread = await createThread(port, {
        name: "Kiddo's weeks",
        tzid: "Europe/Prague",
        creatorId: adam.id,
        memberIds: [mara.id],
        now: T0,
      });
      const a = await gate(port, thread.id, adam.id);
      const m = await gate(port, thread.id, mara.id);

      await startDraft(port, a, { fromId: null, rest: false, replace: false, now: T0 });
      await addDraftEvent(port, a, week("With Adam", "2101-11-07", "2101-11-14", [adam.id]));
      await addDraftEvent(port, a, week("With Mara", "2101-11-14", "2101-11-21", [mara.id]));
      const sentA = await sendDraft(port, a, { now: T0 });
      if (sentA.kind !== "sent") throw new Error(sentA.kind);
      const planA = await sentPlan(port, m, sentA.planId);
      expect(planA.letter).toBe("A");
      expect(planA.name).toBe("Plan A");
      expect(planA.votes).toEqual([
        { personId: adam.id, answer: "yes", respondedAt: T0, arrival: SIGNED_IN },
      ]);

      // Mara answers: the same events, sids and all, with the second week now Adam's.
      expect(
        (await startDraft(port, m, { fromId: planA.id, rest: false, replace: false, now: T1 }))
          .kind,
      ).toBe("started");
      const draft = await findDraft(port, m);
      expect(draft?.events.map((e) => e.sid)).toEqual(planA.events.map((e) => e.sid));
      const second = planA.events[1];
      if (second === undefined) throw new Error();
      await updateDraftEvent(port, m, {
        ...week("With Adam", "2101-11-14", "2101-11-21", [adam.id]),
        sid: second.sid,
        now: T1,
      });
      const sentB = await sendDraft(port, m, { now: T1 });
      if (sentB.kind !== "sent") throw new Error(sentB.kind);
      const planB = await sentPlan(port, a, sentB.planId);
      expect(planB.answersId).toBe(planA.id);
      expect(planB.questionId).toBe(planA.questionId);
      expect(planB.name).toMatch(/'s changes to A$/);

      const d = diffPlans(planA.events, planB.events);
      expect(d.same.length).toBe(1);
      expect(d.changed.map((c) => [c.moved, c.renamed, c.whoChanged])).toEqual([
        [false, true, true],
      ]);

      // Only one yes so far on B: still on the table. Adam's yes is the second.
      expect((await sentPlan(port, a, planB.id)).status).toBe("on_table");
      const voted = await castVote(port, a, {
        planId: planB.id,
        answer: "yes",
        now: T2,
        arrival: SIGNED_IN,
      });
      expect(voted).toEqual({ kind: "accepted", replaced: [planA.id] });

      const after = await listPlans(port, a);
      expect(after.map((p) => [p.letter, p.status])).toEqual([
        ["A", "replaced"],
        ["B", "accepted"],
      ]);
      expect(after[0]?.replacedBy).toBe(planB.id);
      expect(after[1]?.decidedBy).toBeNull();

      // The weeks are ordinary scheduled events now, for both, and both may edit them.
      const agreed = await agreedEvents(port, a);
      expect(agreed.map((e) => [e.title, e.startLocal, e.who])).toEqual([
        ["With Adam", "2101-11-07", [adam.id]],
        ["With Adam", "2101-11-14", [adam.id]],
      ]);
      const first = agreed[0];
      if (first === undefined) throw new Error();
      const access = await findEventForParticipant(port, first.eventId, mara.id);
      expect(access?.event.status).toBe("scheduled");
      expect(access?.event.allDay).toBe(true);
      expect((await listParticipants(port, first.eventId, null)).map((p) => p.editTier)).toEqual([
        "edit",
        "edit",
      ]);
      expect((await listEventsFor(port, mara.id)).length).toBe(2);

      // Decided means decided: no more votes, no second accept.
      expect(
        (await castVote(port, m, { planId: planB.id, answer: "no", now: T2, arrival: SIGNED_IN }))
          .kind,
      ).toBe("closed");
      expect(
        (await castVote(port, m, { planId: planA.id, answer: "yes", now: T2, arrival: SIGNED_IN }))
          .kind,
      ).toBe("closed");
    });

    it("a group: only the organizer accepts; alternatives go, other weeks stay", async () => {
      const port = await makePort();
      const [ann, bob, cat] = await people(port, "table", ["ann", "bob", "cat"]);
      if (ann === undefined || bob === undefined || cat === undefined) throw new Error();
      const thread = await createThread(port, {
        name: "Thursday Table",
        tzid: "Europe/Prague",
        creatorId: ann.id,
        memberIds: [bob.id, cat.id],
        now: T0,
      });
      const a = await gate(port, thread.id, ann.id);
      const b = await gate(port, thread.id, bob.id);
      const c = await gate(port, thread.id, cat.id);
      const session = (title: string, d: string) => ({
        title,
        allDay: false,
        startLocal: `${d}T19:00`,
        endLocal: `${d}T23:00`,
        who: [],
        now: T0,
      });

      await startDraft(port, a, { fromId: null, rest: false, replace: false, now: T0 });
      await addDraftEvent(port, a, session("Session 15", "2101-11-05"));
      await addDraftEvent(port, a, session("Session 16", "2101-11-19"));
      const pa = await sendDraft(port, a, { now: T0 });
      if (pa.kind !== "sent") throw new Error();
      // Cat answers A; Bob puts up January, which answers nothing and overlaps nothing.
      await startDraft(port, c, { fromId: pa.planId, rest: false, replace: false, now: T1 });
      const pc = await sendDraft(port, c, { now: T1 });
      await startDraft(port, b, { fromId: null, rest: false, replace: false, now: T1 });
      await addDraftEvent(port, b, session("Session 17", "2102-01-14"));
      const pb = await sendDraft(port, b, { now: T2 });
      if (pc.kind !== "sent" || pb.kind !== "sent") throw new Error();

      // Everyone's yes doesn't accept in a group; Bob can't accept; Ann can.
      await castVote(port, b, { planId: pc.planId, answer: "yes", now: T1, arrival: SIGNED_IN });
      expect(
        (await castVote(port, a, { planId: pc.planId, answer: "yes", now: T1, arrival: SIGNED_IN }))
          .kind,
      ).toBe("recorded");
      expect((await acceptPlan(port, b, { planId: pc.planId, now: T2 })).kind).toBe("forbidden");
      expect(await acceptPlan(port, a, { planId: pc.planId, now: T2 })).toEqual({
        kind: "accepted",
        replaced: [pa.planId],
      });
      // A second accept, racing or late, writes nothing.
      expect((await acceptPlan(port, a, { planId: pc.planId, now: T2 })).kind).toBe("closed");
      expect((await agreedEvents(port, a)).length).toBe(2);

      const plans = await listPlans(port, b);
      expect(plans.map((p) => [p.letter, p.status])).toEqual([
        ["A", "replaced"],
        ["B", "accepted"],
        ["C", "on_table"],
      ]);
      expect(plans[1]?.decidedBy).toBe(ann.id);
      // Only the organizer may edit what the group agreed; the others see it.
      const ev = (await agreedEvents(port, b))[0];
      if (ev === undefined) throw new Error();
      const tiers = (await listParticipants(port, ev.eventId, null)).map((p) => [
        p.personId,
        p.editTier,
      ]);
      expect(tiers.sort()).toEqual(
        [
          [ann.id, "edit"],
          [bob.id, "view"],
          [cat.id, "view"],
        ].sort(),
      );
      expect((await withdrawPlan(port, a, { planId: pb.planId, now: T2 })).kind).toBe("closed");
      expect((await withdrawPlan(port, b, { planId: pb.planId, now: T2 })).kind).toBe("withdrawn");
    });

    it("taking an answer back (rc46): only your own, only while it is on the table, by a way that counts", async () => {
      const port = await makePort();
      const [ann, bob, cat] = await people(port, "takeback", ["ann", "bob", "cat"]);
      if (ann === undefined || bob === undefined || cat === undefined) throw new Error();
      const thread = await createThread(port, {
        name: "Takeback",
        tzid: "Europe/Prague",
        creatorId: ann.id,
        memberIds: [bob.id, cat.id],
        now: T0,
      });
      const a = await gate(port, thread.id, ann.id);
      const b = await gate(port, thread.id, bob.id);
      const c = await gate(port, thread.id, cat.id);
      await startDraft(port, a, { fromId: null, rest: false, replace: false, now: T0 });
      await addDraftEvent(port, a, week("W", "2101-11-02", "2101-11-09", []));
      const sent = await sendDraft(port, a, { now: T0 });
      if (sent.kind !== "sent") throw new Error();
      const planId = sent.planId;
      const answers = async () =>
        (await sentPlan(port, a, planId)).votes.map((v) => [v.personId, v.answer]).sort();
      await castVote(port, b, { planId, answer: "ifneedbe", now: T1, arrival: SIGNED_IN });
      await castVote(port, c, { planId, answer: "no", now: T1, arrival: SIGNED_IN });

      expect(await retractVote(port, b, { planId, arrival: SIGNED_IN })).toEqual({
        kind: "taken",
        previous: "ifneedbe",
      });
      expect(await retractVote(port, b, { planId, arrival: SIGNED_IN })).toEqual({ kind: "none" });
      expect(await answers()).toEqual(
        [
          [ann.id, "yes"],
          [cat.id, "no"],
        ].sort(),
      ); // Cat's stays: only your own goes
      // A plan in another thread is not this thread's to touch.
      const other = await createThread(port, {
        name: "Other",
        tzid: "Europe/Prague",
        creatorId: cat.id,
        memberIds: [ann.id],
        now: T0,
      });
      const o = await gate(port, other.id, cat.id);
      expect(await retractVote(port, o, { planId, arrival: SIGNED_IN })).toEqual({
        kind: "closed",
      });
      expect(await answers()).toHaveLength(2);

      // Someone who takes answers only from their own email: a shared link can't take it back.
      await port.batch([
        {
          sql: "UPDATE plan_thread_member SET own_answers_only = 1 WHERE thread_id = ? AND person_id = ?",
          params: [thread.id, cat.id],
        },
      ]);
      const guarded = await gate(port, thread.id, cat.id);
      expect(await retractVote(port, guarded, { planId, arrival: SHARED_LINK })).toEqual({
        kind: "forbidden",
      });
      expect(await retractVote(port, guarded, { planId, arrival: null })).toEqual({
        kind: "forbidden",
      }); // a link from before rc42 counts as no way at all
      expect(await answers()).toHaveLength(2);
      // Cat's switch is hers: Bob, by a shared link, is not held to it.
      await castVote(port, b, { planId, answer: "no", now: T1, arrival: SIGNED_IN });
      const bob2 = await gate(port, thread.id, bob.id);
      expect((await retractVote(port, bob2, { planId, arrival: SHARED_LINK })).kind).toBe("taken");
      // Her own mailed link counts.
      expect(
        await retractVote(port, guarded, { planId, arrival: { via: "mailed", by: null } }),
      ).toEqual({ kind: "taken", previous: "no" });
      await castVote(port, c, { planId, answer: "no", now: T1, arrival: SIGNED_IN });

      // A verified thread: a shared link can't take anyone's back, a mailed one can.
      await port.batch([
        {
          sql: "UPDATE plan_thread SET verified_at = ? WHERE id = ?",
          params: [T1, thread.id],
        },
      ]);
      const ver = await gate(port, thread.id, ann.id);
      expect(await retractVote(port, ver, { planId, arrival: SHARED_LINK })).toEqual({
        kind: "forbidden",
      });
      expect(await answers()).toHaveLength(2);

      // Decided: nothing to take back any more.
      await acceptPlan(port, a, { planId, now: T2 });
      expect(await retractVote(port, guarded, { planId, arrival: SIGNED_IN })).toEqual({
        kind: "closed",
      });
      expect(await answers()).toHaveLength(2);
    });

    it("chosen (rc73): each answer becomes attendance, as and when it was given; an event that names people takes theirs", async () => {
      const port = await makePort();
      const [ann, bob, cat, dan, eve] = await people(port, "going", [
        "ann",
        "bob",
        "cat",
        "dan",
        "eve",
      ]);
      if (!ann || !bob || !cat || !dan || !eve) throw new Error();
      const thread = await createThread(port, {
        name: "Climbing",
        tzid: "Europe/Prague",
        creatorId: ann.id,
        memberIds: [bob.id, cat.id, dan.id, eve.id],
        now: T0,
      });
      const a = await gate(port, thread.id, ann.id);
      await startDraft(port, a, { fromId: null, rest: false, replace: false, now: T0 });
      await addDraftEvent(port, a, week("All", "2101-11-07", "2101-11-08", []));
      await addDraftEvent(port, a, week("Two", "2101-11-09", "2101-11-10", [bob.id, dan.id]));
      const sent = await sendDraft(port, a, { now: T0 });
      if (sent.kind !== "sent") throw new Error(sent.kind);
      const { planId } = sent;
      const say = async (id: string, answer: "yes" | "ifneedbe" | "no", arrival: Arrival | null) =>
        castVote(port, await gate(port, thread.id, id), { planId, answer, now: T1, arrival });
      await say(bob.id, "ifneedbe", { via: "copied", by: ann.id });
      await say(cat.id, "no", MAILED_LINK);
      await say(dan.id, "yes", null); // a link from before rc42

      expect((await acceptPlan(port, a, { planId, now: T2 })).kind).toBe("accepted");
      const after = {
        All: {
          [ann.id]: ["going", T0, "session", null],
          [bob.id]: ["maybe", T1, "copied", ann.id],
          [cat.id]: ["not_going", T1, "mailed", null],
          [dan.id]: ["going", T1, null, null],
          [eve.id]: null, // never answered
        },
        Two: {
          [ann.id]: null, // not one of the two it names
          [bob.id]: ["maybe", T1, "copied", ann.id],
          [cat.id]: null,
          [dan.id]: ["going", T1, null, null],
          [eve.id]: null,
        },
      };
      expect(await attendanceOf(port, planId)).toEqual(after);

      // Accepted again, or answered late: nothing is written, and there are still two events.
      expect((await acceptPlan(port, a, { planId, now: T2 })).kind).toBe("closed");
      expect((await say(cat.id, "yes", SIGNED_IN)).kind).toBe("closed");
      expect(await attendanceOf(port, planId)).toEqual(after);
      expect(await agreedEvents(port, a)).toHaveLength(2);

      // Moved later, nobody's attendance changes, nor what it says of itself.
      const [first] = await agreedEvents(port, a);
      const access = await findEventForParticipant(port, first?.eventId ?? "", ann.id);
      if (access === null) throw new Error("access");
      const moved = await editEvent(port, access, {
        fields: { ...access.event, startLocal: "2101-11-08", endLocal: "2101-11-09" },
        actorId: ann.id,
        now: T2,
      });
      expect(moved.kind).toBe("updated");
      expect(await attendanceOf(port, planId)).toEqual(after);
      const bobs = (await listResponses(port, access)).attendance.find(
        (r) => r.personId === bob.id,
      );
      expect(bobs).toMatchObject({ at: T1, arrival: { via: "copied", by: ann.id } });
    });

    it("chosen (rc73): two accepts at once write one set of events, each with its answers", async () => {
      const port = await makePort();
      const [ann, bob, cat] = await people(port, "race", ["ann", "bob", "cat"]);
      if (!ann || !bob || !cat) throw new Error();
      const thread = await createThread(port, {
        name: "Race",
        tzid: "Europe/Prague",
        creatorId: ann.id,
        memberIds: [bob.id, cat.id],
        now: T0,
      });
      const a = await gate(port, thread.id, ann.id);
      await startDraft(port, a, { fromId: null, rest: false, replace: false, now: T0 });
      await addDraftEvent(port, a, week("W", "2101-11-07", "2101-11-08", []));
      const sent = await sendDraft(port, a, { now: T0 });
      if (sent.kind !== "sent") throw new Error(sent.kind);
      const both = await Promise.all([
        acceptPlan(port, a, { planId: sent.planId, now: T1 }),
        acceptPlan(port, a, { planId: sent.planId, now: T2 }),
      ]);
      expect(both.map((r) => r.kind).sort()).toEqual(["accepted", "closed"]);
      const rows = await port.query({
        sql: `SELECT ep.attendance FROM event_participation ep
                JOIN canonical_event e ON e.id = ep.canonical_event_id
              WHERE e.owner_id = ? AND ep.person_id = ?`,
        params: [ann.id, ann.id],
      });
      expect(rows).toEqual([{ attendance: "going" }]);
    });

    it("agreed by two (rc73): both are going, each by the way they said so", async () => {
      const port = await makePort();
      const [ann, bob] = await people(port, "agree", ["ann", "bob"]);
      if (!ann || !bob) throw new Error();
      const thread = await createThread(port, {
        name: "Coffee",
        tzid: "Europe/Prague",
        creatorId: ann.id,
        memberIds: [bob.id],
        now: T0,
      });
      const a = await gate(port, thread.id, ann.id);
      await startDraft(port, a, { fromId: null, rest: false, replace: false, now: T0 });
      await addDraftEvent(port, a, week("Coffee", "2101-11-07", "2101-11-08", []));
      const sent = await sendDraft(port, a, { now: T0 });
      if (sent.kind !== "sent") throw new Error(sent.kind);
      const agreed = await castVote(port, await gate(port, thread.id, bob.id), {
        planId: sent.planId,
        answer: "yes",
        now: T1,
        arrival: MAILED_LINK,
      });
      expect(agreed.kind).toBe("accepted");
      expect(await attendanceOf(port, sent.planId)).toEqual({
        Coffee: {
          [ann.id]: ["going", T0, "session", null],
          [bob.id]: ["going", T1, "mailed", null],
        },
      });
    });

    it("where only their own email counts (rc42), an answer that came another way isn't carried (rc73)", async () => {
      const port = await makePort();
      for (const guard of ["switch", "verified"] as const) {
        const [ann, bob, cat] = await people(port, `own-${guard}`, ["ann", "bob", "cat"]);
        if (!ann || !bob || !cat) throw new Error();
        const thread = await createThread(port, {
          name: "Own",
          tzid: "Europe/Prague",
          creatorId: ann.id,
          memberIds: [bob.id, cat.id],
          now: T0,
        });
        const a = await gate(port, thread.id, ann.id);
        await startDraft(port, a, { fromId: null, rest: false, replace: false, now: T0 });
        await addDraftEvent(port, a, week("W", "2101-11-07", "2101-11-08", []));
        const sent = await sendDraft(port, a, { now: T0 });
        if (sent.kind !== "sent") throw new Error(sent.kind);
        const { planId } = sent;
        const say = async (id: string, arrival: Arrival) =>
          castVote(port, await gate(port, thread.id, id), {
            planId,
            answer: "yes",
            now: T1,
            arrival,
          });
        await say(bob.id, { via: "copied", by: ann.id });
        await say(cat.id, MAILED_LINK);
        // Turned on after they answered: an answer already given stays in the question.
        await port.batch(
          guard === "switch"
            ? [
                {
                  sql: "UPDATE plan_thread_member SET own_answers_only = 1 WHERE thread_id = ?",
                  params: [thread.id],
                },
              ]
            : [
                {
                  sql: "UPDATE plan_thread SET verified_at = ? WHERE id = ?",
                  params: [T1, thread.id],
                },
              ],
        );
        await acceptPlan(port, await gate(port, thread.id, ann.id), { planId, now: T2 });
        expect(await attendanceOf(port, planId)).toEqual({
          W: {
            [ann.id]: ["going", T0, "session", null],
            [bob.id]: null,
            [cat.id]: ["going", T1, "mailed", null],
          },
        });
      }
    });

    it("plan the rest: a replaced plan's events that overlap nothing agreed", async () => {
      const port = await makePort();
      const [adam, mara] = await people(port, "rest", ["adam", "mara"]);
      if (adam === undefined || mara === undefined) throw new Error();
      const thread = await createThread(port, {
        name: "Weeks",
        tzid: "Europe/Prague",
        creatorId: adam.id,
        memberIds: [mara.id],
        now: T0,
      });
      const a = await gate(port, thread.id, adam.id);
      const m = await gate(port, thread.id, mara.id);
      await startDraft(port, a, { fromId: null, rest: false, replace: false, now: T0 });
      await addDraftEvent(port, a, week("With Adam", "2101-11-07", "2101-11-14", [adam.id]));
      await addDraftEvent(port, a, week("With Mara", "2101-11-14", "2101-11-21", [mara.id]));
      const pa = await sendDraft(port, a, { now: T0 });
      if (pa.kind !== "sent") throw new Error();
      // Mara answers with the first week only, and it is accepted.
      await startDraft(port, m, { fromId: pa.planId, rest: false, replace: false, now: T1 });
      await clipDraft(port, m, { first: "2101-11-07", last: "2101-11-13", keep: true, now: T1 });
      const pm = await sendDraft(port, m, { now: T1 });
      if (pm.kind !== "sent") throw new Error();
      expect(
        (await castVote(port, a, { planId: pm.planId, answer: "yes", now: T1, arrival: SIGNED_IN }))
          .kind,
      ).toBe("accepted");

      // Adam's replaced plan: the rest is the second week.
      expect(
        (await startDraft(port, a, { fromId: pa.planId, rest: true, replace: false, now: T2 }))
          .kind,
      ).toBe("started");
      const rest = await findDraft(port, a);
      expect(rest?.restOf).toBe(true);
      expect(rest?.name).toBe("Plan A (the rest)");
      expect(rest?.events.map((e) => e.startLocal)).toEqual(["2101-11-14"]);
      // Rest is only for replaced plans, and a draft with events isn't silently replaced.
      expect(
        (await startDraft(port, a, { fromId: pm.planId, rest: true, replace: false, now: T2 }))
          .kind,
      ).toBe("invalid");
      expect(
        (await startDraft(port, a, { fromId: null, rest: false, replace: false, now: T2 })).kind,
      ).toBe("has_draft");
      await discardDraft(port, a);
      expect(await findDraft(port, a)).toBeNull();
    });
  });
}
