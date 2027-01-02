// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { NOT_ONE_EMOJI } from "../../src/emoji.js";
import { createEvent, editEvent, findEventForParticipant } from "../../src/events/event.js";
import { readingOf, readTypedEvent } from "../../src/events/typed.js";
import { follow, followsFor } from "../../src/following/follow.js";
import { createGroup, findGroupForMember, groupEmoji } from "../../src/people/group.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { createPollThread } from "../../src/plans/plan.js";
import { findThreadForMember } from "../../src/plans/thread.js";
import { ADD_PATH } from "../../src/web/add-typed.js";
import { EVENTS_PATH, GROUPS_PATH } from "../../src/web/layout.js";
import { ASK_PATH } from "../../src/web/routes/ask.js";
import { FOLLOWING_PATH } from "../../src/web/routes/following.js";
import { PLANS_PATH } from "../../src/web/routes/plans.js";
import { SAVE_PATH } from "../../src/web/routes/save.js";
import { addAccount, browser, home, post } from "../property/one-browser.js";

// The emoji's field and where it is drawn (DESIGN §10 *A picture and an emoji*, rc84 E1): beside
// the name on every form that has one, a refusal keeping what was typed and saying why; before the
// name on the event's page and the question's; and nothing of it for who sees only Busy.

const NOW = "2101-11-01T10:00:00.000Z";
const TIME = { startLocal: "2101-11-21T18:00", endLocal: "2101-11-21T20:00" };
const CLIMB = {
  title: "Climbing",
  emoji: "🧗",
  description: null,
  location: null,
  allDay: false,
  tzid: "Europe/Prague",
};
const WHEN = { start: TIME.startLocal, end: TIME.endLocal, tzid: "Europe/Prague" };
const BEFORE = '<span aria-hidden="true">🧗</span> Climbing';

async function ann() {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const { csrf } = await home(b);
  const { id } = await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW });
  const send = (path: string, fields: Record<string, string>) =>
    b.request(path, post({ csrf, ...fields }));
  const page = async (path: string) => (await b.request(path)).text();
  return { b, id, send, page };
}

/** What the page's emoji field holds. */
const held = (page: string) => /<input name="emoji"[^>]* value="([^"]*)"/.exec(page)?.[1];

it("an event's form keeps one, refuses anything else with what was typed, and its page shows it", async () => {
  const { send, page } = await ann();
  const refused = await send(EVENTS_PATH, { ...WHEN, title: "Climbing", emoji: "climb" });
  expect(refused.status).toBe(400);
  const again = await refused.text();
  expect(again).toContain(NOT_ONE_EMOJI);
  expect(held(again)).toBe("climb");
  expect(again).toContain('value="Climbing"');
  const made = await send(EVENTS_PATH, { ...WHEN, title: "Climbing", emoji: "🧗" });
  const event = made.headers.get("location") ?? "";
  // rc84 P1: with no picture, it is large on top of the page, and not before the name as well.
  expect(await page(event)).toMatch(/class="top-emoji"[^>]*><span>🧗<\/span><\/div><h1>Climbing/);
  expect(held(await page(`${event}/edit`))).toBe("🧗");
  const edit = { ...WHEN, title: "Climbing" };
  expect((await send(event, { ...edit, emoji: "🎉", revision: "1" })).status).toBe(303);
  expect(await page(event)).toContain("changed the emoji from 🧗 to 🎉");
  expect((await send(event, { ...edit, emoji: "", revision: "2" })).status).toBe(303);
  const bare = await page(event);
  expect(bare).toContain("<h1>Climbing");
  expect(bare).toContain("removed the emoji: 🎉");
});

