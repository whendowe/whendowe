// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { nextFirst } from "../../src/events/day-list.js";
import {
  createEvent,
  findEventForParticipant,
  listGroupEvents,
  setCancelled,
} from "../../src/events/event.js";
import { setAttendance } from "../../src/events/response.js";
import { createGroup, findGroupForMember } from "../../src/people/group.js";
import { acceptInvite, createInvite, type Visibility } from "../../src/people/invite.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { GROUPS_PATH } from "../../src/web/routes/groups.js";
import { addAccount, type Browser, browser, written } from "../property/one-browser.js";

// A group's page answers "when do we meet next?" (rc78): what is next is said large, then the
// others to come, a series at its next date, then the past, folded, newest first.

const NOW = "2026-11-21T12:00:00.000Z"; // a Saturday, 13:00 in Prague

interface Made {
  readonly rrule?: string;
  readonly location?: string;
  readonly allDay?: boolean;
  readonly tzid?: string;
}

/** Ann's group, with bob@example.org in it when a visibility is given; Ann signed in. */
async function table(bob: Visibility | null = null, now = NOW) {
  const b = await browser({ now: () => now });
  await addAccount(b, "ann@example.org");
  const ann = (await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW })).id;
  const { id } = await createGroup(b.storage, { name: "Table", creatorId: ann, now: NOW });
  const mine = async () => {
    const m = await findGroupForMember(b.storage, id, ann);
    if (m === null) throw new Error("Ann isn't in her group");
    return m;
  };
  if (bob !== null) {
    const invite = await createInvite(b.storage, await mine(), {
      email: "bob@example.org",
      invitedBy: ann,
      editTier: "view",
      visibility: bob,
      now: NOW,
    });
    if (!invite.ok) throw new Error(invite.reason);
    await acceptInvite(b.storage, invite.token, NOW);
  }
  const make = async (title: string, startLocal: string, endLocal: string, more: Made = {}) =>
    createEvent(b.storage, {
      creatorId: ann,
      group: await mine(),
      fields: {
        title,
        description: null,
        location: more.location ?? null,
        allDay: more.allDay ?? false,
        startLocal,
        endLocal,
        tzid: more.allDay === true ? null : (more.tzid ?? "Europe/Prague"),
        ...(more.rrule === undefined ? {} : { rrule: more.rrule }),
      },
      now: NOW,
    });
  const access = async (eventId: string, personId = ann) => {
    const a = await findEventForParticipant(b.storage, eventId, personId);
    if (a === null) throw new Error("not on it");
    return a;
  };
  const placed = async () => nextFirst(await listGroupEvents(b.storage, await mine(), ann), NOW);
  return { b, at: `${GROUPS_PATH}/${id}`, make, access, placed };
}

const listOf = (text: string) =>
  text.slice(text.indexOf('<div data-view="list"'), text.indexOf('<div data-view="calendar"'));
const list = async (b: Browser, path: string) =>
  listOf(written(await (await b.request(path)).text()));
/** The part that says what is next, or "" without one. */
const nextOf = (text: string) => /<div class="next">.*?<\/div>/s.exec(text)?.[0] ?? "";
const titles = (text: string) =>
  [...text.matchAll(/<a href="\/events\/[0-9a-f-]{36}">([^<]+)<\/a>/g)]
    .map((m) => m[1])
    .filter((t) => t !== "Answer");

it("says what is next, then the others in order, then the past, newest first and folded", async () => {
  const { b, at, make } = await table();
  await make("Long ago", "2025-03-05T19:00", "2025-03-05T21:00");
  await make("Last week", "2026-11-14T19:00", "2026-11-14T21:00");
  await make("Dinner", "2026-11-24T19:00", "2026-11-24T21:00", { location: "Ann's & Bo's" });
  await make("Party", "2026-12-30T19:00", "2026-12-30T22:00");
  const before = b.writes;
  const text = await list(b, at);
  expect(b.writes).toBe(before);
  expect(titles(text)).toEqual(["Dinner", "Party", "Last week", "Long ago"]);
  const next = nextOf(text);
  expect(next).toContain('<h2 class="day">Next · Tuesday <span class="n">24</span> November</h2>');
  expect(next).toContain("<p>19:00–21:00</p>");
  expect(next).toContain("<p>📍 Ann&#39;s &amp; Bo&#39;s</p>");
  expect(text).toContain('<h2 class="day">Also coming up</h2><ul class="one"><li>');
  expect(text).toMatch(/<details><summary>Past \(2\)<\/summary><ul><li>.*>Last week</s);
  // Another year's is said.
  expect(text).toContain("Wed 5 Mar 2025, 19:00–21:00");
});

