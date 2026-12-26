// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { byMonth, eventsAhead, yearUntil } from "../../src/events/day-list.js";
import { createEvent, listEventsFor } from "../../src/events/event.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { createPollThread } from "../../src/plans/plan.js";
import { datedTime } from "../../src/web/routes/home.js";
import { SAVE_PATH } from "../../src/web/routes/save.js";
import { WHATS_ON_PATH } from "../../src/web/routes/whats-on.js";
import { addAccount, type Browser, browser, home, post, written } from "../property/one-browser.js";

// Your events by month for a year (DESIGN §10 rc76, Y1): after the 14 days, each month with
// anything in it, a series once in each; what you saved from a page too, on the calendar as well;
// what is after the year folded. GETs write nothing.

const NOW = "2026-12-25T12:00:00.000Z"; // the days end 8 January; the year ends with November

async function ann(): Promise<{ b: Browser; id: string; csrf: string }> {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const { id } = await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW });
  return { b, id, csrf: (await home(b)).csrf };
}

const make = (b: Browser, creatorId: string, title: string, start: string, rrule?: string) =>
  createEvent(b.storage, {
    creatorId,
    group: null,
    fields: {
      title,
      description: null,
      location: null,
      allDay: false,
      startLocal: `${start}T19:00`,
      endLocal: `${start}T21:00`,
      tzid: "Europe/Prague",
      ...(rrule === undefined ? {} : { rrule }),
    },
    now: NOW,
  });

async function save(b: Browser, csrf: string, title: string, day: string): Promise<string> {
  const fields = { from: "20:00", to: "22:00", last: "", tzid: "Europe/Prague" };
  const more = { location: "", description: "", url: `https://venue.example/${day}` };
  const res = await b.request(SAVE_PATH, post({ csrf, title, day, ...fields, ...more }));
  expect(res.status).toBe(303);
  return res.headers.get("location") ?? "";
}

/** Home's list by month: each month's heading, and what is under it. */
function months(text: string): Map<string, string> {
  const list = text.slice(text.indexOf('data-view="list"'), text.indexOf('data-view="calendar"'));
  const found = list.matchAll(
    /<h2 class="day">([A-Z][a-z]+(?: \d{4})?)<\/h2><ul class="one">(.*?)<\/ul>/gs,
  );
  return new Map([...found].map((m) => [m[1] ?? "", m[2] ?? ""]));
}

it("the year is this month and the eleven after it", () => {
  expect(yearUntil(NOW)).toBe("2027-12-01T00:00:00Z");
  expect(yearUntil("2026-12-01T00:00:00Z")).toBe("2027-12-01T00:00:00Z");
  expect(yearUntil("2027-01-31T23:59:59Z")).toBe("2028-01-01T00:00:00Z");
});

it("lists what is yours under its month, with its date; what is after the year stays folded", async () => {
  const { b, id } = await ann();
  await make(b, id, "In the days", "2027-01-05");
  await make(b, id, "Same month", "2027-01-20");
  await make(b, id, "Camp", "2027-07-02");
  await make(b, id, "Last evening", "2027-11-30");
  await make(b, id, "Next winter", "2027-12-01");
  const before = b.writes;
  const text = written((await home(b)).text);
  expect(b.writes).toBe(before);
  const by = months(text);
  expect([...by.keys()]).toEqual(["January 2027", "July 2027", "November 2027"]);
  expect(by.get("January 2027")).toContain("Same month");
  expect(by.get("January 2027")).not.toContain("In the days");
  expect(by.get("July 2027")).toMatch(
    /^<li><span class="when">Fri 2 Jul · 19:00–21:00<\/span><a href="\/events\/[0-9a-f-]{36}">Camp<\/a><\/li>$/,
  );
  expect(text).toContain("<details><summary>Later (1)</summary>");
  expect(text.indexOf(">Next winter</a>")).toBeGreaterThan(text.indexOf("Later (1)"));
});

it("a series is one line in each month, with its first date there and how many", async () => {
  const { b, id } = await ann();
  await make(b, id, "Choir", "2026-12-29", "FREQ=WEEKLY;UNTIL=20270223T190000");
  const by = months(written((await home(b)).text));
  // The 29th and the 5th are in the days: January's others start on the 12th.
  expect([...by.keys()]).toEqual(["January 2027", "February 2027"]);
  expect(by.get("January 2027")).toContain(
    '<span class="when">from Tue 12 Jan · 19:00–21:00</span>',
  );
  expect(by.get("January 2027")).toContain(" · 3 dates in January</span>");
  expect(by.get("February 2027")).toContain(" · 4 dates in February</span>");
});

