// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { StoragePort } from "../../src/db/port.js";
import {
  createEvent,
  type EventAccess,
  type EventFieldsInput,
  editEvent,
  findEventForParticipant,
  listHistory,
} from "../../src/events/event.js";
import {
  addParticipant,
  leaveEvent,
  listParticipantChanges,
  listParticipants,
} from "../../src/events/participation.js";
import { proposeChange } from "../../src/events/proposal.js";
import { addFeedback, issueResponseLinks, SIGNED_IN } from "../../src/events/response.js";
import { createGroup, findGroupForMember, leaveGroup } from "../../src/people/group.js";
import { acceptInvite, createInvite } from "../../src/people/invite.js";
import { issueLoginToken } from "../../src/people/login.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { createSession, resolveAccounts } from "../../src/people/session.js";
import { addDraftEvent, castVote, sendDraft, startDraft } from "../../src/plans/plan.js";
import { createThread, findThreadForMember, leaveThread } from "../../src/plans/thread.js";
import {
  COPIES_GRACE_MS,
  DELETION_WAIT_MS,
  deleteNow,
  eraseAccount,
  eraseDue,
  erasePreview,
  FORMER_MEMBER,
  keepAccount,
  peekDeletion,
  pendingDeletion,
  reapplyErasures,
  requestDeletion,
} from "../../src/privacy/erasure.js";
import { suppressingMailPort } from "../../src/privacy/suppression.js";
import { leftoverPollVotes } from "./legacy-event-poll.js";

// Deleting an account (DESIGN §10 rc21, WORKFLOWS US-20) on BOTH drivers. The test that
// matters scans EVERY table afterwards: not one row anywhere may still hold the person's
// id or address — except the erasure ledger's own entry, which is the id alone.

const T0 = "2101-11-01T10:00:00.000Z";
const T1 = "2101-11-02T10:00:00.000Z";

const DINNER: EventFieldsInput = {
  title: "Rope jam",
  description: null,
  location: "The studio",
  allDay: false,
  startLocal: "2101-11-20T18:00",
  endLocal: "2101-11-20T21:00",
  tzid: "Europe/Prague",
};

async function access(port: StoragePort, eventId: string, personId: string): Promise<EventAccess> {
  const a = await findEventForParticipant(port, eventId, personId);
  if (a === null) throw new Error("expected access");
  return a;
}

/** Every row of every table, as text, but the ledger: where else might they be? */
export async function everywhere(port: StoragePort): Promise<string> {
  const tables = (
    await port.query({
      sql: "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'erasure_ledger'",
      params: [],
    })
  ).map((r) => String(r.name));
  expect(tables).toContain("person");
  const all: unknown[] = [];
  // Table names come from sqlite_master itself, in a test.
  for (const t of tables)
    all.push(t, await port.query({ sql: `SELECT * FROM "${t}"`, params: [] }));
  return JSON.stringify(all);
}

