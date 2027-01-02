// SPDX-License-Identifier: AGPL-3.0-or-later

import { expect, it } from "vitest";
import { stmt } from "../../src/db/port.js";
import { createEvent, findEventForParticipant } from "../../src/events/event.js";
import { addParticipant, listParticipants } from "../../src/events/participation.js";
import { appearanceIn } from "../../src/people/appearance.js";
import { createGroup, findGroupForMember } from "../../src/people/group.js";
import {
  findOrCreatePerson,
  type Shown,
  setAccountHandle,
  setAppearance,
} from "../../src/people/person.js";
import { askNow, EMPTY_ASK, saveAskDraft, startAskDraft } from "../../src/plans/ask.js";
import { acceptPlan, createPollThread } from "../../src/plans/plan.js";
import { findThreadForMember, threadMembers } from "../../src/plans/thread.js";
import { eraseAccount } from "../../src/privacy/erasure.js";
import { NO_LEVERS, peoplePicker, readChips } from "../../src/web/people-picker.js";
import { ASK_PATH, fromChips } from "../../src/web/routes/ask.js";
import { EVENTS_PATH } from "../../src/web/routes/events.js";
import { PLANS_PATH } from "../../src/web/routes/plans.js";
import { addAccount, type Browser, browser, home, post } from "../property/one-browser.js";

// The person who added someone sees the address they typed (DESIGN §10 rc62, amending rc21),
// until that person has a name of their own. Everyone else sees a name: the person's own
// first (a handle here, a group nickname copied in, their account's), then the one the adder
// gave, then "Guest" and a number — never the address.

const NOW = "2101-11-01T10:00:00.000Z";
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

async function people(b: Browser) {
  const p = (e: string) => findOrCreatePerson(b.storage, e, { now: NOW });
  return {
    mara: await p("mara@example.org"),
    ann: await p("ann@example.org"),
    bo: await p("bo@example.org"),
  };
}

/** Mara's event with Ann typed (named as given) and Bo picked; how each sees Ann. */
async function event(b: Browser, name: string | null) {
  const { mara, ann, bo } = await people(b);
  const e = await createEvent(b.storage, {
    creatorId: mara.id,
    group: null,
    fields: FIELDS,
    people: [
      { personId: ann.id, editTier: "view", visibility: "FULL", typed: { name } },
      { personId: bo.id, editTier: "view", visibility: "FULL" },
    ],
    now: NOW,
  });
  const as = async (viewer: string | null, who = ann.id): Promise<Shown | undefined> =>
    (await listParticipants(b.storage, e.id, viewer)).find((p) => p.personId === who)?.shown;
  return { mara, ann, bo, id: e.id, as };
}

it("the adder sees the address they typed, under the name they gave; nobody else does", async () => {
  const b = await browser({ now: () => NOW });
  const f = await event(b, "Ann");
  expect(await f.as(f.mara.id)).toEqual({ name: "Ann", email: "ann@example.org" });
  expect(await f.as(f.bo.id)).toEqual({ name: "Ann", email: null });
  expect(await f.as(null)).toEqual({ name: "Ann", email: null });
  // Someone picked, not typed: the adder sees what everyone sees.
  expect((await f.as(f.mara.id, f.bo.id))?.email).toBeNull();
});

it("no name given: a guest name to the others, and the address to the adder", async () => {
  const b = await browser({ now: () => NOW });
  const f = await event(b, null);
  const theirs = await f.as(f.bo.id);
  expect(theirs?.name).toMatch(/^Guest \d{4}$/);
  expect(await f.as(f.mara.id)).toEqual({ name: theirs?.name, email: "ann@example.org" });
});

it("the person's own name replaces the adder's: an account name, or a handle set here", async () => {
  const b = await browser({ now: () => NOW });
  const f = await event(b, "Ann");
  // Saving how they appear without a handle keeps the name given, and the adder's view.
  await setAppearance(b.storage, { kind: "event", id: f.id }, f.ann.id, {
    handle: "",
    showEmail: false,
  });
  expect(await f.as(f.mara.id)).toEqual({ name: "Ann", email: "ann@example.org" });
  // An account name of their own comes first once they have answered (rc82), and the address goes
  // from the adder's view.
  await setAccountHandle(b.storage, f.ann.id, "Annika");
  expect(await f.as(f.mara.id)).toEqual({ name: "Ann", email: "ann@example.org" });
  await b.storage.batch([
    stmt(
      "UPDATE event_participation SET attendance = 'going', attendance_via = 'mailed' WHERE person_id = ?",
      f.ann.id,
    ),
  ]);
  expect(await f.as(f.mara.id)).toEqual({ name: "Annika", email: null });
  expect(await f.as(f.bo.id)).toEqual({ name: "Annika", email: null });

  // A handle set here is theirs from then on (another event, no account name yet).
  const c = await browser({ now: () => NOW });
  const g = await event(c, "Ann");
  await setAppearance(c.storage, { kind: "event", id: g.id }, g.ann.id, {
    handle: "Kestrel",
    showEmail: false,
  });
  expect(await g.as(g.mara.id)).toEqual({ name: "Kestrel", email: null });
  const row = await c.storage.query(
    stmt(
      "SELECT added_by FROM event_participation WHERE canonical_event_id = ? AND person_id = ?",
      g.id,
      g.ann.id,
    ),
  );
  expect(row[0]?.added_by).toBeNull();
});

