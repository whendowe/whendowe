// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { type StoragePort, stmt } from "../../src/db/port.js";
import { leadingEmoji, oneEmoji } from "../../src/emoji.js";
import {
  createEvent,
  type EventFieldsInput,
  editEvent,
  fieldsAtRevision,
  findEventForParticipant,
  listHistory,
} from "../../src/events/event.js";
import { decideProposal, listProposals, proposeChange } from "../../src/events/proposal.js";
import { follow, followsFor, setFollowEmoji } from "../../src/following/follow.js";
import { followSource, go, undoGoing } from "../../src/following/going.js";
import { SAVED, type SavedInput, saveEvent } from "../../src/following/saved.js";
import { followedEvent, type OnEvent, whatsOn } from "../../src/following/whats-on.js";
import {
  createGroup,
  findGroupForMember,
  groupEmoji,
  setGroupEmoji,
} from "../../src/people/group.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { askAsEvent, saveAskDraft, startAskDraft } from "../../src/plans/ask.js";
import { acceptPlan, createPollThread } from "../../src/plans/plan.js";
import { findThreadForMember, setThreadEmoji } from "../../src/plans/thread.js";
import { exportPerson } from "../../src/privacy/export.js";

// One emoji on an event, a question, a group, a followed calendar and a saved event (DESIGN §10
// *A picture and an emoji*, rc84 E1) on BOTH drivers: where it is kept, who sets it, and where it
// goes along. Residue-tolerant: every test uses its own people.

const T0 = "2101-10-01T10:00:00.000Z";
const T1 = "2101-10-01T11:00:00.000Z";

const CLIMB: EventFieldsInput = {
  title: "Climbing",
  emoji: "🧗",
  description: null,
  location: null,
  allDay: false,
  startLocal: "2101-11-21T18:00",
  endLocal: "2101-11-21T20:00",
  tzid: "Europe/Prague",
};

const person = async (port: StoragePort, name: string) =>
  (await findOrCreatePerson(port, `emoji-${name}@example.org`, { now: T0 })).id;

async function access(port: StoragePort, eventId: string, personId: string) {
  const a = await findEventForParticipant(port, eventId, personId);
  if (a === null) throw new Error("expected to take part");
  return a;
}

