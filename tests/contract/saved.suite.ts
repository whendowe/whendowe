// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { type StoragePort, stmt } from "../../src/db/port.js";
import { ownBusy } from "../../src/feeds/busy.js";
import { removeSaved, SAVED, type SavedInput, saveEvent } from "../../src/following/saved.js";
import { followedEvent, savedAhead, whatsOn, whatsOnUntil } from "../../src/following/whats-on.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { eraseAccount } from "../../src/privacy/erasure.js";
import { exportPerson } from "../../src/privacy/export.js";
import { retentionPass } from "../../src/privacy/purge.js";

// Events saved from a page (DESIGN §10 rc61) on BOTH drivers: yours alone in What's on, the same
// page at the same start updated and never doubled, in your export, gone with your account and
// once over — and a pass with none over writes nothing.

const T0 = "2026-11-21T12:00:00.000Z";

const GIG: SavedInput = {
  title: "Gig",
  location: "Club",
  description: "Doors at seven",
  url: "https://www.venue.example/gig?id=1",
  allDay: false,
  startLocal: "2026-11-26T19:00",
  endLocal: "2026-11-26T22:00",
  tzid: "Europe/Prague",
};

const person = async (port: StoragePort, name: string) =>
  (await findOrCreatePerson(port, `saved-${name}@example.org`, { now: T0 })).id;

const save = (port: StoragePort, personId: string, over: Partial<SavedInput> = {}) =>
  saveEvent(port, { personId, event: { ...GIG, ...over }, now: T0 });

const count = async (port: StoragePort, personId: string) =>
  (await port.query(stmt("SELECT id FROM saved_event WHERE person_id = ?", personId))).length;

/** The same storage, counting what is written through it. */
function counting(port: StoragePort) {
  const seen = { writes: 0 };
  const writes = (sql: string) => !/^\s*SELECT\b/i.test(sql);
  const counted: StoragePort = {
    query: (s) => {
      if (writes(s.sql)) seen.writes += 1;
      return port.query(s);
    },
    batch: (list) => {
      seen.writes += list.filter((s) => writes(s.sql)).length;
      return port.batch(list);
    },
  };
  return { seen, counted };
}