it("one put on the form of an event from a followed calendar leaves it following (rc59)", async () => {
  const { b, id, send } = await ann();
  const event = await createEvent(b.storage, {
    creatorId: id,
    group: null,
    fields: { ...CLIMB, ...TIME, emoji: null, description: "Bring shoes.\nDoors at six." },
    now: NOW,
    followedFrom: "wall/1",
  });
  const until = async () =>
    (
      await b.storage.query({
        sql: "SELECT revision, followed_until FROM canonical_event WHERE id = ?",
        params: [event.id],
      })
    )[0];
  // As a browser sends the notes back, which nobody changed.
  const form = { ...WHEN, title: "Climbing", description: "Bring shoes.\r\nDoors at six." };
  const at = `${EVENTS_PATH}/${event.id}`;
  expect((await send(at, { ...form, emoji: "🧗", revision: "1" })).status).toBe(303);
  expect(await until()).toEqual({ revision: 2, followed_until: "2" });
  const renamed = { ...form, title: "Bouldering", emoji: "🎉", revision: "2" };
  expect((await send(at, renamed)).status).toBe(303);
  expect(await until()).toEqual({ revision: 3, followed_until: "2" });
});

it("a name that begins with the same emoji isn't drawn with it twice", async () => {
  const { b, id, page } = await ann();
  const fields = { ...CLIMB, ...TIME, title: "🧗 Climbing" };
  const event = await createEvent(b.storage, { creatorId: id, group: null, fields, now: NOW });
  expect(await page(`${EVENTS_PATH}/${event.id}`)).toMatch(
    /class="top-emoji"[^>]*><span>🧗<\/span><\/div><h1>Climbing/,
  );
});

it("who sees only Busy is shown neither it nor that it changed, and can't change it unseen", async () => {
  const { b, id } = await ann();
  const bob = b.another();
  await addAccount(bob, "bob@example.org");
  const { id: his } = await findOrCreatePerson(b.storage, "bob@example.org", { now: NOW });
  const event = await createEvent(b.storage, {
    creatorId: id,
    group: null,
    fields: { ...CLIMB, ...TIME },
    now: NOW,
    people: [{ personId: his, editTier: "edit", visibility: "BUSY" }],
  });
  const access = await findEventForParticipant(b.storage, event.id, id);
  if (access === null) throw new Error("expected to take part");
  const fields = { ...CLIMB, ...TIME, emoji: "🎉" };
  await editEvent(b.storage, access, { fields, actorId: id, now: NOW });
  const at = `${EVENTS_PATH}/${event.id}`;
  for (const path of [at, `${at}/edit`]) {
    const text = await (await bob.request(path)).text();
    expect(text).toContain("Busy");
    expect(text).not.toMatch(/🧗|🎉|the emoji|something else|name="emoji"/);
  }
  const { csrf } = await home(bob);
  const moved = { ...WHEN, end: "2101-11-21T21:00", emoji: "🎲", revision: "2", csrf };
  expect((await bob.request(at, post(moved))).status).toBe(303);
  const now = await findEventForParticipant(b.storage, event.id, id);
  expect(now?.event).toMatchObject({ emoji: "🎉", endLocal: "2101-11-21T21:00:00" });
});

