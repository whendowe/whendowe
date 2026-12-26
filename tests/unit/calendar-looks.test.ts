// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { createEvent } from "../../src/events/event.js";
import { createGroup, findGroupForMember } from "../../src/people/group.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { backTo } from "../../src/web/views.js";
import { addAccount, type Browser, browser } from "../property/one-browser.js";

// What the calendars say of an event (DESIGN §10 rc72, rc75), and the way back to their day.

const NOW = "2026-11-21T12:00:00.000Z"; // a Saturday

const idOf = async (b: Browser, email: string) =>
  (await findOrCreatePerson(b.storage, email, { now: NOW })).id;
const page = async (b: Browser, path: string, referer?: string) =>
  (await b.request(path, referer === undefined ? {} : { headers: { referer } })).text();

const fields = (title: string, startLocal: string, endLocal: string) => ({
  title,
  description: null,
  location: null,
  allDay: false,
  startLocal,
  endLocal,
  tzid: "Europe/Prague",
});

it("a link back goes to the calendar's day its reader came from, and only there", () => {
  const at = "https://when.example";
  const day = "view=calendar&m=2026-12&day=2026-12-30";
  expect(backTo("/", `${at}/?${day}`)).toBe(`/?${day}#cal-day`);
  expect(backTo("/", `${at}/?show=mine&${day}`)).toBe(`/?show=mine&${day}#cal-day`);
  expect(backTo("/", `${at}/?view=calendar&m=2026-12`)).toBe("/?view=calendar&m=2026-12");
  expect(backTo("/groups/g1", `${at}/groups/g1?${day}`)).toBe(`/groups/g1?${day}#cal-day`);
  // Nowhere, another page, the list, What's on at home's address, and what no page wrote.
  for (const from of [
    undefined,
    "",
    "nonsense",
    `${at}/events/1?${day}`,
    `${at}/?m=2026-12&day=2026-12-30`,
    `${at}/?show=on&${day}`,
  ])
    expect(backTo("/", from)).toBe("/");
  expect(backTo("/", `${at}/?view=calendar&m=x&day=2026-02-31&went="><b>`)).toBe("/?view=calendar");
});

it("an event's page links back to the day it was opened from, else to Your events or its group", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const ann = await idOf(b, "ann@example.org");
  const { id } = await createGroup(b.storage, { name: "Table", creatorId: ann, now: NOW });
  const make = async (group: Awaited<ReturnType<typeof findGroupForMember>>) =>
    `/events/${
      (
        await createEvent(b.storage, {
          creatorId: ann,
          group,
          fields: fields("Dinner", "2026-11-21T19:00", "2026-11-21T21:00"),
          now: NOW,
        })
      ).id
    }`;
  const own = await make(null);
  const from = (path: string) =>
    `https://when.example${path}?view=calendar&m=2026-11-21&day=2026-11-21`;
  const query = "?view=calendar&amp;m=2026-11-21&amp;day=2026-11-21#cal-day";
  expect(await page(b, own)).toContain('<p><a href="/">← Your events</a></p>');
  expect(await page(b, own, from("/"))).toContain(`<p><a href="/${query}">← Your events</a></p>`);
  const grouped = await make(await findGroupForMember(b.storage, id, ann));
  expect(await page(b, grouped, from("/"))).toContain(
    `<a href="/groups/${id}">← Back to the group</a>`,
  );
  expect(await page(b, grouped, from(`/groups/${id}`))).toContain(
    `<a href="/groups/${id}${query}">← Back to the group</a>`,
  );
});