it("a group nickname copied in is the person's own: it replaces the name given", async () => {
  const b = await browser({ now: () => NOW });
  const { mara, ann, bo } = await people(b);
  const group = await createGroup(b.storage, { name: "Table", creatorId: mara.id, now: NOW });
  await b.storage.batch([
    stmt(
      `INSERT INTO group_member (group_id, person_id, role, joined_at, handle)
       VALUES (?, ?, 'member', ?, ?), (?, ?, 'member', ?, NULL)`,
      group.id,
      ann.id,
      NOW,
      "Annie",
      group.id,
      bo.id,
      NOW,
    ),
  ]);
  const membership = await findGroupForMember(b.storage, group.id, mara.id);
  if (membership === null) throw new Error("member");
  const e = await createEvent(b.storage, {
    creatorId: mara.id,
    group: membership,
    fields: FIELDS,
    people: [
      { personId: ann.id, editTier: "view", visibility: "FULL", typed: { name: "Ann" } },
      { personId: bo.id, editTier: "view", visibility: "FULL", typed: { name: "Bo" } },
    ],
    now: NOW,
  });
  const as = async (viewer: string, who: string) =>
    (await listParticipants(b.storage, e.id, viewer)).find((p) => p.personId === who)?.shown;
  expect(await as(mara.id, ann.id)).toEqual({ name: "Annie", email: null });
  // No nickname in the group: the name given stays, and the adder's view with it.
  expect(await as(mara.id, bo.id)).toEqual({ name: "Bo", email: "bo@example.org" });
  expect(await as(ann.id, bo.id)).toEqual({ name: "Bo", email: null });
});

it("adding someone by address to an event records the adder; picking them doesn't", async () => {
  const b = await browser({ now: () => NOW });
  const f = await event(b, null);
  const access = await findEventForParticipant(b.storage, f.id, f.mara.id);
  if (access === null) throw new Error("access");
  const add = (email: string, typed?: { name: string | null }) =>
    addParticipant(b.storage, access, {
      email,
      editTier: "view",
      visibility: "FULL",
      ...(typed === undefined ? {} : { typed }),
      now: NOW,
    });
  const cat = await add("cat@example.org", { name: "Cat" });
  const dan = await add("dan@example.org");
  if (cat.kind !== "added" || dan.kind !== "added") throw new Error("added");
  expect(await f.as(f.mara.id, cat.personId)).toEqual({ name: "Cat", email: "cat@example.org" });
  expect(await f.as(f.bo.id, cat.personId)).toEqual({ name: "Cat", email: null });
  expect((await f.as(f.mara.id, dan.personId))?.email).toBeNull();
});

it("a question's typed people: the adder sees them, and the event it becomes keeps it", async () => {
  const b = await browser({ now: () => NOW });
  const { mara, ann, bo } = await people(b);
  const { threadId, planIds } = await createPollThread(b.storage, {
    creatorId: mara.id,
    group: null,
    fields: { title: "Dinner", location: null, description: null, allDay: false, tzid: "UTC" },
    candidates: [{ startLocal: "2101-12-04T19:00", endLocal: "2101-12-04T21:00" }],
    people: [ann.id, bo.id],
    // Both typed; Bo with no name given.
    typed: new Map([
      [ann.id, { name: "Ann" }],
      [bo.id, { name: null }],
    ]),
    now: NOW,
  });
  const member = async (viewer: string, who: string) =>
    (await threadMembers(b.storage, threadId, viewer)).find((m) => m.personId === who)?.shown;
  expect(await member(mara.id, ann.id)).toEqual({ name: "Ann", email: "ann@example.org" });
  expect(await member(bo.id, ann.id)).toEqual({ name: "Ann", email: null });
  expect((await member(mara.id, bo.id))?.email).toBe("bo@example.org");
  // A shared link's guest sees nobody's address.
  expect(
    (await threadMembers(b.storage, threadId, null)).every((m) => m.shown.email === null),
  ).toBe(true);
  // Bo's own handle in the question is his, and ends the adder's view there.
  await setAppearance(b.storage, { kind: "thread", id: threadId }, bo.id, {
    handle: "Bobo",
    showEmail: false,
  });
  expect(await member(mara.id, bo.id)).toEqual({ name: "Bobo", email: null });

  const access = await findThreadForMember(b.storage, threadId, mara.id);
  if (access === null) throw new Error("member");
  const done = await acceptPlan(b.storage, access, { planId: planIds[0] ?? "", now: NOW });
  if (done.kind !== "accepted") throw new Error(done.kind);
  const [eventId] = (
    await b.storage.query(
      stmt("SELECT canonical_event_id FROM plan_event WHERE plan_id = ?", planIds[0] ?? ""),
    )
  ).map((r) => String(r.canonical_event_id));
  const on = async (viewer: string, who: string) =>
    (await listParticipants(b.storage, eventId ?? "", viewer)).find((p) => p.personId === who)
      ?.shown;
  expect(await on(mara.id, ann.id)).toEqual({ name: "Ann", email: "ann@example.org" });
  expect(await on(bo.id, ann.id)).toEqual({ name: "Ann", email: null });
  // rc73: a handle of their own in the question comes along as their own, so the adder's view
  // it ended stays ended.
  expect(await on(mara.id, bo.id)).toEqual({ name: "Bobo", email: null });
  const [row] = await b.storage.query(
    stmt(
      "SELECT handle, added_by FROM event_participation WHERE canonical_event_id = ? AND person_id = ?",
      eventId ?? "",
      bo.id,
    ),
  );
  expect(row).toEqual({ handle: "Bobo", added_by: null });
});