it("says whether you're coming, with a way to answer until you have", async () => {
  const { b, at, make, access } = await table();
  const { id } = await make("Dinner", "2026-11-24T19:00", "2026-11-24T21:00");
  expect(nextOf(await list(b, at))).toContain(
    `<p>Are you coming? <strong class="attn small">Not answered</strong> <a href="/events/${id}">Answer</a></p>`,
  );
  await setAttendance(b.storage, await access(id), {
    attendance: "going",
    now: NOW,
    arrival: null,
  });
  const next = nextOf(await list(b, at));
  expect(next).toContain("<p>You&#39;re going</p>");
  expect(next).not.toContain("Answer");
});

it("puts a series at its next date, however long ago it began; one that ended is past", async () => {
  const { b, at, make } = await table();
  await make("Pottery", "2024-01-03T18:00", "2024-01-03T20:00", { rrule: "FREQ=WEEKLY" });
  await make("Course", "2026-01-07T18:00", "2026-01-07T20:00", { rrule: "FREQ=WEEKLY;COUNT=3" });
  await make("Dinner", "2026-11-24T19:00", "2026-11-24T21:00");
  await make("Rent", "2026-01-31T09:00", "2026-01-31T10:00", { rrule: "FREQ=YEARLY" });
  const text = await list(b, at);
  expect(titles(text)).toEqual(["Dinner", "Pottery", "Rent", "Course"]);
  expect(text).toContain(
    '>Pottery</a> <span class="muted">· Wed 25 Nov, 18:00–20:00 · ↻ Every week</span></li>',
  );
  expect(text).toContain("· Sun 31 Jan 2027, 09:00–10:00 · ↻ Every year");
  expect(text).toContain("Past (1)");
});

it("has what is going on now as now, not past, and today's by its own day", async () => {
  const { b, at, make, placed } = await table();
  // 13:00 in Prague: one half over, one that ended an hour ago.
  await make("Lunch", "2026-11-21T12:30", "2026-11-21T14:00");
  await make("Breakfast", "2026-11-21T09:00", "2026-11-21T12:00");
  await make("Supper", "2026-11-21T19:00", "2026-11-21T21:00");
  const { next, others, past } = await placed();
  expect(next?.access.event.title).toBe("Lunch");
  expect(others.map((r) => r.access.event.title)).toEqual(["Supper"]);
  expect(past.map((a) => a.event.title)).toEqual(["Breakfast"]);
  expect(nextOf(await list(b, at))).toContain(
    '<h2 class="day">On now · Today · Saturday <span class="n">21</span> November</h2>',
  );
});

it("says all the days of one that goes on for several, on now or not begun", async () => {
  const camping = await table();
  await camping.make("Camp", "2026-11-20", "2026-11-23", { allDay: true });
  const now = nextOf(await list(camping.b, camping.at));
  expect(now).toContain("On now · Today · Saturday");
  expect(now).toContain("<p>Fri 20 Nov – Sun 22 Nov</p>");

  const today = await table();
  await today.make("Birthday", "2026-11-21", "2026-11-22", { allDay: true });
  const day = nextOf(await list(today.b, today.at));
  expect(day).toContain("Next · Today · Saturday");
  expect(day).toContain("<p>All day</p>");
});

it("says the year of what is next when it is another one", async () => {
  const { b, at, make } = await table();
  await make("Kickoff", "2027-01-08T19:00", "2027-01-08T21:00");
  expect(nextOf(await list(b, at))).toContain(
    'Next · Friday <span class="n">8</span> January 2027</h2>',
  );
});

it("lists many others by month, with the year where it changes", async () => {
  const { b, at, make } = await table();
  const days = ["11-24", "11-27", "12-04", "12-11", "12-18"];
  for (const d of days) await make(`On ${d}`, `2026-${d}T19:00`, `2026-${d}T21:00`);
  await make("Kickoff", "2027-01-08T19:00", "2027-01-08T21:00");
  const five = await list(b, at);
  expect(five).toContain("Also coming up");
  expect(five).toContain("Fri 8 Jan 2027, 19:00–21:00");

  await make("Finale", "2027-01-29T19:00", "2027-01-29T21:00");
  const six = await list(b, at);
  expect(six).not.toContain("Also coming up");
  expect(
    [...six.matchAll(/<h2 class="day">([A-Z][a-z]+(?: \d{4})?)<\/h2>/g)].map((m) => m[1]),
  ).toEqual(["November", "December", "January 2027"]);
  expect(titles(six)).toEqual([...days.map((d) => `On ${d}`), "Kickoff", "Finale"]);
});

