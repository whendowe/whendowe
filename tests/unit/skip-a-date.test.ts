// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { createEvent, findEventForParticipant } from "../../src/events/event.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { firstOn } from "../../src/recurrence.js";
import { EVENTS_PATH } from "../../src/web/routes/events.js";
import { addAccount, type Browser, browser, home, post, written } from "../property/one-browser.js";

// Skip one date of what repeats (DESIGN §10 rc79) on the event's page. What is stored is in
// tests/contract/skip.suite.ts; what reads it, in tests/unit/skipped-dates.test.ts.

const NOW = "2101-11-01T10:00:00.000Z"; // a Tuesday; the class is on Thursdays

async function setUp() {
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
      allDay: false,
      startLocal: "2101-11-03T19:00",
      endLocal: "2101-11-03T21:00",
      tzid: "Europe/Prague",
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
  return { b, phone, at, send, text, access };
}

/** The list's line for a day. */
const line = (page: string, day: string) =>
  new RegExp(`<li id="d${day}"[^>]*>(.*?)</li>`, "s").exec(page)?.[1] ?? "";

it("Skip and Put back are plain buttons on the event's page, and say what they did", async () => {
  const { b, phone, at, send, text } = await setUp();
  expect(line(await text(b), "2101-11-10")).toContain(
    '<button type="submit" name="skip" value="2101-11-10" style="flex:none">Skip<span class="wd-sr"> Thu 10 Nov</span></button>',
  );
  const done = await send(b, { skip: "2101-11-10" });
  expect([done.status, done.headers.get("location")]).toEqual([303, `${at}#d2101-11-10`]);
  const page = await text(b);
  expect(line(page, "2101-11-10")).toContain("<s>Thu 10 Nov, 19:00–21:00</s> · skipped");
  expect(line(page, "2101-11-10")).toContain(
    'name="back" value="2101-11-10" style="flex:none">Put back',
  );
  expect(page).toContain("skipped Thu 10 Nov");
  // Everyone on it sees that it is skipped; only who may change the event has the buttons.
  const guest = await text(phone);
  expect(guest).toContain(
    '<li><span class="muted"><s>Thu 10 Nov, 19:00–21:00</s> · skipped</span></li>',
  );
  expect(guest).not.toContain(`${at}/dates`);
  expect(guest).not.toMatch(/name="(skip|back)" value="2101/);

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

it("the hours leave the date out as well, until it is put back", async () => {
  const { b, send, text } = await setUp();
  const inHours = async () =>
    (await text(b, "/?view=calendar&hours=2101-11-10")).match(
      /<li class="blk[^>]*>(?:(?!<\/li>).)*Class/gs,
    )?.length ?? 0;
  // In the four days, and in the week they are in.
  expect(await inHours()).toBe(2);
  await send(b, { skip: "2101-11-10" });
  expect(await inHours()).toBe(0);
  await send(b, { back: "2101-11-10" });
  expect(await inHours()).toBe(2);
});

it("with every date skipped, it still says when it would have been", () => {
  const all = {
    allDay: false,
    startLocal: "2101-11-03T19:00",
    endLocal: "2101-11-03T21:00",
    tzid: "Europe/Prague",
    rrule: "FREQ=WEEKLY;COUNT=1",
    exdates: ["2101-11-03T19:00:00"],
  };
  expect(firstOn(all)).toBe(all);
});
