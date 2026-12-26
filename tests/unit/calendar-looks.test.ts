// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { createEvent, findEventForParticipant, setCancelled } from "../../src/events/event.js";
import { SIGNED_IN, setAttendance } from "../../src/events/response.js";
import { createGroup, findGroupForMember } from "../../src/people/group.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { backTo, dayCalled, timedName, untilOn } from "../../src/web/views.js";
import { addAccount, type Browser, browser, nameActive, written } from "../property/one-browser.js";

// What the calendars say of an event (DESIGN §10 rc72, rc75), and the way back to their day.

const NOW = "2026-11-21T12:00:00.000Z"; // a Saturday

const idOf = async (b: Browser, email: string) =>
  (await findOrCreatePerson(b.storage, email, { now: NOW })).id;
const page = async (b: Browser, path: string, referer?: string) =>
  written(
    await (await b.request(path, referer === undefined ? {} : { headers: { referer } })).text(),
  );

const fields = (title: string, startLocal: string, endLocal: string) => ({
  title,
  description: null,
  location: null,
  allDay: false,
  startLocal,
  endLocal,
  tzid: "Europe/Prague",
});

it("a link back goes to the calendar's day its reader came from, and only there", () => {
  const at = "https://when.example";
  const day = "view=calendar&m=2026-12&day=2026-12-30";
  expect(backTo("/", `${at}/?${day}`)).toBe(`/?${day}#cal-day`);
  expect(backTo("/", `${at}/?show=mine&${day}`)).toBe(`/?show=mine&${day}#cal-day`);
  expect(backTo("/", `${at}/?view=calendar&m=2026-12`)).toBe("/?view=calendar&m=2026-12");
  expect(backTo("/groups/g1", `${at}/groups/g1?${day}`)).toBe(`/groups/g1?${day}#cal-day`);
  // Nowhere, another page, the list, What's on at home's address, and what no page wrote.
  for (const from of [
    undefined,
    "",
    "nonsense",
    `${at}/events/1?${day}`,
    `${at}/?m=2026-12&day=2026-12-30`,
    `${at}/?show=on&${day}`,
  ])
    expect(backTo("/", from)).toBe("/");
  expect(backTo("/", `${at}/?view=calendar&m=x&day=2026-02-31&went="><b>`)).toBe("/?view=calendar");
});

it("an event's page links back to the day it was opened from, else to Your events or its group", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const ann = await idOf(b, "ann@example.org");
  const { id } = await createGroup(b.storage, { name: "Table", creatorId: ann, now: NOW });
  const make = async (group: Awaited<ReturnType<typeof findGroupForMember>>) =>
    `/events/${
      (
        await createEvent(b.storage, {
          creatorId: ann,
          group,
          fields: fields("Dinner", "2026-11-21T19:00", "2026-11-21T21:00"),
          now: NOW,
        })
      ).id
    }`;
  const own = await make(null);
  const from = (path: string) =>
    `https://when.example${path}?view=calendar&m=2026-11-21&day=2026-11-21`;
  const query = "?view=calendar&amp;m=2026-11-21&amp;day=2026-11-21#cal-day";
  expect(await page(b, own)).toContain('<p><a href="/">← Your events</a></p>');
  expect(await page(b, own, from("/"))).toContain(`<p><a href="/${query}">← Your events</a></p>`);
  const grouped = await make(await findGroupForMember(b.storage, id, ann));
  expect(await page(b, grouped, from("/"))).toContain(
    `<a href="/groups/${id}">← Back to the group</a>`,
  );
  expect(await page(b, grouped, from(`/groups/${id}`))).toContain(
    `<a href="/groups/${id}${query}">← Back to the group</a>`,
  );
});

it("a cancelled event is struck through with an outlined dot, and the word is there to hear", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const ann = await idOf(b, "ann@example.org");
  const { id } = await createGroup(b.storage, { name: "Table", creatorId: ann, now: NOW });
  const event = await createEvent(b.storage, {
    creatorId: ann,
    group: await findGroupForMember(b.storage, id, ann),
    fields: fields("Dentist", "2026-11-25T15:30", "2026-11-25T16:30"),
    now: NOW,
  });
  const access = await findEventForParticipant(b.storage, event.id, ann);
  if (access === null) throw new Error("not hers");
  await setCancelled(b.storage, access, { cancelled: true, now: NOW });
  const link = `<a href="/events/${event.id}"><s>Dentist</s></a> <span class="muted">(cancelled)</span>`;
  for (const at of ["/", `/groups/${id}`]) {
    const text = await page(b, `${at}?view=calendar`);
    // The whole name is there however narrow the day, with nothing after it to be cut off.
    expect(text).toContain(
      'aria-label="Wednesday 25 November: 15:30 Dentist (cancelled)"><b>25</b><span class="marks"><i class="dot off"></i><s class="nm">15:30 Dentist</s></span></a>',
    );
    // In the list and in the day's own.
    expect(text.split(link)).toHaveLength(3);
  }
});

it("only what is off says so in what a day is called", () => {
  const dot = { kind: "dot", colour: null } as const;
  expect(
    dayCalled("Friday", [
      { ...dot, name: "Tea", off: "(cancelled)" },
      { ...dot, name: "Social" },
    ]),
  ).toBe("Friday: Tea (cancelled), Social");
});

