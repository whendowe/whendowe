// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { accountLimitsOf, loadConfig } from "../../src/config.js";
import { createEvent, listEventsFor } from "../../src/events/event.js";
import { readingOf, readTyped } from "../../src/events/typed.js";
import type { AccountLimits } from "../../src/people/limits.js";
import { findOrCreatePerson, findPersonByEmail } from "../../src/people/person.js";
import { createPollThread } from "../../src/plans/plan.js";
import { listThreadsFor } from "../../src/plans/thread.js";
import { ADD_PATH } from "../../src/web/add-typed.js";
import { ASK_PATH } from "../../src/web/routes/ask.js";
import { EVENTS_PATH, POLLS_PATH } from "../../src/web/routes/events.js";
import { FOLLOWING_PATH } from "../../src/web/routes/following.js";
import { GROUPS_PATH } from "../../src/web/routes/groups.js";
import { PLANS_PATH } from "../../src/web/routes/plans.js";
import {
  addAccount,
  type Browser,
  browser,
  home,
  nameActive,
  post,
} from "../property/one-browser.js";

// What one account can make, by every way there is (DESIGN §10 rc80): each refuses past the limit,
// says when it lifts, and keeps what was typed. The counting itself is in the contract suite.

const NOW = "2101-10-01T10:00:00.000Z";
const LIMITS: AccountLimits = { events: 1, questions: 1, groups: 1, addresses: 50, follows: 1 };
const LIFTS = "You can make more from 2101-10-02 10:00 UTC.";

const EVENT = {
  title: "Dinner <at ours>",
  start: "2101-11-21T19:00",
  end: "2101-11-21T21:00",
  tzid: "Europe/Prague",
};

async function ann() {
  const clock = { now: NOW };
  const b = await browser({ now: () => clock.now, limits: LIMITS });
  await addAccount(b, "ann@example.org");
  await nameActive(b, "ann@example.org");
  const id = (await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW })).id;
  const send = async (path: string, fields: Record<string, string>, as: Browser = b) =>
    as.request(path, post({ csrf: (await home(as)).csrf, ...fields }));
  /** Use up the day's one event, or question. */
  const spend = async (what: "event" | "question") => {
    const res =
      what === "event"
        ? await send(EVENTS_PATH, EVENT)
        : await send(PLANS_PATH, { name: "Weeks", tzid: "Europe/Prague", email: "x@example.org" });
    expect(res.status).toBe(303);
  };
  const events = async () => (await listEventsFor(b.storage, id)).length;
  const questions = async () => (await listThreadsFor(b.storage, id)).length;
  return { b, id, clock, send, spend, events, questions };
}

it("the settings have the design's defaults; one that is no number, or none, stops the start", () => {
  expect(accountLimitsOf(loadConfig({}))).toEqual({
    events: 100,
    questions: 50,
    groups: 10,
    addresses: 100,
    follows: 20,
  });
  const names = [
    "EVENTS_PER_ACCOUNT_PER_DAY",
    "QUESTIONS_PER_ACCOUNT_PER_DAY",
    "GROUPS_PER_ACCOUNT_PER_DAY",
    "NEW_ADDRESSES_PER_ACCOUNT_PER_DAY",
    "FOLLOWS_PER_OWNER",
  ];
  for (const name of names) {
    expect(Object.values(accountLimitsOf(loadConfig({ [name]: "7" })))).toContain(7);
    for (const wrong of ["", "0", "-1", "2.5", "many"])
      expect(() => loadConfig({ [name]: wrong })).toThrow();
  }
});

it("an event by the form: refused, kept as typed, nobody made of it, and made once it lifts", async () => {
  const t = await ann();
  await t.spend("event");
  const res = await t.send(EVENTS_PATH, { ...EVENT, email: "new@example.org" });
  expect(res.status).toBe(400);
  const text = await res.text();
  expect(text).toContain("You&#39;ve made as many events as one account can in a day.");
  expect(text).toContain(LIFTS);
  expect(text).toContain('value="Dinner &lt;at ours&gt;"');
  expect(text).toContain("new@example.org");
  expect(await findPersonByEmail(t.b.storage, "new@example.org")).toBeNull();
  expect(await t.events()).toBe(1);
  t.clock.now = "2101-10-02T10:00:00.000Z";
  expect((await t.send(EVENTS_PATH, EVENT)).status).toBe(303);
});

