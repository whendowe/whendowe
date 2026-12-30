// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { createEvent } from "../../src/events/event.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { LINES } from "../../src/web/routes/home.js";
import { addAccount, type Browser, browser, written } from "../property/one-browser.js";

// Home draws the first lines under each heading and a link to the rest (DESIGN §10 rc81), so
// that being on hundreds of events leaves a page that opens. The link works without a script.

const NOW = "2026-12-25T12:00:00.000Z"; // a Friday; the days end 8 January
const MANY = LINES + 5;

async function withEvents(start: string, rrule?: string): Promise<{ b: Browser; first: string }> {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const { id: creatorId } = await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW });
  const ids: string[] = [];
  for (let i = 0; i < MANY; i++) {
    const { id } = await createEvent(b.storage, {
      creatorId,
      group: null,
      fields: {
        title: `Event ${i}.`,
        description: null,
        location: null,
        allDay: false,
        startLocal: `${start}T19:${10 + i}`,
        endLocal: `${start}T21:00`,
        tzid: "Europe/Prague",
        ...(rrule === undefined ? {} : { rrule }),
      },
      now: NOW,
    });
    ids.push(id);
  }
  return { b, first: ids[0] ?? "" };
}

const page = async (b: Browser, path: string) => {
  const before = b.writes;
  const text = written(await (await b.request(path)).text());
  expect(b.writes).toBe(before);
  return text;
};
const list = (text: string) =>
  text.slice(text.indexOf('data-view="list"'), text.indexOf('data-view="calendar"'));
const drawn = (text: string) => (text.match(/>Event \d+\.<\/a>/g) ?? []).length;

it.each([
  ["a day", "2027-01-05", "2027-01-05"],
  ["a month", "2027-03-02", "2027-03"],
  ["after the year", "2028-03-02", "later"],
  ["the past", "2026-03-02", "past"],
])("%s has its first lines, and a link to all of them", async (_, start, key) => {
  const { b } = await withEvents(start);
  const closed = list(await page(b, "/"));
  expect(drawn(closed)).toBe(LINES);
  expect(closed).toContain(`<a href="/?view=list&amp;more=${key}#more">and 5 more</a>`);
  const opened = list(await page(b, `/?view=list&more=${key}`));
  expect(drawn(opened)).toBe(MANY);
  expect(opened).toContain('id="more"');
  expect(opened).not.toContain("and 5 more");
});

it("a day of the calendar has the same, and Mine stays Mine", async () => {
  const { b } = await withEvents("2027-01-05");
  const at = "/?show=mine&view=calendar&m=2027-01&day=2027-01-05";
  const calendar = (text: string) => text.slice(text.indexOf('id="cal-day"'));
  const closed = calendar(await page(b, at));
  expect(drawn(closed)).toBe(LINES);
  expect(closed).toContain(
    `<a href="${`${at}&more=2027-01-05`.replaceAll("&", "&amp;")}#cal-day">and 5 more</a>`,
  );
  expect(drawn(calendar(await page(b, `${at}&more=2027-01-05`)))).toBe(MANY);
});

it("the event Going just made is drawn wherever it comes", async () => {
  // The first made starts first: with the order turned round it would be cut, so ask for a late one.
  const { b } = await withEvents("2027-01-05");
  const all = list(await page(b, "/?view=list&more=2027-01-05"));
  const last = [...all.matchAll(/href="\/events\/([0-9a-f-]{36})">Event/g)].at(-1)?.[1] ?? "";
  expect(list(await page(b, "/"))).not.toContain(last);
  expect(list(await page(b, `/?went=${last}`))).toContain(last);
});

it("many series that repeat every day are a page of bounded size", async () => {
  const { b } = await withEvents("2024-01-01", "FREQ=DAILY");
  const text = list(await page(b, "/"));
  // Fifteen days and the year's months, however many events.
  expect(drawn(text)).toBeLessThanOrEqual(LINES * (15 + 12));
  expect(text).toContain("and 5 more");
});
