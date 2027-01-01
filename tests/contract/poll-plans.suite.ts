// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import type { StoragePort } from "../../src/db/port.js";
import { findEventForParticipant } from "../../src/events/event.js";
import { listParticipants } from "../../src/events/participation.js";
import { PollInputError } from "../../src/events/poll.js";
import { SIGNED_IN } from "../../src/events/response.js";
import { createGroup, findGroupForMember, leaveGroup } from "../../src/people/group.js";
import { findOrCreatePerson, setAccountHandle, setAppearance } from "../../src/people/person.js";
import {
  acceptPlan,
  addDraftEvent,
  castVote,
  createPollThread,
  findDraft,
  listPlans,
  sendDraft,
  startDraft,
  suggestTime,
  withdrawPlan,
} from "../../src/plans/plan.js";
import { issueShareLink, joinByShareLink, resolveShareLink } from "../../src/plans/share.js";
import { createThread, decidesByConsensus, findThreadForMember } from "../../src/plans/thread.js";

// Polls as one-event plans (DESIGN §10 rc26–27) on BOTH drivers: the poll is one batch,
// accepting writes the place, notes and group, and the group's BUSY members get the
// result through an INSERT … SELECT that D1 and libsql must agree on. Residue-tolerant:
// every test uses its own people.

const T0 = "2101-10-01T10:00:00.000Z";
const T1 = "2101-10-01T11:00:00.000Z";
const T2 = "2101-10-01T12:00:00.000Z";

const FIELDS = {
  title: "Birthday party",
  description: "Bring a cake",
  location: "The park",
  allDay: true,
  tzid: null,
};
const TIMES = [
  { startLocal: "2101-11-21", endLocal: "2101-11-22" },
  { startLocal: "2101-11-14", endLocal: "2101-11-15" },
  { startLocal: "2101-11-15", endLocal: "2101-11-16" },
];

async function person(port: StoragePort, name: string, tag: string) {
  return findOrCreatePerson(port, `poll-${name}-${tag}@example.org`, { now: T0 });
}

async function gate(port: StoragePort, threadId: string, personId: string) {
  const access = await findThreadForMember(port, threadId, personId);
  if (access === null) throw new Error("expected membership");
  return access;
}

/** Mara's family group: one member at each usual visibility, joined at `joined`. */
async function family(port: StoragePort, tag: string) {
  const mara = await person(port, "mara", tag);
  const group = await createGroup(port, { name: `Family ${tag}`, creatorId: mara.id, now: T0 });
  const join = async (name: string, visibility: string, joined = T0) => {
    const p = await person(port, name, tag);
    await port.batch([
      {
        sql: `INSERT INTO group_member (group_id, person_id, role, joined_at, default_edit_tier, default_visibility)
              VALUES (?, ?, 'member', ?, 'view', ?)`,
        params: [group.id, p.id, joined, visibility],
      },
    ]);
    return p;
  };
  const david = await join("david", "FULL");
  const petra = await join("petra", "DETAILS");
  const grandma = await join("grandma", "BUSY");
  const hidden = await join("hidden", "HIDDEN");
  const membership = await findGroupForMember(port, group.id, mara.id);
  if (membership === null) throw new Error("expected membership");
  return { mara, david, petra, grandma, hidden, group, membership, join };
}

