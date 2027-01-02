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
  setCancelled,
} from "../../src/events/event.js";
import { acknowledge, listRequests, SIGNED_IN } from "../../src/events/response.js";
import { MAX_SKIPPED, nextDates, setSkipped } from "../../src/events/skip.js";
import { ownBusy } from "../../src/feeds/busy.js";
import { feedEntries } from "../../src/feeds/feed.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { exportPerson } from "../../src/privacy/export.js";

// Skipping one date of a series (DESIGN §10 rc79) on BOTH drivers: it leans on SQLite's JSON
// functions and on changes() in one batch, which must not differ between them.

const NOW = "2101-11-01T10:00:00.000Z"; // a Tuesday; the class is on Thursdays

const CLASS: EventFieldsInput = {
  title: "Class",
  description: null,
  location: null,
  allDay: false,
  startLocal: "2101-11-03T19:00",
  endLocal: "2101-11-03T21:00",
  tzid: "Europe/Prague",
  rrule: "FREQ=WEEKLY",
};

async function setUp(
  makePort: () => Promise<StoragePort>,
  tag: string,
  fields: EventFieldsInput = CLASS,
) {
  const port = await makePort();
  const ann = await findOrCreatePerson(port, `skip-ann-${tag}@example.org`, { now: NOW });
  const bea = await findOrCreatePerson(port, `skip-bea-${tag}@example.org`, { now: NOW });
  const { id } = await createEvent(port, {
    creatorId: ann.id,
    group: null,
    fields,
    people: [{ personId: bea.id, editTier: "view", visibility: "FULL" }],
    requests: new Map([[bea.id, "ack"]]),
    now: NOW,
  });
  const access = async (personId = ann.id): Promise<EventAccess> => {
    const a = await findEventForParticipant(port, id, personId);
    if (a === null) throw new Error("access");
    return a;
  };
  return {
    port,
    ann: ann.id,
    bea: bea.id,
    access,
    set: async (day: string, skipped = true, as = ann.id) =>
      setSkipped(port, await access(as), { day, skipped, now: NOW }),
    edit: async (change: Partial<EventFieldsInput>) =>
      editEvent(port, await access(), {
        fields: { ...fields, ...change },
        actorId: ann.id,
        now: NOW,
      }),
    /** The next dates, "-" before a skipped one. */
    dates: async (on = 3) =>
      nextDates((await access()).event, NOW, on).map((d) => `${d.skipped ? "-" : ""}${d.day}`),
  };
}

