// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import type { PublicGet, PublicResponse } from "../../src/following/fetch.js";
import { refreshCalendar } from "../../src/following/follow.js";
import { claim } from "../../src/following/organizer.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { DIRECTORY_PATH, WHATS_ON_VIEW } from "../../src/web/layout.js";
import { FOLLOWING_PATH } from "../../src/web/routes/following.js";
import { sheetPath, WHATS_ON_PATH } from "../../src/web/routes/whats-on.js";
import { addAccount, type Browser, browser, home, post } from "../property/one-browser.js";

// Around here in What's on (DESIGN §10 rc71, D4): Show what's around here, a link like Show what
// clashes, adds the listed calendars you don't follow, each row saying its listing's name and
// "around here"; its sheet offers Going, Follow this calendar and Not for this calendar, which
// leaves it out for you alone until the directory shows it again. GETs write nothing.

const NOW = "2026-12-20T12:00:00.000Z";
const CODE = "whendowe-7KQ2-M9XD";
const URL_ICS = "https://club.example/swing.ics";
const AROUND = `${WHATS_ON_VIEW}&around=1`;

function answer(text: string): PublicResponse {
  const chunks = [new TextEncoder().encode(text)];
  return {
    status: 200,
    header: () => null,
    body: {
      getReader: () => ({
        read: async () => {
          const value = chunks.shift();
          return value === undefined ? { done: true } : { done: false, value };
        },
        cancel: async () => {},
      }),
    },
  };
}
const CAL = [
  "BEGIN:VCALENDAR",
  "X-WR-CALNAME:What it calls itself",
  `X-WR-CALDESC:${CODE}`,
  "BEGIN:VEVENT",
  "UID:social",
  "DTSTART:20261222T180000Z",
  "DTEND:20261222T210000Z",
  "SUMMARY:Saturday social",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");
const serving: PublicGet = async () => answer(CAL);

/** Ann signed in; the swing school listed by its organizer, and read. */
async function listedFor(): Promise<{ b: Browser; csrf: string; calendarId: string }> {
  const b = await browser({ now: () => NOW, publicGet: serving });
  const org = await findOrCreatePerson(b.storage, "org@example.org", { now: NOW });
  const c = await claim(b.storage, {
    personId: org.id,
    url: URL_ICS,
    fields: { name: "Swing school", area: "Brno", topics: ["dance"] },
    now: NOW,
    newCode: () => CODE,
  });
  if (!c.ok) throw new Error(c.reason);
  await refreshCalendar(b.storage, serving, c.calendarId, NOW);
  await addAccount(b, "ann@example.org");
  return { b, csrf: (await home(b)).csrf, calendarId: c.calendarId };
}
const text = async (b: Browser, path: string) => (await b.request(path)).text();
/** rc72: the list view alone; the calendar beside it lists the same rows again, by day. */
const listView = (text: string) =>
  text.slice(text.indexOf('data-view="list"'), text.indexOf('data-view="calendar"'));

it("Show what's around here adds listed calendars you don't follow, by name; the GET writes nothing", async () => {
  const { b } = await listedFor();
  const plain = await text(b, WHATS_ON_VIEW);
  expect(plain).not.toContain("Saturday social");
  // Even with nothing followed, the way in is there.
  expect(plain).toContain(`href="${WHATS_ON_VIEW}&amp;around=1">Show what's around here</a>`);
  const before = b.writes;
  const res = await b.request(AROUND);
  expect(res.status).toBe(200);
  const page = await res.text();
  expect(b.writes).toBe(before);
  expect(page).toContain("Saturday social");
  expect(page).toContain("· Swing school · around here");
  expect(page).not.toContain("What it calls itself");
  expect(page).toContain(`href="${WHATS_ON_VIEW}">Hide what's around here</a>`);
  // No row says how many follow or go.
  expect(page).not.toMatch(/\d+ (people|follow)/);
});

it("the other settings keep it, and it keeps them", async () => {
  const { b } = await listedFor();
  const page = await text(b, `${WHATS_ON_VIEW}&known=1&around=1`);
  expect(page).toContain(`href="${WHATS_ON_VIEW}&amp;known=1">Hide what's around here</a>`);
  expect(page).toContain(`href="${WHATS_ON_VIEW}&amp;around=1">Everything</a>`);
});

it("its sheet offers Going, Follow this calendar and Not for this calendar", async () => {
  const { b, calendarId } = await listedFor();
  const res = await b.request(sheetPath({ calendarId, uid: "social" }));
  expect(res.status).toBe(200);
  const sheet = await res.text();
  expect(sheet).toContain("From Swing school, around here: a calendar you don&#39;t follow.");
  expect(sheet).toContain(">Going</button>");
  expect(sheet).toContain(`action="${FOLLOWING_PATH}"`);
  expect(sheet).toContain(`name="calendar" value="${calendarId}"`);
  expect(sheet).not.toContain(URL_ICS); // followed by its id (rc82)
  expect(sheet).toContain(
    `action="${WHATS_ON_PATH}/${encodeURIComponent(calendarId)}/not-for-this-calendar"`,
  );
  expect(sheet).toContain(`href="${AROUND}"`.replace("&", "&amp;"));
});

it("Going from a row comes back with what's around here still shown", async () => {
  const { b, csrf, calendarId } = await listedFor();
  expect(await text(b, AROUND)).toContain('<input type="hidden" name="around" value="1" />');
  const res = await b.request(
    `${WHATS_ON_PATH}/${encodeURIComponent(calendarId)}/going`,
    post({ csrf, e: "social", from: "on", around: "1" }),
  );
  expect(res.status).toBe(303);
  expect(res.headers.get("location")).toMatch(/^\/\?show=on&around=1&went=[^#]+#went$/);
  expect(await text(b, AROUND)).toContain("You're going");
});

it("Not for this calendar leaves it out for you alone; the directory shows it again", async () => {
  const { b, csrf, calendarId } = await listedFor();
  const bob = b.another();
  await addAccount(bob, "bob@example.org");
  const res = await b.request(
    `${WHATS_ON_PATH}/${encodeURIComponent(calendarId)}/not-for-this-calendar`,
    post({ csrf }),
  );
  expect(res.status).toBe(303);
  expect(res.headers.get("location")).toBe(AROUND);
  expect(await text(b, AROUND)).not.toContain("Saturday social");
  expect((await b.request(sheetPath({ calendarId, uid: "social" }))).status).toBe(404);
  expect(await text(bob, AROUND)).toContain("Saturday social");

  const directory = await text(b, DIRECTORY_PATH);
  expect(directory).toContain("Left out of what's around here, for you.");
  const again = await b.request(`${DIRECTORY_PATH}/hidden/${calendarId}/show`, post({ csrf }));
  expect(again.status).toBe(303);
  expect(await text(b, AROUND)).toContain("Saturday social");
  expect(await text(b, DIRECTORY_PATH)).not.toContain("Left out of what");
});

it("once you follow it, it is simply yours", async () => {
  const { b, csrf } = await listedFor();
  await b.request(FOLLOWING_PATH, post({ csrf, for: "me", link: URL_ICS }));
  const page = await text(b, AROUND);
  expect(listView(page).match(/Saturday social/g)?.length).toBe(1);
  expect(page).not.toContain("· around here");
});

it("a form without its CSRF token changes nothing", async () => {
  const { b, calendarId } = await listedFor();
  const before = b.writes;
  for (const path of [
    `${WHATS_ON_PATH}/${encodeURIComponent(calendarId)}/not-for-this-calendar`,
    `${DIRECTORY_PATH}/hidden/${calendarId}/show`,
  ])
    expect((await b.request(path, post({ csrf: "wrong" }))).status).toBe(403);
  expect(b.writes).toBe(before);
});
