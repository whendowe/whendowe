// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { type AddedEvent, eventsResponseSchema } from "../../src/app-api/contract.js";
import { exchangeCode, issueCode, type Phone, phoneOf } from "../../src/app-api/device.js";
import { phoneEvents } from "../../src/app-api/events.js";
import { MAX_ADDED, saveFromPhone } from "../../src/app-api/saved.js";
import { type StoragePort, stmt } from "../../src/db/port.js";
import { createEvent, findEventForParticipant, setCancelled } from "../../src/events/event.js";
import { go, undoGoing } from "../../src/following/going.js";
import { removeSaved, SAVED, saveEvent } from "../../src/following/saved.js";
import { followedEvent } from "../../src/following/whats-on.js";
import { createPkcePair } from "../../src/oauth/pkce.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { retentionPass } from "../../src/privacy/purge.js";

// What a phone is sent and what it adds (DESIGN §10 rc74) on BOTH drivers: your own feed's
// events at your tier, and each entry added on the phone one saved event, brought up to date by
// the same entry again and never brought back.

const T0 = "2027-01-04T10:00:00.000Z";
const url = (id: string) => `https://whendowe.example/events/${id}`;

const GIG: AddedEvent = {
  title: "Gig",
  location: "Club",
  description: "Doors at seven",
  url: null,
  allDay: false,
  startLocal: "2027-01-16T19:00",
  endLocal: "2027-01-16T22:00",
  tzid: "Europe/Prague",
};

const person = async (port: StoragePort, name: string) =>
  (await findOrCreatePerson(port, `app-${name}@example.org`, { now: T0 })).id;

async function phoneFor(port: StoragePort, personId: string): Promise<Phone> {
  const { verifier, challenge } = await createPkcePair();
  const code = await issueCode(port, { personId, name: "Pixel 9", challenge, now: T0 });
  const key = await exchangeCode(port, { code: code ?? "", verifier, now: T0 });
  const phone = await phoneOf(port, key ?? "", T0);
  if (phone === null) throw new Error("connected");
  return phone;
}

const send = async (port: StoragePort, phone: Phone, entryId: string, event: unknown = GIG) =>
  (await saveFromPhone(port, phone, [{ entryId, event }], T0))[0];

const list = async (port: StoragePort, phone: Phone, now = T0) =>
  eventsResponseSchema.parse(await phoneEvents(port, phone, { now, eventUrl: url }));

const stand = async (port: StoragePort, phone: Phone) =>
  (await list(port, phone)).saved.map((s) => s.entryId);

const savedBy = (port: StoragePort, personId: string) =>
  port.query(
    stmt(
      "SELECT id, title, location, start_local FROM saved_event WHERE person_id = ? ORDER BY start_local, id",
      personId,
    ),
  );