/** Tom, busy everywhere: what deleting his account must clean up. */
async function busyTom(port: StoragePort, tag: string) {
  const person = (who: string) =>
    findOrCreatePerson(port, `er-${who}-${tag}@example.org`, { now: T0 });
  const tom = await person("tom");
  const mara = await person("mara");
  const lena = await person("lena");
  const adam = await person("adam");

  // Mara's jam: Tom proposes a change and leaves a note; she asks him to agree to another.
  const jam = await createEvent(port, {
    creatorId: mara.id,
    group: null,
    fields: DINNER,
    now: T0,
    people: [{ personId: tom.id, editTier: "propose", visibility: "FULL" }],
  });
  await addFeedback(port, await access(port, jam.id, tom.id), {
    arrival: SIGNED_IN,
    body: "bringing rope",
    now: T0,
  });
  await proposeChange(port, await access(port, jam.id, tom.id), {
    fields: { ...DINNER, location: "Tom's place" },
    now: T0,
  });
  await issueResponseLinks(port, await access(port, jam.id, mara.id), { now: T0 });
  const asked = await createEvent(port, {
    creatorId: mara.id,
    group: null,
    fields: { ...DINNER, title: "Workshop" },
    now: T0,
    people: [{ personId: tom.id, editTier: "view", visibility: "FULL" }],
    requests: new Map([[tom.id, "accept" as const]]),
  });
  // Tom's own event with Mara as a second editor (it stays, by "a former member") and
  // one only he edits (it goes, for Lena too).
  const shared = await createEvent(port, {
    creatorId: tom.id,
    group: null,
    fields: { ...DINNER, title: "Shared" },
    now: T0,
    people: [{ personId: mara.id, editTier: "edit", visibility: "FULL" }],
  });
  const alone = await createEvent(port, {
    creatorId: tom.id,
    group: null,
    fields: { ...DINNER, title: "Alone" },
    now: T0,
  });
  await addParticipant(port, await access(port, alone.id, tom.id), {
    email: lena.email,
    editTier: "view",
    visibility: "FULL",
    now: T0,
  });
  // An event with a vote Tom left on it as an event-poll, before rc35 removed them.
  const poll = await createEvent(port, {
    creatorId: mara.id,
    group: null,
    fields: { ...DINNER, title: "When?" },
    now: T0,
  });
  await addParticipant(port, await access(port, poll.id, mara.id), {
    email: tom.email,
    editTier: "view",
    visibility: "FULL",
    now: T0,
  });
  await leftoverPollVotes(port, poll.id, [{ personId: tom.id, answer: "yes" }], T0);

  // A group Tom organizes with Lena in it, and a pending invite he sent.
  const group = await createGroup(port, { name: "Jam crew", creatorId: tom.id, now: T0 });
  const membership = await findGroupForMember(port, group.id, tom.id);
  if (membership === null) throw new Error("membership");
  const invite = await createInvite(port, membership, {
    email: lena.email,
    invitedBy: tom.id,
    editTier: "view",
    visibility: "FULL",
    now: T0,
  });
  if (!invite.ok) throw new Error(invite.reason);
  await acceptInvite(port, invite.token, T0);
  await createInvite(port, membership, {
    email: `er-later-${tag}@example.org`,
    invitedBy: tom.id,
    editTier: "view",
    visibility: "FULL",
    now: T0,
  });

  // A plan thread Tom organizes with Adam: a plan of Tom's for Tom, Adam's vote on it,
  // Tom's vote on Adam's, and a draft.
  const thread = await createThread(port, {
    name: "Season",
    tzid: "Europe/Prague",
    creatorId: tom.id,
    memberIds: [adam.id],
    now: T0,
  });
  const gate = async (id: string) => {
    const a = await findThreadForMember(port, thread.id, id);
    if (a === null) throw new Error("member");
    return a;
  };
  const week = (title: string, who: string[]) => ({
    title,
    allDay: true,
    startLocal: "2101-11-07",
    endLocal: "2101-11-14",
    who,
    now: T0,
  });
  for (const [author, voter, title] of [
    [tom.id, adam.id, "Tom's"],
    [adam.id, tom.id, "Adam's"],
  ] as const) {
    await startDraft(port, await gate(author), {
      fromId: null,
      rest: false,
      replace: false,
      now: T0,
    });
    await addDraftEvent(port, await gate(author), week(title, [tom.id]));
    const sent = await sendDraft(port, await gate(author), { now: T0 });
    if (sent.kind !== "sent") throw new Error(sent.kind);
    await castVote(port, await gate(voter), {
      planId: sent.planId,
      answer: "ifneedbe",
      now: T0,
      arrival: SIGNED_IN,
    });
  }
  await startDraft(port, await gate(tom.id), {
    fromId: null,
    rest: false,
    replace: false,
    now: T0,
  });

  // Mara invited Tom's address to her own group; he hasn't answered.
  const maras = await createGroup(port, { name: "Mara's", creatorId: mara.id, now: T0 });
  const maraMember = await findGroupForMember(port, maras.id, mara.id);
  if (maraMember === null) throw new Error("membership");
  await createInvite(port, maraMember, {
    email: tom.email,
    invitedBy: mara.id,
    editTier: "view",
    visibility: "FULL",
    now: T0,
  });

  await createSession(port, tom.id, { now: T0, via: "magic" });
  await issueLoginToken(port, tom.email, { now: T0 });
  // Mail Mara caused, which leaves its opt-out link, and Adam's suggestion to add him to an event.
  await suppressingMailPort({ send: () => Promise.resolve() }, port, {
    publicBaseUrl: "https://whendowe.example",
    now: () => T0,
  }).send({
    to: tom.email,
    subject: "s",
    text: "t",
    cause: { kind: "from", senderId: mara.id, groupId: null, why: "w" },
  });
  await port.query({
    sql: `INSERT INTO guest_suggestion (id, canonical_event_id, email, name, suggested_by, created_at)
          VALUES (?, ?, ?, ?, ?, ?)`,
    params: [`er-suggested-${tag}`, poll.id, tom.email, `Tommy ${tag}`, adam.id, T0],
  });
  return { tom, mara, lena, adam, jam, asked, shared, alone, poll, group, thread };
}