it("says a cancelled one is, in its place, and never as what is next", async () => {
  const { b, at, make, access } = await table();
  const { id } = await make("Off", "2026-11-22T19:00", "2026-11-22T21:00");
  await setCancelled(b.storage, await access(id), { cancelled: true, now: NOW });
  const alone = await list(b, at);
  expect(alone).toContain("Nothing coming up.");
  expect(alone).toContain('<h2 class="day">No longer on</h2>');
  expect(nextOf(alone)).toBe("");

  await make("Dinner", "2026-11-24T19:00", "2026-11-24T21:00");
  const text = await list(b, at);
  expect(nextOf(text)).toContain(">Dinner</a>");
  expect(text).toContain('><s>Off</s></a> <span class="muted">(cancelled)</span>');
});

it("with nothing to come says so and what a member can do, and keeps the past", async () => {
  const { b, at, make } = await table();
  await make("Last week", "2026-11-14T19:00", "2026-11-14T21:00");
  const text = await list(b, at);
  expect(text).toContain(
    `<p class="muted">Nothing coming up. <strong>Ask Table when</strong>, below, to find a day, or add a <a href="${at}/events/new">new event</a>.</p>`,
  );
  expect(text).not.toContain('class="day"');
  expect(text).toContain("Past (1)");
});

it("lists the latest hundred past ones, and links to the calendar for the rest", async () => {
  const { b, at, make } = await table();
  for (let n = 0; n < 101; n++) {
    const day = new Date(Date.UTC(2024, 0, 1 + 7 * n)).toISOString().slice(0, 10);
    await make(`Week ${n}`, `${day}T19:00`, `${day}T21:00`);
  }
  const text = await list(b, at);
  expect(text).toContain("Past (101)");
  expect(titles(text)).toHaveLength(100);
  expect(titles(text)[0]).toBe("Week 100");
  expect(text).not.toContain(">Week 0<");
  expect(text).toContain(`<a href="${at}?view=calendar&m=2024-01">The calendar</a>`);
});

it("shows a member who sees only busy time no title and no place", async () => {
  const { b, at, make } = await table("BUSY");
  await make("Secret supper", "2026-11-25T19:00", "2026-11-25T21:00", { location: "The cellar" });
  expect(nextOf(await list(b, at))).toContain("The cellar");
  const bob = b.another();
  await addAccount(bob, "bob@example.org");
  const text = written(await (await bob.request(at)).text());
  expect(nextOf(listOf(text))).toContain(">Busy</a>");
  expect(nextOf(listOf(text))).toContain("<p>19:00–21:00</p>");
  expect(text).not.toContain("Secret supper");
  expect(text).not.toContain("The cellar");
});

it("goes by the day it is where the group's events are, before UTC has it", async () => {
  // 00:30 on New Year's Day in Prague.
  const { b, at, make } = await table(null, "2026-12-31T23:30:00.000Z");
  await make("Old year", "2026-12-31", "2027-01-01", { allDay: true });
  await make("New year", "2027-01-01", "2027-01-02", { allDay: true });
  await make("Dinner", "2027-01-05T19:00", "2027-01-05T21:00");
  const text = await list(b, at);
  expect(titles(text)).toEqual(["New year", "Dinner", "Old year"]);
  // Today, and of this year.
  expect(nextOf(text)).toContain(
    '<h2 class="day">Next · Today · Friday <span class="n">1</span> January</h2>',
  );
});

it("names the clock of a time on another, where it is next and in the rows", async () => {
  const { b, at, make } = await table();
  const tzid = "America/New_York";
  await make("Call", "2026-11-23T10:00", "2026-11-23T11:00", { tzid });
  await make("Dinner", "2026-11-24T19:00", "2026-11-24T21:00");
  await make("Lunch", "2026-11-25T12:00", "2026-11-25T13:00");
  await make("Party", "2026-11-27T19:00", "2026-11-27T23:00");
  await make("Launch", "2026-11-26T10:00", "2026-11-26T11:00", { tzid });
  const text = await list(b, at);
  expect(nextOf(text)).toContain("<p>10:00–11:00 (New York time)</p>");
  expect(text).toContain("Thu 26 Nov, 10:00–11:00 (New York time)");
  expect(text).toContain("Tue 24 Nov, 19:00–21:00</span>");
  expect((await (await b.request(at)).text()).split("data-clock>")).toHaveLength(2);
});
