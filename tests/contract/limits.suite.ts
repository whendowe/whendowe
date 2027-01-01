// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { saveFromPhone } from "../../src/app-api/saved.js";
import { type StoragePort, stmt } from "../../src/db/port.js";
import { createEvent, findEventForParticipant, listEventsFor } from "../../src/events/event.js";
import { addParticipant } from "../../src/events/participation.js";
import { SIGNED_IN } from "../../src/events/response.js";
import { suggestGuest } from "../../src/events/suggestion.js";
import { follow, stopFollowing } from "../../src/following/follow.js";
import { createGroup, findGroupForMember } from "../../src/people/group.js";
import { createInvite } from "../../src/people/invite.js";
import { type AccountLimits, LimitReachedError, madeLately } from "../../src/people/limits.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { acceptPlan, castVote, createPollThread, listPlans } from "../../src/plans/plan.js";
import { findThreadForMember, leaveThread } from "../../src/plans/thread.js";
import { eraseAccount } from "../../src/privacy/erasure.js";
import { exportPerson } from "../../src/privacy/export.js";
import { purge, retentionPass } from "../../src/privacy/purge.js";

// What one account can make in a day (DESIGN §10 rc80) on BOTH drivers: the count and what it
// counts are one batch, which D1 and libsql must both fail whole past the limit.

const T0 = "2101-08-01T10:00:00.000Z";
const LATER = "2101-08-01T20:00:00.000Z";
const NEXT_DAY = "2101-08-02T10:00:00.000Z";
const LIMITS: AccountLimits = { events: 2, questions: 2, groups: 2, addresses: 2, follows: 2 };