it("your Maybe is said on its row, in the list and on its day; Going needs no word", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const ann = await idOf(b, "ann@example.org");
  const event = await createEvent(b.storage, {
    creatorId: ann,
    group: null,
    fields: fields("Planning", "2026-11-25T10:00", "2026-11-25T11:00"),
    now: NOW,
  });
  const say = async (attendance: "maybe" | "going") => {
    const access = await findEventForParticipant(b.storage, event.id, ann);
    if (access === null) throw new Error("not hers");
    await setAttendance(b.storage, access, { attendance, now: NOW, arrival: SIGNED_IN });
    return page(b, "/?view=calendar");
  };
  const link = `<a href="/events/${event.id}">Planning</a>`;
  const row = `${link} <span class="muted">· you: maybe</span></li>`;
  expect((await say("maybe")).split(row)).toHaveLength(3);
  expect((await say("going")).split(`${link}</li>`)).toHaveLength(3);
});

it("someone else's event says whose it is, a group's which group, to who may know", async () => {
  const ann = await browser({ now: () => NOW });
  const bea = ann.another();
  const cid = ann.another();
  for (const [b, name] of [
    [ann, "ann"],
    [bea, "bea"],
    [cid, "cid"],
  ] as const) {
    await addAccount(b, `${name}@example.org`);
    await nameActive(b, `${name}@example.org`);
  }
  const [annId, beaId, cidId] = [
    await idOf(ann, "ann@example.org"),
    await idOf(ann, "bea@example.org"),
    await idOf(ann, "cid@example.org"),
  ];
  const { id } = await createGroup(ann.storage, { name: "Table", creatorId: annId, now: NOW });
  const people = [
    { personId: beaId, editTier: "view", visibility: "FULL" },
    { personId: cidId, editTier: "view", visibility: "BUSY" },
  ] as const;
  const make = async (title: string, day: string, group: string | null) =>
    (
      await createEvent(ann.storage, {
        creatorId: annId,
        group: group === null ? null : await findGroupForMember(ann.storage, group, annId),
        fields: fields(title, `${day}T19:00`, `${day}T21:00`),
        people,
        peopleShown: "editors",
        now: NOW,
      })
    ).id;
  const party = await make("Party", "2026-11-25", null);
  const game = await make("Game", "2026-11-26", id);
  const gone = await make("Gone", "2026-11-10", null);
  const said = (event: string, title: string, whose: string) =>
    `<a href="/events/${event}">${title}</a> <span class="muted">· ${whose}</span></li>`;

  // Hers: only which group.
  const hers = await page(ann, "/?view=calendar");
  expect(hers).toContain(`<a href="/events/${party}">Party</a></li>`);
  expect(hers.split(said(game, "Game", "Table"))).toHaveLength(3);

  // Bea sees who organizes it, though the guest list isn't hers to see; and isn't in the group.
  const reads = bea.writes;
  const beas = await page(bea, "/?view=calendar");
  expect(bea.writes).toBe(reads);
  expect(beas.split(said(party, "Party", "ann"))).toHaveLength(3);
  expect(beas.split(said(game, "Game", "ann"))).toHaveLength(3);
  expect(beas).not.toContain("Table");
  expect(beas).toMatch(
    new RegExp(
      `<a href="/events/${gone}">Gone</a> <span class="muted">· [^<]*</span> <span class="muted">· ann</span></li>`,
    ),
  );

  // Cid sees only that the time is taken: nobody is named.
  const cids = await page(cid, "/?view=calendar");
  expect(cids).toContain(`<a href="/events/${party}">Busy</a></li>`);
  expect(cids).not.toContain("· ann");
});

it("what runs past midnight says until when on the next day, on its mark and its row", async () => {
  const quiz = { allDay: false, startLocal: "2026-11-24T20:00", endLocal: "2026-11-25T00:30" };
  expect(timedName(quiz, "2026-11-24", "Quiz")).toBe("20:00 Quiz");
  expect(timedName(quiz, "2026-11-25", "Quiz")).toBe("until 00:30 Quiz");
  // A day in the middle has neither time; an all-day one never has, nor has one of a single day.
  const camp = { ...quiz, endLocal: "2026-11-27T14:00" };
  expect(timedName(camp, "2026-11-26", "Camp")).toBe("Camp");
  expect(
    untilOn({ allDay: true, startLocal: "2026-11-24", endLocal: "2026-11-25" }, "2026-11-25"),
  ).toBeNull();
  expect(untilOn({ ...quiz, endLocal: "2026-11-24T22:00" }, "2026-11-24")).toBeNull();

  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  await createEvent(b.storage, {
    creatorId: await idOf(b, "ann@example.org"),
    group: null,
    fields: fields("Quiz", quiz.startLocal, quiz.endLocal),
    now: NOW,
  });
  const text = await page(b, "/?view=calendar");
  expect(text).toContain("Tuesday 24 November: 20:00 Quiz");
  expect(text).toContain("Wednesday 25 November: until 00:30 Quiz");
  const day = (date: string) =>
    new RegExp(`<section data-rows="${date}" hidden>.*?<span class="when">([^<]*)</span>`).exec(
      text,
    )?.[1];
  expect(day("2026-11-24")).toBe("20:00 – Wed 00:30");
  expect(day("2026-11-25")).toBe("until 00:30");
});

it("until when names its clock when that isn't the page's", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const creatorId = await idOf(b, "ann@example.org");
  const make = (title: string, startLocal: string, endLocal: string, tzid = "Europe/Prague") =>
    createEvent(b.storage, {
      creatorId,
      group: null,
      fields: { ...fields(title, startLocal, endLocal), tzid },
      now: NOW,
    });
  await make("Lunch", "2026-11-26T12:00", "2026-11-26T13:00");
  await make("Supper", "2026-11-27T19:00", "2026-11-27T21:00");
  await make("Launch", "2026-11-24T20:00", "2026-11-25T00:30", "America/New_York");
  const text = await page(b, "/?view=calendar");
  expect(text).toContain("Wednesday 25 November: until 00:30 (New York) Launch");
  expect(text).toContain('<span class="when">until 00:30 (New York time)</span>');
});