it("a series' only date in a month is said as any date; one after the year is listed once", async () => {
  const { b, id } = await ann();
  await make(b, id, "Rent", "2027-02-10", "FREQ=MONTHLY;COUNT=2");
  await make(b, id, "Reunion", "2027-12-10", "FREQ=YEARLY");
  await make(b, id, "Over", "2026-01-10", "FREQ=WEEKLY;COUNT=2");
  const ahead = eventsAhead(await listEventsFor(b.storage, id), NOW);
  expect(
    ahead.months.map((m) => [m.access.event.title, m.when.startLocal.slice(0, 10), m.dates]),
  ).toEqual([
    ["Rent", "2027-02-10", 1],
    ["Rent", "2027-03-10", 1],
  ]);
  expect(ahead.after.map((a) => a.event.title)).toEqual(["Reunion"]);
  const february = months(written((await home(b)).text)).get("February 2027") ?? "";
  expect(february).toContain('<span class="when">Wed 10 Feb · ');
  expect(february).not.toContain("dates in");
});

it("one going on as the days end is in them, not under a month too", async () => {
  const { b, id } = await ann();
  // 13:00 in Prague is the days' end: this one began an hour before it.
  await createEvent(b.storage, {
    creatorId: id,
    group: null,
    fields: {
      title: "Workshop",
      description: null,
      location: null,
      allDay: false,
      startLocal: "2027-01-08T12:00",
      endLocal: "2027-01-08T15:00",
      tzid: "Europe/Prague",
      rrule: "FREQ=WEEKLY;COUNT=2",
    },
    now: NOW,
  });
  const ahead = eventsAhead(await listEventsFor(b.storage, id), NOW);
  expect(ahead.months.map((m) => [m.when.startLocal.slice(0, 10), m.dates])).toEqual([
    ["2027-01-15", 1],
  ]);
});

it("what you saved is under its month and on the calendar's day, saying what it clashes with", async () => {
  const { b, id, csrf } = await ann();
  await make(b, id, "Dinner", "2027-06-12");
  const fest = await save(b, csrf, "Summer fest", "2027-06-12");
  const far = await save(b, csrf, "Far away", "2028-02-01");
  const text = written((await home(b)).text);
  const june = months(text).get("June 2027") ?? "";
  expect(june).toContain('<li class="on fc-saved clash"');
  expect(june).toContain(
    `<span class="when">Sat 12 Jun · 20:00–22:00</span><a href="${fest}">Summer fest</a>`,
  );
  expect(june).toContain("Clashes with Dinner");
  expect(june).toContain(`action="${WHATS_ON_PATH}/saved/going"`);
  expect(text).toContain(
    `<a href="${far}">Far away</a> <span class="muted">· Tuesday 1 February 2028`,
  );

  const on = async (m: string) => (await b.request(`/?view=calendar&m=${m}`)).text();
  expect(await on("2027-06")).toMatch(/data-pick="2027-06-12"[^>]*Summer fest/);
  expect(await on("2028-02")).toMatch(/data-pick="2028-02-01"[^>]*Far away/);
  // Mine is without it, as in its days.
  expect(await (await b.request("/?show=mine")).text()).not.toContain("Summer fest");
});