export function runLimitsContract(makePort: () => Promise<StoragePort>): void {
  describe("what one account can make", () => {
    const person = async (port: StoragePort, tag: string) =>
      (await findOrCreatePerson(port, `lim-${tag}@example.org`, { now: T0 })).id;
    const event = (port: StoragePort, creatorId: string, now = T0, limits = LIMITS) =>
      createEvent(port, {
        creatorId,
        group: null,
        fields: {
          title: "Dinner",
          description: null,
          location: null,
          allDay: true,
          startLocal: "2101-09-01",
          endLocal: "2101-09-02",
          tzid: null,
        },
        now,
        limits,
      });
    const question = (
      port: StoragePort,
      creatorId: string,
      people: string[] = [],
      limits: AccountLimits | undefined = LIMITS,
    ) =>
      createPollThread(port, {
        creatorId,
        group: null,
        fields: { title: "When", description: null, location: null, allDay: true, tzid: null },
        candidates: [{ startLocal: "2101-09-01", endLocal: "2101-09-02" }],
        people,
        now: T0,
        limits,
      });
    const eventsOf = async (port: StoragePort, id: string) =>
      (await listEventsFor(port, id)).length;

    it("refuses the one past it, whole, and says when there is room: a day after the first", async () => {
      const port = await makePort();
      const ann = await person(port, "day");
      await event(port, ann);
      await event(port, ann, LATER);
      const refused = await event(port, ann, LATER).catch((e: unknown) => e);
      expect(refused).toBeInstanceOf(LimitReachedError);
      expect(refused).toMatchObject({
        until: NEXT_DAY,
        message:
          "You've made as many events as one account can in a day. You can make more from 2101-08-02 10:00 UTC.",
      });
      expect(await eventsOf(port, ann)).toBe(2);
      await expect(event(port, ann, "2101-08-02T09:59:59.999Z")).rejects.toThrow(LimitReachedError);
      await event(port, ann, NEXT_DAY);
      // Only the first of the two is a day old: that was the one place there was.
      await expect(event(port, ann, NEXT_DAY)).rejects.toThrow(LimitReachedError);
      expect(await eventsOf(port, ann)).toBe(3);
    });

    it("counts in the statement that makes it: of five at once, two", async () => {
      const port = await makePort();
      const ann = await person(port, "race");
      const tried = await Promise.allSettled([1, 2, 3, 4, 5].map(() => event(port, ann)));
      expect(tried.filter((t) => t.status === "fulfilled")).toHaveLength(2);
      expect(await eventsOf(port, ann)).toBe(2);
    });

    it("each kind and each account by itself; another failure is not taken for a limit", async () => {
      const port = await makePort();
      const ann = await person(port, "each-a");
      const bo = await person(port, "each-b");
      const group = (creatorId: string) =>
        createGroup(port, { name: "G", creatorId, now: T0, limits: LIMITS });
      for (const make of [() => event(port, ann), () => question(port, ann), () => group(ann)]) {
        await make();
        await make();
        await expect(make()).rejects.toThrow(LimitReachedError);
      }
      await event(port, bo);
      const twice = { creatorId: bo, name: "G", now: T0, newId: () => "lim-same-id" };
      await createGroup(port, { ...twice, limits: LIMITS });
      const failed = await createGroup(port, { ...twice, limits: LIMITS }).catch((e: unknown) => e);
      expect(failed).toBeInstanceOf(Error);
      expect(failed).not.toBeInstanceOf(LimitReachedError);
      // And what failed wasn't counted.
      expect((await madeLately(port, bo)).filter((m) => m.what === "groups")).toHaveLength(1);
    });

    it("what is deleted, or left to someone else, was still made, and by whoever made it", async () => {
      const port = await makePort();
      const ann = await person(port, "gone-a");
      const bo = await person(port, "gone-b");
      for (let i = 0; i < 2; i += 1) await purge(port, "event", (await event(port, ann)).id, T0);
      await expect(event(port, ann)).rejects.toThrow(LimitReachedError);
      for (let i = 0; i < 2; i += 1) {
        const { threadId } = await question(port, ann, [bo]);
        const access = await findThreadForMember(port, threadId, ann);
        if (access === null) throw new Error("not in it");
        await leaveThread(port, access, T0);
      }
      await expect(question(port, ann)).rejects.toThrow(LimitReachedError);
      // Bo organizes both now, and can still ask as many of his own.
      await question(port, bo);
      await question(port, bo);
    });

    it("a question decided makes its organizer's events: past the limit it stays asked", async () => {
      const port = await makePort();
      const ann = await person(port, "dec-a");
      const bo = await person(port, "dec-b");
      const cid = await person(port, "dec-c");
      const { threadId, planIds } = await question(port, ann, [bo, cid]);
      const planId = planIds[0] ?? "";
      const access = await findThreadForMember(port, threadId, ann);
      if (access === null) throw new Error("not in it");
      await event(port, ann);
      await event(port, ann);
      const decide = (now: string) => acceptPlan(port, access, { planId, now, limits: LIMITS });
      expect(await decide(LATER)).toMatchObject({ kind: "full", why: { until: NEXT_DAY } });
      expect((await listPlans(port, access))[0]?.status).toBe("on_table");
      expect(await eventsOf(port, bo)).toBe(0);
      // Pressed twice at once, one decides it, and the other makes nothing and counts nothing.
      const both = await Promise.all([decide(NEXT_DAY), decide(NEXT_DAY)]);
      expect(both.map((d) => d.kind).sort()).toEqual(["accepted", "closed"]);
      const at = (await madeLately(port, ann)).filter((m) => m.at === NEXT_DAY);
      expect(at).toEqual([{ what: "events", how_many: 1, at: NEXT_DAY }]);
    });

    it("between two, the second yes is kept, and decides once there is room", async () => {
      const port = await makePort();
      const ann = await person(port, "two-a");
      const bo = await person(port, "two-b");
      const { threadId, planIds } = await question(port, ann, [bo]);
      const access = await findThreadForMember(port, threadId, bo);
      if (access === null) throw new Error("not in it");
      await event(port, ann);
      await event(port, ann);
      const yes = (now: string) =>
        castVote(port, access, {
          planId: planIds[0] ?? "",
          answer: "yes",
          now,
          arrival: SIGNED_IN,
          limits: LIMITS,
        });
      expect(await yes(LATER)).toMatchObject({ kind: "full" });
      const [plan] = await listPlans(port, access);
      expect(plan?.status).toBe("on_table");
      expect(plan?.votes.map((v) => v.personId).sort()).toEqual([ann, bo].sort());
      expect(await yes(NEXT_DAY)).toMatchObject({ kind: "accepted" });
    });

    it("new addresses named at once: of five, two, each counted with what it makes", async () => {
      const port = await makePort();
      const ann = await person(port, "adr-a");
      const bea = await person(port, "adr-b");
      const cid = await person(port, "adr-c");
      const naming = (personId: string) =>
        ({ personId, kind: "addresses", n: 1, now: T0, limits: LIMITS }) as const;
      const address = (i: number) => `lim-adr-${i}@example.org`;
      const counted = async (id: string) =>
        (await madeLately(port, id)).filter((m) => m.what === "addresses").length;
      const five = [1, 2, 3, 4, 5];

      const party = await event(port, ann);
      const mine = await findEventForParticipant(port, party.id, ann);
      if (mine === null) throw new Error("not on it");
      const terms = { editTier: "view", visibility: "FULL", now: T0 } as const;
      const added = await Promise.all(
        five.map((i) =>
          addParticipant(port, mine, { ...terms, email: address(i), naming: naming(ann) }),
        ),
      );
      expect(added.map((r) => r.kind).sort()).toEqual(["added", "added", "full", "full", "full"]);
      expect(await counted(ann)).toBe(2);

      const group = await createGroup(port, { name: "G", creatorId: bea, now: T0 });
      const organizer = await findGroupForMember(port, group.id, bea);
      if (organizer === null) throw new Error("not in it");
      const invite = (i: number) =>
        createInvite(port, organizer, {
          ...terms,
          email: address(i),
          invitedBy: bea,
          naming: naming(bea),
        });
      expect((await Promise.all(five.map(invite))).filter((r) => r.ok)).toHaveLength(2);
      expect(await counted(bea)).toBe(2);

      await port.batch([
        stmt("UPDATE canonical_event SET bringing = 'suggest' WHERE id = ?", party.id),
      ]);
      await addParticipant(port, mine, { ...terms, email: "lim-adr-c@example.org" });
      await port.batch([
        stmt(
          "UPDATE event_participation SET attendance = 'going' WHERE canonical_event_id = ? AND person_id = ?",
          party.id,
          cid,
        ),
      ]);
      const guest = await findEventForParticipant(port, party.id, cid);
      if (guest === null) throw new Error("not on it");
      const suggested = await Promise.all(
        [6, 7, 8, 9].map((i) =>
          suggestGuest(port, guest, {
            email: address(i),
            name: null,
            now: T0,
            naming: naming(cid),
          }),
        ),
      );
      expect(suggested.filter((r) => r === "suggested")).toHaveLength(2);
      expect(suggested.filter((r) => r instanceof LimitReachedError)).toHaveLength(2);
      expect(await counted(cid)).toBe(2);
    });

    it("more at once than a day holds never fit, and it says so", async () => {
      const port = await makePort();
      const ann = await person(port, "never");
      const none = { ...LIMITS, events: 0 };
      const refused = await event(port, ann, T0, none).catch((e: unknown) => e);
      expect(refused).toMatchObject({
        until: null,
        message: "That is more events than one account can make in a day.",
      });
    });

    it("events a phone adds keep their own limit: neither counted nor refused here", async () => {
      const port = await makePort();
      const ann = await person(port, "phone");
      const phone = { id: "lim-phone", personId: ann };
      const entries = Array.from({ length: 5 }, (_, i) => ({
        entryId: `lim-entry-${i}`,
        as: "yours" as const,
        event: {
          title: `Gig ${i}`,
          location: null,
          description: null,
          url: null,
          allDay: false,
          startLocal: "2101-09-01T19:00",
          endLocal: "2101-09-01T22:00",
          tzid: "Europe/Prague",
        },
      }));
      const saved = await saveFromPhone(port, phone, entries, T0);
      expect(saved.map((s) => s.result)).toEqual(Array(5).fill("gone"));
      expect(await eventsOf(port, ann)).toBe(5);
      await event(port, ann);
      await event(port, ann);
      await expect(event(port, ann)).rejects.toThrow(LimitReachedError);
    });

    it("so many calendars at once, for a person and for a group apart; one stopped makes room", async () => {
      const port = await makePort();
      const ann = await person(port, "fol");
      const group = await createGroup(port, { name: "F", creatorId: ann, now: T0 });
      const me = { kind: "person", personId: ann } as const;
      const ours = { kind: "group", groupId: group.id, actorId: ann } as const;
      const url = (n: number) => `https://lim.example/${n}.ics`;
      const first = await follow(port, me, url(1), T0, 2);
      if (!first.ok) throw new Error(first.reason);
      expect((await follow(port, me, url(2), T0, 2)).ok).toBe(true);
      const third = await Promise.all([
        follow(port, me, url(3), T0, 2),
        follow(port, me, url(4), T0, 2),
      ]);
      expect(third).toEqual([
        { ok: false, reason: "full" },
        { ok: false, reason: "full" },
      ]);
      // Nothing of it is left for the reading pass to fetch.
      const kept = await port.query({
        sql: "SELECT 1 FROM followed_calendar WHERE url IN (?, ?)",
        params: [url(3), url(4)],
      });
      expect(kept).toEqual([]);
      // One followed already is still followed; the group has its own; and one stopped makes room.
      expect(await follow(port, me, url(1), T0, 2)).toMatchObject({ followId: first.followId });
      expect((await follow(port, ours, url(3), T0, 2)).ok).toBe(true);
      expect(await stopFollowing(port, me, first.followId)).toBe(true);
      expect((await follow(port, me, url(4), T0, 2)).ok).toBe(true);
    });

    it("the count goes after a day, and with the account; the export has it", async () => {
      const port = await makePort();
      const ann = await person(port, "keep-a");
      const bo = await person(port, "keep-b");
      await event(port, ann);
      await event(port, bo, LATER);
      expect((await exportPerson(port, ann, T0)).made_in_the_last_day).toEqual([
        { what: "events", how_many: 1, at: T0 },
      ]);
      await retentionPass(port, "2101-08-02T10:30:00.000Z");
      expect(await madeLately(port, ann)).toEqual([]);
      expect(await madeLately(port, bo)).toHaveLength(1);
      await eraseAccount(port, bo, { now: LATER });
      expect(await madeLately(port, bo)).toEqual([]);
    });
  });
}
