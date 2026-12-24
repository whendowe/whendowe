// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { createEvent } from "../../src/events/event.js";
import { namesFor, seesEveryone } from "../../src/events/participation.js";
import { listKnownPeople } from "../../src/people/known.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { keepAccountPicture } from "../../src/people/picture.js";
import { EVENTS_PATH } from "../../src/web/routes/events.js";
import {
  addAccount,
  type Browser,
  browser,
  home,
  nameActive,
  post,
} from "../property/one-browser.js";

// rc69 V4 (DESIGN §10 *Who sees what of an event*, *Who sees who's coming*): an event's editors
// choose who sees who's coming — everyone on it, those who answered Going or Maybe, or only its
// editors. Whoever may not see the list still sees its organizers, themselves, and how many
// are coming; anyone else is "someone", everywhere a person is named.

const NOW = "2101-10-01T10:00:00.000Z";
const be16 = (n: number) => [(n >>> 8) & 0xff, n & 0xff];
const segment = (marker: number, data: number[]) => [
  0xff,
  marker,
  ...be16(data.length + 2),
  ...data,
];
/** A small JPEG that passes the check. */
const PHOTO = Uint8Array.from([
  0xff,
  0xd8,
  ...segment(0xdb, [0, ...Array.from({ length: 64 }, () => 1)]),
  ...segment(0xc0, [8, ...be16(30), ...be16(40), 1, 1, 0x11, 0]),
  ...segment(0xda, [1, 1, 0, 0, 63, 0]),
  ...Array.from({ length: 40 }, () => 7),
  0xff,
  0xd9,
]);

describe("the rule", () => {
  const p = (o: Partial<Parameters<typeof seesEveryone>[1]>) => ({
    visibility: "FULL" as const,
    editTier: "view" as const,
    attendance: null,
    ...o,
  });
  it("editors always; others as the setting says; a tier without people never", () => {
    expect(seesEveryone({ peopleShown: "editors" }, p({ editTier: "edit" }))).toBe(true);
    expect(seesEveryone({ peopleShown: "everyone" }, p({}))).toBe(true);
    expect(seesEveryone({ peopleShown: "editors" }, p({ attendance: "going" }))).toBe(false);
    expect(seesEveryone({ peopleShown: "answered" }, p({}))).toBe(false);
    expect(seesEveryone({ peopleShown: "answered" }, p({ attendance: "maybe" }))).toBe(true);
    expect(seesEveryone({ peopleShown: "answered" }, p({ attendance: "not_going" }))).toBe(false);
    expect(seesEveryone({ peopleShown: "everyone" }, p({ visibility: "DETAILS" }))).toBe(false);
  });
  it("someone who doesn't see everyone sees the editors and themselves", () => {
    const named = namesFor(
      {
        event: { peopleShown: "editors" },
        participation: {
          eventId: "e",
          personId: "bea",
          editTier: "view",
          visibility: "FULL",
          attendance: null,
          responseKind: "none",
          responseState: null,
          ownAnswersOnly: false,
          inCalendar: true,
          showsLine: true,
          calendarAs: null,
          ownLine: null,
        },
      },
      [
        { personId: "ann", editTier: "edit" },
        { personId: "bea", editTier: "view" },
        { personId: "cid", editTier: "view" },
      ],
    );
    expect(["ann", "bea", "cid"].map(named)).toEqual([true, true, false]);
  });
});

/** Ann made "Party" with Dan as a second organizer, and Bea and Cid as guests; Cid has a picture. */
async function setUp() {
  const ann = await browser({ now: () => NOW });
  const phones: Record<string, Browser> = { ann };
  for (const name of ["ann", "bea", "cid", "dan"]) {
    const b = name === "ann" ? ann : ann.another();
    await addAccount(b, `${name}@example.org`);
    await nameActive(b, `${name}@example.org`);
    phones[name] = b;
  }
  const id = async (name: string) =>
    (await findOrCreatePerson(ann.storage, `${name}@example.org`, { now: NOW })).id;
  const ids = {
    ann: await id("ann"),
    bea: await id("bea"),
    cid: await id("cid"),
    dan: await id("dan"),
  };
  const event = await createEvent(ann.storage, {
    creatorId: ids.ann,
    group: null,
    fields: {
      title: "Party",
      description: null,
      location: null,
      allDay: false,
      startLocal: "2101-11-21T20:00",
      endLocal: "2101-11-21T23:00",
      tzid: "Europe/Prague",
    },
    people: [
      { personId: ids.dan, editTier: "edit", visibility: "FULL" },
      { personId: ids.bea, editTier: "view", visibility: "FULL" },
      { personId: ids.cid, editTier: "view", visibility: "FULL" },
    ],
    now: NOW,
  });
  const picture = await keepAccountPicture(
    ann.storage,
    ids.cid,
    { type: "image/jpeg", bytes: PHOTO },
    { now: NOW, limit: 20 },
  );
  if (picture.kind !== "kept") throw new Error("kept");
  const b = (name: string) => phones[name] ?? ann;
  // Cid is going, and leaves a note.
  await say(b("cid"), event.id, "going");
  await b("cid").request(
    `${EVENTS_PATH}/${event.id}/feedback`,
    post({ csrf: (await home(b("cid"))).csrf, note: "CID-NOTE" }),
  );
  return { b, ids, eventId: event.id, cidPicture: picture.id };
}

