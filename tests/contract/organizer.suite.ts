// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { StoragePort } from "../../src/db/port.js";
import { stmt } from "../../src/db/port.js";
import {
  approve,
  directoryLog,
  type ListingFields,
  listings,
  MAX_WAITING,
  removeListing,
  removeOwnListing,
  suggest,
  waitingSuggestions,
  withdraw,
} from "../../src/following/directory.js";
import type { PublicGet, PublicResponse } from "../../src/following/fetch.js";
import { refreshCalendar } from "../../src/following/follow.js";
import {
  CODE_DAYS,
  changeOwnListing,
  claim,
  claimFound,
  yourCodes,
  yourListings,
} from "../../src/following/organizer.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { retentionPass } from "../../src/privacy/purge.js";

// An organizer adds their calendar to the directory (DESIGN §10 rc71 *Around here*, D3) on BOTH
// drivers: a code put in the calendar lists it as added by its organizer when a fetch finds it,
// with no curator; a code goes after CODE_DAYS; the organizer changes and removes their listing,
// and nobody else can.

const T0 = "2026-12-20T12:00:00.000Z";
const T1 = "2026-12-20T18:00:00.000Z";
const T2 = "2026-12-20T18:01:00.000Z";
const FIELDS: ListingFields = { name: "Swing school", area: "Brno", topics: ["dance"] };
const CODE = "whendowe-7KQ2-M9XD";
const OTHER = "whendowe-2345-6789";

async function people(port: StoragePort, tag: string) {
  const id = async (who: string) =>
    (await findOrCreatePerson(port, `${who}-${tag}@example.org`, { now: T0 })).id;
  return { ann: await id("ann"), bea: await id("bea"), kim: await id("kim") };
}

/** D1 keeps one database for a file's tests: each test looks only at its own links. */
const own = <T extends { readonly url: string }>(rows: readonly T[], tag: string) =>
  rows.filter((r) => r.url.includes(`/${tag}`));

async function claimed(port: StoragePort, personId: string, url: string, code = CODE) {
  const c = await claim(port, { personId, url, fields: FIELDS, now: T0, newCode: () => code });
  if (!c.ok) throw new Error(c.reason);
  return c;
}

