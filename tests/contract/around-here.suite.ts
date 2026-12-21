// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { StoragePort } from "../../src/db/port.js";
import { stmt } from "../../src/db/port.js";
import {
  aroundHere,
  aroundHereCalendar,
  hiddenFromAroundHere,
  hideFromAroundHere,
  removeListing,
  showInAroundHere,
} from "../../src/following/directory.js";
import type { PublicGet, PublicResponse } from "../../src/following/fetch.js";
import { follow, refreshCalendar } from "../../src/following/follow.js";
import { claim } from "../../src/following/organizer.js";
import { followedEvent, whatsOn } from "../../src/following/whats-on.js";
import { createGroup } from "../../src/people/group.js";
import { findOrCreatePerson } from "../../src/people/person.js";

// Around here (DESIGN §10 rc71, D4) on BOTH drivers: the one check of whether a listed calendar
// is in someone's Around here — listed, readable, not followed by them or a group of theirs,
// not hidden by them — and What's on adding its events when asked, each event once.

const T0 = "2026-12-20T12:00:00.000Z";

function serving(text: string, status = 200): PublicGet {
  return async () =>
    ({
      status,
      header: () => null,
      body: {
        getReader: () => {
          const chunks = [new TextEncoder().encode(text)];
          return {
            read: async () => {
              const value = chunks.shift();
              return value === undefined ? { done: true } : { done: false, value };
            },
            cancel: async () => {},
          };
        },
      },
    }) satisfies PublicResponse;
}