export function runSkipContract(makePort: () => Promise<StoragePort>): void {
  describe("skipping one date (rc79)", () => {
    it("is a revision in the history, asks those who agreed again, and is undone by Put back", async () => {
      const t = await setUp(makePort, "once");
      await acknowledge(t.port, await t.access(t.bea), { arrival: SIGNED_IN, now: NOW });
      expect(await t.set("2101-11-10")).toBe("done");
      const { event } = await t.access();
      expect(event).toMatchObject({ revision: 2, exdates: ["2101-11-10T19:00:00"] });
      expect(await t.dates()).toEqual(["2101-11-03", "-2101-11-10", "2101-11-17", "2101-11-24"]);
      const [latest] = await listHistory(t.port, await t.access(t.bea));
      expect(latest).toMatchObject({
        actorId: t.ann,
        change: { skipped: { before: null, after: "2101-11-10" } },
      });
      expect((await listRequests(t.port, await t.access()))[0]?.state).toBe("reack");

      expect(await t.set("2101-11-10", false)).toBe("done");
      expect((await t.access()).event).toMatchObject({ revision: 3, exdates: [] });
      expect((await listHistory(t.port, await t.access()))[0]?.change).toEqual({
        skipped: { before: "2101-11-10", after: null },
      });
    });

    it("changes nothing else of the event: its emoji and its words stay (rc84)", async () => {
      const t = await setUp(makePort, "emoji", { ...CLASS, emoji: "🧗", location: "Hall 2" });
      const { exdates: _, revision: __, updatedAt: ___, ...before } = (await t.access()).event;
      expect(before.emoji).toBe("🧗");
      for (const skipped of [true, false]) {
        expect(await t.set("2101-11-10", skipped)).toBe("done");
        expect((await t.access()).event).toMatchObject(before);
      }
    });

    it("asked for twice, even from a page drawn before, changes one thing once", async () => {
      const t = await setUp(makePort, "twice");
      const stale = await t.access();
      const again = (day: string, skipped: boolean) =>
        setSkipped(t.port, stale, { day, skipped, now: NOW });
      for (let i = 0; i < 2; i++) expect(await again("2101-11-10", true)).toBe("done");
      // Two editors with the same page, and a date each: both are skipped.
      expect(await again("2101-11-17", true)).toBe("done");
      expect((await t.access()).event).toMatchObject({
        revision: 3,
        exdates: ["2101-11-10T19:00:00", "2101-11-17T19:00:00"],
      });
      for (let i = 0; i < 2; i++) expect(await t.set("2101-11-10", false)).toBe("done");
      expect((await t.access()).event).toMatchObject({
        revision: 4,
        exdates: ["2101-11-17T19:00:00"],
      });
      expect(await listHistory(t.port, await t.access())).toHaveLength(4);
    });

    it("only whoever may change it, only a date of it to come, and only while it is on", async () => {
      const t = await setUp(makePort, "refused");
      expect(await t.set("2101-11-10", true, t.bea)).toBe("forbidden");
      for (const day of ["2101-11-11", "2101-10-27", "2101-02-30", "", "2101-11-10T19:00"])
        expect(await t.set(day), day).toBe("invalid");
      const stale = await t.access();
      await setCancelled(t.port, stale, { cancelled: true, now: NOW });
      expect(await t.set("2101-11-10")).toBe("closed");
      const meanwhile = { day: "2101-11-10", skipped: true, now: NOW };
      expect(await setSkipped(t.port, stale, meanwhile)).toBe("closed");
      expect((await t.access()).event).toMatchObject({ revision: 2, exdates: [] });
      const once = await setUp(makePort, "single", { ...CLASS, rrule: null });
      expect(await once.set("2101-11-03")).toBe("invalid");
    });

    it("a series given another hour, zone or length keeps its skips; its days whole, too", async () => {
      const t = await setUp(makePort, "moved");
      await t.set("2101-11-10");
      await t.edit({ startLocal: "2101-11-03T20:30", endLocal: "2101-11-03T22:00" });
      expect((await t.access()).event.exdates).toEqual(["2101-11-10T20:30:00"]);
      await t.edit({ tzid: "America/New_York" });
      expect(await t.dates(2)).toEqual(["2101-11-03", "-2101-11-10", "2101-11-17"]);
      await t.edit({
        allDay: true,
        startLocal: "2101-11-03",
        endLocal: "2101-11-04",
        tzid: null,
      });
      expect(await t.dates(2)).toEqual(["2101-11-03", "-2101-11-10", "2101-11-17"]);
      // And it is put back by its day, whatever the hour was when it was skipped.
      expect(await t.set("2101-11-10", false)).toBe("done");
      expect((await t.access()).event.exdates).toEqual([]);
    });

    it("moved to another weekday, a skip does nothing, and counts again when it moves back", async () => {
      const t = await setUp(makePort, "weekday");
      await t.set("2101-11-10");
      await t.edit({ startLocal: "2101-11-04T19:00", endLocal: "2101-11-04T21:00" });
      expect(await t.dates(2)).toEqual(["2101-11-04", "2101-11-11"]);
      await t.edit({ rrule: null });
      expect((await t.access()).event.exdates).toEqual([]);
      await t.edit({});
      expect(await t.dates(2)).toEqual(["2101-11-03", "-2101-11-10", "2101-11-17"]);
    });

    it("cancelled and restored, it has the same dates skipped; the last of a count can be one", async () => {
      const t = await setUp(makePort, "restored", { ...CLASS, rrule: "FREQ=WEEKLY;COUNT=3" });
      await t.set("2101-11-17");
      await setCancelled(t.port, await t.access(), { cancelled: true, now: NOW });
      await setCancelled(t.port, await t.access(), { cancelled: false, now: NOW });
      // A skipped date isn't made up for at the end.
      expect(await t.dates(9)).toEqual(["2101-11-03", "2101-11-10", "-2101-11-17"]);
    });

    it("takes its date out of feeds and busy times of everyone on it, and is in the export", async () => {
      const t = await setUp(makePort, "readers");
      await t.set("2101-11-10");
      for (const personId of [t.ann, t.bea]) {
        const scope = { personId, groupId: null, ownCalendar: true };
        const [entry] = await feedEntries(t.port, scope, { now: NOW, eventUrl: () => "" });
        expect(entry?.exdates).toEqual(["2101-11-10T19:00:00"]);
        const query = { from: "2101-11-01", to: "2101-11-20", tz: "Europe/Prague" };
        expect(await ownBusy(t.port, personId, query, NOW)).toEqual(
          ["2101-11-03", "2101-11-17"].map((d) => ({
            allDay: false,
            start: `${d}T19:00`,
            end: `${d}T21:00`,
          })),
        );
        const { events } = await exportPerson(t.port, personId, NOW);
        expect(events[0]).toMatchObject({ repeats: "FREQ=WEEKLY", skipped: ["2101-11-10"] });
      }
    });

    it("has an end", async () => {
      const t = await setUp(makePort, "full", { ...CLASS, rrule: "FREQ=DAILY" });
      const day = (n: number) =>
        new Date(Date.parse("2101-11-03") + n * 86_400_000).toISOString().slice(0, 10);
      const many = Array.from({ length: MAX_SKIPPED }, (_, n) => `${day(n)}T19:00:00`);
      const { event } = await t.access();
      await t.port.batch([
        {
          sql: "UPDATE canonical_event SET exdates = ? WHERE id = ?",
          params: [JSON.stringify(many), event.id],
        },
      ]);
      expect(await t.set(day(MAX_SKIPPED))).toBe("full");
      expect(await t.set(day(0), false)).toBe("done");
      expect(await t.set(day(MAX_SKIPPED))).toBe("done");
      // Put back, then all the others skipped, and the next that is on is still found.
      expect(await t.dates(2)).toHaveLength(MAX_SKIPPED + 2);
    });
  });
}