async function say(b: Browser, eventId: string, attendance: string) {
  await b.request(
    `${EVENTS_PATH}/${eventId}/attendance`,
    post({ csrf: (await home(b)).csrf, attendance }),
  );
}
const choose = async (b: Browser, eventId: string, people_shown: string) =>
  b.request(
    `${EVENTS_PATH}/${eventId}/people-shown`,
    post({ csrf: (await home(b)).csrf, people_shown }),
  );
const pageOf = async (b: Browser, eventId: string) =>
  (await b.request(`${EVENTS_PATH}/${eventId}`)).text();

it("everyone on it, as before rc69: a guest sees the other guests, their answers and notes", async () => {
  const { b, eventId, cidPicture } = await setUp();
  const page = await pageOf(b("bea"), eventId);
  expect(page).toContain(">cid</li>");
  expect(page).toContain("cid: Going");
  expect(page).toContain("CID-NOTE");
  expect(page).toContain(cidPicture);
});

it("only its organizers: a guest sees the organizers, herself and a count — never another guest", async () => {
  const { b, eventId, cidPicture } = await setUp();
  expect((await choose(b("ann"), eventId, "editors")).status).toBe(303);
  const page = await pageOf(b("bea"), eventId);
  for (const shown of [">ann", ">dan", ">bea", "And 1 more on it. Only its organizers see who."])
    expect(page, shown).toContain(shown);
  for (const hidden of ["cid", "CID-NOTE", cidPicture]) expect(page, hidden).not.toContain(hidden);
  // The count is everyone's.
  expect(page).toContain("1 going · 0 maybe");
  // The change is in the history, for everyone on it.
  expect(page).toContain("changed who sees who&#39;s coming to: only its organizers");
  // Both organizers still see everyone.
  for (const organizer of ["ann", "dan"]) {
    const theirs = await pageOf(b(organizer), eventId);
    expect(theirs).toContain("cid: Going");
    expect(theirs).toContain("CID-NOTE");
  }
});

it("those who answered: the list appears with Going or Maybe, and goes again with Not going", async () => {
  const { b, eventId } = await setUp();
  await choose(b("ann"), eventId, "answered");
  const before = await pageOf(b("bea"), eventId);
  expect(before).not.toContain("cid");
  expect(before).toContain("You&#39;ll see who once you say Going or Maybe.");
  await say(b("bea"), eventId, "maybe");
  expect(await pageOf(b("bea"), eventId)).toContain("cid: Going");
  await say(b("bea"), eventId, "not_going");
  expect(await pageOf(b("bea"), eventId)).not.toContain("cid");
  // Cid answered, so Cid sees Bea.
  expect(await pageOf(b("cid"), eventId)).toContain(">bea</li>");
});

it("only an editor chooses, with a valid choice; the same choice again writes nothing", async () => {
  const { b, eventId } = await setUp();
  expect((await choose(b("bea"), eventId, "editors")).status).toBe(403);
  expect((await choose(b("ann"), eventId, "nobody")).status).toBe(400);
  expect(await pageOf(b("bea"), eventId)).toContain("cid: Going");
  await choose(b("ann"), eventId, "editors");
  const writes = b("ann").writes;
  await choose(b("ann"), eventId, "editors");
  expect(b("ann").writes).toBe(writes);
  // An editor's settings offer the choice; a guest's don't.
  expect(await pageOf(b("ann"), `${eventId}/settings`)).toContain(`/people-shown#whos-coming"`);
  expect(await pageOf(b("bea"), `${eventId}/settings`)).not.toContain(`/people-shown#whos-coming"`);
});

it("the new-event form has it folded, and an event made with it keeps it", async () => {
  const { b } = await setUp();
  const form = await (await b("bea").request(`${EVENTS_PATH}/new`)).text();
  expect(form).toContain("<summary>Who sees who's coming: everyone on it</summary>");
  const made = await b("bea").request(
    EVENTS_PATH,
    post({
      csrf: (await home(b("bea"))).csrf,
      title: "Bea's party",
      location: "",
      description: "",
      start: "2101-12-20T19:00",
      end: "2101-12-20T22:00",
      tzid: "Europe/Prague",
      email: "cid@example.org dan@example.org",
      people_shown: "editors",
    }),
  );
  expect(made.status).toBe(303);
  const eventId = made.headers.get("location")?.split("/").at(-1) ?? "";
  const cidSees = await pageOf(b("cid"), eventId);
  expect(cidSees).toContain(">bea");
  expect(cidSees).not.toContain(">dan");
  expect(cidSees).toContain("And 1 more on it.");
});

it("the people picker suggests no one a guest may not see on the event", async () => {
  const { b, ids, eventId } = await setUp();
  const suggested = async () =>
    (await listKnownPeople(b("ann").storage, ids.bea)).map((k) => k.personId).sort();
  expect(await suggested()).toEqual([ids.ann, ids.cid, ids.dan].sort());
  await choose(b("ann"), eventId, "editors");
  expect(await suggested()).toEqual([ids.ann, ids.dan].sort());
  // Ann, an organizer, still knows everyone.
  expect((await listKnownPeople(b("ann").storage, ids.ann)).map((k) => k.personId).sort()).toEqual(
    [ids.bea, ids.cid, ids.dan].sort(),
  );
});