it("an event by a group's form, by Add, and by Ask when with nobody to ask", async () => {
  const t = await ann();
  const group = (await t.send(GROUPS_PATH, { name: "Table" })).headers.get("location") ?? "";
  const ask = (await t.send(ASK_PATH, {})).headers.get("location") ?? "";
  await t.spend("event");

  const form = await t.send(`${group}/events`, EVENT);
  expect(form.status).toBe(400);
  expect(await form.text()).toContain(LIFTS);

  const day = "2101-11-21";
  const add = await t.send(ADD_PATH, {
    title: "pizza 19:00 2h",
    day,
    tzid: "Europe/Prague",
    read: readingOf(readTyped("pizza 19:00 2h"), day),
  });
  const added = await add.text();
  expect(added).toContain(LIFTS);
  expect(added).toContain('value="pizza"');

  const asked = await t.send(ask, {
    title: "Alone",
    tzid: "Europe/Prague",
    o0e0day: "2101-12-17",
    o0e0from: "19:00",
    o0e0to: "21:00",
    act: "ask",
  });
  expect(asked.status).toBe(400);
  const again = await asked.text();
  expect(again).toContain(LIFTS);
  expect(again).toContain('value="Alone"');
  // The question is still there, to make tomorrow.
  expect((await t.b.request(ask)).status).toBe(200);
  expect(await t.events()).toBe(1);
});

it("Going to an event of a calendar you follow", async () => {
  const t = await ann();
  await t.b.storage.batch([
    {
      sql: "INSERT INTO followed_calendar (id, url, created_at) VALUES ('cal', 'https://a.example/a.ics', ?)",
      params: [NOW],
    },
    {
      sql: "INSERT INTO calendar_follow (id, calendar_id, person_id, colour, created_at) VALUES ('f', 'cal', ?, 'f1', ?)",
      params: [t.id, NOW],
    },
    {
      sql: `INSERT INTO followed_event (calendar_id, uid, title, start_local, end_local, tzid, all_day, status)
            VALUES ('cal', 'u', 'Social', '2101-10-05T19:00:00', '2101-10-05T21:00:00', 'Europe/Prague', 0, 'confirmed')`,
      params: [],
    },
  ]);
  await t.spend("event");
  const res = await t.send("/whats-on/cal/going", { e: "u" });
  expect(res.status).toBe(429);
  const text = await res.text();
  expect(text).toContain(LIFTS);
  expect(text).toContain("Back to Social");
  expect(await t.events()).toBe(1);
});

it("choosing a question's option, and the yes that decides between two", async () => {
  const t = await ann();
  const other = async (name: string) =>
    (await findOrCreatePerson(t.b.storage, `${name}@example.org`, { now: NOW })).id;
  const [bo, cid] = [await other("bo"), await other("cid")];
  const make = (people: string[]) =>
    createPollThread(t.b.storage, {
      creatorId: t.id,
      group: null,
      fields: { title: "When", description: null, location: null, allDay: true, tzid: null },
      candidates: [{ startLocal: "2101-11-21", endLocal: "2101-11-22" }],
      people,
      now: NOW,
    });
  const three = await make([bo, cid]);
  const two = await make([bo]);
  await t.spend("event");

  await t.send(`${PLANS_PATH}/${three.threadId}/p/${three.planIds[0]}/accept`, {});
  await t.b.pass();
  const said = await (await t.b.request(`${PLANS_PATH}/${three.threadId}`)).text();
  expect(said).toContain("Nothing was chosen.");

  const bos = t.b.another();
  await addAccount(bos, "bo@example.org");
  const path = `${PLANS_PATH}/${two.threadId}`;
  const yes = `plan_${two.planIds[0]}`;
  const onPlan = await t.send(`${path}/p/${two.planIds[0]}/vote`, { answer: "yes" }, bos);
  const onThread = await t.send(`${path}/answers`, { [yes]: "yes" }, bos);
  for (const res of [onPlan, onThread]) {
    expect(res.status).toBe(409);
    const text = await res.text();
    expect(text).toContain("Your answer is saved.");
    expect(text).toContain("Answer yes again after 2101-10-02 10:00 UTC.");
  }
  expect(await t.events()).toBe(1);
});

