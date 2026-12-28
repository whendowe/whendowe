// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { listEventsFor } from "../../src/events/event.js";
import { readingOf, readTyped } from "../../src/events/typed.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { ADD_PATH } from "../../src/web/add-typed.js";
import { WHATS_ON_VIEW } from "../../src/web/layout.js";
import { addAccount, browser, home, post } from "../property/one-browser.js";

// Add, beside Ask when (DESIGN §10 rc79, E1): it saves what the page showed, on the day picked in
// the calendar, and comes back to it there; anything else opens the New event form with what was
// typed, and saves nothing until that is sent.

const NOW = "2026-10-24T08:00:00.000Z";
const DAY = "2026-10-29";
const ZONE = "Europe/Prague";

async function ann() {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const { csrf } = await home(b);
  const { id } = await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW });
  const add = (title: string, fields: Record<string, string> = {}) =>
    b.request(ADD_PATH, post({ csrf, title, day: DAY, m: "2026-10-24", tzid: ZONE, ...fields }));
  /** As the page's script sends it, with what it showed. */
  const shown = (title: string, fields: Record<string, string> = {}) =>
    add(title, { read: readingOf(readTyped(title), DAY), ...fields });
  const events = async () => (await listEventsFor(b.storage, id)).map((a) => a.event);
  return { b, add, shown, events };
}

const value = (text: string, name: string) =>
  new RegExp(`<input[^>]* name="${name}"[^>]* value="([^"]*)"`).exec(text)?.[1];

it("saves what was shown, on the day picked, and comes back to it in the calendar", async () => {
  const { b, shown, events } = await ann();
  const res = await shown("dentist 14:30 1h");
  expect(res.status).toBe(303);
  const back = `/?view=calendar&m=2026-10-24&day=${DAY}#cal-day`;
  expect(res.headers.get("location")).toBe(back);
  expect(await events()).toMatchObject([
    {
      title: "dentist",
      allDay: false,
      startLocal: `${DAY}T14:30:00`,
      endLocal: `${DAY}T15:30:00`,
      tzid: ZONE,
      rrule: null,
      groupId: null,
      status: "scheduled",
    },
  ]);
  const page = await (await b.request(back.replace("#cal-day", ""))).text();
  expect(page).toMatch(
    new RegExp(`<section data-rows="${DAY}"><h2.*?14:30–15:30.*?>dentist</a>`, "s"),
  );
});

it("with no time it is all day, and one past midnight ends the day after", async () => {
  const { shown, events } = await ann();
  // From Mine, back to Mine; from weeks that haven't got the day, to those that have.
  const mine = await shown("Trip", { show: "mine", m: "2026-12" });
  expect(mine.headers.get("location")).toBe(
    `/?show=mine&view=calendar&m=${DAY}&day=${DAY}#cal-day`,
  );
  expect((await shown("Party 22:00-02:00")).status).toBe(303);
  expect(await events()).toMatchObject([
    { title: "Trip", allDay: true, startLocal: DAY, endLocal: "2026-10-30", tzid: null },
    { title: "Party", startLocal: `${DAY}T22:00:00`, endLocal: "2026-10-30T02:00:00" },
  ]);
});

it("saves nothing that wasn't shown: the form opens, filled in with what was understood", async () => {
  const { b, add, shown, events } = await ann();
  const before = b.writes;
  // No script; a script that showed something else; more to say; not sure; no zone to save it in.
  const forms = [
    await add("dentist 14:30 1h"),
    await add("dentist 14:30 1h", { read: `${DAY}|870-990|dentist` }),
    await add("dentist 14:30 1h", { read: "2026-10-30|870-930|dentist" }),
    await shown("dentist 14:30 1h", { more: "1" }),
    await shown("dentist 14:30 1h", { tzid: "" }),
  ];
  for (const res of forms) {
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("<h1>New event</h1>");
    expect(text).toContain('<form method="post" action="/events"');
    expect(value(text, "title")).toBe("dentist");
    expect(value(text, "start")).toBe(`${DAY}T14:30`);
    expect(value(text, "end")).toBe(`${DAY}T15:30`);
  }
  const unsure = await (await shown("dentist tomorrow")).text();
  expect(value(unsure, "title")).toBe("dentist tomorrow");
  expect(value(unsure, "start")).toBe(`${DAY}T00:00`);
  expect(unsure).toMatch(/name="allDay" checked/);
  expect(b.writes).toBe(before);
  expect(await events()).toEqual([]);
});

it("with no day picked, a time is on today in the form, which says so; a name alone has none", async () => {
  const { add, events } = await ann();
  const read = "|870-930|dentist";
  for (const day of ["", "2026-02-31", "nonsense"]) {
    const text = await (await add("dentist 14:30 1h", { day, read })).text();
    expect(value(text, "start")).toBe("2026-10-24T14:30");
    expect(text).toContain("No day was picked, so this is on today: choose the day.");
  }
  const named = await (await add("dentist", { day: "" })).text();
  expect(value(named, "title")).toBe("dentist");
  expect(value(named, "start")).toBe("");
  expect(named).not.toContain("No day was picked");
  expect(await events()).toEqual([]);
});

it("every day of Your events' calendar can be picked, an empty one too, and the field has it", async () => {
  const { b } = await ann();
  const text = await (await b.request(`/?view=calendar&m=2026-10-24&day=${DAY}`)).text();
  expect(text.match(/data-pick="/g)).toHaveLength(35);
  expect(text).toContain(
    `<a class="d" href="/?view=calendar&amp;m=2026-10-24&amp;day=${DAY}#cal-day" data-pick="${DAY}" aria-current="true" aria-label="Thursday 29 October"><b>29</b></a>`,
  );
  expect(text).toMatch(
    new RegExp(`<section data-rows="${DAY}"><h2 class="day">[^\\n]*Nothing on this day.`),
  );
  expect(value(text, "day")).toBe(DAY);
  expect(value(text, "m")).toBe("2026-10-24");
  // In the list there is no day picked, and What's on's days are those with something on.
  expect(value(await (await b.request("/")).text(), "day")).toBe("");
  const on = await (await b.request(`${WHATS_ON_VIEW}&view=calendar`)).text();
  expect(on).toContain(`formaction="${ADD_PATH}"`);
  expect(on).not.toContain("data-pick=");
});
