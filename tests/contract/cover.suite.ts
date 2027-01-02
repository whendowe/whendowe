// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { StoragePort } from "../../src/db/port.js";
import {
  type Checked,
  coverOfEvent,
  describeEventCover,
  keepEventCover,
  removeEventCover,
  takeDownEventCover,
} from "../../src/events/cover.js";
import { createEvent, findEventForParticipant, listHistory } from "../../src/events/event.js";
import { decideProposal, listProposals, proposeChange } from "../../src/events/proposal.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { pictureById } from "../../src/people/picture.js";
import { eraseAccount, reapplyErasures } from "../../src/privacy/erasure.js";
import { exportPerson } from "../../src/privacy/export.js";
import { purge } from "../../src/privacy/purge.js";

// The picture on top of an event (DESIGN §10 *A picture and an emoji*, rc84 P1) on BOTH drivers:
// who sets it, how many one account keeps, what the history says, and when it goes.
// Residue-tolerant: every test uses its own people.

const T0 = "2101-10-01T10:00:00.000Z";
const T1 = "2101-10-01T11:00:00.000Z";

const picture = (n: number): Checked => ({
  type: "image/jpeg",
  bytes: Uint8Array.from([0xff, 0xd8, n]),
});
const both = (n: number, described: string | null = null) => ({
  whole: picture(n),
  small: picture(n + 100),
  described,
});
const room = { now: T1, limit: 50 };

const person = async (port: StoragePort, name: string) =>
  (await findOrCreatePerson(port, `cover-${name}@example.org`, { now: T0 })).id;

async function access(port: StoragePort, eventId: string, personId: string) {
  const a = await findEventForParticipant(port, eventId, personId);
  if (a === null) throw new Error("expected to take part");
  return a;
}

/** An event of Ann's with Bob on it, who may only propose changes, and Eva, who may make them. */
async function dinner(port: StoragePort, name: string) {
  const [ann, bob, eva] = [
    await person(port, `${name}-ann`),
    await person(port, `${name}-bob`),
    await person(port, `${name}-eva`),
  ];
  const make = async (title: string) =>
    (
      await createEvent(port, {
        creatorId: ann,
        group: null,
        fields: {
          title,
          description: null,
          location: null,
          allDay: false,
          startLocal: "2101-11-21T18:00",
          endLocal: "2101-11-21T20:00",
          tzid: "Europe/Prague",
        },
        now: T0,
        people: [
          { personId: bob, editTier: "propose", visibility: "FULL" },
          { personId: eva, editTier: "edit", visibility: "FULL" },
        ],
      })
    ).id;
  return { ann, bob, eva, make, id: await make("Dinner") };
}

const idOf = async (port: StoragePort, eventId: string) =>
  (await coverOfEvent(port, eventId))?.id ?? "";
const pictures = async (port: StoragePort, personId: string) =>
  (await exportPerson(port, personId, T1)).pictures_you_added;