export function runAppSavedContract(makePort: () => Promise<StoragePort>): void {
  describe("a phone's events and what is added on it (rc74)", () => {
    it("sends your own feed's events: at your tier, repeating as one, cancelled as such", async () => {
      const port = await makePort();
      const ann = await person(port, "list-ann");
      const bob = await person(port, "list-bob");
      const make = (over: object, visibility: "FULL" | "BUSY" | "HIDDEN" = "FULL") =>
        createEvent(port, {
          creatorId: ann,
          group: null,
          fields: { ...GIG, ...over },
          now: T0,
          people: [{ personId: bob, editTier: "view", visibility }],
        });
      const gig = await make({});
      const day = { allDay: true, startLocal: "2027-02-01", endLocal: "2027-02-03", tzid: null };
      const trip = await make({ title: "Trip", ...day, rrule: "FREQ=YEARLY;UNTIL=20300201" });
      const jam = await make({
        title: "Jam",
        startLocal: "2027-03-03T18:00",
        endLocal: "2027-03-03T19:00",
        rrule: "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;UNTIL=20270630T180000",
      });
      const secret = await make({ title: "Secret", startLocal: "2027-01-16T18:00" }, "BUSY");
      await make({ title: "Hidden" }, "HIDDEN");
      const phone = await phoneFor(port, bob);
      const { events, saved } = await list(port, phone);
      expect(saved).toEqual([]);
      expect(events.map((e) => e.id)).toEqual([secret.id, gig.id, trip.id, jam.id]);
      expect(events[1]).toEqual({
        id: gig.id,
        status: "scheduled",
        title: "Gig",
        location: "Club",
        description: "Doors at seven",
        url: url(gig.id),
        allDay: false,
        startLocal: "2027-01-16T19:00:00",
        endLocal: "2027-01-16T22:00:00",
        tzid: "Europe/Prague",
        startUtc: "2027-01-16T18:00:00Z",
        endUtc: "2027-01-16T21:00:00Z",
        rrule: null,
        removed: [],
      });
      expect(events[0]).toMatchObject({
        title: "Busy",
        location: null,
        description: null,
        url: null,
      });
      expect(JSON.stringify(events)).not.toMatch(/Secret|Hidden/);
      expect(events[2]).toMatchObject({
        startLocal: "2027-02-01",
        endLocal: "2027-02-03",
        startUtc: null,
        tzid: null,
        rrule: "FREQ=YEARLY;UNTIL=20300201",
      });
      // 18:00 in Prague in June is 16:00 in UTC, whatever it was at the first date in March.
      expect(events[3]?.rrule).toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;UNTIL=20270630T160000Z");

      const access = await findEventForParticipant(port, gig.id, ann);
      if (access === null) throw new Error("access");
      await setCancelled(port, access, { cancelled: true, now: T0 });
      // In my calendar as (rc69), and Not in my calendar (rc40), hold here as in the feed.
      await port.batch([
        stmt(
          `UPDATE event_participation SET calendar_as = 'line', own_line = 'Music'
           WHERE canonical_event_id = ? AND person_id = ?`,
          jam.id,
          bob,
        ),
        stmt(
          "UPDATE event_participation SET in_calendar = 0 WHERE canonical_event_id = ? AND person_id = ?",
          trip.id,
          bob,
        ),
      ]);
      const after = (await list(port, phone)).events;
      expect(after.map((e) => [e.title, e.status, e.url])).toEqual([
        ["Busy", "scheduled", null],
        ["Gig", "cancelled", url(gig.id)],
        ["Music", "scheduled", null],
      ]);
    });

    it("the same entry again updates its saved event, and writes nothing when nothing changed", async () => {
      const port = await makePort();
      const ann = await person(port, "again-ann");
      const phone = await phoneFor(port, ann);
      expect(await send(port, phone, "e1")).toEqual({ entryId: "e1", result: "saved" });
      const [first] = await savedBy(port, ann);
      const writes: string[] = [];
      const watched: StoragePort = {
        query: (s) => {
          if (!/^\s*SELECT\b/i.test(s.sql)) writes.push(s.sql);
          return port.query(s);
        },
        batch: (all) => {
          writes.push(...all.map((s) => s.sql));
          return port.batch(all);
        },
      };
      await send(watched, phone, "e1");
      expect(writes).toEqual([]);
      const moved = {
        ...GIG,
        title: " Gig, later ",
        location: " ",
        startLocal: "2027-01-16T20:00",
      };
      expect(await send(port, phone, "e1", moved)).toMatchObject({ result: "saved" });
      expect(await savedBy(port, ann)).toEqual([
        { id: first?.id, title: "Gig, later", location: null, start_local: "2027-01-16T20:00:00" },
      ]);
      expect(await stand(port, phone)).toEqual(["e1"]);
    });

    it("two sendings of one entry at once make one saved event", async () => {
      const port = await makePort();
      const ann = await person(port, "race-ann");
      const phone = await phoneFor(port, ann);
      const results = await Promise.all([1, 2, 3].map(() => send(port, phone, "e1")));
      expect(results.map((r) => r?.result)).toEqual(["saved", "saved", "saved"]);
      expect(await savedBy(port, ann)).toHaveLength(1);
    });

    it("one gone to, removed or over is gone: it stays so, whatever is sent for it", async () => {
      const port = await makePort();
      const ann = await person(port, "gone-ann");
      const phone = await phoneFor(port, ann);
      for (const e of ["went", "removed", "undone"])
        await send(port, phone, e, { ...GIG, title: e });
      const ids = new Map((await savedBy(port, ann)).map((r) => [String(r.title), String(r.id)]));
      const goTo = async (title: string) => {
        const event = await followedEvent(port, ann, SAVED, ids.get(title) ?? "", T0);
        if (event === null) throw new Error("saved");
        await go(port, { personId: ann, event, now: T0 });
        return event;
      };
      await goTo("went");
      await removeSaved(port, ann, ids.get("removed") ?? "");
      await undoGoing(port, { personId: ann, event: await goTo("undone"), now: T0 });
      const before = await savedBy(port, ann);
      for (const entryId of ["went", "removed", "undone"])
        for (const event of [GIG, { ...GIG, title: "Changed" }, null])
          expect(await send(port, phone, entryId, event)).toEqual({ entryId, result: "gone" });
      expect(await savedBy(port, ann)).toEqual(before); // Undo's own copy, and no other
      expect(await stand(port, phone)).toEqual([]);

      await send(port, phone, "past");
      await retentionPass(port, "2027-01-19T00:07:00.000Z");
      expect(await send(port, phone, "past")).toMatchObject({ result: "gone" });
    });

    it("a page saved twice is one event, however it was saved, and each entry stands", async () => {
      const port = await makePort();
      const ann = await person(port, "page-ann");
      const phone = await phoneFor(port, ann);
      const page = { ...GIG, url: "https://www.venue.example/gig" };
      const id = await saveEvent(port, { personId: ann, event: page, now: T0 });
      await send(port, phone, "e1", page);
      await send(port, phone, "e2", { ...page, startLocal: "2027-01-16T18:00" });
      expect(await savedBy(port, ann)).toHaveLength(2);
      // e2 moves onto e1's start: the two are one, and nothing is left behind.
      expect(await send(port, phone, "e2", { ...page, title: "Same gig" })).toMatchObject({
        result: "saved",
      });
      expect(await savedBy(port, ann)).toMatchObject([{ id, title: "Same gig" }]);
      expect(await stand(port, phone)).toEqual(["e1", "e2"]);
      const junk = { ...GIG, title: "No link", url: "javascript:alert(1)" };
      expect(await send(port, phone, "e3", junk)).toMatchObject({ result: "saved" });
      expect(await port.query(stmt("SELECT url FROM saved_event WHERE title = 'No link'"))).toEqual(
        [{ url: null }],
      );
    });

    it("one that is over or no event is refused by itself, and the rest are saved", async () => {
      const port = await makePort();
      const ann = await person(port, "bad-ann");
      const phone = await phoneFor(port, ann);
      const bad = (over: object) => ({ ...GIG, ...over });
      const events: [string, unknown, string?][] = [
        ["ok1", GIG],
        ["over", bad({ startLocal: "2027-01-03T19:00", endLocal: "2027-01-03T20:00" }), "over"],
        ["none", undefined, "invalid"],
        ["untitled", bad({ title: " " }), "invalid"],
        ["long", bad({ description: "x".repeat(2001) }), "invalid"],
        ["zone", bad({ tzid: "Mars/Base" }), "invalid"],
        ["backwards", bad({ endLocal: "2027-01-16T19:00" }), "invalid"],
        ["when", bad({ startLocal: "2027-02-30T19:00" }), "invalid"],
        ["ok2", bad({ title: "Two" })],
      ];
      const entries = events.map(([entryId, event]) => ({ entryId, event }));
      expect(await saveFromPhone(port, phone, entries, T0)).toEqual(
        events.map(([entryId, , why]) =>
          why === undefined ? { entryId, result: "saved" } : { entryId, result: "refused", why },
        ),
      );
      expect(await stand(port, phone)).toEqual(["ok1", "ok2"]);
      // One that stands, sent as over, is left as it was.
      const over = events[1]?.[1];
      expect(await send(port, phone, "ok1", over)).toMatchObject({ why: "over" });
      expect(await savedBy(port, ann)).toHaveLength(2);
    });

    it("another phone's and another person's entries of the same id are their own", async () => {
      const port = await makePort();
      const ann = await person(port, "own-ann");
      const bob = await person(port, "own-bob");
      const [one, two, bobs] = [
        await phoneFor(port, ann),
        await phoneFor(port, ann),
        await phoneFor(port, bob),
      ];
      await send(port, one, "e1", { ...GIG, title: "One" });
      await send(port, bobs, "e1", { ...GIG, title: "Bob's" });
      expect(await stand(port, two)).toEqual([]);
      await send(port, two, "e1", { ...GIG, title: "Two" });
      expect((await savedBy(port, ann)).map((r) => r.title).sort()).toEqual(["One", "Two"]);
      expect((await savedBy(port, bob)).map((r) => r.title)).toEqual(["Bob's"]);
    });

    it("a full request asks the database a few times, whatever is in it", async () => {
      const port = await makePort();
      const ann = await person(port, "calls-ann");
      const phone = await phoneFor(port, ann);
      let calls = 0;
      let statements = 0;
      const counted: StoragePort = {
        query: (s) => {
          calls += 1;
          statements += 1;
          return port.query(s);
        },
        batch: (all) => {
          calls += 1;
          statements += all.length;
          return port.batch(all);
        },
      };
      const full = (over: (i: number) => object) =>
        Array.from({ length: 50 }, (_, i) => ({ entryId: `e${i}`, event: { ...GIG, ...over(i) } }));
      const costs = async (entries: { entryId: string; event: object }[]) => {
        calls = 0;
        statements = 0;
        const results = await saveFromPhone(counted, phone, entries, T0);
        expect(results.map((r) => r.result)).toEqual(entries.map(() => "saved"));
        return [calls, statements];
      };
      expect(await costs(full((i) => ({ title: `t${i}` })))).toEqual([3, 5]);
      expect(await costs(full((i) => ({ title: `t${i}` })))).toEqual([2, 2]);
      expect(await costs(full((i) => ({ title: `u${i}` })))).toEqual([3, 4]);
      const titles = (await savedBy(port, ann)).map((r) => r.title).sort();
      expect(titles).toEqual(
        full((i) => ({ title: `u${i}` }))
          .map((e) => String(Reflect.get(e.event, "title")))
          .sort(),
      );
    });

    it("entries that change places, meet and part in one request end as they were sent", async () => {
      const port = await makePort();
      const ann = await person(port, "swap-ann");
      const phone = await phoneFor(port, ann);
      const page = (title: string, startLocal: string) => ({
        ...GIG,
        title,
        url: "https://x.example/1",
        startLocal,
      });
      const [six, seven] = ["2027-01-16T18:00", "2027-01-16T19:00"];
      const both = (a: object, b: object) =>
        saveFromPhone(
          port,
          phone,
          [
            { entryId: "a", event: a },
            { entryId: "b", event: b },
          ],
          T0,
        );
      await both(page("A", six), page("B", seven));
      expect(await savedBy(port, ann)).toHaveLength(2);
      // Nobody else's row, and a link two rows would share for a moment, get in the way.
      await both(page("A", "2027-01-16T20:00"), page("B", six));
      expect(await savedBy(port, ann)).toMatchObject([
        { title: "B", start_local: "2027-01-16T18:00:00" },
        { title: "A", start_local: "2027-01-16T20:00:00" },
      ]);
      // The same entry twice, and a second for the same page: one event, as last sent.
      const twice = [
        { entryId: "c", event: page("C", seven) },
        { entryId: "d", event: page("D", seven) },
        { entryId: "c", event: page("E", seven) },
      ];
      expect((await saveFromPhone(port, phone, twice, T0)).map((r) => r.result)).toEqual([
        "saved",
        "saved",
        "saved",
      ]);
      expect((await savedBy(port, ann)).map((r) => r.title)).toEqual(["B", "E", "A"]);
      expect(await stand(port, phone)).toEqual(["a", "b", "c", "d"]);
    });

    it("a person's phones add only so many between them, counted as it is written", async () => {
      const port = await makePort();
      const ann = await person(port, "full-ann");
      const bob = await person(port, "full-bob");
      const [phone, other] = [await phoneFor(port, ann), await phoneFor(port, ann)];
      await send(port, phone, "e1");
      const fill = (n: number, from: string) =>
        port.batch([
          stmt(
            "INSERT INTO app_entry (device_id, entry_id) SELECT ?, ? || value FROM json_each(?)",
            other.id,
            from,
            JSON.stringify(Array.from({ length: n }, (_, i) => i)),
          ),
        ]);
      await fill(MAX_ADDED - 3, "x");
      // Room for two when it is read, and for none by the time it is written.
      let filled = false;
      const slow: StoragePort = {
        query: (s) => port.query(s),
        batch: async (all) => {
          if (!filled) await fill(2, "y");
          filled = true;
          return port.batch(all);
        },
      };
      const event = GIG;
      const two = [
        { entryId: "e2", event },
        { entryId: "e3", event },
      ];
      expect(await saveFromPhone(slow, phone, two, T0)).toEqual([
        { entryId: "e2", result: "refused", why: "full" },
        { entryId: "e3", result: "refused", why: "full" },
      ]);
      expect(await send(port, other, "e4")).toMatchObject({ why: "full" });
      expect(await savedBy(port, ann)).toHaveLength(1);
      // One sent before still changes, and another person has room of their own.
      expect(await send(port, phone, "e1", { ...GIG, title: "Still" })).toMatchObject({
        result: "saved",
      });
      expect(await savedBy(port, ann)).toMatchObject([{ title: "Still" }]);
      expect(await send(port, await phoneFor(port, bob), "e1")).toMatchObject({ result: "saved" });
    });
  });
}
