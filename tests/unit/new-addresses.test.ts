// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { stmt } from "../../src/db/port.js";
import { type AccountLimits, madeLately } from "../../src/people/limits.js";
import { findOrCreatePerson, findPersonByEmail } from "../../src/people/person.js";
import { ASK_PATH } from "../../src/web/routes/ask.js";
import { EVENTS_PATH, POLLS_PATH } from "../../src/web/routes/events.js";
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

// How many new addresses one account can name in a day (DESIGN §10 rc82 A2), by every way there
// is: on an event, in a question, as a suggestion and in a group's invitation. Past the limit
// nobody of the form is named, it comes back as typed, and it says when there is room.

const NOW = "2101-10-01T10:00:00.000Z";
const NEXT_DAY = "2101-10-02T10:00:00.000Z";
const LIMITS: AccountLimits = { events: 50, questions: 50, groups: 50, addresses: 2, follows: 5 };
const REFUSED = "That is more new people than one account can add in a day.";
const LIFTS = "There is room for them from 2101-10-02 10:00 UTC.";

const EVENT = {
  title: "Dinner",
  start: "2101-11-21T19:00",
  end: "2101-11-21T21:00",
  tzid: "Europe/Prague",
};
const OPTION = {
  title: "Weeks",
  tzid: "Europe/Prague",
  o0e0day: "2101-12-17",
  o0e0from: "19:00",
  o0e0to: "21:00",
  act: "ask",
};

async function ann() {
  const clock = { now: NOW };
  const b = await browser({ now: () => clock.now, limits: LIMITS });
  await addAccount(b, "ann@example.org");
  await nameActive(b, "ann@example.org");
  const idOf = async (email: string) =>
    (await findOrCreatePerson(b.storage, email, { now: NOW })).id;
  const id = await idOf("ann@example.org");
  const send = async (path: string, fields: Record<string, string>, as: Browser = b) =>
    as.request(path, post({ csrf: (await home(as)).csrf, ...fields }));
  const made = async (path: string, fields: Record<string, string>) => {
    const res = await send(path, fields);
    expect(res.status).toBe(303);
    return res.headers.get("location") ?? "";
  };
  const named = async (who = id) =>
    (await madeLately(b.storage, who))
      .filter((m) => m.what === "addresses")
      .reduce((sum, m) => sum + m.how_many, 0);
  const exists = async (email: string) => (await findPersonByEmail(b.storage, email)) !== null;
  return { b, id, idOf, clock, send, made, named, exists };
}

it("a new event or question naming too many: refused, kept as typed, and nobody made of it", async () => {
  const t = await ann();
  await t.made(EVENTS_PATH, { ...EVENT, email: "one@example.org" });
  expect(await t.named()).toBe(1);
  const email = "two@example.org, three@example.org";
  const ask = await t.made(ASK_PATH, {});
  const tries = [
    await t.send(EVENTS_PATH, { ...EVENT, email }),
    await t.send(POLLS_PATH, {
      title: "Weeks",
      tzid: "Europe/Prague",
      start_0: EVENT.start,
      end_0: EVENT.end,
      email,
    }),
    await t.send(ask, { ...OPTION, email }),
  ];
  for (const res of tries) {
    expect(res.status).toBe(400);
    const text = await res.text();
    expect(text).toContain(`${REFUSED} ${LIFTS}`);
    for (const e of email.split(", ")) expect(text).toContain(e);
  }
  for (const e of email.split(", ")) expect(await t.exists(e)).toBe(false);
  expect(await t.named()).toBe(1);

  // One more fits, by any of them; then a question by its plain form is refused too.
  await t.made(ask, { ...OPTION, email: "two@example.org" });
  const plan = { name: "Weeks", tzid: "Europe/Prague", email: "three@example.org" };
  const refused = await t.send(PLANS_PATH, plan);
  expect(refused.status).toBe(400);
  expect(await refused.text()).toContain(LIFTS);
  expect(await t.exists("three@example.org")).toBe(false);
  t.clock.now = NEXT_DAY;
  await t.made(PLANS_PATH, plan);
});