const calendar = (code: string) =>
  [
    "BEGIN:VCALENDAR",
    "X-WR-CALNAME:What it calls itself",
    `X-WR-CALDESC:${code}`,
    "BEGIN:VEVENT",
    "UID:social",
    "DTSTART:20261222T180000Z",
    "DTEND:20261222T210000Z",
    "SUMMARY:Social",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");

/** D1 keeps one database for a file's tests: each test lists its own calendar, under its tag. */
async function listed(port: StoragePort, tag: string) {
  const id = async (who: string) =>
    (await findOrCreatePerson(port, `${who}-${tag}@example.org`, { now: T0 })).id;
  const org = await id("org");
  const ann = await id("ann");
  const url = `https://club.example/${tag}.ics`;
  const code = `whendowe-${tag.slice(0, 4).toUpperCase().padEnd(4, "2")}-2345`;
  const c = await claim(port, {
    personId: org,
    url,
    fields: { name: `Swing ${tag}`, area: "Brno", topics: ["dance"] },
    now: T0,
    newCode: () => code,
  });
  if (!c.ok) throw new Error(c.reason);
  await refreshCalendar(port, serving(calendar(code)), c.calendarId, T0);
  return { org, ann, url, calendarId: c.calendarId, name: `Swing ${tag}` };
}

const mine = <T extends { readonly calendarId: string }>(rows: readonly T[], calendarId: string) =>
  rows.filter((x) => x.calendarId === calendarId);

export function runAroundHereContract(makePort: () => Promise<StoragePort>): void {
  describe("Around here (rc71)", () => {
    it("a listed calendar you don't follow is around here, by its listing's name; What's on adds it only when asked", async () => {
      const port = await makePort();
      const l = await listed(port, "seen");
      expect(mine(await aroundHere(port, l.ann), l.calendarId)).toEqual([
        { calendarId: l.calendarId, name: l.name, url: l.url },
      ]);
      expect(mine(await whatsOn(port, l.ann, T0), l.calendarId)).toEqual([]);
      const on = mine(await whatsOn(port, l.ann, T0, { around: true }), l.calendarId);
      expect(on.map((e) => [e.title, e.calendarName, e.aroundHere, e.toldOnly])).toEqual([
        ["Social", l.name, true, false],
      ]);
      const sheet = await followedEvent(port, l.ann, l.calendarId, "social", T0);
      expect(sheet?.aroundHere).toBe(true);
      expect(sheet?.calendarName).toBe(l.name);
    });

    it("one you follow, yourself or through a group, is simply yours: never twice", async () => {
      const port = await makePort();
      const l = await listed(port, "fol");
      expect((await follow(port, { kind: "person", personId: l.ann }, l.url, T0)).ok).toBe(true);
      expect(await aroundHereCalendar(port, l.ann, l.calendarId)).toBeNull();
      const on = mine(await whatsOn(port, l.ann, T0, { around: true }), l.calendarId);
      expect(on.map((e) => e.aroundHere)).toEqual([false]);
      expect((await followedEvent(port, l.ann, l.calendarId, "social", T0))?.aroundHere).toBe(
        false,
      );

      const kim = (await findOrCreatePerson(port, "kim-fol@example.org", { now: T0 })).id;
      const g = await createGroup(port, { name: "Dancers fol", creatorId: kim, now: T0 });
      expect(
        (await follow(port, { kind: "group", groupId: g.id, actorId: kim }, l.url, T0)).ok,
      ).toBe(true);
      expect(await aroundHereCalendar(port, kim, l.calendarId)).toBeNull();
      expect(
        mine(await whatsOn(port, kim, T0, { around: true }), l.calendarId).map((e) => e.aroundHere),
      ).toEqual([false]);
    });

    it("Not for this calendar leaves it out for you alone, until you show it again", async () => {
      const port = await makePort();
      const l = await listed(port, "hide");
      const bea = (await findOrCreatePerson(port, "bea-hide@example.org", { now: T0 })).id;
      expect(await hideFromAroundHere(port, l.ann, l.calendarId)).toBe(true);
      expect(await hideFromAroundHere(port, l.ann, l.calendarId)).toBe(false); // already
      expect([...(await hiddenFromAroundHere(port, l.ann))]).toEqual([l.calendarId]);
      expect(mine(await aroundHere(port, l.ann), l.calendarId)).toEqual([]);
      expect(mine(await whatsOn(port, l.ann, T0, { around: true }), l.calendarId)).toEqual([]);
      expect(await followedEvent(port, l.ann, l.calendarId, "social", T0)).toBeNull();
      // Someone else still has it.
      expect(await aroundHereCalendar(port, bea, l.calendarId)).not.toBeNull();
      await showInAroundHere(port, l.ann, l.calendarId);
      expect(await aroundHereCalendar(port, l.ann, l.calendarId)).not.toBeNull();
    });

    it("only a listed calendar can be hidden", async () => {
      const port = await makePort();
      const ann = (await findOrCreatePerson(port, "ann-unl@example.org", { now: T0 })).id;
      const followed = await follow(
        port,
        { kind: "person", personId: ann },
        "https://club.example/unl.ics",
        T0,
      );
      if (!followed.ok) throw new Error(followed.reason);
      expect(await hideFromAroundHere(port, ann, followed.calendarId)).toBe(false);
      expect([...(await hiddenFromAroundHere(port, ann))]).toEqual([]);
    });

    it("one that can't be read is left out, and a removed listing is gone at once", async () => {
      const port = await makePort();
      const l = await listed(port, "gone");
      await port.batch([
        stmt("UPDATE followed_calendar SET status = 'unreadable' WHERE id = ?", l.calendarId),
      ]);
      expect(await aroundHereCalendar(port, l.ann, l.calendarId)).toBeNull();
      expect(mine(await whatsOn(port, l.ann, T0, { around: true }), l.calendarId)).toEqual([]);
      await port.batch([
        stmt("UPDATE followed_calendar SET status = 'ok' WHERE id = ?", l.calendarId),
      ]);
      expect(await aroundHereCalendar(port, l.ann, l.calendarId)).not.toBeNull();
      const curator = (await findOrCreatePerson(port, "cur-gone@example.org", { now: T0 })).id;
      await removeListing(port, { calendarId: l.calendarId, curatorId: curator, now: T0 });
      expect(mine(await aroundHere(port, l.ann), l.calendarId)).toEqual([]);
      expect(await followedEvent(port, l.ann, l.calendarId, "social", T0)).toBeNull();
    });
  });
}