it("when the adder's account goes, nobody sees the address; the name given stays", async () => {
  const b = await browser({ now: () => NOW });
  const f = await event(b, "Ann");
  // Bo can edit it too, so the event outlives her.
  await b.storage.batch([
    stmt("UPDATE event_participation SET edit_tier = 'edit' WHERE person_id = ?", f.bo.id),
  ]);
  await eraseAccount(b.storage, f.mara.id, { now: NOW });
  expect(await f.as(f.bo.id)).toEqual({ name: "Ann", email: null });
  const rows = await b.storage.query(
    // rc82: it stays a name given, with their own id for who typed it: shown to nobody else.
    stmt("SELECT person_id FROM event_participation WHERE added_by IS NOT NULL"),
  );
  expect(rows).toEqual([{ person_id: f.ann.id }]);
  const [ann] = await b.storage.query(
    stmt("SELECT added_by FROM event_participation WHERE person_id = ?", f.ann.id),
  );
  expect(ann?.added_by).toBe(f.ann.id);
});

it("the picker reads a name beside each address, and beside the field for one address alone", () => {
  const chips = readChips(
    {
      pc_0: "e:ann@example.org",
      pn_0: "  Ann   Lee ",
      pc_1: "p:p-bo",
      pn_1: "Not read",
      pc_2: "e:cat@example.org",
      pn_2: "x".repeat(41),
      email: "dan@example.org",
      newName: "Dan",
    },
    10,
  );
  expect(chips.map((c) => [c.value, c.name])).toEqual([
    ["ann@example.org", "Ann Lee"],
    ["p-bo", ""],
    ["cat@example.org", ""],
    ["dan@example.org", "Dan"],
  ]);
  // Several pasted at once: the name beside the field is for one, so nobody gets it.
  const several = readChips({ email: "eve@example.org fay@example.org", newName: "Eve" }, 10);
  expect(several.map((c) => c.name)).toEqual(["", ""]);
  // A question keeps the names by address, for its draft.
  expect(fromChips(chips).names).toEqual({
    "ann@example.org": "Ann Lee",
    "dan@example.org": "Dan",
  });
});

it("an event's page: Add people with a name shows the adder the address, and the others the name", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "mara@example.org");
  const mara = await findOrCreatePerson(b.storage, "mara@example.org", { now: NOW });
  const e = await createEvent(b.storage, {
    creatorId: mara.id,
    group: null,
    fields: FIELDS,
    people: [],
    now: NOW,
  });
  const path = `${EVENTS_PATH}/${e.id}`;
  const res = await b.request(
    `${path}/people`,
    post({ csrf: (await home(b)).csrf, email: "ann@example.org", newName: "Ann" }),
  );
  expect(res.status).toBeLessThan(400);
  const page = await (await b.request(path)).text();
  expect(page).toContain("Ann");
  expect(page).toContain("ann@example.org");
  const ann = await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW });
  expect(
    (await listParticipants(b.storage, e.id, null)).find((p) => p.personId === ann.id)?.shown,
  ).toEqual({
    name: "Ann",
    email: null,
  });
});

