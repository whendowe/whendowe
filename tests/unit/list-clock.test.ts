// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { createEvent } from "../../src/events/event.js";
import { createGroup, findGroupForMember } from "../../src/people/group.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { WHATS_ON_VIEW } from "../../src/web/layout.js";
import { GROUPS_PATH } from "../../src/web/routes/groups.js";
import { SAVE_PATH } from "../../src/web/routes/save.js";
import { addAccount, type Browser, browser, home, post } from "../property/one-browser.js";

// Whose clock (DESIGN §10 rc73) on the pages that list events: home, What's on and a group's page,
// as a list and as a calendar. The page's line names the zone most of yours are in, and a time on
// another clock names its own, in its row and on its day of the calendar.

const NOW = "2026-11-21T12:00:00.000Z"; // a Saturday
const NEW_YORK =
  '<time datetime="2026-11-24T10:00-05:00" data-until="2026-11-24T11:00-05:00" data-apart>10:00–11:00 (New York time)</time>';
const MIXED = "Times are in Prague, unless one says otherwise.";

async function world(rrule: string | null = null) {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const ann = (await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW })).id;
  const { id } = await createGroup(b.storage, { name: "Table", creatorId: ann, now: NOW });
  const group = await findGroupForMember(b.storage, id, ann);
  const make = (title: string, day: string, from: string, to: string, tzid: string) =>
    createEvent(b.storage, {
      creatorId: ann,
      group,
      fields: {
        title,
        description: null,
        location: null,
        allDay: false,
        startLocal: `${day}T${from}`,
        endLocal: `${day}T${to}`,
        tzid,
        rrule: tzid === "Europe/Prague" ? null : rrule,
      },
      now: NOW,
    });
  await make("Dinner", "2026-11-24", "19:00", "21:00", "Europe/Prague");
  await make("Lunch", "2026-11-25", "12:00", "13:00", "Europe/Prague");
  return { b, make, group: `${GROUPS_PATH}/${id}` };
}

const text = async (b: Browser, path: string) => (await b.request(path)).text();

it("home names the zone once, and an event of another zone in its row and on its day", async () => {
  const { b, make } = await world();
  const one = await text(b, "/");
  expect(one.split("Times are in Prague.</p>")).toHaveLength(2);
  expect(one).not.toContain("(Prague");

  const meeting = await make("Board", "2026-11-24", "10:00", "11:00", "America/New_York");
  const before = b.writes;
  const page = await text(b, "/");
  expect(b.writes).toBe(before);
  expect(page.split(MIXED)).toHaveLength(2);
  // In the list, and under its day in the calendar, with the group it is from.
  expect(
    page.split(
      `<li><span class="when">${NEW_YORK}</span><a href="/events/${meeting.id}">Board</a> <span class="muted">· Table</span></li>`,
    ),
  ).toHaveLength(3);
  // On the day itself, for the eye and in what it is called.
  expect(page).toContain('<span class="nm">10:00 (New York) Board</span>');
  expect(page).toMatch(/aria-label="Tuesday 24 November: 10:00 \(New York\) Board, 19:00 Dinner"/);
  expect(page).not.toContain("(Prague");
});

it("so do the lines of a series in a later month, and of what is past", async () => {
  const { b, make } = await world("FREQ=MONTHLY");
  await make("Review", "2026-11-24", "10:00", "11:00", "America/New_York");
  await make("Call", "2026-11-10", "10:00", "11:00", "Asia/Tokyo");
  const page = await text(b, "/");
  // Its clocks change on 14 March, Prague's on the 28th: each time has the offset it has then.
  expect(page).toContain(
    '<time datetime="2027-03-24T10:00-04:00" data-until="2027-03-24T11:00-04:00" data-apart>Wed 24 Mar · 10:00–11:00 (New York time)</time>',
  );
  expect(page).toContain("(Tokyo time)");
});

it("What's on has it by the same zone, with what you saved in another", async () => {
  const { b } = await world();
  const { csrf } = await home(b);
  const saved = await b.request(
    SAVE_PATH,
    post({
      csrf,
      title: "Stream",
      day: "2026-11-24",
      from: "10:00",
      to: "11:00",
      last: "",
      tzid: "America/New_York",
      location: "",
      description: "",
      url: "https://venue.example/stream",
    }),
  );
  expect(saved.status).toBe(303);
  for (const path of [WHATS_ON_VIEW, "/"]) {
    const page = await text(b, path);
    expect(page.split(MIXED), path).toHaveLength(2);
    expect(page.split(`<span class="when">${NEW_YORK}</span>`), path).toHaveLength(3);
    // The page's script draws the day again from this name.
    expect(page).toContain('data-on="10:00 (New York) Stream"');
    expect(page).toContain('<span class="nm">10:00 (New York) Stream</span>');
  }
});

it("a group's page has it too, in its list and its calendar", async () => {
  const { b, make, group } = await world();
  await make("Board", "2026-11-24", "10:00", "11:00", "America/New_York");
  const page = await text(b, group);
  expect(page.split(MIXED)).toHaveLength(2);
  // It is what is next, under its day (rc78); and a dated line on its day of the calendar.
  expect(page.split(`<p>${NEW_YORK}</p>`)).toHaveLength(2);
  expect(
    page.split("data-apart>Tue 24 Nov, 10:00–11:00 (New York time)</time></span>"),
  ).toHaveLength(2);
  expect(page).toContain('<span class="nm">10:00 (New York) Board</span>');
});
