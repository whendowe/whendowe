// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { appEvents } from "../../src/app-api/events.js";
import { eventsAhead, eventsBetween, nextFirst, splitEvents } from "../../src/events/day-list.js";
import { createEvent, findEventForParticipant } from "../../src/events/event.js";
import { feedEntries } from "../../src/feeds/feed.js";
import { serializeFeed } from "../../src/feeds/ics.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { toGoogleEvent } from "../../src/providers/google-event.js";
import { fieldsHash, projectEntry } from "../../src/reconcile/project.js";
import { exdatesOf, firstOn } from "../../src/recurrence.js";
import { EVENTS_PATH } from "../../src/web/routes/events.js";
import { addAccount, type Browser, browser, home, post, written } from "../property/one-browser.js";

// Skip one date of what repeats (DESIGN §10 rc79): the event's page, and every place that reads a
// series. What is stored is in tests/contract/skip.suite.ts.

const NOW = "2101-11-01T10:00:00.000Z"; // a Tuesday; the class is on Thursdays

async function setUp(allDay = false) {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const phone = b.another();
  await addAccount(phone, "bea@example.org");
  const ann = await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW });
  const bea = await findOrCreatePerson(b.storage, "bea@example.org", { now: NOW });
  const { id } = await createEvent(b.storage, {
    creatorId: ann.id,
    group: null,
    fields: {
      title: "Class",
      description: null,
      location: null,
      allDay,
      startLocal: allDay ? "2101-11-03" : "2101-11-03T19:00",
      endLocal: allDay ? "2101-11-04" : "2101-11-03T21:00",
      tzid: allDay ? null : "Europe/Prague",
      rrule: "FREQ=WEEKLY",
    },
    people: [{ personId: bea.id, editTier: "view", visibility: "FULL" }],
    now: NOW,
  });
  const at = `${EVENTS_PATH}/${id}`;
  const send = async (who: Browser, fields: Record<string, string>) =>
    who.request(`${at}/dates`, post({ csrf: (await home(who)).csrf, ...fields }));
  const text = async (who: Browser, path = at) => written(await (await who.request(path)).text());
  const access = async () => {
    const a = await findEventForParticipant(b.storage, id, ann.id);
    if (a === null) throw new Error("access");
    return a;
  };
  const entry = async () => {
    const [e] = await feedEntries(
      b.storage,
      { personId: ann.id, groupId: null },
      { now: NOW, eventUrl: () => "https://whendowe.example/events/x" },
    );
    if (e === undefined) throw new Error("entry");
    return e;
  };
  return { b, phone, at, send, text, access, entry };
}

/** The list's line for a day. */
const line = (page: string, day: string) =>
  new RegExp(`<li id="d${day}"[^>]*>(.*?)</li>`, "s").exec(page)?.[1] ?? "";

it("Skip and Put back are plain buttons on the event's page, and say what they did", async () => {
  const { b, phone, at, send, text } = await setUp();
  expect(line(await text(b), "2101-11-10")).toContain(
    '<button type="submit" name="skip" value="2101-11-10">Skip<span class="wd-sr"> Thu 10 Nov</span></button>',
  );
  const done = await send(b, { skip: "2101-11-10" });
  expect([done.status, done.headers.get("location")]).toEqual([303, `${at}#d2101-11-10`]);
  const page = await text(b);
  expect(line(page, "2101-11-10")).toContain("<s>Thu 10 Nov, 19:00–21:00</s> · skipped");
  expect(line(page, "2101-11-10")).toContain('name="back" value="2101-11-10">Put back');
  expect(page).toContain("skipped Thu 10 Nov");
  // Everyone on it sees that it is skipped; only who may change the event has the buttons.
  const guest = await text(phone);
  expect(line(guest, "2101-11-10")).toContain("· skipped");
  expect(guest).not.toContain(`${at}/dates`);
  expect(line(guest, "2101-11-10")).not.toContain("<button");

  const writes = b.writes;
  expect((await send(b, { skip: "2101-11-10" })).status).toBe(303);
  expect(b.writes).toBe(writes);
  expect((await send(b, { back: "2101-11-10" })).status).toBe(303);
  expect(line(await text(b), "2101-11-10")).toContain(">Skip<");
  expect(await text(b)).toContain("put back Thu 10 Nov");
});

it("refuses without the form's token, from a guest or a stranger, and a date it doesn't have", async () => {
  const { b, phone, at, send, access } = await setUp();
  expect((await b.request(`${at}/dates`, post({ skip: "2101-11-10" }))).status).toBe(403);
  expect((await send(phone, { skip: "2101-11-10" })).status).toBe(403);
  const stranger = b.another();
  await addAccount(stranger, "zed@example.org");
  expect((await send(stranger, { skip: "2101-11-10" })).status).toBe(404);
  const wrong = await send(b, { skip: "2101-11-11" });
  expect(wrong.status).toBe(400);
  expect(await wrong.text()).toContain("a date of this event to come.");
  expect((await send(b, {})).status).toBe(400);
  // Looking changes nothing.
  expect((await b.request(`${at}/dates?skip=2101-11-10`)).status).toBe(404);
  expect((await access()).event).toMatchObject({ revision: 1, exdates: [] });
});