it("asking a question: an address typed with a name, and one typed without", async () => {
  const b = await browser({ now: () => NOW });
  const { mara } = await people(b);
  const { threadId } = await askNow(b.storage, {
    authorId: mara.id,
    body: {
      ...EMPTY_ASK,
      title: "Dinner",
      tzid: "UTC",
      options: [[{ allDay: false, startLocal: "2101-12-04T19:00", endLocal: "2101-12-04T21:00" }]],
      emails: ["Ann@Example.org", "cat@example.org"],
      names: { "Ann@Example.org": "Ann" },
    },
    now: NOW,
  });
  // By address, not position: members come in name order, and a guest name is random.
  const shown = (await threadMembers(b.storage, threadId, mara.id)).map((m) => m.shown);
  expect(shown).toHaveLength(3);
  expect(shown.find((s) => s.email === "ann@example.org")).toEqual({
    name: "Ann",
    email: "ann@example.org",
  });
  expect(shown.find((s) => s.email === "cat@example.org")?.name).toMatch(/^Guest \d{4}$/);
});

it("their own settings form shows only a handle of their own, never the name given", async () => {
  const b = await browser({ now: () => NOW });
  const f = await event(b, "Ann");
  const here = { kind: "event", id: f.id } as const;
  expect((await appearanceIn(b.storage, here, f.ann.id))?.handle).toBeNull();
  await setAppearance(b.storage, here, f.ann.id, { handle: "Kestrel", showEmail: false });
  expect((await appearanceIn(b.storage, here, f.ann.id))?.handle).toBe("Kestrel");
});

it("by the pages: a name typed is kept, and someone picked is shown by address only to who typed it", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "mara@example.org");
  const f = await event(b, null); // so Mara knows Bo
  const csrf = async () => (await home(b)).csrf;
  const made = await b.request(
    EVENTS_PATH,
    post({
      csrf: await csrf(),
      title: "Games",
      location: "",
      description: "",
      start: "2101-12-10T19:00",
      end: "2101-12-10T21:00",
      tzid: "Europe/Prague",
      pc_0: "e:cat@example.org",
      pn_0: "Cat",
      pc_1: `p:${f.bo.id}`,
    }),
  );
  expect(made.status).toBe(303);
  const games = (made.headers.get("location") ?? "").split("/").at(-1) ?? "";
  const cat = await findOrCreatePerson(b.storage, "cat@example.org", { now: NOW });
  const shown = async (eventId: string, who: string) =>
    (await listParticipants(b.storage, eventId, f.mara.id)).find((p) => p.personId === who)?.shown;
  expect(await shown(games, cat.id)).toEqual({ name: "Cat", email: "cat@example.org" });
  expect((await shown(games, f.bo.id))?.email).toBeNull();

  // Add people on an event: someone picked, whom Mara knows only as she typed them, stays so (rc82).
  const dan = await findOrCreatePerson(b.storage, "dan@example.org", { now: NOW });
  await b.request(
    `${EVENTS_PATH}/${f.id}/people`,
    post({ csrf: await csrf(), person: cat.id, email: "dan@example.org" }),
  );
  expect(await shown(f.id, cat.id)).toEqual({ name: "Cat", email: "cat@example.org" });
  expect((await shown(f.id, dan.id))?.email).toBe("dan@example.org");

  // A question from the plain form: every address there was typed.
  const thread = await b.request(
    PLANS_PATH,
    post({ csrf: await csrf(), name: "Hike", tzid: "UTC", email: "eve@example.org" }),
  );
  const threadId = (thread.headers.get("location") ?? "").split("/").at(-1) ?? "";
  const eve = (await threadMembers(b.storage, threadId, f.mara.id)).find(
    (m) => m.shown.email === "eve@example.org",
  );
  expect(eve?.shown.name).toMatch(/^Guest \d{4}$/);
});

it("a draft saved before names were kept still opens, its addresses with no name", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "mara@example.org");
  const { mara } = await people(b);
  const draft = await startAskDraft(b.storage, { authorId: mara.id, groupId: null, now: NOW });
  if (draft === null) throw new Error("draft");
  // As a draft from before rc62 is stored: no `names` at all.
  await saveAskDraft(b.storage, {
    id: draft.id,
    authorId: mara.id,
    body: { ...EMPTY_ASK, title: "Dinner", emails: ["ann@example.org"] },
    now: NOW,
  });
  const res = await b.request(`${ASK_PATH}/${draft.id}`);
  expect(res.status).toBe(200);
  expect(await res.text()).toContain(
    '<input type="text" name="pn_0" maxlength="40" value="" autocomplete="off" />',
  );
});

it("a chip shows the name given beside the address, to whoever is adding them", () => {
  const view = peoplePicker({
    chips: [
      {
        kind: "email",
        value: "ann@example.org",
        editTier: "view",
        visibility: "FULL",
        ask: "",
        from: null,
        name: "Ann",
      },
    ],
    known: [],
    levers: NO_LEVERS,
    filter: null,
    lead: "",
    group: null,
    exclude: new Set(),
  });
  expect(String(view.value)).toContain("<summary>Ann · ann@example.org</summary>");
});
