// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { appEvents } from "../../src/app-api/events.js";
import { stmt } from "../../src/db/port.js";
import { eventsAhead, eventsBetween, nextFirst, splitEvents } from "../../src/events/day-list.js";
import { createEvent, findEventForParticipant } from "../../src/events/event.js";
import { feedEntries } from "../../src/feeds/feed.js";
import { serializeFeed } from "../../src/feeds/ics.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { exportPerson } from "../../src/privacy/export.js";
import { toGoogleEvent } from "../../src/providers/google-event.js";
import { fieldsHash, projectEntry } from "../../src/reconcile/project.js";
import { exdatesOf } from "../../src/recurrence.js";
import { addAccount, browser } from "../property/one-browser.js";

// A skipped date of what repeats (DESIGN §10 rc79) is left out by everything that reads a series.

const NOW = "2101-11-01T10:00:00.000Z"; // a Tuesday; the class is on Thursdays

async function setUp(allDay = false) {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const ann = await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW });
  const { id } = await createEvent(b.storage, {
    creatorId: ann.id,
    group: null,
    fields: {
      title: "Class",
      description: null,
      location: null,
      allDay,
      startLocal: allDay ? "2101-11-03" : "2101-11-03T19:00",
      endLocal: allDay ? "2101-11-04" : "2101-11-03T21:00",
      tzid: allDay ? null : "Europe/Prague",
      rrule: "FREQ=WEEKLY",
    },
    now: NOW,
  });
  return {
    b,
    ann: ann.id,
    /** These days, and no others, are skipped. */
    skip: (...days: string[]) =>
      b.storage.query(
        stmt(
          "UPDATE canonical_event SET exdates = ? WHERE id = ?",
          JSON.stringify(days.map((d) => `${d}T${allDay ? "00" : "19"}:00:00`)),
          id,
        ),
      ),
    access: async () => {
      const a = await findEventForParticipant(b.storage, id, ann.id);
      if (a === null) throw new Error("access");
      return a;
    },
    entry: async () => {
      const [e] = await feedEntries(
        b.storage,
        { personId: ann.id, groupId: null },
        { now: NOW, eventUrl: () => "https://whendowe.example/events/x" },
      );
      if (e === undefined) throw new Error("entry");
      return e;
    },
  };
}

it("home, a group's list, the year and the calendars leave the date out", async () => {
  const { b, skip, access } = await setUp();
  await skip("2101-11-03");
  const events = [await access()];
  const days = (rows: readonly { readonly when: { readonly startLocal: string } }[]) =>
    rows.map((r) => r.when.startLocal.slice(0, 10));
  expect(days(splitEvents(events, NOW).soon)).toEqual(["2101-11-10"]);
  expect(days(eventsBetween(events, "2101-11-01", "2101-11-20"))).toEqual([
    "2101-11-10",
    "2101-11-17",
  ]);
  expect(nextFirst(events, NOW).next?.when.startLocal).toBe("2101-11-10T19:00:00");
  expect(eventsAhead(events, NOW).months[0]).toMatchObject({ dates: 2 });
  await skip("2101-11-03", "2101-11-17");
  expect(eventsAhead([await access()], NOW).months[0]).toMatchObject({ dates: 1 });
  const list = await (await b.request("/")).text();
  expect(list).toMatch(/<h2 class="day"[^>]*>Thu\w* <span class="n">10<\/span> Nov/);
  // In the calendar every day can be picked: the skipped one has nothing on it.
  expect(list.split(/<span class="n">3<\/span> Nov/).slice(1)).toEqual([
    expect.stringMatching(/^[^<]*<\/h2><p class="muted">Nothing on this day\./),
  ]);
});

it("feeds, Google's copy and the phone are told which dates are out, as each start is written", async () => {
  const timed = await setUp();
  const before = projectEntry(await timed.entry());
  // Nothing skipped: the copy is what it was before rc79, so none is written again for it.
  expect(before).not.toHaveProperty("exdates");
  await timed.skip("2101-11-10");
  const whole = await setUp(true);
  await whole.skip("2101-11-10");
  for (const [t, line, removed] of [
    [timed, "EXDATE;TZID=Europe/Prague:21011110T190000", "2101-11-10T19:00:00"],
    [whole, "EXDATE;VALUE=DATE:21011110", "2101-11-10"],
  ] as const) {
    const entry = await t.entry();
    const feed = serializeFeed({ name: "x", host: "whendowe.example", entries: [entry], now: NOW });
    expect(feed).toContain(`RRULE:FREQ=WEEKLY\r\n${line}\r\n`);
    const fields = projectEntry(entry);
    expect(toGoogleEvent(fields, { canonicalUid: "x" }).recurrence).toEqual([
      "RRULE:FREQ=WEEKLY",
      line,
    ]);
    expect(await fieldsHash(fields)).not.toBe(
      await fieldsHash(projectEntry({ ...entry, exdates: [] })),
    );
    expect(appEvents([entry])[0]?.removed).toEqual([removed]);
  }
});

it("the export says which days of it are skipped", async () => {
  const { b, ann, skip } = await setUp();
  const exported = async () => (await exportPerson(b.storage, ann, NOW)).events;
  expect(await exported()).toMatchObject([{ repeats: "FREQ=WEEKLY", skipped: [] }]);
  await skip("2101-11-10");
  expect(await exported()).toMatchObject([{ repeats: "FREQ=WEEKLY", skipped: ["2101-11-10"] }]);
});

it("what is stored oddly skips nothing, and a single event has nothing skipped", () => {
  const weekly = { startLocal: "2101-11-03T19:00", rrule: "FREQ=WEEKLY" };
  for (const odd of ["", "{}", '["soon"]', "[1]"]) expect(exdatesOf(odd, weekly)).toEqual([]);
  const stored = '["2101-11-10T08:00:00","2101-11-10T19:00:00"]';
  expect(exdatesOf(stored, weekly)).toEqual(["2101-11-10T19:00:00"]);
  expect(exdatesOf(stored, { ...weekly, rrule: null })).toEqual([]);
});
