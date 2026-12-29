// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { type AddedEvent, appEventSchema } from "../../src/app-api/contract.js";
import {
  disconnectPhone,
  exchangeCode,
  issueCode,
  type Phone,
  phoneOf,
} from "../../src/app-api/device.js";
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
  phoneEvents(port, phone, { now, eventUrl: url });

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
      for (const e of events) expect(appEventSchema.parse(e)).toEqual(e);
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
      // Kept while its event's day could still come; once that is past, all of it is forgotten.
      await retentionPass(port, "2027-01-17T23:59:00.000Z");
      expect(await send(port, phone, "went")).toMatchObject({ result: "gone" });
      const later = "2027-01-19T00:07:00.000Z";
      await retentionPass(port, later);
      await retentionPass(port, later);
      const kept = stmt("SELECT entry_id FROM app_entry WHERE person_id = ?", ann);
      expect(await port.query(kept)).toEqual([]);
      // Sent again, it is over.
      const [again] = await saveFromPhone(port, phone, [{ entryId: "past", event: GIG }], later);
      expect(again).toMatchObject({ result: "refused", why: "over" });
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

    it("connected again, a phone finds what became of what it added, and doubles nothing", async () => {
      const port = await makePort();
      const ann = await person(port, "back-ann");
      const bob = await person(port, "back-bob");
      const first = await phoneFor(port, ann);
      for (const e of ["stands", "went", "changed"])
        await send(port, first, e, { ...GIG, title: e });
      const ids = new Map((await savedBy(port, ann)).map((r) => [String(r.title), String(r.id)]));
      const event = await followedEvent(port, ann, SAVED, ids.get("went") ?? "", T0);
      if (event === null) throw new Error("saved");
      await go(port, { personId: ann, event, now: T0 });
      await disconnectPhone(port, ann, first.id);
      const again = await phoneFor(port, ann);
      expect(again.id).not.toBe(first.id);
      expect(await stand(port, again)).toEqual(["changed", "stands"]);
      expect(await send(port, again, "went")).toEqual({ entryId: "went", result: "gone" });
      expect(await send(port, again, "changed", { ...GIG, title: "later" })).toMatchObject({
        result: "saved",
      });
      expect((await savedBy(port, ann)).map((r) => [r.title, r.id]).sort()).toEqual([
        ["later", ids.get("changed")],
        ["stands", ids.get("stands")],
      ]);
      // On another account it finds nothing, and its ids touch nothing of the first one's.
      const elsewhere = await phoneFor(port, bob);
      expect(await stand(port, elsewhere)).toEqual([]);
      for (const e of ["stands", "went"])
        await send(port, elsewhere, e, { ...GIG, title: "Bob's" });
      expect(await stand(port, elsewhere)).toEqual(["stands", "went"]);
      expect(await savedBy(port, ann)).toHaveLength(2);
      expect(await stand(port, again)).toEqual(["changed", "stands"]);
      expect(await send(port, again, "went")).toMatchObject({ result: "gone" });
    });

    it("an account's phones see each other's entries, and another person's are never theirs", async () => {
      const port = await makePort();
      const ann = await person(port, "own-ann");
      const bob = await person(port, "own-bob");
      const [one, two, bobs] = [
        await phoneFor(port, ann),
        await phoneFor(port, ann),
        await phoneFor(port, bob),
      ];
      await send(port, one, "e1", { ...GIG, title: "One" });
      await send(port, two, "e2", { ...GIG, title: "Two" });
      await send(port, bobs, "e1", { ...GIG, title: "Bob's" });
      expect(await stand(port, one)).toEqual(["e1", "e2"]);
      expect(await stand(port, two)).toEqual(["e1", "e2"]);
      expect(await stand(port, bobs)).toEqual(["e1"]);
      expect((await savedBy(port, ann)).map((r) => r.title).sort()).toEqual(["One", "Two"]);
      expect((await savedBy(port, bob)).map((r) => r.title)).toEqual(["Bob's"]);
    });

    it("one sent as yours is an event of yours at once, once, and no saved event (rc79 E3)", async () => {
      const port = await makePort();
      const ann = await person(port, "yours-ann");
      const phone = await phoneFor(port, ann);
      const yours = (entryId: string, event: object) => ({ entryId, event, as: "yours" as const });
      const page = "https://dentist.example/me";
      const dentist = { ...GIG, title: "Dentist", description: null, url: page };
      const day = { allDay: true, startLocal: "2027-02-01", endLocal: "2027-02-03", tzid: null };
      const all = [
        yours("e1", dentist),
        yours("e2", { ...GIG, ...day, title: "Trip", description: `See ${page}`, url: page }),
        { entryId: "e3", event: { ...GIG, title: "Perhaps" } },
        yours("e1", dentist),
        yours("e4", { ...GIG, startLocal: "2027-01-03T19:00", endLocal: "2027-01-03T20:00" }),
      ];
      const answer = await saveFromPhone(port, phone, all, T0);
      expect(answer.map((r) => r.result)).toEqual(["gone", "gone", "saved", "gone", "refused"]);
      const { events, saved } = await list(port, phone);
      expect(saved).toEqual([{ entryId: "e3" }]);
      expect(events.map((e) => [e.title, e.description, e.startLocal, e.endLocal])).toEqual([
        ["Dentist", page, "2027-01-16T19:00:00", "2027-01-16T22:00:00"],
        ["Trip", `See ${page}`, "2027-02-01", "2027-02-03"],
      ]);
      // As one added on the website: hers to change, alone on it, with its history begun.
      const made = await createEvent(port, {
        creatorId: ann,
        group: null,
        fields: { ...GIG, title: "Dentist", description: page },
        now: T0,
      });
      const row = (id: string) =>
        port.query(
          stmt(
            `SELECT e.revision, e.origin, e.owner_id, e.group_id, e.title, e.description,
                    e.location, e.all_day, e.start_local, e.end_local, e.tzid, e.rrule, e.status,
                    e.created_at, e.updated_at, e.retain_days, e.people_shown, e.verified_at,
                    p.person_id, p.edit_tier, p.visibility, p.response_kind, p.response_state,
                    l.revision AS logged, l.actor, l.source, l.diff
             FROM canonical_event e
               JOIN event_participation p ON p.canonical_event_id = e.id
               JOIN change_log l ON l.canonical_event_id = e.id
             WHERE e.id = ?`,
            id,
          ),
        );
      expect(await row(events[0]?.id ?? "")).toEqual(await row(made.id));

      // Sent again, however, it makes no second and changes nothing; a maybe stays one.
      const again = [
        yours("e1", { ...dentist, title: "Changed" }),
        { entryId: "e2", event: GIG },
        yours("e3", { ...GIG, title: "Perhaps" }),
      ];
      const second = await saveFromPhone(port, phone, again, T0);
      expect(second.map((r) => r.result)).toEqual(["gone", "gone", "saved"]);
      const after = await list(port, phone);
      expect(after.events.map((e) => e.title)).toEqual(["Dentist", "Dentist", "Trip"]);
      expect(after.saved).toEqual([{ entryId: "e3" }]);
    });

    it("two sendings of one of yours at once make one event", async () => {
      const port = await makePort();
      const ann = await person(port, "yours-race-ann");
      const phone = await phoneFor(port, ann);
      const one = [{ entryId: "e1", event: GIG, as: "yours" as const }];
      const results = await Promise.all([1, 2, 3].map(() => saveFromPhone(port, phone, one, T0)));
      expect(results.flat().map((r) => r.result)).toEqual(["gone", "gone", "gone"]);
      expect((await list(port, phone)).events).toHaveLength(1);
      // The entry is remembered while its event's day could still come, as any other.
      await retentionPass(port, "2027-01-16T23:59:00.000Z");
      expect((await saveFromPhone(port, phone, one, T0)).map((r) => r.result)).toEqual(["gone"]);
      expect((await list(port, phone)).events).toHaveLength(1);
    });

    it("the list says what you answered about coming, and nobody else's answer (rc79 E3)", async () => {
      const port = await makePort();
      const ann = await person(port, "coming-ann");
      const bob = await person(port, "coming-bob");
      const { id } = await createEvent(port, {
        creatorId: ann,
        group: null,
        fields: GIG,
        now: T0,
        people: [{ personId: bob, editTier: "view", visibility: "BUSY" }],
      });
      await port.batch([
        stmt("UPDATE event_participation SET attendance = 'maybe' WHERE person_id = ?", bob),
      ]);
      const [bobs] = (await list(port, await phoneFor(port, bob))).events;
      expect(bobs).toMatchObject({ id, title: "Busy", coming: "maybe" });
      const [anns] = (await list(port, await phoneFor(port, ann))).events;
      expect(anns).not.toHaveProperty("coming");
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
      // As events of theirs: no more for fifty than for one.
      calls = 0;
      statements = 0;
      const own = full((i) => ({ title: `own${i}` })).map((e) => ({
        entryId: `own-${e.entryId}`,
        event: e.event,
        as: "yours" as const,
      }));
      await saveFromPhone(counted, phone, own, T0);
      expect([calls, statements]).toEqual([3, 6]);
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
            `INSERT INTO app_entry (person_id, entry_id, keep_until)
             SELECT ?, ? || value, '2027-01-17' FROM json_each(?)`,
            ann,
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
