// SPDX-License-Identifier: AGPL-3.0-or-later

import { expect, it } from "vitest";
import { stmt } from "../../src/db/port.js";
import { createEvent, findEventForParticipant } from "../../src/events/event.js";
import {
  addParticipant,
  listParticipantChanges,
  listParticipants,
  removeParticipant,
} from "../../src/events/participation.js";
import {
  type Arrival,
  addFeedback,
  listResponses,
  MAILED_LINK,
  SIGNED_IN,
  setAttendance,
} from "../../src/events/response.js";
import { appearanceIn } from "../../src/people/appearance.js";
import { createGroup } from "../../src/people/group.js";
import { givenBySuggester, knownAddresses, listKnownPeople } from "../../src/people/known.js";
import { findOrCreatePerson, guestName, type Typed } from "../../src/people/person.js";
import { acceptPlan, castVote, createPollThread } from "../../src/plans/plan.js";
import { findThreadForMember, threadMembers } from "../../src/plans/thread.js";
import { eraseAccount } from "../../src/privacy/erasure.js";
import { EVENTS_PATH } from "../../src/web/routes/events.js";
import { addAccount, type Browser, browser, home, post } from "../property/one-browser.js";

// Someone added by address is shown as they were typed until they answer there themselves (DESIGN
// §10 rc82): their account's name and picture come with their answer, and not before.

const NOW = "2101-11-01T10:00:00.000Z";
const LATER = "2101-11-01T11:00:00.000Z";
const PICTURE = "aaaaaaaaaaaaaaaaaaaaaa";
const FIELDS = {
  title: "Dinner",
  description: null,
  location: null,
  allDay: false,
  startLocal: "2101-12-04T19:00",
  endLocal: "2101-12-04T21:00",
  tzid: "Europe/Prague",
  rrule: null,
};

/** Ann has an account with a name and a picture; Zoe was never here. Mara and Bo know neither. */
async function setUp() {
  const b = await browser({ now: () => NOW });
  const id = async (n: string) =>
    (await findOrCreatePerson(b.storage, `${n}@example.org`, { now: NOW })).id;
  const [mara, ann, bo, zoe] = [await id("mara"), await id("ann"), await id("bo"), await id("zoe")];
  await b.storage.batch([
    stmt("UPDATE person SET display_name = 'Annika' WHERE id = ?", ann),
    stmt(
      "INSERT INTO picture (id, person_id, type, bytes, created_at) VALUES (?, ?, 'image/png', ?, ?)",
      PICTURE,
      ann,
      new Uint8Array([1]),
      NOW,
    ),
  ]);
  return { b, mara, ann, bo, zoe };
}

const typedAs = (id: string, name: string | null) => ({
  personId: id,
  editTier: "view" as const,
  visibility: "FULL" as const,
  typed: { name },
});

const eventOf = async (b: Browser, creatorId: string, people: ReturnType<typeof typedAs>[]) =>
  (await createEvent(b.storage, { creatorId, group: null, fields: FIELDS, people, now: NOW })).id;

const on = async (b: Browser, eventId: string, viewer: string | null, who: string) =>
  (await listParticipants(b.storage, eventId, viewer)).find((p) => p.personId === who)?.shown;

async function accessOf(b: Browser, eventId: string, who: string) {
  const a = await findEventForParticipant(b.storage, eventId, who);
  if (a === null) throw new Error("expected them on it");
  return a;
}

const answer = async (b: Browser, eventId: string, who: string, arrival: Arrival) =>
  setAttendance(b.storage, await accessOf(b, eventId, who), {
    attendance: "going",
    now: LATER,
    arrival,
  });

it("an address with an account looks as one without, to the adder and to everyone", async () => {
  const { b, mara, ann, bo, zoe } = await setUp();
  const id = await eventOf(b, mara, [typedAs(ann, "Ann"), typedAs(zoe, null), typedAs(bo, "Bo")]);
  expect(await on(b, id, mara, ann)).toEqual({ name: "Ann", email: "ann@example.org" });
  expect(await on(b, id, bo, ann)).toEqual({ name: "Ann", email: null });
  expect(await on(b, id, mara, zoe)).toEqual({
    name: guestName(id, zoe),
    email: "zoe@example.org",
  });
  const unnamed = await eventOf(b, mara, [typedAs(ann, null)]);
  expect(await on(b, unnamed, mara, ann)).toEqual({
    name: guestName(unnamed, ann),
    email: "ann@example.org",
  });
  // Ann's own form knows her account's name, and how the others see her here.
  const own = await appearanceIn(b.storage, { kind: "event", id }, ann);
  expect(own?.accountHandle).toBe("Annika");
  expect(own?.shown.name).toBe("Ann");
});