export function runEmojiContract(makePort: () => Promise<StoragePort>): void {
  describe("emoji (rc84)", () => {
    it("what one emoji is, is the same in this runtime", () => {
      const ones = ["🧗", "🇨🇿", "👍🏽", "👨‍👩‍👧", "🏴‍☠️", "🧗🏽‍♀️", "1️⃣", "❤️"];
      expect(ones.map(oneEmoji)).toEqual(ones);
      expect(["a", "1", "🧗🧗", "🧗 climbing", ""].map(oneEmoji)).toEqual(Array(5).fill(null));
      expect(leadingEmoji("👨‍👩‍👧 dinner")).toEqual({ emoji: "👨‍👩‍👧", name: "dinner" });
    });

    it("an event keeps it; changing it is in the history; an edit that doesn't say leaves it", async () => {
      const port = await makePort();
      const ann = await person(port, "edit-ann");
      const { id } = await createEvent(port, {
        creatorId: ann,
        group: null,
        fields: CLIMB,
        now: T0,
      });
      const edit = async (fields: EventFieldsInput) =>
        (await editEvent(port, await access(port, id, ann), { fields, actorId: ann, now: T1 }))
          .kind;
      expect((await access(port, id, ann)).event.emoji).toBe("🧗");
      const { emoji: _, ...silent } = CLIMB;
      expect(await edit(silent)).toBe("unchanged");
      expect(await edit({ ...silent, title: "Bouldering" })).toBe("updated");
      expect((await access(port, id, ann)).event.emoji).toBe("🧗");
      expect(await edit({ ...silent, title: "Bouldering", emoji: "🎉" })).toBe("updated");
      expect(await edit({ ...silent, title: "Bouldering", emoji: "" })).toBe("updated");
      await expect(edit({ ...silent, emoji: "🎉🎉" })).rejects.toThrow(ZodError);
      const now = await access(port, id, ann);
      expect(now.event.emoji).toBeNull();
      expect((await listHistory(port, now)).map((h) => h.change.emoji)).toEqual([
        { before: "🎉", after: null },
        { before: "🧗", after: "🎉" },
        undefined,
        { before: null, after: "🧗" },
      ]);
      expect((await fieldsAtRevision(port, now.event, 2)).emoji).toBe("🧗");
    });

    it("a proposed one waits for an editor, as a name does", async () => {
      const port = await makePort();
      const [ann, bob] = [await person(port, "prop-ann"), await person(port, "prop-bob")];
      const { id } = await createEvent(port, {
        creatorId: ann,
        group: null,
        fields: CLIMB,
        now: T0,
        people: [{ personId: bob, editTier: "propose", visibility: "FULL" }],
      });
      const fields = { ...CLIMB, emoji: "🎉" };
      await proposeChange(port, await access(port, id, bob), { fields, now: T0 });
      const mine = await access(port, id, ann);
      expect(mine.event.emoji).toBe("🧗");
      const [pending] = (await listProposals(port, mine)).pending;
      expect(pending?.change).toEqual({ emoji: { before: "🧗", after: "🎉" } });
      await decideProposal(port, mine, {
        proposalId: pending?.id ?? "",
        decision: "accept",
        now: T1,
      });
      expect((await access(port, id, ann)).event.emoji).toBe("🎉");
    });

    /** Ann's event, which Bob and Cyril may suggest changes to, and each one's last suggestion. */
    async function suggested(port: StoragePort, name: string) {
      const ann = await person(port, `${name}-ann`);
      const [bob, cyril] = [await person(port, `${name}-bob`), await person(port, `${name}-cyril`)];
      const proposer = (personId: string) =>
        ({ personId, editTier: "propose", visibility: "FULL" }) as const;
      const { id } = await createEvent(port, {
        creatorId: ann,
        group: null,
        fields: CLIMB,
        now: T0,
        people: [proposer(bob), proposer(cyril)],
      });
      const mine = () => access(port, id, ann);
      return {
        bob,
        cyril,
        event: async () => (await mine()).event,
        suggest: async (who: string, over: Partial<EventFieldsInput>) =>
          expect(
            await proposeChange(port, await access(port, id, who), {
              fields: { ...CLIMB, ...over },
              now: T0,
            }),
          ).toMatchObject({ kind: "proposed" }),
        edit: async (over: Partial<EventFieldsInput>, expectedRevision?: number) => {
          const at = await mine();
          return (
            await editEvent(port, at, {
              fields: { ...at.event, ...over },
              actorId: ann,
              now: T1,
              ...(expectedRevision === undefined ? {} : { expectedRevision }),
            })
          ).kind;
        },
        of: async (who: string) => (await listProposals(port, await access(port, id, who))).mine,
        accept: async (who: string) => {
          const at = await mine();
          const proposal = (await listProposals(port, await access(port, id, who))).mine;
          return (
            await decideProposal(port, at, {
              proposalId: proposal?.id ?? "",
              decision: "accept",
              now: T1,
            })
          ).kind;
        },
        history: async () => (await listHistory(port, await mine())).map((h) => h.change),
      };
    }

    it("put on an event, it leaves what someone suggested waiting, and is there once that is accepted", async () => {
      const port = await makePort();
      const s = await suggested(port, "waits");
      await s.suggest(s.bob, { title: "Bouldering" });
      await s.suggest(s.cyril, { location: "The wall", emoji: "⛰️" });
      for (const emoji of ["🎉", null, "🪢"]) expect(await s.edit({ emoji })).toBe("updated");
      expect(await s.of(s.bob)).toMatchObject({
        status: "pending",
        change: { title: { before: "Climbing", after: "Bouldering" } },
      });
      // One that suggests an emoji still does, from the one that is there now.
      expect((await s.of(s.cyril))?.change).toEqual({
        location: { before: null, after: "The wall" },
        emoji: { before: "🪢", after: "⛰️" },
      });
      expect(await s.accept(s.bob)).toBe("accepted");
      expect(await s.event()).toMatchObject({ title: "Bouldering", emoji: "🪢", revision: 5 });
      expect((await s.history())[0]).toEqual({
        title: { before: "Climbing", after: "Bouldering" },
      });
      // That was an edit, so what Cyril suggested is out of date, as ever.
      expect((await s.of(s.cyril))?.status).toBe("superseded");
      expect(await s.accept(s.cyril)).toBe("superseded");
    });

    it("suggested and accepted, it leaves what others suggested waiting too", async () => {
      const port = await makePort();
      const s = await suggested(port, "accepted");
      await s.suggest(s.bob, { emoji: "🎉" });
      await s.suggest(s.cyril, { title: "Bouldering" });
      expect(await s.accept(s.bob)).toBe("accepted");
      expect((await s.of(s.bob))?.status).toBe("accepted");
      expect(await s.accept(s.cyril)).toBe("accepted");
      expect(await s.event()).toMatchObject({ title: "Bouldering", emoji: "🎉", revision: 3 });
    });

    it("an edit, one that came too late, or the same one suggested, carries nothing", async () => {
      const port = await makePort();
      const s = await suggested(port, "left");
      await s.suggest(s.bob, { emoji: "🎉" });
      await s.suggest(s.cyril, { title: "Bouldering" });
      // Written against an older page: nothing is changed, and nothing carried.
      expect(await s.edit({ emoji: "🪢" }, 0)).toBe("conflict");
      expect((await s.of(s.cyril))?.status).toBe("pending");
      // What Bob suggested is there now: nothing is left of it to accept.
      expect(await s.edit({ emoji: "🎉" })).toBe("updated");
      expect((await s.of(s.bob))?.status).toBe("superseded");
      expect((await s.of(s.cyril))?.status).toBe("pending");
      // With a new name or place it is an edit, and what waited is out of date.
      expect(await s.edit({ emoji: "🪢", location: "The wall" })).toBe("updated");
      expect((await s.of(s.cyril))?.status).toBe("superseded");
    });

    it("a question's goes to the event it becomes, and only its organizer sets it", async () => {
      const port = await makePort();
      const ann = await person(port, "q-ann");
      const bob = await person(port, "q-bob");
      const eva = await person(port, "q-eva");
      const { startLocal, endLocal, ...fields } = CLIMB;
      const { threadId, planIds } = await createPollThread(port, {
        creatorId: ann,
        group: null,
        fields,
        candidates: [{ startLocal, endLocal }],
        people: [bob, eva],
        now: T0,
      });
      const member = async (id: string) => {
        const a = await findThreadForMember(port, threadId, id);
        if (a === null) throw new Error("expected membership");
        return a;
      };
      expect((await member(bob)).thread.emoji).toBe("🧗");
      expect(await setThreadEmoji(port, await member(bob), "🎲")).toBe("forbidden");
      await expect(setThreadEmoji(port, await member(ann), "x")).rejects.toThrow(ZodError);
      expect((await member(ann)).thread.emoji).toBe("🧗");
      expect(await setThreadEmoji(port, await member(ann), "🎉")).toBe("saved");
      const planId = planIds[0] ?? "";
      expect((await acceptPlan(port, await member(ann), { planId, now: T1 })).kind).toBe(
        "accepted",
      );
      const [made] = await port.query(
        stmt("SELECT canonical_event_id AS id FROM plan_event WHERE plan_id = ?", planId),
      );
      const theirs = await access(port, String(made?.id), bob);
      expect(theirs.event.emoji).toBe("🎉");
      expect((await listHistory(port, theirs))[0]?.change.emoji?.after).toBe("🎉");
    });

    it("a question asked of nobody makes an event with it; one that isn't an emoji is refused", async () => {
      const port = await makePort();
      const ann = await person(port, "ask-ann");
      const draft = await startAskDraft(port, { authorId: ann, groupId: null, now: T0 });
      if (draft === null) throw new Error("expected a draft");
      const own = { id: draft.id, authorId: ann, now: T0 };
      const { startLocal, endLocal } = CLIMB;
      const body = {
        ...draft.body,
        title: "Climbing",
        tzid: "Europe/Prague",
        options: [[{ allDay: false, startLocal, endLocal }]],
      };
      await saveAskDraft(port, { ...own, body: { ...body, emoji: "no" } });
      await expect(askAsEvent(port, own)).rejects.toThrow(ZodError);
      await saveAskDraft(port, { ...own, body: { ...body, emoji: "🧗" } });
      const made = await askAsEvent(port, own);
      expect((await access(port, made?.eventId ?? "", ann)).event.emoji).toBe("🧗");
    });

    it("a saved one goes along on Going and comes back on Undo; saving its page again keeps it", async () => {
      const port = await makePort();
      const ann = await person(port, "saved-ann");
      const { rrule: _, ...fields } = CLIMB;
      const event: SavedInput = { ...fields, url: "https://venue.example/climb" };
      const save = (over: Partial<SavedInput> = {}) =>
        saveEvent(port, { personId: ann, event: { ...event, ...over }, now: T0 });
      const uid = (await save()) ?? "";
      expect(await save({ emoji: null, title: "Climbing, indoors" })).toBe(uid);
      const on = await followedEvent(port, ann, SAVED, uid, T0);
      expect(on).toMatchObject({ title: "Climbing, indoors", emoji: "🧗" });
      if (on === null) throw new Error("expected it in What's on");
      const went = await go(port, { personId: ann, event: on, now: T0 });
      if (went.kind !== "made") throw new Error("expected an event");
      expect((await access(port, went.eventId, ann)).event.emoji).toBe("🧗");
      expect(await undoGoing(port, { personId: ann, event: on, now: T0 })).toBe("undone");
      const window = { since: "2101-11-20T00:00:00.000Z", until: "2101-11-23T00:00:00.000Z" };
      const back = await whatsOn(port, ann, T0, window);
      expect(back.map((e) => e.emoji)).toEqual(["🧗"]);
    });

    it("a followed event's, first in its name, goes along and follows its source; its name stays whole", async () => {
      const port = await makePort();
      const ann = await person(port, "going-ann");
      const source = {
        uid: "1",
        status: "confirmed",
        title: "🧗 Climbing",
        location: null,
        description: null,
        allDay: false,
        startLocal: "2101-11-21T18:00:00",
        endLocal: "2101-11-21T20:00:00",
        tzid: "Europe/Prague",
      };
      const event: OnEvent = {
        ...source,
        calendarId: "emoji-wall",
        url: null,
        startUtc: null,
        endUtc: null,
        calendarName: "The wall",
        calendarUrl: null,
        colour: "f1",
        clashes: false,
        going: null,
        toldGoing: [],
        toldOnly: false,
        aroundHere: false,
      };
      const went = await go(port, { personId: ann, event, now: T0 });
      if (went.kind !== "made") throw new Error("expected an event");
      expect((await access(port, went.eventId, ann)).event).toMatchObject({
        title: "🧗 Climbing",
        emoji: "🧗",
      });
      const calendarId = "emoji-wall";
      expect(await followSource(port, { calendarId, source, now: T1 })).toBe(0);
      const moved = { ...source, title: "🎉 Party" };
      expect(await followSource(port, { calendarId, source: moved, now: T1 })).toBe(1);
      expect((await access(port, went.eventId, ann)).event).toMatchObject({
        title: "🎉 Party",
        emoji: "🎉",
      });
    });

    it("a group's is its organizers' to set, a follow's its follower's; the export has them all", async () => {
      const port = await makePort();
      const [ann, bob] = [await person(port, "all-ann"), await person(port, "all-bob")];
      const group = await createGroup(port, { name: "Climbers", creatorId: ann, now: T0 });
      const theirs = await findGroupForMember(port, group.id, ann);
      if (theirs === null) throw new Error("expected membership");
      expect(await setGroupEmoji(port, { ...theirs, role: "member" }, "🎲")).toBe(false);
      expect(await setGroupEmoji(port, theirs, "🧗")).toBe(true);
      await expect(setGroupEmoji(port, theirs, "climb")).rejects.toThrow(ZodError);
      expect(await groupEmoji(port, theirs)).toBe("🧗");

      const me = { kind: "person", personId: ann } as const;
      const followed = await follow(port, me, "https://emoji.example/wall.ics", T0);
      if (!followed.ok) throw new Error("expected to follow");
      const other = { kind: "person", personId: bob } as const;
      expect(await setFollowEmoji(port, other, followed.followId, "🎲")).toBe(false);
      expect(await setFollowEmoji(port, me, followed.followId, "🎵")).toBe(true);
      expect((await followsFor(port, ann)).map((f) => f.emoji)).toEqual(["🎵"]);

      const { rrule: _, ...fields } = CLIMB;
      await saveEvent(port, { personId: ann, event: { ...fields, url: null }, now: T0 });
      for (const visibility of ["FULL", "BUSY"] as const)
        await createEvent(port, {
          creatorId: ann,
          group: null,
          fields: CLIMB,
          now: T0,
          people: [{ personId: bob, editTier: "view", visibility }],
        });
      const { startLocal, endLocal, ...asked } = CLIMB;
      await createPollThread(port, {
        creatorId: ann,
        group: null,
        fields: asked,
        candidates: [{ startLocal, endLocal }],
        now: T0,
      });
      const file = await exportPerson(port, ann, T1);
      expect(file.groups.map((g) => g.emoji)).toEqual(["🧗"]);
      expect(file.events.map((e) => e.emoji)).toEqual(["🧗", "🧗"]);
      expect(file.plans.map((p) => p.emoji)).toEqual(["🧗"]);
      expect(file.calendars_you_follow.map((f) => f.emoji)).toEqual(["🎵"]);
      expect(file.events_you_saved.map((e) => e.emoji)).toEqual(["🧗"]);
      // Someone who sees only Busy has neither its name nor its emoji.
      const his = await exportPerson(port, bob, T1);
      expect(his.events.map((e) => [e.you.see, e.emoji]).sort()).toEqual([
        ["BUSY", null],
        ["FULL", "🧗"],
      ]);
    });
  });
}
