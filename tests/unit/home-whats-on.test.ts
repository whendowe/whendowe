// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { busyOf } from "../../src/events/day-list.js";
import { createEvent, findEventForParticipant, setCancelled } from "../../src/events/event.js";
import type { PublicGet } from "../../src/following/fetch.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { clashText } from "../../src/web/routes/events.js";
import { FOLLOWING_PATH } from "../../src/web/routes/following.js";
import { MINE, showOf } from "../../src/web/routes/home.js";
import { sheetPath, WHATS_ON_PATH, WHATS_ON_VIEW } from "../../src/web/routes/whats-on.js";
import { addAccount, type Browser, browser, home, post, written } from "../property/one-browser.js";

/** rc72: home's list view alone; its calendar lists the same rows again, by day. */
const listView = (text: string) =>
  text.slice(text.indexOf('data-view="list"'), text.indexOf('data-view="calendar"'));

// Home's one list with What's on in it (DESIGN §10 rc62): what the calendars you follow hold
// is in the days, muted, and what clashes with something of yours stays, dimmed, saying what
// with. Mine leaves it out; one you're going to is your event, listed once.

const NOW = "2026-11-21T12:00:00.000Z"; // a Saturday, 13:00 in Prague

const FEED = [
  "BEGIN:VCALENDAR",
  "X-WR-CALNAME:Swing school",
  "X-WR-TIMEZONE:Europe/Prague",
  ...[
    // Tonight, 19:00–23:00 in Prague.
    ["UID:social", "DTSTART:20261121T180000Z", "DTEND:20261121T220000Z", "SUMMARY:Social"],
    // Tuesday, 20:00–21:00 in Prague.
    ["UID:class", "DTSTART:20261124T190000Z", "DTEND:20261124T200000Z", "SUMMARY:Class"],
    ["UID:fair", "DTSTART;VALUE=DATE:20261126", "DTEND;VALUE=DATE:20261127", "SUMMARY:Fair"],
  ].flatMap((e) => ["BEGIN:VEVENT", ...e, "END:VEVENT"]),
  "END:VCALENDAR",
].join("\r\n");

const serving: PublicGet = async () => ({
  status: 200,
  header: () => null,
  body: {
    getReader: () => {
      const chunks = [new TextEncoder().encode(FEED)];
      return {
        read: async () => {
          const value = chunks.shift();
          return value === undefined ? { done: true } : { done: false, value };
        },
        cancel: async () => {},
      };
    },
  },
});

async function following(): Promise<{ b: Browser; csrf: string; ann: string; cal: string }> {
  const b = await browser({ now: () => NOW, publicGet: serving });
  await addAccount(b, "ann@example.org");
  const { csrf } = await home(b);
  await b.request(
    FOLLOWING_PATH,
    post({ csrf, link: "https://club.example/swing.ics", for: "me" }),
  );
  const [row] = await b.storage.query({ sql: "SELECT id FROM followed_calendar", params: [] });
  const ann = await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW });
  return { b, csrf, ann: ann.id, cal: String(row?.id) };
}

function event(b: Browser, creatorId: string, title: string, start: string, end: string) {
  return createEvent(b.storage, {
    creatorId,
    group: null,
    fields: {
      title,
      description: null,
      location: null,
      allDay: false,
      startLocal: start,
      endLocal: end,
      tzid: "Europe/Prague",
    },
    now: NOW,
  });
}

const squash = (s: string) => written(s).replace(/\s+/g, " ");