it("Going on one comes back to it under its month, yours now, with Undo", async () => {
  const { b, csrf } = await ann();
  const e = (await save(b, csrf, "Summer fest", "2027-06-12")).split("e=")[1] ?? "";
  const res = await b.request(`${WHATS_ON_PATH}/saved/going`, post({ csrf, e, from: "all" }));
  const back = res.headers.get("location") ?? "";
  expect(back).toMatch(/^\/\?went=.*#went$/);
  const june =
    months(await (await b.request(back.replace("#went", ""))).text()).get("June 2027") ?? "";
  expect(june).toContain("You're going to Summer fest");
  expect(june).toContain("Undo");
  expect(june.split("Summer fest</a>").length - 1).toBe(1);
});

it("a question's options are under their months, answered or not", async () => {
  const { b, id } = await ann();
  const bob = (await findOrCreatePerson(b.storage, "bob@example.org", { now: NOW })).id;
  const ask = (creatorId: string, other: string, title: string) =>
    createPollThread(b.storage, {
      creatorId,
      group: null,
      fields: { title, description: null, location: null, allDay: true, tzid: null },
      candidates: [
        { startLocal: "2027-04-03", endLocal: "2027-04-05" },
        { startLocal: "2027-05-01", endLocal: "2027-05-02" },
      ],
      people: [other],
      now: NOW,
    });
  await ask(id, bob, "Hike");
  await ask(bob, id, "Cabin");
  const by = months(written((await home(b)).text));
  expect([...by.keys()]).toEqual(["April 2027", "May 2027"]);
  expect(by.get("April 2027")).toMatch(
    /Sat 3 Apr – Sun 4 Apr<\/span>.*Hike<\/a> <span class="muted">· you: yes/,
  );
  expect(by.get("April 2027")).toMatch(/Cabin<\/a> <span class="muted">· not answered/);
});

it("says a date and its time, and both ends of whole days", () => {
  const all = { allDay: true, tzid: null };
  expect(datedTime({ ...all, startLocal: "2027-07-02", endLocal: "2027-07-03" })).toBe(
    "Fri 2 Jul · All day",
  );
  expect(datedTime({ ...all, startLocal: "2027-07-30", endLocal: "2027-08-02" })).toBe(
    "Fri 30 Jul – Sun 1 Aug",
  );
  const late = {
    allDay: false,
    tzid: "UTC",
    startLocal: "2027-07-02T20:00",
    endLocal: "2027-07-03T01:00",
  };
  expect(datedTime(late)).toBe("Fri 2 Jul · 20:00 – Sat 01:00");
});

it("months are in order, and rows in the order they start", () => {
  const row = (startLocal: string) => ({
    when: { allDay: false, startLocal, endLocal: startLocal, tzid: null },
  });
  const by = byMonth([row("2027-03-04T19:00"), row("2027-02-01T10:00"), row("2027-03-01T10:00")]);
  expect(by.map((m) => [m.month, m.rows.map((r) => r.when.startLocal.slice(8, 10))])).toEqual([
    ["2027-02", ["01"]],
    ["2027-03", ["01", "04"]],
  ]);
});

it("on the calendar, Going and Undo come back to the day pressed, however far ahead", async () => {
  const { b, csrf } = await ann();
  const e = (await save(b, csrf, "Summer fest", "2027-06-12")).split("e=")[1] ?? "";
  const calendar = "/?view=calendar&m=2027-06&day=2027-06-12";
  const row = { csrf, e, from: "all", m: "2027-06", day: "2027-06-12" };
  expect(await (await b.request(calendar)).text()).toContain(
    '<input type="hidden" name="m" value="2027-06" /><input type="hidden" name="day" value="2027-06-12" />',
  );
  const res = await b.request(`${WHATS_ON_PATH}/saved/going`, post(row));
  const back = res.headers.get("location") ?? "";
  expect(back).toMatch(/^\/\?view=calendar&m=2027-06&day=2027-06-12&went=[0-9a-f-]{36}#went$/);
  // One place to land, on that day of the calendar.
  const text = await (await b.request(back.replace("#went", ""))).text();
  expect(text.split('id="went"').length - 1).toBe(1);
  expect(text.indexOf('id="went"')).toBeGreaterThan(text.indexOf('data-rows="2027-06-12"'));
  const undone = await b.request(`${WHATS_ON_PATH}/saved/undo`, post(row));
  expect(undone.headers.get("location")).toBe(calendar);
});

it("a saved event's own page says what it clashes with, as its row does", async () => {
  const { b, id, csrf } = await ann();
  await make(b, id, "Dinner", "2027-06-12");
  const fest = await save(b, csrf, "Summer fest", "2027-06-12");
  const free = await save(b, csrf, "Quiet day", "2027-06-19");
  expect(await (await b.request(fest)).text()).toContain("Clashes with Dinner.");
  expect(await (await b.request(free)).text()).not.toContain("Clashes with");
});

it("what is folded after the year, or past, says its year when it isn't this one", async () => {
  const { b, id } = await ann();
  await make(b, id, "Next winter", "2027-12-01");
  await make(b, id, "Last winter", "2025-12-03");
  await make(b, id, "This autumn", "2026-10-07");
  const text = written((await home(b)).text);
  expect(text).toContain("Wed 1 Dec 2027, 19:00–21:00");
  expect(text).toContain("Wed 3 Dec 2025, 19:00–21:00");
  expect(text).toContain("Wed 7 Oct, 19:00–21:00");
});
