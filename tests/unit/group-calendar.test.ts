// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { createEvent } from "../../src/events/event.js";
import { createGroup, findGroupForMember } from "../../src/people/group.js";
import { acceptInvite, createInvite, type Visibility } from "../../src/people/invite.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { GROUPS_PATH } from "../../src/web/routes/groups.js";
import { addAccount, type Browser, browser, written } from "../property/one-browser.js";

// A calendar beside the list on a group's page (DESIGN §10 rc72, C3): the group's events by
// month, exactly those the list has for this viewer, at their own tier. The list is the default;
// the icons, days and months are plain links to the group's page. GETs write nothing.

const NOW = "2026-11-21T12:00:00.000Z"; // a Saturday; its week began Monday 16 November

/** Ann's group with `member` in it at `visibility`, and Ann signed in. */
async function table(member: string, visibility: Visibility) {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const ann = (await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW })).id;
  const { id } = await createGroup(b.storage, { name: "Table", creatorId: ann, now: NOW });
  const mine = async () => {
    const m = await findGroupForMember(b.storage, id, ann);
    if (m === null) throw new Error("Ann isn't in her group");
    return m;
  };
  const invite = await createInvite(b.storage, await mine(), {
    email: member,
    invitedBy: ann,
    editTier: "view",
    visibility,
    now: NOW,
  });
  if (!invite.ok) throw new Error(invite.reason);
  const make = async (
    title: string,
    startLocal: string,
    endLocal: string,
    more: { rrule?: string; shared?: boolean } = {},
  ) =>
    createEvent(b.storage, {
      creatorId: ann,
      group: more.shared === false ? null : await mine(),
      fields: {
        title,
        description: null,
        location: null,
        allDay: false,
        startLocal,
        endLocal,
        tzid: "Europe/Prague",
        ...(more.rrule === undefined ? {} : { rrule: more.rrule }),
      },
      now: NOW,
    });
  const joins = () => acceptInvite(b.storage, invite.token, NOW);
  return { b, at: `${GROUPS_PATH}/${id}`, make, joins };
}

const page = async (b: Browser, path: string) => written(await (await b.request(path)).text());
/** The calendar's half of the page. */
const calendarOf = (text: string) => text.slice(text.indexOf('<div data-view="calendar"'));

it("lists by default; the icons beside the events' heading link to each view, writing nothing", async () => {
  const { b, at, make } = await table("bob@example.org", "FULL");
  await make("Dinner", "2026-11-21T19:00", "2026-11-21T21:00");
  const before = b.writes;
  const text = await page(b, at);
  expect(text).toContain(
    `<div data-views="groupView"><div class="titled"><h2>Events with these people</h2><div class="views" role="group" aria-label="View"><a href="${at}" data-show="list" aria-current="true">`,
  );
  expect(text).toContain(
    `<a href="${at}?view=calendar" data-show="calendar" aria-current="false">`,
  );
  expect(text).toContain('<div data-view="list"><div class="next">');
  expect(text).toContain('<div data-view="calendar" hidden><div class="calbox"><div class="cal">');

  const calendar = await page(b, `${at}?view=calendar`);
  expect(b.writes).toBe(before);
  expect(calendar).toContain('<div data-views="groupView" data-chosen>');
  expect(calendar).toContain('<div data-view="list" hidden>');
  expect(calendar).toContain('<div data-view="calendar"><div class="calbox"><div class="cal">');
});

it("draws the group's events by day, a series on each of its days, the days gone muted", async () => {
  const { b, at, make } = await table("bob@example.org", "FULL");
  await make("Dinner", "2026-11-21T19:00", "2026-11-21T21:00");
  await make("Pottery", "2026-11-04T18:00", "2026-11-04T20:00", { rrule: "FREQ=WEEKLY" });
  await make("Mine alone", "2026-11-22T10:00", "2026-11-22T11:00", { shared: false });
  const text = calendarOf(await page(b, `${at}?view=calendar`));
  expect(text).toContain(
    `<p class="calnav"><a href="${at}?view=calendar&amp;m=2026-10-19" aria-label="Earlier weeks">‹</a><strong>November – December 2026</strong><a href="${at}?view=calendar&amp;m=2026-12-14" aria-label="Later weeks">›</a></p>`,
  );
  expect(text).toContain('<span class="d out"><b>16</b></span>');
  // Today is picked, its rows the list's own.
  expect(text).toContain(
    `<a class="d today" href="${at}?view=calendar&amp;m=2026-11-21&amp;day=2026-11-21#cal-day" data-pick="2026-11-21" aria-current="true" aria-label="Today · Saturday 21 November: 19:00 Dinner"><b>21</b><span class="marks"><i class="dot"></i><span class="nm">19:00 Dinner</span></span></a>`,
  );
  expect(text).toMatch(
    /<section data-rows="2026-11-21"><h2 class="day">Today · Saturday <span class="n">21<\/span> November<\/h2><ul class="one"><li><a href="\/events\/[0-9a-f-]{36}">Dinner<\/a> <span class="muted">· Sat 21 Nov, 19:00–21:00<\/span><\/li><\/ul>/,
  );
  // The class, each Wednesday, gone and to come, its row dated by that day.
  expect(text).toContain(
    `<a class="d out" href="${at}?view=calendar&amp;m=2026-11-21&amp;day=2026-11-18`,
  );
  for (const d of ["11-18", "11-25", "12-02", "12-09", "12-16"])
    expect(text).toContain(`data-pick="2026-${d}"`);
  expect(text).toMatch(
    /<section data-rows="2026-11-25" hidden>.*?>Pottery<\/a> <span class="muted">· Wed 25 Nov, 18:00–20:00 · ↻ Every week/s,
  );
  // An event with none of these people isn't the group's.
  expect(text).not.toContain("Mine alone");
});