export function runCoverContract(makePort: () => Promise<StoragePort>): void {
  describe("the picture on top of an event (rc84)", () => {
    it("is kept with its small copy, each at its own address, and replaced goes at once", async () => {
      const port = await makePort();
      const { ann, eva, id } = await dinner(port, "keep");
      expect(await coverOfEvent(port, id)).toBeNull();
      const described = "A table with soup";
      expect(
        await keepEventCover(port, await access(port, id, ann), both(1, described), room),
      ).toBe("kept");
      const first = await coverOfEvent(port, id);
      expect(first).toMatchObject({ described });
      expect(await pictureById(port, first?.id ?? "")).toEqual(picture(1));
      expect(await pictureById(port, first?.smallId ?? "")).toEqual(picture(101));

      const alone = { whole: picture(2), small: null, described: null };
      expect(await keepEventCover(port, await access(port, id, eva), alone, room)).toBe("kept");
      const second = await coverOfEvent(port, id);
      expect(second).toMatchObject({ smallId: null, described: null });
      expect(await pictureById(port, second?.id ?? "")).toEqual(picture(2));
      expect(await pictureById(port, first?.id ?? "")).toBeNull();
      expect(await pictureById(port, first?.smallId ?? "")).toBeNull();

      await describeEventCover(port, await access(port, id, ann), "Soup");
      expect(await coverOfEvent(port, id)).toEqual({ ...second, described: "Soup" });
      await removeEventCover(port, await access(port, id, ann), T1);
      expect(await pictureById(port, second?.id ?? "")).toBeNull();
      // Nothing there: nothing to take off, and no line of it.
      await removeEventCover(port, await access(port, id, ann), T1);
      const history = await listHistory(port, await access(port, id, ann));
      expect(history.slice(0, 3).map((h) => [h.actorId, h.change])).toEqual([
        [ann, { picture: { before: 1, after: null } }],
        [eva, { picture: { before: 1, after: 1 } }],
        [ann, { picture: { before: null, after: 1 } }],
      ]);
      expect(history).toHaveLength(4);
    });

    it("is set by whoever may change the name, as they may when it is written", async () => {
      const port = await makePort();
      const { ann, bob, eva, id } = await dinner(port, "who");
      const bobs = await access(port, id, bob);
      expect(await keepEventCover(port, bobs, both(1), room)).toBe("forbidden");
      // Eva could when her page was drawn, and can't any more.
      const evas = await access(port, id, eva);
      await port.batch([
        {
          sql: "UPDATE event_participation SET edit_tier = 'view' WHERE canonical_event_id = ? AND person_id = ?",
          params: [id, eva],
        },
      ]);
      expect(await keepEventCover(port, evas, both(1), room)).toBe("forbidden");
      expect(await coverOfEvent(port, id)).toBeNull();
      await keepEventCover(port, await access(port, id, ann), both(1), room);
      for (const a of [bobs, evas]) {
        await removeEventCover(port, a, T1);
        await describeEventCover(port, a, "Mine");
      }
      expect(await coverOfEvent(port, id)).toMatchObject({ described: null });
      expect((await access(port, id, ann)).event.revision).toBe(2);
    });

    it("put on, changed or taken off, it leaves what someone suggested waiting", async () => {
      const port = await makePort();
      const { ann, bob, id } = await dinner(port, "waits");
      const bobs = await access(port, id, bob);
      const fields = { ...bobs.event, title: "Late dinner" };
      expect(await proposeChange(port, bobs, { fields, now: T0 })).toMatchObject({
        kind: "proposed",
      });
      await keepEventCover(port, await access(port, id, ann), both(1), room);
      await keepEventCover(port, await access(port, id, ann), both(2), room);
      await removeEventCover(port, await access(port, id, ann), T1);
      await keepEventCover(port, await access(port, id, ann), both(3), room);
      const anns = await access(port, id, ann);
      const [pending] = (await listProposals(port, anns)).pending;
      expect(pending?.change).toEqual({ title: { before: "Dinner", after: "Late dinner" } });
      const decided = { proposalId: pending?.id ?? "", decision: "accept", now: T1 } as const;
      expect(await decideProposal(port, anns, decided)).toEqual({ kind: "accepted" });
      expect((await access(port, id, ann)).event).toMatchObject({
        title: "Late dinner",
        revision: 6,
      });
      expect(await coverOfEvent(port, id)).not.toBeNull();
    });

    it("an account keeps so many; replacing needs no free place, and removing frees one", async () => {
      const port = await makePort();
      const { ann, eva, make, id } = await dinner(port, "full");
      const [second, third] = [await make("Lunch"), await make("Tea")];
      const keep = async (eventId: string, who: string) =>
        keepEventCover(port, await access(port, eventId, who), both(1), { now: T1, limit: 2 });
      expect([await keep(id, ann), await keep(second, ann), await keep(third, ann)]).toEqual([
        "kept",
        "kept",
        "full",
      ]);
      expect(await coverOfEvent(port, third)).toBeNull();
      expect((await access(port, third, ann)).event.revision).toBe(1);
      expect(await keep(id, ann)).toBe("kept");
      // Eva's in place of Ann's counts as Eva's, and two at once can't both take the last place.
      expect(await keep(id, eva)).toBe("kept");
      const fourth = await make("Supper");
      const at = await Promise.all([keep(third, ann), keep(fourth, ann)]);
      expect(at.sort()).toEqual(["full", "kept"]);
      await removeEventCover(port, await access(port, second, ann), T1);
      expect(await keep(second, ann)).toBe("kept");
    });

    it("goes with the event, and is not back with it after a restore", async () => {
      const port = await makePort();
      const { ann, id } = await dinner(port, "gone");
      await keepEventCover(port, await access(port, id, ann), both(1), room);
      const was = await coverOfEvent(port, id);
      await purge(port, "event", id, T1);
      expect(await pictureById(port, was?.id ?? "")).toBeNull();
      expect(await pictureById(port, was?.smallId ?? "")).toBeNull();
      // A backup brings the event and its picture back; the ledger takes both again.
      await port.batch([
        {
          sql: `INSERT INTO canonical_event (id, origin, owner_id, title, start_local, end_local, status, all_day, created_at, updated_at)
                VALUES (?, 'user_edit', ?, 'Dinner', '2101-11-21T18:00', '2101-11-21T20:00', 'scheduled', 0, ?, ?)`,
          params: [id, ann, T0, T0],
        },
        {
          sql: "INSERT INTO cover (id, event_id, type, bytes, created_at) VALUES (?, ?, 'image/png', ?, ?)",
          params: [was?.id ?? "", id, Uint8Array.of(1), T0],
        },
      ]);
      await reapplyErasures(port, T1);
      expect(await pictureById(port, was?.id ?? "")).toBeNull();
    });

    it("stays on an event that stays when its uploader's account goes, and is nobody's then", async () => {
      const port = await makePort();
      const { ann, eva, id } = await dinner(port, "erased");
      await keepEventCover(port, await access(port, id, eva), both(1, "Soup"), room);
      expect(await pictures(port, eva)).toEqual([
        {
          on: "Dinner",
          described: "Soup",
          added_at: T1,
          picture: "data:image/jpeg;base64,/9gB",
        },
      ]);
      expect(await pictures(port, ann)).toEqual([]);
      const was = await idOf(port, id);
      await eraseAccount(port, eva, { now: T1 });
      expect(await idOf(port, id)).toBe(was);
      expect(
        await port.query({ sql: "SELECT uploaded_by FROM cover WHERE id = ?", params: [was] }),
      ).toEqual([{ uploaded_by: null }]);
    });

    it("the export says what it is on only as far as they may still see it", async () => {
      const port = await makePort();
      const { eva, id } = await dinner(port, "busy");
      await keepEventCover(port, await access(port, id, eva), both(1), room);
      await port.batch([
        {
          sql: "UPDATE event_participation SET visibility = 'BUSY' WHERE canonical_event_id = ? AND person_id = ?",
          params: [id, eva],
        },
      ]);
      expect((await pictures(port, eva)).map((p) => p.on)).toEqual([null]);
    });

    it("an operator takes it off with no line in the history", async () => {
      const port = await makePort();
      const { ann, id } = await dinner(port, "down");
      await keepEventCover(port, await access(port, id, ann), both(1), room);
      const was = await idOf(port, id);
      expect(await takeDownEventCover(port, id)).toBe(true);
      expect(await takeDownEventCover(port, id)).toBe(false);
      expect(await pictureById(port, was)).toBeNull();
      expect(await listHistory(port, await access(port, id, ann))).toHaveLength(2);
    });

    it("belongs to exactly one thing", async () => {
      const port = await makePort();
      const { id } = await dinner(port, "one");
      const insert = (eventId: string | null, groupId: string | null) =>
        port.batch([
          {
            sql: "INSERT INTO cover (id, event_id, group_id, type, bytes, created_at) VALUES ('x', ?, ?, 'image/png', ?, ?)",
            params: [eventId, groupId, Uint8Array.of(1), T0],
          },
        ]);
      await expect(insert(null, null)).rejects.toThrow();
      await expect(insert(id, id)).rejects.toThrow();
    });
  });
}