it("their name and picture come with their own answer, never with one by a copied link", async () => {
  const { b, mara, ann, bo } = await setUp();
  for (const arrival of [SIGNED_IN, MAILED_LINK]) {
    const id = await eventOf(b, mara, [typedAs(ann, "Ann"), typedAs(bo, "Bo")]);
    expect((await answer(b, id, ann, { via: "copied", by: mara })).kind).toBe("recorded");
    expect(await on(b, id, mara, ann)).toEqual({ name: "Ann", email: "ann@example.org" });
    expect((await answer(b, id, ann, arrival)).kind).toBe("recorded");
    for (const viewer of [mara, bo, null])
      expect(await on(b, id, viewer, ann)).toEqual({
        name: "Annika",
        email: null,
        pictureId: PICTURE,
      });
  }
});

it("removed before answering, they keep the name they had in what is left of them", async () => {
  const { b, mara, ann, bo, zoe } = await setUp();
  const id = await eventOf(b, mara, [typedAs(ann, "Ann"), typedAs(zoe, null), typedAs(bo, "Bo")]);
  await answer(b, id, bo, SIGNED_IN);
  await b.storage.batch([stmt("UPDATE person SET display_name = 'Robert' WHERE id = ?", bo)]);
  await addFeedback(b.storage, await accessOf(b, id, ann), {
    body: "See you",
    now: NOW,
    arrival: { via: "copied", by: mara },
  });
  const access = await accessOf(b, id, mara);
  for (const personId of [ann, zoe, bo])
    expect((await removeParticipant(b.storage, access, { personId, now: LATER })).kind).toBe(
      "removed",
    );
  const named = async () =>
    new Map(
      (await listParticipantChanges(b.storage, access)).map((c) => [c.personId, c.person.name]),
    );
  // Bo had answered, so he has his own name.
  expect(await named()).toEqual(
    new Map([
      [ann, "Ann"],
      [zoe, guestName(id, zoe)],
      [bo, "Robert"],
    ]),
  );
  expect((await listResponses(b.storage, access)).feedback.map((f) => f.shown.name)).toEqual([
    "Ann",
  ]);
  // The name kept goes with their account.
  await eraseAccount(b.storage, ann, { now: LATER });
  const names = (await listParticipantChanges(b.storage, access)).map((c) => c.person.name);
  expect(names).toContain("a former member");
  expect(names).not.toContain("Ann");
});

it("a question: the same, and the event it becomes keeps the name they had in it", async () => {
  const { b, mara, ann, bo, zoe } = await setUp();
  const typed: Typed = new Map([
    [ann, { name: "Ann" }],
    [bo, { name: "Bo" }],
    [zoe, { name: "Zoe" }],
  ]);
  const { threadId, planIds } = await createPollThread(b.storage, {
    creatorId: mara,
    group: null,
    fields: { title: "Dinner", location: null, description: null, allDay: false, tzid: "UTC" },
    candidates: [
      { startLocal: "2101-12-04T19:00", endLocal: "2101-12-04T21:00" },
      { startLocal: "2101-12-05T19:00", endLocal: "2101-12-05T21:00" },
    ],
    people: [ann, bo, zoe],
    typed,
    now: NOW,
  });
  const [first = "", second = ""] = planIds;
  await b.storage.batch([stmt("UPDATE person SET display_name = 'Robert' WHERE id = ?", bo)]);
  const access = async (who: string) => {
    const a = await findThreadForMember(b.storage, threadId, who);
    if (a === null) throw new Error("member");
    return a;
  };
  const there = async (who: string) =>
    (await threadMembers(b.storage, threadId, mara)).find((m) => m.personId === who)?.shown;
  const vote = async (who: string, arrival: Arrival) =>
    castVote(b.storage, await access(who), {
      planId: first,
      answer: "yes",
      now: LATER,
      arrival,
    });
  await vote(ann, { via: "copied", by: mara });
  expect(await there(ann)).toEqual({ name: "Ann", email: "ann@example.org" });
  await vote(ann, MAILED_LINK);
  await vote(bo, { via: "copied", by: mara });
  expect(await there(ann)).toEqual({ name: "Annika", email: null, pictureId: PICTURE });
  expect(await there(bo)).toEqual({ name: "Bo", email: "bo@example.org" });

  // The other time is chosen, which Ann didn't answer: she is still named as in the question.
  const done = await acceptPlan(b.storage, await access(mara), { planId: second, now: LATER });
  expect(done.kind).toBe("accepted");
  const [row] = await b.storage.query(
    stmt("SELECT canonical_event_id AS id FROM plan_event WHERE plan_id = ?", second),
  );
  const eventId = String(row?.id);
  expect(await on(b, eventId, mara, ann)).toEqual({
    name: "Annika",
    email: null,
    pictureId: PICTURE,
  });
  expect(await on(b, eventId, mara, bo)).toEqual({ name: "Bo", email: "bo@example.org" });
  expect(await on(b, eventId, mara, zoe)).toEqual({ name: "Zoe", email: "zoe@example.org" });
});