it("shows another month and a day picked in it; a junk month or day is this week", async () => {
  const { b, at, make } = await table("bob@example.org", "FULL");
  await make("Party", "2026-12-30T19:00", "2026-12-30T22:00");
  const december = calendarOf(await page(b, `${at}?view=calendar&m=2026-12&day=2026-12-30`));
  expect(december).toContain(
    `<a href="${at}?view=calendar&amp;m=2026-11" aria-label="Earlier month">‹</a><strong>December 2026</strong><a href="${at}?view=calendar&amp;m=2027-01" aria-label="Later month">›</a>`,
  );
  expect(december).toContain('data-pick="2026-12-30" aria-current="true"');
  expect(december).toContain('<section data-rows="2026-12-30"><h2 class="day">');

  await make("Dinner", "2026-11-21T19:00", "2026-11-21T21:00");
  const junk = calendarOf(await page(b, `${at}?view=calendar&m=nonsense&day=2026-02-31`));
  expect(junk).toContain("<strong>November – December 2026</strong>");
  expect(junk).toContain('data-pick="2026-11-21" aria-current="true"');
  // A view that isn't one is the list.
  expect(await page(b, `${at}?view=nonsense`)).toContain(
    '<div data-view="list"><div class="next">',
  );
});

it("shows a member only what their list does: not an event they aren't on, nor a Busy one's title", async () => {
  const { b, at, make, joins } = await table("bob@example.org", "BUSY");
  await make("Before Bob", "2026-11-24T19:00", "2026-11-24T21:00");
  await joins(); // earlier events aren't his (rc15)
  await make("Secret supper", "2026-11-25T19:00", "2026-11-25T21:00");
  const anns = calendarOf(await page(b, `${at}?view=calendar`));
  expect(anns).toContain(">Before Bob</a>");
  expect(anns).toContain(">Secret supper</a>");

  const bob = b.another();
  await addAccount(bob, "bob@example.org");
  const text = await page(bob, `${at}?view=calendar`);
  expect(text).not.toContain("Before Bob");
  expect(text).not.toContain('data-pick="2026-11-24"');
  expect(text).not.toContain("Secret supper");
  expect(calendarOf(text)).toMatch(/<section data-rows="2026-11-25" hidden>.*?>Busy<\/a>/s);
});

it("has no toggle where there is no list of events: nothing planned, not a member, signed out", async () => {
  const { b, at, make } = await table("bob@example.org", "FULL");
  const empty = await page(b, `${at}?view=calendar`);
  expect(empty).toContain("Nothing planned yet.");
  expect(empty).not.toContain("data-views=");

  await make("Dinner", "2026-11-21T19:00", "2026-11-21T21:00");
  const cara = b.another();
  expect(await page(cara, `${at}?view=calendar`)).not.toContain("data-views=");
  await addAccount(cara, "cara@example.org");
  const res = await cara.request(`${at}?view=calendar`);
  expect(res.status).toBe(404);
  const text = await res.text();
  expect(text).not.toContain("data-views=");
  expect(text).not.toContain("Dinner");
});

it("has no year (rc76): a link that asks for one shows the list", async () => {
  const { b, at, make } = await table("bob@example.org", "FULL");
  await make("Dinner", "2026-11-21T19:00", "2026-11-21T21:00");
  const text = await page(b, `${at}?view=year`);
  expect(text).toContain('<div data-view="list"><div class="next">');
  expect(text).not.toContain('data-show="year"');
  expect(text).not.toContain('class="year"');
});