it("a question by each form: refused, kept as typed, and nobody made of it", async () => {
  const t = await ann();
  const ask = (await t.send(ASK_PATH, {})).headers.get("location") ?? "";
  await t.spend("question");

  const plan = await t.send(PLANS_PATH, {
    name: "More weeks",
    tzid: "Europe/Prague",
    email: "new@example.org",
  });
  const poll = await t.send(POLLS_PATH, {
    title: "More weeks",
    tzid: "Europe/Prague",
    start_0: "2101-11-21T19:00",
    end_0: "2101-11-21T21:00",
    email: "new@example.org",
  });
  const asked = await t.send(ask, {
    title: "More weeks",
    tzid: "Europe/Prague",
    o0e0day: "2101-12-17",
    o0e0from: "19:00",
    o0e0to: "21:00",
    email: "new@example.org",
    act: "ask",
  });
  for (const res of [plan, poll, asked]) {
    expect(res.status).toBe(400);
    const text = await res.text();
    expect(text).toContain("You&#39;ve made as many questions as one account can in a day.");
    expect(text).toContain(LIFTS);
    expect(text).toContain('value="More weeks"');
    expect(text).toContain("new@example.org");
  }
  expect(await findPersonByEmail(t.b.storage, "new@example.org")).toBeNull();
  expect(await t.questions()).toBe(1);
});

it("a group, and a calendar followed for you or for a group", async () => {
  const t = await ann();
  const made = await t.send(GROUPS_PATH, { name: "Table" });
  expect(made.status).toBe(303);
  const second = await t.send(GROUPS_PATH, { name: "Choir" });
  expect(second.status).toBe(400);
  const text = await second.text();
  expect(text).toContain("You&#39;ve made as many groups as one account can in a day.");
  expect(text).toContain(LIFTS);
  expect(text).toContain('value="Choir"');

  const id = (made.headers.get("location") ?? "").split("/").at(-1) ?? "";
  for (const [forWhom, who] of [
    ["me", "You follow 1"],
    [id, "That group follows 1"],
  ] as const) {
    const link = (n: number) => `https://club.example/${n}.ics`;
    expect((await t.send(FOLLOWING_PATH, { link: link(1), for: forWhom })).status).toBe(303);
    const full = await t.send(FOLLOWING_PATH, { link: link(2), for: forWhom });
    expect(full.status).toBe(409);
    const page = await full.text();
    expect(page).toContain(who);
    expect(page).toContain("Stop following one to follow another.");
    expect(page).toContain(`value="${link(2)}"`);
    if (forWhom === id) expect(page).toContain(`<option value="${id}" selected>`);
  }
});

it("an instance that sets none has the defaults, not none", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const { csrf } = await home(b);
  const statuses: number[] = [];
  for (let i = 0; i < 11; i += 1)
    statuses.push((await b.request(GROUPS_PATH, post({ csrf, name: `G${i}` }))).status);
  expect(statuses).toEqual([...Array(10).fill(303), 400]);
  // Made some other way than by the routes, nothing is counted.
  const id = (await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW })).id;
  await createEvent(b.storage, {
    creatorId: id,
    group: null,
    fields: {
      title: "x",
      description: null,
      location: null,
      allDay: true,
      startLocal: "2101-11-21",
      endLocal: "2101-11-22",
      tzid: null,
    },
    now: NOW,
  });
  expect((await listEventsFor(b.storage, id)).length).toBe(1);
});