function serving(text: string): PublicGet {
  return async () =>
    ({
      status: 200,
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

export function runOrganizerContract(makePort: () => Promise<StoragePort>): void {
  describe("an organizer's code (rc71)", () => {
    it("a fetch that finds the code lists the calendar as its organizer's, at once, and logs it", async () => {
      const port = await makePort();
      const { ann, bea } = await people(port, "found");
      const url = "https://club.example/found.ics";
      const c = await claimed(port, ann, url);
      expect(c.code).toBe(CODE);
      expect((await yourCodes(port, ann)).map((x) => [x.code, x.until])).toEqual([
        [CODE, "2026-12-27T12:00:00.000Z"],
      ]);
      // A member's suggestion of it, waiting: dropped once it's listed.
      const s = await suggest(port, { personId: bea, url, fields: FIELDS, now: T0 });
      expect(s.ok).toBe(true);

      // Without the code, a fetch lists nothing.
      const plain = "BEGIN:VCALENDAR\r\nX-WR-CALNAME:Swing\r\nEND:VCALENDAR";
      await refreshCalendar(port, serving(plain), c.calendarId, T0);
      expect(own(await listings(port), "found")).toEqual([]);
      // With it, in the calendar's description, in any case.
      const coded = `BEGIN:VCALENDAR\r\nX-WR-CALNAME:Swing\r\nX-WR-CALDESC:Classes. ${CODE.toLowerCase()}\r\nEND:VCALENDAR`;
      await refreshCalendar(port, serving(coded), c.calendarId, T1);
      expect(own(await listings(port), "found")).toEqual([
        {
          calendarId: c.calendarId,
          name: "Swing school",
          area: "Brno",
          topics: ["dance"],
          addedBy: "organizer",
          url,
          status: "ok",
        },
      ]);
      expect(await yourCodes(port, ann)).toEqual([]);
      expect(own(await waitingSuggestions(port), "found")).toEqual([]);
      expect((await yourListings(port, ann)).map((l) => l.url)).toEqual([url]);
      expect(own(await directoryLog(port), "found")).toEqual([
        {
          at: T1,
          action: "listed",
          actor: "organizer",
          actorEmail: "ann-found@example.org",
          url,
          name: "Swing school",
        },
      ]);
      // The code can stay in the feed: finding it again changes nothing.
      expect(await claimFound(port, { calendarId: c.calendarId, codes: [CODE], now: T1 })).toBe(
        "none",
      );
      // Asking again for a calendar you added is refused, and leaves nothing.
      expect(await claim(port, { personId: ann, url, fields: FIELDS, now: T1 })).toEqual({
        ok: false,
        reason: "yours",
      });
    });

    it("only this calendar's code counts: another's, or another calendar's, lists nothing", async () => {
      const port = await makePort();
      const { ann, bea } = await people(port, "whose");
      const mine = await claimed(port, ann, "https://club.example/whose-a.ics", CODE);
      await claimed(port, bea, "https://club.example/whose-b.ics", OTHER);
      expect(await claimFound(port, { calendarId: mine.calendarId, codes: [OTHER], now: T1 })).toBe(
        "none",
      );
      expect(await claimFound(port, { calendarId: mine.calendarId, codes: [], now: T1 })).toBe(
        "none",
      );
      expect(own(await listings(port), "whose")).toEqual([]);
    });

    it("asking again keeps the code and takes the new name; withdrawing it lets the calendar go", async () => {
      const port = await makePort();
      const { ann } = await people(port, "again");
      const url = "https://club.example/again.ics";
      const first = await claimed(port, ann, url, CODE);
      const second = await claim(port, {
        personId: ann,
        url,
        fields: { ...FIELDS, name: "Swing school Brno" },
        now: T1,
        newCode: () => OTHER,
      });
      expect(second).toMatchObject({ ok: true, requestId: first.requestId, code: CODE });
      expect((await yourCodes(port, ann)).map((x) => x.name)).toEqual(["Swing school Brno"]);
      expect(await withdraw(port, ann, first.requestId)).toBe(true);
      expect(await yourCodes(port, ann)).toEqual([]);
      expect(
        await port.query(stmt("SELECT id FROM followed_calendar WHERE id = ?", first.calendarId)),
      ).toEqual([]);
    });

    it(`a code goes after ${CODE_DAYS} days unfound, and with it a calendar nobody else wants`, async () => {
      const port = await makePort();
      const { ann } = await people(port, "expire");
      const c = await claimed(port, ann, "https://club.example/expire.ics");
      const late = new Date(Date.parse(T0) + (CODE_DAYS * 24 + 1) * 3_600_000).toISOString();
      // Past its days it lists nothing, even before the retention pass takes it.
      expect(await claimFound(port, { calendarId: c.calendarId, codes: [CODE], now: late })).toBe(
        "none",
      );
      await retentionPass(port, late);
      expect(await yourCodes(port, ann)).toEqual([]);
      expect(
        await port.query(stmt("SELECT id FROM followed_calendar WHERE id = ?", c.calendarId)),
      ).toEqual([]);
    });

    it("at most MAX_WAITING codes wait for one person; asking again for one of them still works", async () => {
      const port = await makePort();
      const { ann } = await people(port, "many");
      for (let i = 0; i < MAX_WAITING; i++)
        await claimed(port, ann, `https://club.example/many-${i}.ics`, `whendowe-AAAA-${1000 + i}`);
      expect(
        await claim(port, {
          personId: ann,
          url: "https://club.example/many-more.ics",
          fields: FIELDS,
          now: T0,
        }),
      ).toEqual({ ok: false, reason: "too-many" });
      const again = await claim(port, {
        personId: ann,
        url: "https://club.example/many-0.ics",
        fields: FIELDS,
        now: T1,
      });
      expect(again).toMatchObject({ ok: true, code: "whendowe-AAAA-1000" });
      expect(
        await port.query(
          stmt(
            "SELECT id FROM followed_calendar WHERE url = ?",
            "https://club.example/many-more.ics",
          ),
        ),
      ).toEqual([]);
    });

    it("a calendar a member suggested and a curator listed becomes its organizer's", async () => {
      const port = await makePort();
      const { ann, bea, kim } = await people(port, "takeover");
      const url = "https://club.example/takeover.ics";
      const s = await suggest(port, { personId: bea, url, fields: FIELDS, now: T0 });
      if (!s.ok) throw new Error(s.reason);
      await approve(port, { requestId: s.requestId, curatorId: kim, now: T0 });
      const c = await claimed(port, ann, url);
      expect(
        await claimFound(port, {
          calendarId: c.calendarId,
          codes: [CODE],
          now: T1,
        }),
      ).toBe("listed");
      expect(own(await listings(port), "takeover").map((l) => [l.addedBy, l.name])).toEqual([
        ["organizer", "Swing school"],
      ]);
    });

    it("a calendar its organizer listed stays theirs when another's code is found in it, until a curator removes it", async () => {
      const port = await makePort();
      const { ann, bea, kim } = await people(port, "stays");
      const url = "https://club.example/stays.ics";
      const c = await claimed(port, ann, url, CODE);
      await claimFound(port, { calendarId: c.calendarId, codes: [CODE], now: T0 });
      const other = await claim(port, {
        personId: bea,
        url,
        fields: { name: "Not the school", area: null, topics: [] },
        now: T0,
        newCode: () => OTHER,
      });
      if (!other.ok) throw new Error(other.reason);
      const found = () =>
        claimFound(port, { calendarId: c.calendarId, codes: [CODE, OTHER], now: T1 });

      expect(await found()).toBe("none");
      expect((await yourListings(port, ann)).map((l) => l.name)).toEqual(["Swing school"]);
      expect(await yourListings(port, bea)).toEqual([]);
      expect(own(await directoryLog(port), "stays")).toHaveLength(1);
      // The code waits, and says why it lists nothing.
      expect((await yourCodes(port, bea)).map((x) => [x.code, x.taken])).toEqual([[OTHER, true]]);

      await removeListing(port, { calendarId: c.calendarId, curatorId: kim, now: T1 });
      expect((await yourCodes(port, bea)).map((x) => x.taken)).toEqual([false]);
      expect(await found()).toBe("listed");
      expect((await yourListings(port, bea)).map((l) => l.name)).toEqual(["Not the school"]);
      expect(await yourCodes(port, bea)).toEqual([]);
    });

    it("a listing made by another organizer while a code is being read stays theirs", async () => {
      const port = await makePort();
      const { ann, bea } = await people(port, "meanwhile");
      const url = "https://club.example/meanwhile.ics";
      const c = await claimed(port, ann, url, CODE);
      await claimed(port, bea, url, OTHER);
      // Ann's code lists it between the read for Bea's and the write.
      let first = true;
      const slow: StoragePort = {
        ...port,
        query: (s) => port.query(s),
        batch: async (s) => {
          if (first) {
            first = false;
            await claimFound(port, { calendarId: c.calendarId, codes: [CODE], now: T1 });
          }
          return port.batch(s);
        },
      };
      expect(await claimFound(slow, { calendarId: c.calendarId, codes: [OTHER], now: T1 })).toBe(
        "none",
      );
      expect((await yourListings(port, ann)).map((l) => l.url)).toEqual([url]);
      expect((await yourCodes(port, bea)).map((x) => x.code)).toEqual([OTHER]);
      expect(own(await directoryLog(port), "meanwhile")).toHaveLength(1);
    });

    it("the organizer changes and removes their listing, logged; nobody else can", async () => {
      const port = await makePort();
      const { ann, bea } = await people(port, "own");
      const url = "https://club.example/own.ics";
      const c = await claimed(port, ann, url);
      await claimFound(port, { calendarId: c.calendarId, codes: [CODE], now: T0 });
      const changed: ListingFields = { name: "Swing Brno", area: null, topics: ["swing", "dance"] };
      expect(
        await changeOwnListing(port, {
          calendarId: c.calendarId,
          organizerId: bea,
          fields: changed,
          now: T1,
        }),
      ).toBe("missing");
      expect(
        await removeOwnListing(port, { calendarId: c.calendarId, organizerId: bea, now: T1 }),
      ).toBe("missing");
      expect(
        await changeOwnListing(port, {
          calendarId: c.calendarId,
          organizerId: ann,
          fields: changed,
          now: T1,
        }),
      ).toBe("changed");
      expect(own(await listings(port), "own").map((l) => [l.name, l.area, l.topics])).toEqual([
        ["Swing Brno", null, ["swing", "dance"]],
      ]);
      expect(
        await removeOwnListing(port, { calendarId: c.calendarId, organizerId: ann, now: T2 }),
      ).toBe("removed");
      expect(own(await listings(port), "own")).toEqual([]);
      // Nobody follows it: it goes.
      expect(
        await port.query(stmt("SELECT id FROM followed_calendar WHERE id = ?", c.calendarId)),
      ).toEqual([]);
      expect(own(await directoryLog(port), "own").map((l) => [l.action, l.actor, l.name])).toEqual([
        ["removed", "organizer", "Swing Brno"],
        ["changed", "organizer", "Swing Brno"],
        ["listed", "organizer", "Swing school"],
      ]);
    });
  });
}
