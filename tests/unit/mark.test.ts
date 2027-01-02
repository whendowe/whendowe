// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { stmt } from "../../src/db/port.js";
import { marked } from "../../src/emoji.js";
import { createEvent } from "../../src/events/event.js";
import { follow, recolourFollow, setFollowEmoji } from "../../src/following/follow.js";
import { createGroup, findGroupForMember, setGroupEmoji } from "../../src/people/group.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { createPollThread } from "../../src/plans/plan.js";
import { EVENTS_PATH, GROUPS_PATH, PLANS_PATH } from "../../src/web/layout.js";
import { onPhone } from "../../src/web/mark.js";
import { addAccount, type Browser, browser } from "../property/one-browser.js";

// The mark (DESIGN §10 *A picture and an emoji*, rc84 E2): an emoji in its calendar's ring where
// the dot is, in the month, the hours and the lists; the event's own, else its group's, else its
// calendar's; and nothing of it for who sees only Busy.

const NOW = "2026-10-24T08:00:00.000Z"; // a Saturday
const DAY = "2026-10-29";
const INK = (emoji: string) => `<i class="mk" aria-hidden="true">${emoji}</i>`;

const at = (title: string, hour: number, emoji: string | null = null) => ({
  title,
  emoji,
  description: null,
  location: null,
  allDay: false,
  startLocal: `${DAY}T${String(hour).padStart(2, "0")}:00`,
  endLocal: `${DAY}T${hour + 1}:00`,
  tzid: "Europe/Prague",
});

async function account(b: Browser, name: string) {
  await addAccount(b, `${name}@example.org`);
  return (await findOrCreatePerson(b.storage, `${name}@example.org`, { now: NOW })).id;
}

const page = async (b: Browser, path: string) => (await b.request(path)).text();
/** What a page has on the day, in the month. */
const cell = (text: string) =>
  new RegExp(`<a class="d[^>]*data-pick="${DAY}"[^>]*>.*?</a>`, "s").exec(text)?.[0] ?? "";
const calendar = `/?view=calendar&m=2026-10-24&day=${DAY}`;

/** Ann, with a group and a followed calendar, each with an emoji, and one thing on in that. */
async function ann() {
  const b = await browser({ now: () => NOW });
  const id = await account(b, "ann");
  const { storage } = b;
  const group = await createGroup(storage, { name: "Climbers", creatorId: id, now: NOW });
  const membership = await findGroupForMember(storage, group.id, id);
  if (membership === null) throw new Error("expected membership");
  await setGroupEmoji(storage, membership, "🧗");
  const me = { kind: "person", personId: id } as const;
  const school = await follow(storage, me, "https://school.example/a.ics", NOW);
  if (!school.ok) throw new Error("expected to follow");
  await recolourFollow(storage, me, school.followId, "f3");
  await setFollowEmoji(storage, me, school.followId, "🎵");
  const on = (uid: string, title: string, hour: number) =>
    storage.batch([
      stmt(
        `INSERT INTO followed_event (calendar_id, uid, title, start_local, end_local, tzid, all_day, status)
         VALUES (?, ?, ?, ?, ?, 'Europe/Prague', 0, 'confirmed')`,
        school.calendarId,
        uid,
        title,
        `${DAY}T${hour}:00:00`,
        `${DAY}T${hour + 1}:00:00`,
      ),
    ]);
  const event = async (
    fields: ReturnType<typeof at>,
    more: Partial<Parameters<typeof createEvent>[1]> = {},
  ) => (await createEvent(storage, { creatorId: id, group: null, fields, now: NOW, ...more })).id;
  return { b, id, membership, calendarId: school.calendarId, on, event };
}

it("its own, else one its source's name begins with, else what it inherits", () => {
  const of = (name: string, own: string | null, sourced: boolean, inherited: string | null) =>
    Object.values(marked({ name, own, sourced, inherited }));
  expect(of("Climb", "🧗", false, "🎵")).toEqual(["🧗", "Climb"]);
  expect(of("Climb", null, false, "🎵")).toEqual(["🎵", "Climb"]);
  expect(of("🎉 Party", null, true, "🎵")).toEqual(["🎉", "Party"]);
  expect(of("🎉 Party", "🧗", true, "🎵")).toEqual(["🧗", "🎉 Party"]);
  expect(of("🎉 Party", "🎉", false, null)).toEqual(["🎉", "Party"]);
  // Yours is named as you named it.
  expect(of("🎉 Party", null, false, null)).toEqual([null, "🎉 Party"]);
  expect(of("🎉", null, true, null)).toEqual([null, "🎉"]);
  expect(of("ℹ️ Info", null, true, null)).toEqual(["ℹ️", "Info"]);
});

it("a phone's day has all its marks where they fit, else the first emoji and how many more", () => {
  const phone = (kinds: string) =>
    onPhone(
      [...kinds].map((k) => (k === "e" ? "emoji" : k === "l" ? "letter" : "dot")),
      3,
    ).join("");
  // With no emoji, as before: up to three.
  expect(["", "d", "ddd", "ddddd", "lll"].map(phone)).toEqual(["", "0", "012", "012", "012"]);
  expect(["e", "ee", "de", "le", "edd"].map(phone)).toEqual(["0", "01", "01", "01", "012"]);
  expect(["eee", "dee", "lde", "eddd"].map(phone)).toEqual(["0", "1", "2", "0"]);
  // One that isn't among the three drawn elsewhere, too.
  expect(["ddde", "ldddee"].map(phone)).toEqual(["3", "4"]);
});

