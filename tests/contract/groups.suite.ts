// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { StoragePort } from "../../src/db/port.js";
import { SIGNED_IN } from "../../src/events/response.js";
import {
  createGroup,
  findGroupForMember,
  listGroupsFor,
  listMembers,
  normalizeGroupName,
  removeMember,
} from "../../src/people/group.js";
import { findOrCreatePerson, guestName } from "../../src/people/person.js";
import { castVote, createPollThread } from "../../src/plans/plan.js";
import {
  findThreadForMember,
  questionsToRemoveFrom,
  removeThreadMember,
} from "../../src/plans/thread.js";

// Groups on BOTH drivers. Residue-tolerant: the D1 run shares one database, so each
// test makes its own people (unique addresses) and only queries through them.

const T0 = "2101-08-01T10:00:00.000Z";

async function membershipOf(port: StoragePort, groupId: string, personId: string) {
  const m = await findGroupForMember(port, groupId, personId);
  if (m === null) throw new Error("expected membership");
  return m;
}

/** Ann's group with Bob a member of it. */
async function pair(port: StoragePort, tag: string) {
  const ann = await findOrCreatePerson(port, `g-${tag}-ann@example.org`, { now: T0 });
  const bob = await findOrCreatePerson(port, `g-${tag}-bob@example.org`, { now: T0 });
  const group = await createGroup(port, { name: `Pair ${tag}`, creatorId: ann.id, now: T0 });
  await port.batch([
    {
      sql: "INSERT INTO group_member (group_id, person_id, role, joined_at) VALUES (?, ?, 'member', ?)",
      params: [group.id, bob.id, T0],
    },
  ]);
  return { group, ann, bob };
}

/** Someone's link to the group's feed, by its hash. */
async function issueFeedLinkRow(
  port: StoragePort,
  groupId: string,
  personId: string,
  hash: string,
) {
  await port.batch([
    {
      sql: `INSERT INTO feed_token (token_hash, token_enc, person_id, group_id, created_at, kind)
            VALUES (?, 'x', ?, ?, ?, 'feed')`,
      params: [hash, personId, groupId, T0],
    },
  ]);
  return hash;
}