it("an emoji typed first is taken by Add and by Ask when, and the form opens with it", async () => {
  const { send, page } = await ann();
  const title = "🧗 climbing 18:00";
  const day = "2101-11-21";
  const read = readingOf(readTypedEvent(title), day);
  const add = { title, day, m: day, tzid: "Europe/Prague" };
  const form = await (await send(ADD_PATH, add)).text();
  expect(held(form)).toBe("🧗");
  expect(form).toContain('value="climbing"');
  const saved = await send(ADD_PATH, { ...add, read });
  expect(saved.status).toBe(303);
  const at = /\/events\/[0-9a-f-]{36}/.exec(
    await page((saved.headers.get("location") ?? "").replace(/#.*/, "")),
  );
  expect(await page(at?.[0] ?? "")).toMatch(
    /class="top-emoji"[^>]*><span>🧗<\/span><\/div><h1>climbing/,
  );

  const ask = (await send(ASK_PATH, { title: "🧗 climbing" })).headers.get("location") ?? "";
  const draft = await page(ask);
  expect(held(draft)).toBe("🧗");
  expect(draft).toContain('value="climbing"');
  const asked = await send(ask, { act: "ask", title: "climbing", emoji: "nope", o0e0day: day });
  expect(asked.status).toBe(400);
  const again = await asked.text();
  expect(again).toContain(NOT_ONE_EMOJI);
  expect(held(again)).toBe("nope");
});

it("a question's page shows it, and its organizer changes it there", async () => {
  const { b, id, send, page } = await ann();
  const bob = b.another();
  await addAccount(bob, "bob@example.org");
  const { id: his } = await findOrCreatePerson(b.storage, "bob@example.org", { now: NOW });
  const { threadId } = await createPollThread(b.storage, {
    creatorId: id,
    group: null,
    fields: CLIMB,
    candidates: [TIME],
    people: [his],
    now: NOW,
  });
  const at = `${PLANS_PATH}/${threadId}`;
  expect(await page(at)).toContain(BEFORE);
  const theirs = await (await bob.request(at)).text();
  expect(theirs).toContain(BEFORE);
  expect(theirs).not.toContain('name="emoji"');
  const { csrf } = await home(bob);
  expect((await bob.request(`${at}/emoji`, post({ csrf, emoji: "🎉" }))).status).toBe(403);
  const refused = await send(`${at}/emoji`, { emoji: "🎉🎉" });
  expect(refused.status).toBe(400);
  const again = await refused.text();
  expect(again).toContain(NOT_ONE_EMOJI);
  expect(held(again)).toBe("🎉🎉");
  expect((await send(`${at}/emoji`, { emoji: "🎉" })).status).toBe(303);
  expect((await findThreadForMember(b.storage, threadId, id))?.thread.emoji).toBe("🎉");
});

it("a group's is in its settings, a followed calendar's in its Change, each refused in place", async () => {
  const { b, id, send, page } = await ann();
  const group = await createGroup(b.storage, { name: "Climbers", creatorId: id, now: NOW });
  const at = `${GROUPS_PATH}/${group.id}`;
  const refused = await send(`${at}/emoji`, { emoji: "x" });
  expect(refused.status).toBe(400);
  const again = await refused.text();
  expect(again).toContain(`<section id="emoji"><p class="error">${NOT_ONE_EMOJI}</p>`);
  expect(held(again)).toBe("x");
  expect((await send(`${at}/emoji`, { emoji: "🧗" })).status).toBe(303);
  expect(held(await page(`${at}/settings`))).toBe("🧗");
  const mine = await findGroupForMember(b.storage, group.id, id);
  if (mine === null) throw new Error("expected membership");
  expect(await groupEmoji(b.storage, mine)).toBe("🧗");

  const me = { kind: "person", personId: id } as const;
  const wall = await follow(b.storage, me, "https://wall.example/a.ics", NOW);
  if (!wall.ok) throw new Error("expected to follow");
  const change = `${FOLLOWING_PATH}/${wall.followId}/emoji`;
  const wrong = await send(change, { for: "me", emoji: "wall" });
  expect(wrong.status).toBe(400);
  const list = await wrong.text();
  expect(list).toContain("<details open>");
  expect(held(list)).toBe("wall");
  expect((await send(change, { for: "me", emoji: "🧗" })).status).toBe(303);
  expect((await followsFor(b.storage, id)).map((f) => f.emoji)).toEqual(["🧗"]);
  expect(held(await page(FOLLOWING_PATH))).toBe("🧗");
});

it("a saved event's form keeps it, and what was typed when refused", async () => {
  const { b, send } = await ann();
  const form = { title: "Climbing", day: "2101-11-21", from: "18:00", tzid: "Europe/Prague" };
  const refused = await send(SAVE_PATH, { ...form, emoji: "🧗 up" });
  expect(refused.status).toBe(400);
  expect(held(await refused.text())).toBe("🧗 up");
  expect((await send(SAVE_PATH, { ...form, emoji: "🧗" })).status).toBe(303);
  const rows = await b.storage.query({ sql: "SELECT title, emoji FROM saved_event", params: [] });
  expect(rows).toEqual([expect.objectContaining({ title: "Climbing", emoji: "🧗" })]);
});