it("five dates stay in sight however many are skipped, and twenty more are folded", async () => {
  const { b, send, text } = await setUp();
  for (const skip of ["2101-11-03", "2101-11-10"]) await send(b, { skip });
  const page = await text(b);
  const [open = "", folded = ""] = page.split("<summary>Later dates</summary>");
  expect(open.match(/name="skip"/g)).toHaveLength(5);
  expect(open.match(/name="back"/g)).toHaveLength(2);
  expect(folded.match(/name="skip"/g)).toHaveLength(20);
  // Its first date is skipped, so the page says when it is by the first that is on.
  expect(page).toContain("<p>Thu 17 Nov, 19:00–21:00</p>");
});

it("home, a group's list, the year and the calendars leave the date out", async () => {
  const { b, send, text, access } = await setUp();
  await send(b, { skip: "2101-11-03" });
  const events = [await access()];
  const days = (rows: readonly { readonly when: { readonly startLocal: string } }[]) =>
    rows.map((r) => r.when.startLocal.slice(0, 10));
  expect(days(splitEvents(events, NOW).soon)).toEqual(["2101-11-10"]);
  expect(days(eventsBetween(events, "2101-11-01", "2101-11-20"))).toEqual([
    "2101-11-10",
    "2101-11-17",
  ]);
  expect(nextFirst(events, NOW).next?.when.startLocal).toBe("2101-11-10T19:00:00");
  expect(eventsAhead(events, NOW).months[0]).toMatchObject({ dates: 2 });
  await send(b, { skip: "2101-11-17" });
  expect(eventsAhead([await access()], NOW).months[0]).toMatchObject({ dates: 1 });
  const list = await text(b, "/");
  expect(list).toMatch(/<h2 class="day"[^>]*>Thu\w* <span class="n">10<\/span> Nov/);
  // In the calendar every day can be picked: the skipped one has nothing on it.
  expect(list.split(/<span class="n">3<\/span> Nov/).slice(1)).toEqual([
    expect.stringMatching(/^[^<]*<\/h2><p class="muted">Nothing on this day\./),
  ]);
});

it("feeds, Google's copy and the phone are told which dates are out, as each start is written", async () => {
  const timed = await setUp();
  const before = projectEntry(await timed.entry());
  // Nothing skipped: the copy is what it was before rc79, so none is written again for it.
  expect(before).not.toHaveProperty("exdates");
  await timed.send(timed.b, { skip: "2101-11-10" });
  const whole = await setUp(true);
  await whole.send(whole.b, { skip: "2101-11-10" });
  for (const [t, line, removed] of [
    [timed, "EXDATE;TZID=Europe/Prague:21011110T190000", "2101-11-10T19:00:00"],
    [whole, "EXDATE;VALUE=DATE:21011110", "2101-11-10"],
  ] as const) {
    const entry = await t.entry();
    const feed = serializeFeed({ name: "x", host: "whendowe.example", entries: [entry], now: NOW });
    expect(feed).toContain(`RRULE:FREQ=WEEKLY\r\n${line}\r\n`);
    const fields = projectEntry(entry);
    expect(toGoogleEvent(fields, { canonicalUid: "x" }).recurrence).toEqual([
      "RRULE:FREQ=WEEKLY",
      line,
    ]);
    expect(await fieldsHash(fields)).not.toBe(
      await fieldsHash(projectEntry({ ...entry, exdates: [] })),
    );
    expect(appEvents([entry])[0]?.removed).toEqual([removed]);
  }
});

it("what is stored oddly skips nothing, and a single event has nothing skipped", () => {
  const weekly = { startLocal: "2101-11-03T19:00", rrule: "FREQ=WEEKLY" };
  for (const odd of ["", "{}", '["soon"]', "[1]"]) expect(exdatesOf(odd, weekly)).toEqual([]);
  const stored = '["2101-11-10T08:00:00","2101-11-10T19:00:00"]';
  expect(exdatesOf(stored, weekly)).toEqual(["2101-11-10T19:00:00"]);
  expect(exdatesOf(stored, { ...weekly, rrule: null })).toEqual([]);
  // Every date skipped: it is still said when it would have been.
  const all = {
    ...weekly,
    allDay: false,
    endLocal: "2101-11-03T21:00",
    tzid: "Europe/Prague",
    rrule: "FREQ=WEEKLY;COUNT=1",
    exdates: ["2101-11-03T19:00:00"],
  };
  expect(firstOn(all)).toBe(all);
});