export function runGroupsContract(makePort: () => Promise<StoragePort>): void {
  describe("groups", () => {
    it("the creator is the organizer, created atomically with the group", async () => {
      const port = await makePort();
      const ann = await findOrCreatePerson(port, "g-ann@example.org", { now: T0 });
      const group = await createGroup(port, {
        name: "  Thursday   Table ",
        creatorId: ann.id,
        now: T0,
      });
      expect(group.name).toBe("Thursday Table");
      expect(await findGroupForMember(port, group.id, ann.id)).toEqual({
        group,
        role: "organizer",
      });
    });

    it("a non-member cannot read a group — same answer as a missing one", async () => {
      // The IDOR guard: guessing or copying a group id gets an outsider nothing.
      const port = await makePort();
      const owner = await findOrCreatePerson(port, "g-owner@example.org", { now: T0 });
      const outsider = await findOrCreatePerson(port, "g-outsider@example.org", { now: T0 });
      const group = await createGroup(port, { name: "Private", creatorId: owner.id, now: T0 });
      expect(await findGroupForMember(port, group.id, outsider.id)).toBeNull();
      expect(await findGroupForMember(port, "no-such-group", outsider.id)).toBeNull();
    });

    it("lists only the person's own groups, with member counts and role", async () => {
      const port = await makePort();
      const bob = await findOrCreatePerson(port, "g-bob@example.org", { now: T0 });
      const eve = await findOrCreatePerson(port, "g-eve@example.org", { now: T0 });
      const mine = await createGroup(port, { name: "bob's", creatorId: bob.id, now: T0 });
      await createGroup(port, { name: "eve's", creatorId: eve.id, now: T0 });
      const groups = await listGroupsFor(port, bob.id);
      expect(groups.map((g) => g.id)).toEqual([mine.id]);
      expect(groups[0]).toMatchObject({ role: "organizer", memberCount: 1 });
    });

    it("lists members only through a proven membership", async () => {
      const port = await makePort();
      const dm = await findOrCreatePerson(port, "g-dm@example.org", { now: T0 });
      const group = await createGroup(port, { name: "Table", creatorId: dm.id, now: T0 });
      const membership = await findGroupForMember(port, group.id, dm.id);
      if (membership === null) throw new Error("expected membership");
      expect(await listMembers(port, membership)).toEqual([
        // No handle yet, and no address shown: a guest name (DESIGN §10 rc21).
        {
          personId: dm.id,
          shown: { name: guestName(group.id, dm.id), email: null },
          role: "organizer",
        },
      ]);
    });

    it("the schema refuses an unknown role or tier", async () => {
      const port = await makePort();
      const p = await findOrCreatePerson(port, "g-chk@example.org", { now: T0 });
      const group = await createGroup(port, { name: "Checks", creatorId: p.id, now: T0 });
      const q = await findOrCreatePerson(port, "g-chk2@example.org", { now: T0 });
      await expect(
        port.batch([
          {
            sql: "INSERT INTO group_member (group_id, person_id, role, joined_at) VALUES (?, ?, ?, ?)",
            params: [group.id, q.id, "admin", T0],
          },
        ]),
      ).rejects.toThrow();
      await expect(
        port.batch([
          {
            sql: `INSERT INTO group_member (group_id, person_id, role, default_edit_tier, joined_at)
                  VALUES (?, ?, 'member', ?, ?)`,
            params: [group.id, q.id, "superuser", T0],
          },
        ]),
      ).rejects.toThrow();
    });

    it("validates names", () => {
      expect(() => normalizeGroupName("   ")).toThrow(/name/);
      expect(() => normalizeGroupName("x".repeat(81))).toThrow(/80/);
    });

    it("an organizer removes a member: their feed link and picture go, and nothing is written about it", async () => {
      const port = await makePort();
      const { group, ann, bob } = await pair(port, "rm");
      const feed = await issueFeedLinkRow(port, group.id, bob.id, "g-rm-feed");
      await port.batch([
        {
          sql: `INSERT INTO picture (id, person_id, group_id, type, bytes, created_at)
                VALUES (?, ?, ?, 'image/png', ?, ?)`,
          params: ["g-rm-picture", bob.id, group.id, new Uint8Array([1]), T0],
        },
      ]);
      const of = { groupId: group.id, organizerId: ann.id, personId: bob.id, now: T0 };
      expect(await removeMember(port, of)).toBe(true);
      expect(await findGroupForMember(port, group.id, bob.id)).toBeNull();
      const left = await port.query({
        sql: `SELECT (SELECT count(*) FROM feed_token WHERE token_hash = ?) AS feeds,
                     (SELECT count(*) FROM picture WHERE id = 'g-rm-picture') AS pictures`,
        params: [feed],
      });
      expect(left[0]).toMatchObject({ feeds: 0, pictures: 0 });
      // The second of two presses did nothing, and says so.
      expect(await removeMember(port, of)).toBe(false);
    });

    it("the statements themselves refuse a member, another group's organizer, and an organizer", async () => {
      const port = await makePort();
      const { group, ann, bob } = await pair(port, "no");
      const eve = await findOrCreatePerson(port, "g-no-eve@example.org", { now: T0 });
      await createGroup(port, { name: "Eve's", creatorId: eve.id, now: T0 });
      const feed = await issueFeedLinkRow(port, group.id, bob.id, "g-no-feed");
      const tries: [string, string][] = [
        [eve.id, bob.id],
        [bob.id, bob.id],
        [bob.id, ann.id],
        [ann.id, ann.id],
      ];
      for (const [organizerId, personId] of tries)
        expect(
          await removeMember(port, { groupId: group.id, organizerId, personId, now: T0 }),
        ).toBe(false);
      expect(await findGroupForMember(port, group.id, bob.id)).not.toBeNull();
      expect(await findGroupForMember(port, group.id, ann.id)).not.toBeNull();
      const kept = await port.query({
        sql: "SELECT 1 FROM feed_token WHERE token_hash = ?",
        params: [feed],
      });
      expect(kept).toHaveLength(1);
    });

    it("whoever organizes a question takes someone out of it, as leaving does; nobody else can", async () => {
      const port = await makePort();
      const { group, ann, bob } = await pair(port, "q");
      const cid = await findOrCreatePerson(port, "g-q-cid@example.org", { now: T0 });
      const { threadId, planIds } = await createPollThread(port, {
        creatorId: ann.id,
        group: await membershipOf(port, group.id, ann.id),
        fields: { title: "When", description: null, location: null, allDay: true, tzid: null },
        candidates: [{ startLocal: "2101-11-21", endLocal: "2101-11-22" }],
        people: [cid.id],
        now: T0,
      });
      const seen = async (id: string) => {
        const access = await findThreadForMember(port, threadId, id);
        if (access === null) throw new Error("not in it");
        return access;
      };
      await castVote(port, await seen(bob.id), {
        planId: planIds[0] ?? "",
        answer: "no",
        now: T0,
        arrival: SIGNED_IN,
      });
      const of = { groupId: group.id, organizerId: ann.id, personId: bob.id };
      expect((await questionsToRemoveFrom(port, of)).map((q) => q.id)).toEqual([threadId]);
      expect(
        await questionsToRemoveFrom(port, { ...of, organizerId: bob.id, personId: ann.id }),
      ).toEqual([]);
      const asCid = await seen(cid.id);
      const asAnn = await seen(ann.id);
      expect(await removeThreadMember(port, asCid, bob.id, T0)).toBe(false);
      expect(await removeThreadMember(port, asAnn, ann.id, T0)).toBe(false);
      await port.batch([
        { sql: "UPDATE plan_thread SET verified_at = ? WHERE id = ?", params: [T0, threadId] },
      ]);
      // Read before it was verified, and refused all the same.
      expect(await removeThreadMember(port, asAnn, bob.id, T0)).toBe(false);
      expect(await questionsToRemoveFrom(port, of)).toEqual([]);
      await port.batch([
        { sql: "UPDATE plan_thread SET verified_at = NULL WHERE id = ?", params: [threadId] },
      ]);
      expect((await seen(ann.id)).members).toHaveLength(3);
      expect(await removeThreadMember(port, asAnn, bob.id, T0)).toBe(true);
      // By id: two people made in the same millisecond are listed in either order.
      const left = (await seen(ann.id)).members.map((m) => m.personId);
      expect(left.sort()).toEqual([ann.id, cid.id].sort());
      const votes = await port.query({
        sql: "SELECT 1 FROM plan_vote WHERE person_id = ?",
        params: [bob.id],
      });
      expect(votes).toEqual([]);
    });
  });
}