it("picked again they keep the name given, and only who typed the address sees it", async () => {
  const { b, mara, ann, bo } = await setUp();
  const id = await eventOf(b, mara, [typedAs(ann, "Ann"), typedAs(bo, "Bo")]);
  const line = async (me: string) =>
    (await listKnownPeople(b.storage, me)).find((k) => k.personId === ann)?.shown;
  expect(await line(mara)).toEqual({ name: "Ann", email: "ann@example.org" });
  expect(await line(bo)).toEqual({ name: "Ann", email: null });

  for (const [me, email] of [
    [mara, "ann@example.org"],
    [bo, null],
  ] as const) {
    const known = (await knownAddresses(b.storage, me, [ann])).get(ann);
    expect(known?.typed).toEqual({ name: "Ann", picked: me !== mara });
    const next = await eventOf(b, me, []);
    const added = await addParticipant(b.storage, await accessOf(b, next, me), {
      email: known?.email ?? "",
      editTier: "view",
      visibility: "FULL",
      ...(known?.typed === undefined ? {} : { typed: known.typed }),
      now: NOW,
    });
    expect(added.kind).toBe("added");
    expect(await on(b, next, me, ann)).toEqual({ name: "Ann", email });
    await b.storage.batch([stmt("DELETE FROM canonical_event WHERE id = ?", next)]);
  }

  // Once she has answered somewhere they share, she is picked by her own name.
  await answer(b, id, ann, SIGNED_IN);
  expect((await knownAddresses(b.storage, bo, [ann])).get(ann)).toEqual({
    email: "ann@example.org",
  });
});

it("one a guest suggested is invited under the name the guest knows", async () => {
  const { b, mara, ann, bo } = await setUp();
  const id = await eventOf(b, mara, [typedAs(ann, "Ann"), typedAs(bo, "Bo")]);
  const given = () => givenBySuggester(b.storage, bo, "ann@example.org");
  expect(await given()).toEqual({ name: "Ann", picked: true });
  // Whoever typed it suggests her by name too: the editor who invites her typed nothing.
  expect(await givenBySuggester(b.storage, mara, "ann@example.org")).toEqual({
    name: "Ann",
    picked: true,
  });
  await answer(b, id, ann, SIGNED_IN);
  expect(await given()).toBeUndefined();
  await b.storage.batch([stmt("DELETE FROM canonical_event WHERE id = ?", id)]);
  expect(await given()).toEqual({ name: null, picked: true });
});

it("in a group both are in, its events know them by their own name; picked by an outsider, not", async () => {
  const { b, mara, ann, bo } = await setUp();
  const group = await createGroup(b.storage, { name: "Table", creatorId: mara, now: NOW });
  const made = await eventOf(b, mara, [typedAs(ann, "Ann"), typedAs(bo, "Bo")]);
  await b.storage.batch([
    stmt("UPDATE canonical_event SET group_id = ? WHERE id = ?", group.id, made),
  ]);
  expect((await on(b, made, mara, ann))?.name).toBe("Ann");
  await b.storage.batch([
    stmt(
      "INSERT INTO group_member (group_id, person_id, role, joined_at) VALUES (?, ?, 'member', ?)",
      group.id,
      ann,
      NOW,
    ),
  ]);
  expect(await on(b, made, mara, ann)).toEqual({
    name: "Annika",
    email: null,
    pictureId: PICTURE,
  });
  // Added by someone who isn't in it, the name doesn't tell them that she is.
  await b.storage.batch([
    stmt("UPDATE event_participation SET added_by = ? WHERE person_id = ?", bo, ann),
  ]);
  expect((await on(b, made, bo, ann))?.name).toBe("Ann");
  await b.storage.batch([
    stmt("UPDATE event_participation SET added_by = person_id WHERE person_id = ?", ann),
  ]);
  expect((await on(b, made, bo, ann))?.name).toBe("Ann");
});

it("by the pages: adding, and picking again, never draws the account's name", async () => {
  const { b, mara, ann } = await setUp();
  await addAccount(b, "mara@example.org");
  const [first, second] = [await eventOf(b, mara, []), await eventOf(b, mara, [])];
  const add = async (eventId: string, fields: Record<string, string>) =>
    b.request(`${EVENTS_PATH}/${eventId}/people`, post({ csrf: (await home(b)).csrf, ...fields }));
  await add(first, { email: "ann@example.org", newName: "Ann" });
  await add(second, { person: ann });
  for (const eventId of [first, second]) {
    const page = await (await b.request(`${EVENTS_PATH}/${eventId}`)).text();
    expect(page).toContain("ann@example.org");
    expect(page).not.toContain("Annika");
    expect(page).not.toContain(PICTURE);
  }
});
