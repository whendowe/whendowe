// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { createEvent, findEventForParticipant, setCancelled } from "../../src/events/event.js";
import { createGroup, findGroupForMember } from "../../src/people/group.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { startAskDraft } from "../../src/plans/ask.js";
import { ASK_PATH } from "../../src/web/routes/ask.js";
import { GROUPS_PATH } from "../../src/web/routes/groups.js";
import { WHATS_ON_VIEW } from "../../src/web/routes/whats-on.js";
import { addAccount, type Browser, browser } from "../property/one-browser.js";

// "Today" where its reader is, not in UTC: after midnight in Prague the lists, the calendars and
// the year marked yesterday. Their zone is told by their own events, and nothing new is kept or
// sent. And what was cancelled isn't something on: dimmed on its day, and not filled in Year.

const NOW = "2026-12-31T23:30:00.000Z"; // 00:30 on Friday 1 January 2027 in Prague

async function ann() {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const { id } = await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW });
  const { id: group } = await createGroup(b.storage, { name: "Table", creatorId: id, now: NOW });
  const make = async (title: string, startLocal: string, endLocal: string) =>
    createEvent(b.storage, {
      creatorId: id,
      group: await findGroupForMember(b.storage, group, id),
      fields: {
        title,
        description: null,
        location: null,
        allDay: startLocal.length === 10,
        startLocal,
        endLocal,
        tzid: startLocal.length === 10 ? null : "Europe/Prague",
      },
      now: NOW,
    });
  return { b, id, make, group: `${GROUPS_PATH}/${group}` };
}

const page = async (b: Browser, path: string) => (await b.request(path)).text();
const plain = (text: string) => text.replace(/<[^>]+>/g, "");
/** The day outlined as today in a page's calendar. */
const outlined = (text: string) =>
  [...text.matchAll(/<(?:a|span) class="d(?: out)? today"[^>]*><b>(\d+)<\/b>/g)].map((m) => m[1]);
/** The headings of the list's days. */
const headings = (text: string) =>
  [...text.matchAll(/<h2 class="day">(.*?)<\/h2>/g)].map((m) => plain(m[1] ?? ""));

it("after midnight where your events are, the list, the month and the year are on the new day", async () => {
  const { b, make } = await ann();
  await make("Dinner", "2027-01-01T19:00", "2027-01-01T21:00");
  await make("Holiday", "2027-01-01", "2027-01-02");
  await make("Packing", "2026-12-31", "2027-01-01");
  const writes = b.writes;
  const list = await page(b, "/");
  const days = list.slice(0, list.indexOf('<div data-view="calendar"'));
  expect(headings(days)).toEqual(["Today · Friday 1 January"]);
  expect(days).toContain("<summary>Past (1)</summary>");

  const calendar = await page(b, "/?view=calendar");
  expect(outlined(calendar)).toEqual(["1"]);
  expect(calendar).toMatch(
    /data-pick="2027-01-01" aria-current="true" aria-label="Today · Friday 1 January: Holiday, 19:00 Dinner"/,
  );
  expect(calendar).toMatch(/<a class="d out" [^>]*data-pick="2026-12-30" [^>]*><b>30<\/b>/);

  const year = await page(b, "/?view=year");
  const months = [...year.matchAll(/<li><a href="[^"]*"><strong>([^<]*)</g)].map((m) => m[1]);
  expect([months[0], months.at(-1)]).toEqual(["January 2027", "December 2027"]);
  expect(year).toContain('<i class="on now" style="grid-column:5">1</i>');
  expect(b.writes).toBe(writes);
});

it("so are What's on, a group's calendar and a new question", async () => {
  const { b, id, make, group } = await ann();
  await make("Dinner", "2027-01-01T19:00", "2027-01-01T21:00");
  const on = await page(b, `${WHATS_ON_VIEW}&view=calendar`);
  expect(on).toContain("Nothing on from now to the end of December 2027");
  expect(outlined(await page(b, `${group}?view=calendar`))).toEqual(["1"]);
  const draft = await startAskDraft(b.storage, { authorId: id, groupId: null, now: NOW });
  const ask = await page(b, `${ASK_PATH}/${draft?.id ?? ""}`);
  expect(ask).toMatch(/<button class="day today"[^>]* data-day="2027-01-01"/);
});

it("with no timed event to tell your zone, today is UTC's, as before", async () => {
  const { b, make } = await ann();
  await make("Holiday", "2027-01-01", "2027-01-02");
  expect(outlined(await page(b, "/?view=calendar"))).toEqual(["31"]);
});

it("a cancelled event is struck through on its day, and leaves it free in the year", async () => {
  const { b, id, make, group } = await ann();
  const gig = await make("Gig", "2027-01-08T19:00", "2027-01-08T21:00");
  await make("Dinner", "2027-01-09T19:00", "2027-01-09T21:00");
  const filled = async () => (await page(b, "/?view=year")).match(/<i class="on">\d+/g);
  expect(await filled()).toEqual(['<i class="on">8', '<i class="on">9']);
  const access = await findEventForParticipant(b.storage, gig.id, id);
  if (access === null) throw new Error("access");
  await setCancelled(b.storage, access, { cancelled: true, now: NOW });
  expect(await filled()).toEqual(['<i class="on">9']);
  for (const path of ["/?view=calendar", `${group}?view=calendar`]) {
    const text = await page(b, path);
    expect(text).toContain('<i class="dot off"></i><s class="nm">19:00 Gig</s>');
    expect(text).toContain('<i class="dot"></i><span class="nm">19:00 Dinner</span>');
  }
});