export function runSavedContract(makePort: () => Promise<StoragePort>): void {
  describe("events saved from a page (rc61)", () => {
    it("is in the saver's What's on, and nobody else's; not busy", async () => {
      const port = await makePort();
      const ann = await person(port, "own-ann");
      const bob = await person(port, "own-bob");
      const id = await save(port, ann);
      const [on, ...more] = await whatsOn(port, ann, T0);
      expect(more).toEqual([]);
      expect(on).toMatchObject({
        calendarId: SAVED,
        uid: id,
        title: "Gig",
        location: "Club",
        description: "Doors at seven",
        url: "https://www.venue.example/gig?id=1",
        startUtc: "2026-11-26T18:00:00Z",
        endUtc: "2026-11-26T21:00:00Z",
        calendarName: "Saved · from venue.example",
        calendarUrl: null,
        colour: SAVED,
        clashes: false,
        going: null,
      });
      expect(await whatsOn(port, bob, T0)).toEqual([]);
      expect((await followedEvent(port, ann, SAVED, id ?? "", T0))?.title).toBe("Gig");
      expect(await followedEvent(port, bob, SAVED, id ?? "", T0)).toBeNull();
      const range = { from: "2026-11-20", to: "2026-11-30", tz: "UTC" };
      expect(await ownBusy(port, ann, range, T0)).toEqual([]);
      // Removing someone else's does nothing.
      await removeSaved(port, bob, id ?? "");
      expect(await count(port, ann)).toBe(1);
      await removeSaved(port, ann, id ?? "");
      expect(await whatsOn(port, ann, T0)).toEqual([]);
    });

    it("the same page at the same start again updates it; another start, person or no link adds", async () => {
      const port = await makePort();
      const ann = await person(port, "again-ann");
      const bob = await person(port, "again-bob");
      const first = await save(port, ann);
      const again = await save(port, ann, {
        title: "Gig, moved indoors",
        location: null,
        endLocal: "2026-11-26T23:00",
      });
      expect(again).toBe(first);
      expect(await whatsOn(port, ann, T0)).toMatchObject([
        { title: "Gig, moved indoors", location: null, endUtc: "2026-11-26T22:00:00Z" },
      ]);
      expect(await save(port, ann, { startLocal: "2026-11-26T18:00" })).not.toBe(first);
      expect(await save(port, bob)).not.toBe(first);
      expect(await count(port, ann)).toBe(2);
      await save(port, ann, { url: null });
      await save(port, ann, { url: null });
      expect(await count(port, ann)).toBe(4);
      expect(await count(port, bob)).toBe(1);
    });

    it("what What's on leaves out as too far ahead is listed ahead, by its own instant", async () => {
      const port = await makePort();
      const ann = await person(port, "ahead-ann");
      const bob = await person(port, "ahead-bob");
      const until = whatsOnUntil(T0); // 2027-01-01T00:00Z
      const at = (title: string, startLocal: string, endLocal: string, tzid: string | null) =>
        save(port, ann, { title, startLocal, endLocal, tzid, allDay: tzid === null });
      await at("later", "2027-06-01T10:00", "2027-06-01T11:00", "Europe/Prague");
      // 00:30 in Prague on the 1st is still the 31st in UTC; 20:00 in New York is the 1st.
      await at("prague", "2027-01-01T00:30", "2027-01-01T02:00", "Europe/Prague");
      await at("new york", "2026-12-31T20:00", "2026-12-31T22:00", "America/New_York");
      await at("eve", "2026-12-31", "2027-01-01", null);
      await at("day one", "2027-01-01", "2027-01-02", null);
      await save(port, bob, { startLocal: "2027-06-01T10:00", endLocal: "2027-06-01T11:00" });
      const on = await whatsOn(port, ann, T0, { until });
      expect(on.map((e) => e.title)).toEqual(["eve", "prague"]);
      const ahead = await savedAhead(port, ann, until);
      expect(ahead.map((e) => e.title)).toEqual(["new york", "day one", "later"]);
    });

    it("keeps an http: or https: link and no other, and nothing already over", async () => {
      const port = await makePort();
      const ann = await person(port, "link-ann");
      for (const url of ["javascript:alert(1)", "data:text/html,x", "ftp://x.example/", "junk"]) {
        const id = await save(port, ann, { url });
        expect((await followedEvent(port, ann, SAVED, id ?? "", T0))?.url).toBeNull();
      }
      const kept = await save(port, ann, { url: "http://x.example/a" });
      expect((await followedEvent(port, ann, SAVED, kept ?? "", T0))?.url).toBe(
        "http://x.example/a",
      );
      const was = await count(port, ann);
      const over = { startLocal: "2026-11-21T10:00", endLocal: "2026-11-21T13:00" };
      expect(await save(port, ann, over)).toBeNull();
      expect(await count(port, ann)).toBe(was);
      // An hour later in Prague it isn't over yet.
      expect(await save(port, ann, { ...over, endLocal: "2026-11-21T13:01" })).not.toBeNull();
      await expect(save(port, ann, { title: " " })).rejects.toThrow();
      await expect(save(port, ann, { tzid: "Mars/Base" })).rejects.toThrow();
      await expect(save(port, ann, { description: "x".repeat(2001) })).rejects.toThrow();
    });

    it("is in your export, not anyone else's, and goes with your account", async () => {
      const port = await makePort();
      const ann = await person(port, "gone-ann");
      const bob = await person(port, "gone-bob");
      await save(port, ann);
      await save(port, bob, { title: "Bob's" });
      expect((await exportPerson(port, ann, T0)).events_you_saved).toEqual([
        {
          title: "Gig",
          description: "Doors at seven",
          location: "Club",
          link: "https://www.venue.example/gig?id=1",
          all_day: false,
          start: "2026-11-26T19:00:00",
          end: "2026-11-26T22:00:00",
          time_zone: "Europe/Prague",
          saved_at: T0,
        },
      ]);
      await eraseAccount(port, ann, { now: T0 });
      expect(await count(port, ann)).toBe(0);
      expect(await count(port, bob)).toBe(1);
    });

    it("goes once over, a day's margin for zones; until then the pass writes nothing", async () => {
      const port = await makePort();
      const ann = await person(port, "purge-ann");
      // Anything else due by then in a shared database goes first.
      await retentionPass(port, "2026-11-27T23:59:00.000Z");
      await save(port, ann);
      // All day on the 26th: its end is the 27th, and it is over as the gig is.
      const day = { allDay: true, startLocal: "2026-11-26", endLocal: "2026-11-27", tzid: null };
      await save(port, ann, day);
      const { seen, counted } = counting(port);
      expect((await retentionPass(counted, "2026-11-27T23:59:00.000Z")).sweeps).toBe(0);
      expect(seen.writes).toBe(0);
      expect(await count(port, ann)).toBe(2);
      expect((await retentionPass(counted, "2026-11-28T00:00:00.000Z")).sweeps).toBe(1);
      expect(await count(port, ann)).toBe(0);
    });
  });
}