it("people you share something with don't count, typed or picked, nor do you", async () => {
  const t = await ann();
  await t.made(EVENTS_PATH, { ...EVENT, email: "one@example.org, two@example.org" });
  expect(await t.named()).toBe(2);
  // Nothing is left of the day, and they can still be added anywhere.
  const both = "One@Example.org, two@example.org, ann@example.org";
  const event = await t.made(EVENTS_PATH, { ...EVENT, email: both });
  await t.made(PLANS_PATH, { name: "Weeks", tzid: "Europe/Prague", email: "one@example.org" });
  const group = await t.made(GROUPS_PATH, { name: "Table" });
  expect((await t.send(`${group}/invites`, { email: "two@example.org" })).status).toBe(200);
  const empty = await t.made(EVENTS_PATH, EVENT);
  const picked = { person: await t.idOf("one@example.org") };
  expect((await t.send(`${empty}/people`, picked)).status).toBe(303);
  expect(await t.named()).toBe(2);
  expect((await t.send(`${event}/people`, { email: "new@example.org" })).status).toBe(429);
});

it("an account someone has here counts like any address: the count doesn't tell them apart", async () => {
  const t = await ann();
  await addAccount(t.b.another(), "zoe@example.org");
  await t.made(EVENTS_PATH, { ...EVENT, email: "zoe@example.org, nobody@example.org" });
  expect(await t.named()).toBe(2);
});

it("added to an event: all of them or none, and someone on it already isn't counted", async () => {
  const t = await ann();
  const event = await t.made(EVENTS_PATH, EVENT);
  expect((await t.send(`${event}/people`, { email: "one@example.org" })).status).toBe(303);
  await t.send(`${event}/people`, { email: "one@example.org" });
  expect(await t.named()).toBe(1);
  const mails = t.b.sent.length;
  const res = await t.send(`${event}/people`, { email: "two@example.org, three@example.org" });
  expect(res.status).toBe(429);
  const text = await res.text();
  expect(text).toContain(`${REFUSED} ${LIFTS} Nobody was added.`);
  expect(text).toContain("two@example.org, three@example.org");
  expect(await t.exists("two@example.org")).toBe(false);
  expect(t.b.sent).toHaveLength(mails);
  expect((await t.send(`${event}/people`, { email: "two@example.org" })).status).toBe(303);
});

it("invited to a group: all of them or none, and naming one again counts again", async () => {
  const t = await ann();
  const invites = `${await t.made(GROUPS_PATH, { name: "Table" })}/invites`;
  expect((await t.send(invites, { email: "one@example.org" })).status).toBe(200);
  const mails = t.b.sent.length;
  const res = await t.send(invites, { email: "two@example.org, three@example.org" });
  expect(res.status).toBe(429);
  const text = await res.text();
  expect(text).toContain(`${REFUSED} ${LIFTS} Nobody was invited.`);
  expect(text).toContain("three@example.org");
  expect(t.b.sent).toHaveLength(mails);
  // An invitation isn't yet something shared.
  expect((await t.send(invites, { email: "one@example.org" })).status).toBe(200);
  expect(await t.named()).toBe(2);
  expect((await t.send(invites, { email: "one@example.org" })).status).toBe(429);
});

it("suggested by a guest: counted once, for the guest, and not for who invites them", async () => {
  const t = await ann();
  const event = await t.made(EVENTS_PATH, { ...EVENT, email: "bea@example.org" });
  const bea = t.b.another();
  await addAccount(bea, "bea@example.org");
  await t.send(`${event}/bringing`, { bringing: "suggest" });
  await t.send(`${event}/attendance`, { attendance: "going" }, bea);
  const suggest = (email: string) => t.send(`${event}/suggestions`, { email }, bea);
  expect((await suggest("one@example.org")).status).toBe(200);
  const res = await suggest("two@example.org, three@example.org");
  expect(res.status).toBe(429);
  expect(await res.text()).toContain(`${REFUSED} ${LIFTS} Nobody was suggested.`);
  const waiting = await t.b.storage.query(stmt("SELECT id, email FROM guest_suggestion"));
  expect(waiting.map((w) => w.email)).toEqual(["one@example.org"]);
  expect(await t.named(await t.idOf("bea@example.org"))).toBe(1);
  await t.send(`${event}/suggestions/invite`, { suggestion: String(waiting[0]?.id) });
  expect(await t.exists("one@example.org")).toBe(true);
  expect(await t.named()).toBe(1);
});