export function runErasureContract(makePort: () => Promise<StoragePort>): void {
  describe("deleting an account (DESIGN §10 rc21)", () => {
    it("stopped after any of its batches, erasing again leaves nothing that was theirs alone", async () => {
      const port = await makePort();
      const mara = await findOrCreatePerson(port, "er-stop-mara@example.org", { now: T0 });
      const left = async (sql: string, id: string) =>
        (await port.query({ sql, params: [id] })).length;
      let finished = false;
      for (let batches = 1; !finished; batches++) {
        const tom = await findOrCreatePerson(port, `er-stop-${batches}@example.org`, { now: T0 });
        // Two events only Tom can edit, one with Mara on it; a group and a question of his alone.
        const events = await Promise.all(
          [[], [{ personId: mara.id, editTier: "propose", visibility: "FULL" }] as const].map(
            async (people) =>
              createEvent(port, {
                creatorId: tom.id,
                group: null,
                fields: DINNER,
                now: T0,
                people,
              }),
          ),
        );
        const group = await createGroup(port, { name: "Alone", creatorId: tom.id, now: T0 });
        const thread = await createThread(port, {
          name: "Alone",
          tzid: "Europe/Prague",
          creatorId: tom.id,
          memberIds: [mara.id],
          now: T0,
        });
        const maras = await findThreadForMember(port, thread.id, mara.id);
        if (maras === null) throw new Error("member");
        await leaveThread(port, maras, T0);

        let ran = 0;
        const stopping: StoragePort = {
          ...port,
          query: (q) => (ran < batches ? port.query(q) : Promise.reject(new Error("stopped"))),
          batch: async (statements) => {
            if (ran >= batches) throw new Error("stopped");
            await port.batch(statements);
            ran++;
          },
        };
        finished = await eraseAccount(stopping, tom.id, { now: T1 }).then(
          () => true,
          () => false,
        );
        // As the purge pass does: again, for as long as the person is there.
        if ((await left("SELECT 1 FROM person WHERE id = ?", tom.id)) > 0)
          await eraseAccount(port, tom.id, { now: T1 });
        for (const e of events)
          expect(await left("SELECT 1 FROM canonical_event WHERE id = ?", e.id)).toBe(0);
        expect(await left("SELECT 1 FROM person_group WHERE id = ?", group.id)).toBe(0);
        expect(await left("SELECT 1 FROM plan_thread WHERE id = ?", thread.id)).toBe(0);
        expect(await left("SELECT 1 FROM person WHERE id = ?", tom.id)).toBe(0);
        // Two events, a group, a thread and the person: stopped at least after each.
        if (finished) expect(batches).toBeGreaterThan(5);
      }
    });

    it("leaves nothing of the person anywhere, and 'a former member' in others' history", async () => {
      const port = await makePort();
      const f = await busyTom(port, "all");
      expect(await everywhere(port)).toContain(f.tom.id);

      expect(await erasePreview(port, f.tom.id)).toEqual({
        eventsDeleted: 1, // "Alone"
        peopleAffected: 1, // Lena
        groupsDeleted: 0, // Lena stays
        threadsDeleted: 0, // Adam stays
      });
      const gone = await eraseAccount(port, f.tom.id, { now: T1 });
      expect(gone.events).toEqual([f.alone.id]);

      const after = await everywhere(port);
      expect(after).not.toContain(f.tom.id);
      expect(after).not.toContain(f.tom.email);
      expect(after).not.toContain("Tommy all"); // the name given with the suggestion
      // Only the ledger knows, and only the id.
      const ledger = await port.query({
        sql: "SELECT kind FROM erasure_ledger WHERE id = ?",
        params: [f.tom.id],
      });
      expect(ledger.map((r) => r.kind)).toEqual(["person"]);

      // Others keep their things; Tom's part in them is a former member, a different one
      // in each.
      const shared = await access(port, f.shared.id, f.mara.id);
      const [created] = (await listHistory(port, shared)).slice(-1);
      expect(created?.actor?.name).toBe(FORMER_MEMBER);
      const jam = await access(port, f.jam.id, f.mara.id);
      const proposal = await port.query({
        sql: "SELECT proposed_by, status FROM event_change_proposal WHERE canonical_event_id = ?",
        params: [f.jam.id],
      });
      expect(proposal.map((r) => r.status)).toEqual(["withdrawn"]);
      expect(proposal[0]?.proposed_by).not.toBe(created?.actorId);
      // He's no longer on it; Mara is.
      expect((await listParticipants(port, jam.event.id, null)).map((p) => p.personId)).toEqual([
        f.mara.id,
      ]);

      // The workshop waited for Tom's agreement: it can't happen now, and says who declined.
      const asked = await access(port, f.asked.id, f.mara.id);
      expect(asked.event.status).toBe("declined");
      expect((await listHistory(port, asked))[0]?.actor?.name).toBe(FORMER_MEMBER);

      // The group and the thread go on, organized by the ones left.
      expect((await findGroupForMember(port, f.group.id, f.lena.id))?.role).toBe("organizer");
      const season = await findThreadForMember(port, f.thread.id, f.adam.id);
      expect(season?.thread.organizerId).toBe(f.adam.id);
      expect(season?.members.map((m) => m.personId)).toEqual([f.adam.id]);

      // The address is free again: signing up with it is a new person, with nothing.
      const again = await findOrCreatePerson(port, f.tom.email, { now: T1 });
      expect(again.id).not.toBe(f.tom.id);
      expect(await findEventForParticipant(port, f.shared.id, again.id)).toBeNull();
    });

    it("someone who had left everything before is gone from its history too", async () => {
      const port = await makePort();
      const person = (who: string) =>
        findOrCreatePerson(port, `er-${who}-left@example.org`, { now: T0 });
      const [mara, tom] = [await person("mara"), await person("tom")];
      // He edited her event, then left it.
      const event = await createEvent(port, {
        creatorId: mara.id,
        group: null,
        fields: DINNER,
        now: T0,
        people: [{ personId: tom.id, editTier: "edit", visibility: "FULL" }],
      });
      await editEvent(port, await access(port, event.id, tom.id), {
        fields: { ...DINNER, location: "The park" },
        expectedRevision: 1,
        actorId: tom.id,
        now: T0,
      });
      await leaveEvent(port, await access(port, event.id, tom.id), { now: T0 });
      // He made a group, and a plan sent in a thread, and left both to Mara.
      const group = await createGroup(port, { name: "Jam crew", creatorId: tom.id, now: T0 });
      const thread = await createThread(port, {
        name: "Season",
        tzid: "Europe/Prague",
        creatorId: tom.id,
        memberIds: [mara.id],
        now: T0,
      });
      const inThread = async () => {
        const a = await findThreadForMember(port, thread.id, tom.id);
        if (a === null) throw new Error("member");
        return a;
      };
      await startDraft(port, await inThread(), {
        fromId: null,
        rest: false,
        replace: false,
        now: T0,
      });
      await addDraftEvent(port, await inThread(), {
        title: "Camp",
        allDay: true,
        startLocal: "2101-11-07",
        endLocal: "2101-11-14",
        who: [tom.id],
        now: T0,
      });
      await sendDraft(port, await inThread(), { now: T0 });
      await leaveThread(port, await inThread(), T0);
      await port.batch([
        {
          sql: "INSERT INTO group_member (group_id, person_id, role, joined_at) VALUES (?, ?, 'member', ?)",
          params: [group.id, mara.id, T0],
        },
      ]);
      const membership = await findGroupForMember(port, group.id, tom.id);
      if (membership === null) throw new Error("membership");
      await leaveGroup(port, membership, tom.id, T0);
      expect(await everywhere(port)).toContain(tom.id);

      await eraseAccount(port, tom.id, { now: T1 });
      const after = await everywhere(port);
      expect(after).not.toContain(tom.id);
      expect(after).not.toContain(tom.email);
      // What he changed stays, by a former member; Mara keeps the event, the group and the plan.
      const mine = await access(port, event.id, mara.id);
      expect((await listHistory(port, mine)).map((h) => h.actor?.name)).toContain(FORMER_MEMBER);
      const [left] = await listParticipantChanges(port, mine);
      expect(left).toMatchObject({ action: "removed", person: { name: FORMER_MEMBER } });
      expect(left?.actorId).toBe(left?.personId); // left, not removed by someone
      expect(await findGroupForMember(port, group.id, mara.id)).not.toBeNull();
      expect(await findThreadForMember(port, thread.id, mara.id)).not.toBeNull();
    });

    it("a restore from backup is undone: the person is erased again", async () => {
      const port = await makePort();
      const f = await busyTom(port, "restore");
      await eraseAccount(port, f.tom.id, { now: T1 });
      // The backup brings Tom's person row back.
      await port.batch([
        {
          sql: "INSERT INTO person (id, email, created_at) VALUES (?, ?, ?)",
          params: [f.tom.id, f.tom.email, T0],
        },
      ]);
      expect(await reapplyErasures(port, T1)).toBeGreaterThanOrEqual(1);
      expect(await everywhere(port)).not.toContain(f.tom.email);
    });

    it("asking signs out everywhere and waits 7 days; the pass erases it on the day (rc22)", async () => {
      const port = await makePort();
      const f = await busyTom(port, "wait");
      const first = await createSession(port, f.tom.id, { now: T0, via: "magic" });
      const asked = await requestDeletion(port, f.tom.id, T0);
      expect(Date.parse(asked.eraseAfter) - Date.parse(T0)).toBe(DELETION_WAIT_MS);
      // Every session is gone, the asking one included.
      expect(await resolveAccounts(port, [first.token], { now: T0 })).toEqual([]);
      // Asking again (signed in during the wait) keeps the day and replaces the link.
      const again = await requestDeletion(port, f.tom.id, T1);
      expect(again.eraseAfter).toBe(asked.eraseAfter);
      expect(await peekDeletion(port, asked.token)).toBeNull();
      expect((await peekDeletion(port, again.token))?.email).toBe(f.tom.email);

      // Signed in during the wait, the session knows the day.
      const during = await createSession(port, f.tom.id, { now: T1, via: "magic" });
      const [account] = await resolveAccounts(port, [during.token], { now: T1 });
      expect(account?.deletesAt).toBe(asked.eraseAfter);

      // Not yet: the pass does nothing.
      const justBefore = new Date(Date.parse(asked.eraseAfter) - 1).toISOString();
      expect(await eraseDue(port, { now: justBefore })).toBe(0);
      expect(await everywhere(port)).toContain(f.tom.email);
      // On the day, exactly what deleting at once did.
      expect(await eraseDue(port, { now: asked.eraseAfter })).toBe(1);
      const after = await everywhere(port);
      expect(after).not.toContain(f.tom.id);
      expect(after).not.toContain(f.tom.email);
      expect(await eraseDue(port, { now: asked.eraseAfter })).toBe(0);
    });

    it("the emailed link keeps the account, or deletes it now, once (rc22)", async () => {
      const port = await makePort();
      const f = await busyTom(port, "link");
      const revoked: string[] = [];
      const calendars = {
        revoke: (cs: readonly { id: string }[]) => {
          for (const c of cs) revoked.push(c.id);
          return Promise.resolve();
        },
        deleteMadeCalendar: () => Promise.resolve(false),
      };

      const kept = await requestDeletion(port, f.tom.id, T0);
      expect(await keepAccount(port, kept.token)).toBe(true);
      expect(await keepAccount(port, kept.token)).toBe(false); // single-use
      expect(await pendingDeletion(port, f.tom.id)).toBeNull();
      expect(await deleteNow(port, kept.token, { now: T1, calendars })).toBe("gone");
      expect(await eraseDue(port, { now: "2999-01-01T00:00:00.000Z" })).toBe(0);
      expect(await everywhere(port)).toContain(f.tom.email);

      const now = await requestDeletion(port, f.tom.id, T0);
      expect(await deleteNow(port, now.token, { now: T1, calendars })).toBe("erased");
      expect(await everywhere(port)).not.toContain(f.tom.id);
      // Clicked twice: the link is gone with the account.
      expect(await deleteNow(port, now.token, { now: T1, calendars })).toBe("gone");
    });

    it("a grant that can't be revoked holds a deletion up for a day at most, and each try is told (rc79)", async () => {
      const port = await makePort();
      const f = await busyTom(port, "stuck");
      const told: unknown[] = [];
      const unreadable = new Error("unreadable key");
      const input = {
        calendars: {
          revoke: () => Promise.reject(unreadable),
          deleteMadeCalendar: () => Promise.resolve(false),
        },
        failed: (error: unknown) => told.push(error),
      };
      const asked = await requestDeletion(port, f.tom.id, T0, { copies: "keep" });
      const past = (ms: number) => new Date(Date.parse(asked.eraseAfter) + ms).toISOString();
      expect(await eraseDue(port, { ...input, now: asked.eraseAfter })).toBe(0);
      expect(await eraseDue(port, { ...input, now: past(COPIES_GRACE_MS - 1) })).toBe(0);
      expect(await everywhere(port)).toContain(f.tom.email);
      expect(await eraseDue(port, { ...input, now: past(COPIES_GRACE_MS) })).toBe(1);
      expect(await everywhere(port)).not.toContain(f.tom.email);
      expect(told).toEqual([unreadable, unreadable, unreadable]);
    });

    it("deleting now says it is under way when a grant can't be revoked yet (rc79)", async () => {
      const port = await makePort();
      const f = await busyTom(port, "stuck-now");
      const calendars = (revoke: () => Promise<void>) => ({
        revoke,
        deleteMadeCalendar: () => Promise.resolve(false),
      });
      const asked = await requestDeletion(port, f.tom.id, T0, { copies: "keep" });
      const no = calendars(() => Promise.reject(new Error("unreadable key")));
      expect(await deleteNow(port, asked.token, { now: T1, calendars: no })).toBe("removing");
      // The next pass finishes it.
      expect(await eraseDue(port, { now: T1, calendars: calendars(() => Promise.resolve()) })).toBe(
        1,
      );
      expect(await everywhere(port)).not.toContain(f.tom.id);
    });

    it("the pass writes nothing when nothing is due (§16), and erases a bounded number per run", async () => {
      const port = await makePort();
      let writes = 0;
      const counting: StoragePort = {
        query: (s) => {
          if (!/^\s*SELECT/i.test(s.sql)) writes += 1;
          return port.query(s);
        },
        batch: (stmts) => {
          writes += stmts.length;
          return port.batch(stmts);
        },
      };
      const f = await busyTom(port, "pass");
      expect(await eraseDue(counting, { now: T1 })).toBe(0);
      const asked = await requestDeletion(port, f.tom.id, T0);
      const other = await requestDeletion(port, f.adam.id, T0);
      expect(other.eraseAfter).toBe(asked.eraseAfter);
      writes = 0;
      expect(await eraseDue(counting, { now: T0 })).toBe(0);
      expect(writes).toBe(0);
      // Two due, one per run.
      expect(await eraseDue(port, { now: asked.eraseAfter })).toBe(1);
      expect(await eraseDue(port, { now: asked.eraseAfter })).toBe(1);
      expect(await eraseDue(port, { now: asked.eraseAfter })).toBe(0);
    });

    it("nobody can sign in as, invite or add a tombstone's address", async () => {
      const port = await makePort();
      await expect(findOrCreatePerson(port, "x@erased.invalid", { now: T0 })).rejects.toThrow();
    });
  });
}
