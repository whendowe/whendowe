// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { createEvent } from "../../src/events/event.js";
import { busyQuerySchema } from "../../src/feeds/busy.js";
import type { PublicGet } from "../../src/following/fetch.js";
import { busyRange, whatsOnUntil } from "../../src/following/whats-on.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { FOLLOWING_PATH } from "../../src/web/routes/following.js";
import { reachText } from "../../src/web/routes/home.js";
import { sheetPath, WHATS_ON_VIEW } from "../../src/web/routes/whats-on.js";
import { addAccount, browser, home, post, written } from "../property/one-browser.js";

// What's on reaches to the end of next month (DESIGN §10 rc72), in place of rc58's two weeks:
// the busy times it is checked against cover the same days, and what clashes is named that far.
// Home's All keeps its 14 days.

it("reaches to the end of next month, in UTC days, at most 62 of them", () => {
  expect(whatsOnUntil("2026-12-21T12:00:00.000Z")).toBe("2027-02-01T00:00:00Z");
  expect(whatsOnUntil("2026-12-01T00:00:00.000Z")).toBe("2027-02-01T00:00:00Z");
  expect(whatsOnUntil("2026-12-31T23:59:59.000Z")).toBe("2027-02-01T00:00:00Z");
  expect(whatsOnUntil("2027-01-31T08:00:00.000Z")).toBe("2027-03-01T00:00:00Z");
  expect(reachText("2027-02-01T00:00:00Z")).toBe("the end of January");
  // The longest: from the 1st of a 31-day month whose next month has 31.
  const from = Date.parse("2026-12-01T00:00:00Z");
  expect((Date.parse(whatsOnUntil("2026-12-01T00:00:00.000Z")) - from) / 86_400_000).toBe(62);
});

it("asks for its busy times a day either side, and the longest is still one request", () => {
  const now = "2026-12-01T00:00:00.000Z";
  const range = busyRange(now, whatsOnUntil(now));
  expect(range).toEqual({ from: "2026-11-30", to: "2027-02-01", tz: "UTC" });
  expect(busyQuerySchema.safeParse(range).success).toBe(true);
  // Home's days end mid-day: their last day is the one the end falls on.
  expect(busyRange("2026-11-21T12:00:00.000Z", "2026-12-05T12:00:00Z").to).toBe("2026-12-06");
});

const NOW = "2026-11-21T12:00:00.000Z"; // a Saturday; What's on reaches through 31 December

const FEED = [
  "BEGIN:VCALENDAR",
  "X-WR-CALNAME:Swing school",
  "X-WR-TIMEZONE:Europe/Prague",
  ...[
    // A fortnight and more away: past home's days, within What's on's.
    ["UID:party", "DTSTART:20261230T180000Z", "DTEND:20261230T220000Z", "SUMMARY:Party"],
    ["UID:eve", "DTSTART;VALUE=DATE:20261231", "DTEND;VALUE=DATE:20270101", "SUMMARY:Eve"],
    // Next year: past the end of next month, so on its month's line (rc76).
    ["UID:newyear", "DTSTART;VALUE=DATE:20270101", "DTEND;VALUE=DATE:20270102", "SUMMARY:Day one"],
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

async function following() {
  const b = await browser({ now: () => NOW, publicGet: serving });
  await addAccount(b, "ann@example.org");
  const { csrf } = await home(b);
  await b.request(
    FOLLOWING_PATH,
    post({ csrf, link: "https://club.example/swing.ics", for: "me" }),
  );
  const [row] = await b.storage.query({ sql: "SELECT id FROM followed_calendar", params: [] });
  const ann = await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW });
  // Something of yours the party clashes with, five weeks off.
  await createEvent(b.storage, {
    creatorId: ann.id,
    group: null,
    fields: {
      title: "Dinner",
      description: null,
      location: null,
      allDay: false,
      startLocal: "2026-12-30T20:00",
      endLocal: "2026-12-30T21:00",
      tzid: "Europe/Prague",
    },
    now: NOW,
  });
  return { b, cal: String(row?.id) };
}

const squash = (s: string) => written(s).replace(/\s+/g, " ");

it("What's on lists to the end of next month and says so; what clashes is named that far", async () => {
  const { b } = await following();
  const text = squash(await b.request(`${WHATS_ON_VIEW}&clashes=1`).then((r) => r.text()));
  expect(text).toContain(
    '<p class="muted intro"><span data-view="list calendar">From now to the end of December</span><span data-view="year" hidden>From now to the end of October 2027</span>, from the calendars you and your groups follow, when you\'re free',
  );
  expect(text).toContain('data-whats-on="/busy" data-from="2026-11-20" data-to="2027-01-01"');
  expect(text).toMatch(
    /<li class="on fc-f1 clash" [^>]*><span class="when">19:00–23:00<\/span><a [^>]*>Party<\/a> <span class="muted">· Swing school · Clashes with Dinner<\/span>/,
  );
  expect(text).toContain(">Eve</a>");
  expect(text).not.toContain(">Day one</a>");
  // Unasked, what clashes is left out, counted.
  const free = squash(await b.request(WHATS_ON_VIEW).then((r) => r.text()));
  expect(free).not.toContain(">Party</a>");
  expect(free).toContain(">Eve</a>");
  expect(free).toContain("(1 event overlaps something of yours)");
});

it("home's All keeps its 14 days", async () => {
  const { b } = await following();
  const text = squash((await home(b)).text);
  expect(text).not.toContain(">Party</a>");
  expect(text).not.toContain(">Eve</a>");
  expect(text).toContain("Nothing in the next 14 days.");
});

it("a followed event's own page names what it clashes with, five weeks off", async () => {
  const { b, cal } = await following();
  const page = squash(
    await b.request(sheetPath({ calendarId: cal, uid: "party" })).then((r) => r.text()),
  );
  expect(page).toContain("Clashes with Dinner");
});