it("draws what's on in the days, muted, with its calendar; Mine leaves it out", async () => {
  const { b, cal } = await following();
  const before = b.writes;
  const all = squash((await home(b)).text);
  expect(b.writes).toBe(before);
  expect(all).toContain(
    `<p class="filters"><strong>All</strong> · <a href="${MINE}">Mine</a> · <a href="${WHATS_ON_VIEW}">What's on</a></p>`,
  );
  expect(all).toContain(
    `<h2 class="day">Today · Saturday <span class="n">21</span> November</h2><ul class="one"><li class="on fc-f1" data-start="2026-11-21T18:00:00Z" data-end="2026-11-21T22:00:00Z"><span class="when">19:00–23:00</span><a href="${sheetPath({ calendarId: cal, uid: "social" })}">Social</a> <span class="muted">· Swing school</span><div class="acts"> <form class="go" method="post" action="${WHATS_ON_PATH}/${cal}/going">`,
  );
  // The page's script marks what Google says is busy, and never takes anything out here.
  expect(all).toContain(
    'data-whats-on="/busy" data-from="2026-11-20" data-to="2026-12-06" data-clashes="1"',
  );
  expect(all).toContain("WhenDoWeWhatsOnBusy");

  const mine = squash(await b.request(MINE).then((r) => r.text()));
  expect(mine).toContain(
    `<p class="filters"><a href="/">All</a> · <strong>Mine</strong> · <a href="${WHATS_ON_VIEW}">What's on</a></p>`,
  );
  expect(mine).not.toContain("Swing school");
  expect(mine).not.toContain("WhenDoWeWhatsOnBusy");
  expect(mine).toContain("Nothing planned yet");
});

it("keeps what clashes in the list, dimmed, and names what it clashes with", async () => {
  const { b, ann } = await following();
  await event(b, ann, "Dinner", "2026-11-21T18:00", "2026-11-21T20:00");
  await event(b, ann, "Drinks", "2026-11-21T22:00", "2026-11-21T23:30");
  // Ends as the class starts: touching isn't clashing.
  await event(b, ann, "Supper", "2026-11-24T19:00", "2026-11-24T20:00");
  const text = squash((await home(b)).text);
  expect(text).toMatch(
    /<li class="on fc-f1 clash" [^>]*><span class="when">19:00–23:00<\/span><a [^>]*>Social<\/a> <span class="muted">· Swing school · Clashes with Dinner, Drinks<\/span><div class="acts"> <form class="go" /,
  );
  expect(text).toMatch(
    /<li class="on fc-f1" [^>]*><span class="when">20:00–21:00<\/span><a [^>]*>Class<\/a>/,
  );
  // Your own events are drawn too, solid, beside it.
  expect(text).toContain(">Dinner</a>");
  // An all-day one has no instants for the page's script: it marks only timed rows.
  expect(text).toMatch(
    /<li class="on fc-f1" data-start="" data-end=""><span class="when">All day<\/span><a [^>]*>Fair<\/a>/,
  );
});

it("names only what you're still going to: a cancelled event of yours isn't one", async () => {
  const { b, ann } = await following();
  const dinner = await event(b, ann, "Dinner", "2026-11-21T18:00", "2026-11-21T20:00");
  await event(b, ann, "Drinks", "2026-11-21T22:00", "2026-11-21T23:30");
  const access = await findEventForParticipant(b.storage, dinner.id, ann);
  if (access === null) throw new Error("access");
  await setCancelled(b.storage, access, { cancelled: true, now: NOW });
  expect((await home(b)).text).toContain("· Swing school · Clashes with Drinks</span>");
});

it("says what clashes with by name only for your own events, else something of yours", () => {
  expect(clashText(["Dinner"])).toBe("Clashes with Dinner");
  expect(clashText(["Dinner", "Drinks"])).toBe("Clashes with Dinner, Drinks");
  expect(clashText([])).toBe("Clashes with something of yours");
});

it("lists one you're going to as your event, never twice", async () => {
  const { b, csrf, cal } = await following();
  const res = await b.request(
    `${WHATS_ON_PATH}/${encodeURIComponent(cal)}/going`,
    post({ csrf, e: "social" }),
  );
  expect(res.status).toBe(303);
  const text = (await home(b)).text;
  expect(listView(text).split(">Social</a>").length - 1).toBe(1);
  expect(text).toMatch(/<a href="\/events\/[0-9a-f-]{36}">Social<\/a>/);
  expect(text).toContain(">Class</a>"); // the other is still what's on
});