it("each is marked with its own, its group's or its calendar's, in the list, month and hours", async () => {
  const a = await ann();
  await a.event(at("Dentist", 10));
  await a.event(at("Chess", 12, "♟️"));
  await a.event(at("Wall", 14), { group: a.membership });
  await a.on("1", "Swing", 16);
  await a.on("2", "🎉 Gala", 18);
  const gone = await a.event(at("Blues", 20), { followedFrom: `${a.calendarId}/3` });
  const list = await page(a.b, "/");
  const ring = (emoji: string) => `<i class="mk fc-f3" aria-hidden="true">${emoji}</i>`;
  const [listed = ""] = list.split('data-view="calendar"');
  const row = (name: string) => listed.split("<li").find((li) => li.includes(`>${name}</a>`)) ?? "";
  expect(row("Dentist")).not.toMatch(/class="(mk|dot)/);
  expect(row("Chess")).toContain(INK("♟️"));
  expect(row("Wall")).toContain(INK("🧗"));
  expect(row("Swing")).toContain(ring("🎵"));
  expect(row("Gala")).toContain(ring("🎉"));
  expect(row("Blues")).toContain(INK("🎵"));
  // Six on one day: three and three more where there is room; a phone has the first with an emoji.
  const month = cell(await page(a.b, calendar));
  expect(month).toMatch(/^<a class="d"[^>]* aria-label="Thursday 29 October: 10:00 Dentist, /);
  expect(month).toContain('<i class="dot wd-wide"></i>');
  expect(month).toContain(INK("♟️"));
  expect(month).toContain('<i class="mk wd-wide" aria-hidden="true">🧗</i>');
  expect(month).toContain(
    '<span class="more wd-narrow">+5</span><span class="more wd-wide">+3</span>',
  );
  const hours = await page(a.b, `/?view=calendar&hours=${DAY}`);
  for (const [mark, name] of [
    [INK("♟️"), "Chess"],
    [INK("🧗"), "Wall"],
    [ring("🎉"), "Gala"],
  ])
    expect(hours).toContain(`${mark}<span class="nm">${name}</span>`);
  // Its page has the one it inherits, too.
  expect(await page(a.b, `${EVENTS_PATH}/${gone}`)).toContain(
    '<h1><span aria-hidden="true">🎵</span> Blues',
  );
  const grouped = await page(a.b, `${GROUPS_PATH}/${a.membership.group.id}`);
  expect(grouped).toMatch(/<p class="what"><i class="mk" aria-hidden="true">🧗<\/i><a [^>]*>Wall</);
});

it("What's on has them on its rows and days, and the name without the one it begins with", async () => {
  const a = await ann();
  await a.on("1", "Swing", 16);
  await a.on("2", "🎉 Gala", 18);
  const text = await page(a.b, "/?show=on&view=calendar&m=2026-10-24");
  expect(cell(text)).toContain(
    '<i class="mk fc-f3" aria-hidden="true">🎵</i><span class="nm">16:00 Swing</span><i class="mk fc-f3" aria-hidden="true">🎉</i><span class="nm">18:00 Gala</span></span>',
  );
  expect(text).toContain('data-on="18:00 Gala"');
});

it("what needs you is marked: a question by its own or its group's, an event by its own", async () => {
  const a = await ann();
  const bob = a.b.another();
  const his = await account(bob, "bob");
  const { startLocal, endLocal, ...fields } = at("Where next", 9);
  const { threadId } = await createPollThread(a.b.storage, {
    creatorId: a.id,
    group: a.membership,
    fields,
    candidates: [{ startLocal, endLocal }],
    people: [his],
    now: NOW,
  });
  const fromAnn = { people: [{ personId: his, editTier: "view", visibility: "FULL" }] } as const;
  await a.event(at("Dinner", 19, "🍲"), { ...fromAnn, requests: new Map([[his, "ack"]]) });
  const needs = (await page(bob, "/")).split('<section class="needs">')[1]?.split("</section>")[0];
  expect(needs).toContain(`${INK("🧗")}<a href="${PLANS_PATH}/${threadId}">Where next</a>`);
  expect(needs).toMatch(/🍲<\/i><a [^>]*>Dinner<\/a>/);
  // The question's page says it too, though he isn't in the group.
  expect(await page(bob, `${PLANS_PATH}/${threadId}`)).toContain(
    '<span aria-hidden="true">🧗</span> Where next',
  );
});

it("who sees only Busy, or its line, has no mark, nor its group's or calendar's", async () => {
  const a = await ann();
  const bob = a.b.another();
  const his = await account(bob, "bob");
  const busy = { people: [{ personId: his, editTier: "view", visibility: "BUSY" }] } as const;
  const own = await a.event(at("Chess", 12, "♟️"), busy);
  await a.event(at("Wall", 14), { ...busy, group: a.membership });
  await a.event(at("🎵 Blues", 20), { ...busy, followedFrom: `${a.calendarId}/3` });
  for (const path of ["/", calendar, `/?view=calendar&hours=${DAY}`, `${EVENTS_PATH}/${own}`]) {
    const text = await page(bob, path);
    expect(text, path).toContain("Busy");
    expect(text, path).not.toMatch(/class="mk|♟|🧗|🎵/u);
  }
  expect(cell(await page(bob, calendar)).match(/<i class="dot">/g)).toHaveLength(3);
});

it("a calendar's emoji marks yours from it for who gave it, and not for others on it", async () => {
  const a = await ann();
  const bob = a.b.another();
  const his = await account(bob, "bob");
  const event = await a.event(at("Blues", 20), {
    followedFrom: `${a.calendarId}/3`,
    people: [{ personId: his, editTier: "view", visibility: "FULL" }],
  });
  expect(await page(a.b, `${EVENTS_PATH}/${event}`)).toContain("🎵");
  expect(await page(bob, `${EVENTS_PATH}/${event}`)).not.toContain("🎵");
  expect(await page(bob, "/")).not.toContain("🎵");
});