export function runPollPlansContract(makePort: () => Promise<StoragePort>): void {
  describe("polls as one-event plans (rc26)", () => {
    it("a poll is a thread: one plan per time, in one question, with the creator's yes", async () => {
      const port = await makePort();
      const f = await family(port, "a");
      const ana = await person(port, "ana", "a");
      const { threadId, planIds } = await createPollThread(port, {
        creatorId: f.mara.id,
        group: f.membership,
        fields: FIELDS,
        candidates: TIMES,
        people: [ana.id],
        now: T0,
      });
      const access = await gate(port, threadId, f.mara.id);
      expect(access.thread.name).toBe("Birthday party");
      expect(access.thread.groupId).toBe(f.group.id);
      // Who sees title, time and place votes; busy-only and hidden members don't.
      expect(access.members.map((m) => m.personId).sort()).toEqual(
        [f.mara.id, f.david.id, f.petra.id, ana.id].sort(),
      );
      expect(await findThreadForMember(port, threadId, f.grandma.id)).toBeNull();
      const plans = await listPlans(port, access);
      expect(plans.map((p) => p.id)).toEqual(planIds);
      expect(plans.every((p) => p.status === "on_table" && p.questionId === planIds[0])).toBe(true);
      // In time order, A B C, each with the poll's place and notes, and Mara's yes.
      expect(plans.map((p) => [p.letter, p.events[0]?.startLocal])).toEqual([
        ["A", "2101-11-14"],
        ["B", "2101-11-15"],
        ["C", "2101-11-21"],
      ]);
      for (const p of plans) {
        expect(p.events).toHaveLength(1);
        expect(p.events[0]?.location).toBe("The park");
        expect(p.events[0]?.description).toBe("Bring a cake");
        expect(p.votes).toEqual([
          { personId: f.mara.id, answer: "yes", respondedAt: T0, arrival: SIGNED_IN },
        ]);
      }
      // "Suggest changes…" from one keeps its place and notes.
      const david = await gate(port, threadId, f.david.id);
      await startDraft(port, david, {
        fromId: planIds[1] ?? "",
        rest: false,
        replace: false,
        now: T1,
      });
      expect((await findDraft(port, david))?.events[0]?.location).toBe("The park");
    });

    it("between two, the second yes agrees a time; 'if need be' never does", async () => {
      const port = await makePort();
      const mara = await person(port, "mara", "b");
      const david = await person(port, "david", "b");
      const { threadId, planIds } = await createPollThread(port, {
        creatorId: mara.id,
        group: null,
        fields: FIELDS,
        candidates: TIMES,
        people: [david.id],
        now: T0,
      });
      const access = await gate(port, threadId, david.id);
      const [a, b, c] = planIds;
      expect(
        (
          await castVote(port, access, {
            planId: a ?? "",
            answer: "ifneedbe",
            now: T1,
            arrival: SIGNED_IN,
          })
        ).kind,
      ).toBe("recorded");
      const agreed = await castVote(port, access, {
        planId: b ?? "",
        answer: "yes",
        now: T2,
        arrival: SIGNED_IN,
      });
      expect(agreed).toEqual({ kind: "accepted", replaced: [a, c] });
      const plans = await listPlans(port, access);
      expect(plans.map((p) => p.status)).toEqual(["replaced", "accepted", "replaced"]);
      // The event carries the poll's place and notes; with no group, no provenance.
      const eventId = plans[1]?.events[0]?.canonicalEventId ?? "";
      const event = await findEventForParticipant(port, eventId, david.id);
      expect(event?.event).toMatchObject({
        title: "Birthday party",
        location: "The park",
        description: "Bring a cake",
        startLocal: "2101-11-15",
        groupId: null,
        status: "scheduled",
      });
      // …and so does its history: the first change says what it was created with.
      const [log] = await port.query({
        sql: "SELECT diff FROM change_log WHERE canonical_event_id = ?",
        params: [eventId],
      });
      expect(String(log?.diff)).toContain("Bring a cake");
      expect(String(log?.diff)).toContain("The park");
      // A vote after it's decided lands nowhere.
      expect(
        (
          await castVote(port, access, {
            planId: c ?? "",
            answer: "yes",
            now: T2,
            arrival: SIGNED_IN,
          })
        ).kind,
      ).toBe("closed");
    });

    it("in a group, the organizer accepts; busy-only members who were there get the result", async () => {
      const port = await makePort();
      const f = await family(port, "c");
      const late = await f.join("late", "BUSY", T1); // joined after the poll was made
      const { threadId, planIds } = await createPollThread(port, {
        creatorId: f.mara.id,
        group: f.membership,
        fields: FIELDS,
        candidates: TIMES,
        now: T0,
      });
      await port.batch([
        { sql: "UPDATE person_group SET retain_days = 90 WHERE id = ?", params: [f.group.id] },
      ]);
      const mara = await gate(port, threadId, f.mara.id);
      const accepted = await acceptPlan(port, mara, { planId: planIds[2] ?? "", now: T2 });
      expect(accepted.kind).toBe("accepted");
      const eventId = (await listPlans(port, mara))[2]?.events[0]?.canonicalEventId ?? "";
      const tiers = await port.query({
        sql: "SELECT person_id, edit_tier, visibility FROM event_participation WHERE canonical_event_id = ? ORDER BY person_id",
        params: [eventId],
      });
      expect(tiers).toEqual(
        [
          { person_id: f.mara.id, edit_tier: "edit", visibility: "FULL" },
          { person_id: f.david.id, edit_tier: "view", visibility: "FULL" },
          { person_id: f.petra.id, edit_tier: "view", visibility: "FULL" },
          { person_id: f.grandma.id, edit_tier: "view", visibility: "BUSY" },
        ].sort((x, y) => (x.person_id < y.person_id ? -1 : 1)),
      );
      expect(tiers.some((t) => t.person_id === late.id || t.person_id === f.hidden.id)).toBe(false);
      // The group is its provenance, and gives its period.
      const [row] = await port.query({
        sql: "SELECT group_id, retain_days FROM canonical_event WHERE id = ?",
        params: [eventId],
      });
      expect(row).toEqual({ group_id: f.group.id, retain_days: 90 });
    });

    it("a question from a group, and what it decides, name each member as the group does (rc21)", async () => {
      const port = await makePort();
      const f = await family(port, "names");
      for (const [who, handle] of [
        [f.mara, "Magpie"],
        [f.petra, "Raven"],
        [f.grandma, "Owl"],
        [f.hidden, "Wren"],
      ] as const) {
        await setAccountHandle(port, who.id, `${handle}'s own name`);
        await setAppearance(port, { kind: "group", id: f.group.id }, who.id, {
          handle,
          showEmail: false,
        });
      }
      const ana = await person(port, "ana", "names");
      const start = {
        creatorId: f.mara.id,
        // Petra's address was typed too, with a name for her: hers in the group wins (rc62).
        typed: new Map([
          [ana.id, { name: "Annie" }],
          [f.petra.id, { name: "Peta" }],
        ]),
        now: T0,
      };
      const poll = await createPollThread(port, {
        ...start,
        group: f.membership,
        fields: FIELDS,
        candidates: TIMES,
        people: [ana.id, f.petra.id],
      });
      const plan = await createThread(port, {
        ...start,
        name: "Holidays",
        tzid: "Europe/Prague",
        memberIds: [f.petra.id, ana.id],
        groupId: f.group.id,
      });
      const names = async (threadId: string) =>
        new Map(
          (await gate(port, threadId, f.mara.id)).members.map((m) => [m.personId, m.shown.name]),
        );
      for (const id of [poll.threadId, plan.id]) {
        const shown = await names(id);
        expect([f.mara, f.petra, ana].map((p) => shown.get(p.id))).toEqual([
          "Magpie",
          "Raven",
          "Annie",
        ]);
      }

      // Signed in, a member of the group joins by the shared link under the same name.
      const link = await issueShareLink(port, await gate(port, poll.threadId, f.mara.id), {
        now: T0,
      });
      if (link.kind !== "issued") throw new Error(link.kind);
      const question = await resolveShareLink(port, link.token, T1);
      if (question === null) throw new Error("expected the question");
      expect((await joinByShareLink(port, question, f.hidden.id, T1)).kind).toBe("joined");
      expect((await names(poll.threadId)).get(f.hidden.id)).toBe("Wren");

      const mara = await gate(port, poll.threadId, f.mara.id);
      const planId = poll.planIds[0] ?? "";
      expect((await acceptPlan(port, mara, { planId, now: T2 })).kind).toBe("accepted");
      const eventId =
        (await listPlans(port, mara)).find((p) => p.id === planId)?.events[0]?.canonicalEventId ??
        "";
      const onEvent = new Map(
        (await listParticipants(port, eventId, f.mara.id)).map((p) => [p.personId, p.shown.name]),
      );
      expect([f.mara, f.petra, f.grandma, f.hidden, ana].map((p) => onEvent.get(p.id))).toEqual([
        "Magpie",
        "Raven",
        "Owl",
        "Wren",
        "Annie",
      ]);
    });

    it("a refused poll writes nothing", async () => {
      const port = await makePort();
      const mara = await person(port, "mara", "d");
      const david = await person(port, "david", "d");
      const count = async () =>
        (
          await port.query({
            sql: "SELECT count(*) AS n FROM plan_thread WHERE organizer_id = ?",
            params: [mara.id],
          })
        )[0]?.n;
      const poll = (candidates: typeof TIMES, people: string[]) =>
        createPollThread(port, {
          creatorId: mara.id,
          group: null,
          fields: FIELDS,
          candidates,
          people,
          now: T0,
        });
      // rc33: one time is a question; none is not. Ten is the most, eleven too many.
      await expect(poll([], [david.id])).rejects.toBeInstanceOf(PollInputError);
      const days = (n: number) =>
        Array.from({ length: n }, (_, i) => ({
          startLocal: `2101-12-${String(i + 1).padStart(2, "0")}`,
          endLocal: `2101-12-${String(i + 2).padStart(2, "0")}`,
        }));
      await expect(poll(days(11), [david.id])).rejects.toBeInstanceOf(PollInputError);
      // Each time is checked as an event's own time is, and the same time twice is refused.
      await expect(poll([...days(1), ...days(1)], [david.id])).rejects.toThrow(/same/);
      await expect(
        poll([{ startLocal: "2101-12-02", endLocal: "2101-12-01" }], [david.id]),
      ).rejects.toThrow(/end after/);
      expect(await count()).toBe(0);
      expect((await poll(days(10), [david.id])).planIds).toHaveLength(10);
      // rc29: nobody else is allowed (a poll made to be shared); rc38: so is a crowd.
      const crowd = await Promise.all(
        Array.from({ length: 25 }, (_, i) => person(port, `crowd${i}`, "d")),
      );
      expect(
        (
          await poll(
            TIMES,
            crowd.map((p) => p.id),
          )
        ).planIds,
      ).toHaveLength(TIMES.length);
    });

    it("one time is a question: between two, a yes agrees it; a no leaves the way to another time (rc33)", async () => {
      const port = await makePort();
      const mara = await person(port, "mara", "o1");
      const david = await person(port, "david", "o1");
      const ana = await person(port, "ana", "o1");
      const one = (people: string[]) =>
        createPollThread(port, {
          creatorId: mara.id,
          group: null,
          fields: FIELDS,
          candidates: TIMES.slice(0, 1),
          people,
          now: T0,
        });
      const yes = await one([david.id]);
      const [only = ""] = yes.planIds;
      expect(yes.planIds).toHaveLength(1);
      const asDavid = await gate(port, yes.threadId, david.id);
      expect(
        await castVote(port, asDavid, { planId: only, answer: "yes", now: T1, arrival: SIGNED_IN }),
      ).toEqual({
        kind: "accepted",
        replaced: [],
      });
      // David can't make it: nothing is decided, and he suggests another time instead.
      const no = await one([ana.id]);
      const [first = ""] = no.planIds;
      const asAna = await gate(port, no.threadId, ana.id);
      expect(
        (await castVote(port, asAna, { planId: first, answer: "no", now: T1, arrival: SIGNED_IN }))
          .kind,
      ).toBe("recorded");
      const sunday = { startLocal: "2101-11-22", endLocal: "2101-11-23" };
      expect((await suggestTime(port, asAna, { planId: first, ...sunday, now: T2 })).kind).toBe(
        "suggested",
      );
      expect((await listPlans(port, asAna)).map((p) => p.status)).toEqual(["on_table", "on_table"]);
    });

    it("a poll of one is made to be shared: its creator's own yes agrees nothing (rc29)", async () => {
      const port = await makePort();
      const mara = await person(port, "mara", "one");
      const { threadId, planIds } = await createPollThread(port, {
        creatorId: mara.id,
        group: null,
        fields: FIELDS,
        candidates: TIMES,
        people: [],
        now: T0,
      });
      const access = await gate(port, threadId, mara.id);
      expect(access.members.map((m) => m.personId)).toEqual([mara.id]);
      expect(decidesByConsensus(access)).toBe(false);
      // A yes again, as from the plan page: still only a vote.
      expect(
        (
          await castVote(port, access, {
            planId: planIds[0] ?? "",
            answer: "yes",
            now: T1,
            arrival: SIGNED_IN,
          })
        ).kind,
      ).toBe("recorded");
      const plans = await listPlans(port, access);
      expect(plans.every((p) => p.status === "on_table")).toBe(true);
      // The organizer decides when they choose to.
      expect((await acceptPlan(port, access, { planId: planIds[0] ?? "", now: T2 })).kind).toBe(
        "accepted",
      );
    });

    it("a thread outlives its group, which it then no longer names", async () => {
      const port = await makePort();
      const f = await family(port, "e");
      const { threadId } = await createPollThread(port, {
        creatorId: f.mara.id,
        group: f.membership,
        fields: FIELDS,
        candidates: TIMES,
        now: T0,
      });
      for (const p of [f.david, f.petra, f.grandma, f.hidden, f.mara]) {
        const m = await findGroupForMember(port, f.group.id, p.id);
        if (m !== null) await leaveGroup(port, m, p.id, T1);
      }
      expect(await findGroupForMember(port, f.group.id, f.david.id)).toBeNull();
      expect((await gate(port, threadId, f.mara.id)).thread.groupId).toBeNull();
    });

    it("another time joins the same question, with the suggester's yes, and can be accepted", async () => {
      const port = await makePort();
      const mara = await person(port, "mara", "f");
      const david = await person(port, "david", "f");
      const ana = await person(port, "ana", "f");
      const { threadId, planIds } = await createPollThread(port, {
        creatorId: mara.id,
        group: null,
        fields: FIELDS,
        candidates: TIMES,
        people: [david.id, ana.id],
        now: T0,
      });
      const base = planIds[0] ?? "";
      const asDavid = await gate(port, threadId, david.id);
      const sunday = { startLocal: "2101-11-22", endLocal: "2101-11-23" };
      const result = await suggestTime(port, asDavid, { planId: base, ...sunday, now: T1 });
      if (result.kind !== "suggested") throw new Error(result.kind);
      const plans = await listPlans(port, asDavid);
      const mine = plans.find((p) => p.id === result.planId);
      expect(mine).toMatchObject({
        authorId: david.id,
        status: "on_table",
        answersId: base,
        questionId: plans.find((p) => p.id === base)?.questionId,
        votes: [{ personId: david.id, answer: "yes" }],
      });
      expect(mine?.events).toMatchObject([
        { ...sunday, title: "Birthday party", location: "The park", description: "Bring a cake" },
      ]);
      // A time already on the table is not offered twice.
      expect(
        await suggestTime(port, asDavid, {
          planId: base,
          startLocal: "2101-11-14",
          endLocal: "2101-11-15",
          now: T1,
        }),
      ).toEqual({ kind: "same" });

      const asMara = await gate(port, threadId, mara.id);
      expect((await acceptPlan(port, asMara, { planId: result.planId, now: T2 })).kind).toBe(
        "accepted",
      );
      const after = await listPlans(port, asMara);
      expect(
        after
          .filter((p) => p.status === "replaced")
          .map((p) => p.id)
          .sort(),
      ).toEqual([...planIds].sort());
      // Decided: nothing more joins it.
      expect(await suggestTime(port, asDavid, { planId: base, ...sunday, now: T2 })).toEqual({
        kind: "closed",
      });
    });

    it("only a one-event plan on the table takes another time; a withdrawn one doesn't block it", async () => {
      const port = await makePort();
      const mara = await person(port, "mara", "i");
      const david = await person(port, "david", "i");
      const ana = await person(port, "ana", "i");
      const { threadId, planIds } = await createPollThread(port, {
        creatorId: mara.id,
        group: null,
        fields: FIELDS,
        candidates: TIMES,
        people: [david.id, ana.id],
        now: T0,
      });
      const base = planIds[0] ?? "";
      const asDavid = await gate(port, threadId, david.id);
      const at = (startLocal: string, endLocal: string, planId = base) =>
        suggestTime(port, asDavid, { planId, startLocal, endLocal, now: T1 });
      expect(await at("2101-11-22", "2101-11-23", "no-such-plan")).toEqual({ kind: "closed" });

      // A plan with two events is answered with changes, not another time.
      await startDraft(port, asDavid, { fromId: null, rest: false, replace: false, now: T1 });
      for (const [startLocal, endLocal] of [
        ["2101-12-01", "2101-12-02"],
        ["2101-12-08", "2101-12-09"],
      ] as const)
        await addDraftEvent(port, asDavid, {
          title: "Two",
          allDay: true,
          startLocal,
          endLocal,
          who: [],
          now: T1,
        });
      const two = await sendDraft(port, asDavid, { now: T1 });
      if (two.kind !== "sent") throw new Error(two.kind);
      expect(await at("2101-12-15", "2101-12-16", two.planId)).toEqual({ kind: "closed" });

      // Same start, longer: another time. Withdrawn, the same time can be offered again.
      const longer = await at("2101-11-14", "2101-11-16");
      if (longer.kind !== "suggested") throw new Error(longer.kind);
      await withdrawPlan(port, asDavid, { planId: longer.planId, now: T2 });
      expect((await at("2101-11-14", "2101-11-16")).kind).toBe("suggested");
    });

    it("a time suggested as the question is decided doesn't land in it", async () => {
      const port = await makePort();
      const mara = await person(port, "mara", "h");
      const david = await person(port, "david", "h");
      const ana = await person(port, "ana", "h");
      const { threadId, planIds } = await createPollThread(port, {
        creatorId: mara.id,
        group: null,
        fields: FIELDS,
        candidates: TIMES,
        people: [david.id, ana.id],
        now: T0,
      });
      const asMara = await gate(port, threadId, mara.id);
      // Mara accepts between David's read and his write.
      const racing: StoragePort = {
        query: (s) => port.query(s),
        batch: async (s) => {
          await acceptPlan(port, asMara, { planId: planIds[1] ?? "", now: T1 });
          return port.batch(s);
        },
      };
      const asDavid = await gate(port, threadId, david.id);
      expect(
        await suggestTime(racing, asDavid, {
          planId: planIds[0] ?? "",
          startLocal: "2101-11-22",
          endLocal: "2101-11-23",
          now: T1,
        }),
      ).toEqual({ kind: "closed" });
      const after = await listPlans(port, asMara);
      expect(after.filter((p) => p.authorId === david.id)).toEqual([]);
      expect(after.filter((p) => p.status === "on_table")).toEqual([]);
    });

    it("between two, a suggested time is agreed by the other's yes", async () => {
      const port = await makePort();
      const mara = await person(port, "mara", "g");
      const david = await person(port, "david", "g");
      const { threadId, planIds } = await createPollThread(port, {
        creatorId: mara.id,
        group: null,
        fields: { ...FIELDS, allDay: false, tzid: "Europe/Prague" },
        candidates: [
          { startLocal: "2101-11-21T15:00", endLocal: "2101-11-21T18:00" },
          { startLocal: "2101-11-14T15:00", endLocal: "2101-11-14T18:00" },
        ],
        people: [david.id],
        now: T0,
      });
      const asDavid = await gate(port, threadId, david.id);
      const result = await suggestTime(port, asDavid, {
        planId: planIds[0] ?? "",
        startLocal: "2101-11-28T15:00",
        endLocal: "2101-11-28T18:00",
        now: T1,
      });
      if (result.kind !== "suggested") throw new Error(result.kind);
      // An end before its start is refused as an event's would be.
      await expect(
        suggestTime(port, asDavid, {
          planId: planIds[0] ?? "",
          startLocal: "2101-11-29T18:00",
          endLocal: "2101-11-29T15:00",
          now: T2,
        }),
      ).rejects.toBeInstanceOf(ZodError);
      const asMara = await gate(port, threadId, mara.id);
      expect(
        (
          await castVote(port, asMara, {
            planId: result.planId,
            answer: "yes",
            now: T2,
            arrival: SIGNED_IN,
          })
        ).kind,
      ).toBe("accepted");
    });
  });
}