it("reads a time as a busy time: UTC minutes, or its dates", () => {
  expect(
    busyOf({
      allDay: false,
      startLocal: "2026-11-21T19:00",
      endLocal: "2026-11-21T23:00:00",
      tzid: "Europe/Prague",
    }),
  ).toEqual({ allDay: false, start: "2026-11-21T18:00", end: "2026-11-21T22:00" });
  expect(
    busyOf({
      allDay: false,
      startLocal: "2026-11-21T19:00",
      endLocal: "2026-11-21T20:00",
      tzid: null,
    }),
  ).toEqual({ allDay: false, start: "2026-11-21T19:00", end: "2026-11-21T20:00" });
  expect(
    busyOf({ allDay: true, startLocal: "2026-11-21", endLocal: "2026-11-23", tzid: null }),
  ).toEqual({ allDay: true, from: "2026-11-21", to: "2026-11-22" });
  // Its dates, however its times are written.
  expect(
    busyOf({
      allDay: true,
      startLocal: "2026-11-21T00:00:00",
      endLocal: "2026-11-23T00:00:00",
      tzid: null,
    }),
  ).toEqual({ allDay: true, from: "2026-11-21", to: "2026-11-22" });
  // A day with no length is still its day.
  expect(
    busyOf({ allDay: true, startLocal: "2026-11-21", endLocal: "2026-11-21", tzid: null }),
  ).toEqual({ allDay: true, from: "2026-11-21", to: "2026-11-21" });
});

it("What's on is only what you follow, when you're free; what clashes shown, named, on asking", async () => {
  const { b, csrf, cal } = await following();
  const ann = (await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW })).id;
  await event(b, ann, "Dinner", "2026-11-21T18:00", "2026-11-21T20:00");
  await b.request(`${WHATS_ON_PATH}/${encodeURIComponent(cal)}/going`, post({ csrf, e: "class" }));
  const before = b.writes;
  const res = await b.request(WHATS_ON_VIEW);
  const text = squash(await res.text());
  expect(b.writes).toBe(before);
  expect(text).toContain("<title>What&#39;s on · WhenDoWe</title>");
  expect(text).toContain(
    `<p class="filters"><a href="/">All</a> · <a href="${MINE}">Mine</a> · <strong>What's on</strong></p>`,
  );
  // Your own events are in All and Mine, not here; the social clashes with one, so it's left out.
  expect(text).not.toContain(">Dinner</a>");
  expect(text).not.toContain(">Social</a>");
  // The class you're going to is listed once, linking to your event; the script leaves it be.
  expect(text).toMatch(
    /<li class="on fc-f1" data-going [^>]*><span class="when">20:00–21:00<\/span><a [^>]*>Class<\/a> <span class="muted">· Swing school<\/span> · <a href="\/events\/[0-9a-f-]{36}">You're going<\/a><div class="acts"> <form class="go" method="get" action="\/whats-on\/[^"]+\/invite"><input type="hidden" name="e" value="class" \/><input type="hidden" name="from" value="on" \/><button type="submit">Invite<\/button><\/form><\/div><\/li>/,
  );
  expect(text).toContain(">Fair</a>");
  expect(text).toContain('data-clashes="0"');

  const shown = squash(await b.request(`${WHATS_ON_VIEW}&clashes=1`).then((r) => r.text()));
  expect(shown).toContain("· Swing school · Clashes with Dinner</span>");
  expect(shown).toContain('data-clashes="1"');
  expect(shown).not.toContain(">Dinner</a>");
});

it("reads the filter from the query, anything else as All", () => {
  expect(showOf("on")).toBe("on");
  expect(showOf("mine")).toBe("mine");
  expect(showOf("all")).toBe("all");
  expect(showOf("ON")).toBe("all");
  expect(showOf(undefined)).toBe("all");
});
