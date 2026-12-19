// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { stmt } from "../../src/db/port.js";
import { findEventForParticipant, setCancelled } from "../../src/events/event.js";
import { go } from "../../src/following/going.js";
import { followedEvent, whatsOn } from "../../src/following/whats-on.js";
import { createGroup, findGroupForMember, leaveGroup } from "../../src/people/group.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { EVENTS_PATH } from "../../src/web/routes/events.js";
import { sheetPath } from "../../src/web/routes/whats-on.js";
import {
  addAccount,
  type Browser,
  browser,
  home,
  nameActive,
  post,
} from "../property/one-browser.js";

// rc70 T3a (DESIGN §10 *Who reads your answer*): on an open event — yours, gone to from a
// followed calendar's event (rc59) — you tell people you know and your groups that you're going.
// What's on names them on the event's row: "ann is going". When someone told goes too, the one
// who told them reads it back. Someone you share nothing with can't be told.

const NOW = "2101-10-01T10:00:00.000Z";
const CAL = "0190a000-0000-7000-8000-00000000ca01";
const UID = "social-1@dance.example";

/** A dance school's calendar both Ann and Bea follow; Ann and Bea dance together; Cid is a stranger. */
async function setUp() {
  const ann = await browser({ now: () => NOW });
  const phones: Record<string, Browser> = {};
  for (const name of ["ann", "bea", "cid"]) {
    const b = name === "ann" ? ann : ann.another();
    await addAccount(b, `${name}@example.org`);
    await nameActive(b, `${name}@example.org`);
    phones[name] = b;
  }
  const id = async (name: string) =>
    (await findOrCreatePerson(ann.storage, `${name}@example.org`, { now: NOW })).id;
  const ids = { ann: await id("ann"), bea: await id("bea"), cid: await id("cid") };
  const group = await createGroup(ann.storage, { name: "Dancers", creatorId: ids.ann, now: NOW });
  await ann.storage.batch([
    stmt(
      "INSERT INTO group_member (group_id, person_id, role, joined_at) VALUES (?, ?, 'member', ?)",
      group.id,
      ids.bea,
      NOW,
    ),
    stmt(
      "INSERT INTO followed_calendar (id, url, name, created_at) VALUES (?, 'https://dance.example/cal.ics', 'Dance school', ?)",
      CAL,
      NOW,
    ),
    ...[ids.ann, ids.bea].map((personId, i) =>
      stmt(
        "INSERT INTO calendar_follow (id, calendar_id, person_id, group_id, name, colour, created_at) VALUES (?, ?, ?, NULL, NULL, 'f1', ?)",
        `follow-${i}`,
        CAL,
        personId,
        NOW,
      ),
    ),
    stmt(
      `INSERT INTO followed_event (calendar_id, uid, title, location, description, url, start_local, end_local, tzid, all_day, status)
       VALUES (?, ?, 'Blues social', 'The hall', NULL, NULL, '2101-10-03T20:00:00', '2101-10-03T23:00:00', 'Europe/Prague', 0, 'confirmed')`,
      CAL,
      UID,
    ),
  ]);
  const goes = async (personId: string) => {
    const e = await followedEvent(ann.storage, personId, CAL, UID, NOW);
    if (e === null) throw new Error("followed");
    const made = await go(ann.storage, { personId, event: e, now: NOW });
    if (made.kind !== "made") throw new Error(made.kind);
    return made.eventId;
  };
  return {
    b: (name: string) => phones[name] ?? ann,
    ann,
    ids,
    groupId: group.id,
    annEvent: await goes(ids.ann),
    goes,
  };
}

const tell = async (b: Browser, eventId: string, fields: Record<string, string>) =>
  b.request(`${EVENTS_PATH}/${eventId}/tell`, post({ csrf: (await home(b)).csrf, ...fields }));
const told = async (b: Browser, personId: string) =>
  (await whatsOn(b.storage, personId, NOW)).find((e) => e.uid === UID)?.toldGoing ?? [];

it("Ann tells Bea she's going: What's on names her on Bea's row and sheet; nobody else", async () => {
  const { b, ids, annEvent } = await setUp();
  expect(await told(b("bea"), ids.bea)).toEqual([]);
  expect((await tell(b("ann"), annEvent, { person: ids.bea })).status).toBe(303);
  expect(await told(b("bea"), ids.bea)).toEqual(["ann"]);
  const sheet = await (await b("bea").request(sheetPath({ calendarId: CAL, uid: UID }))).text();
  expect(sheet).toContain("ann is going.");
  expect(await told(b("cid"), ids.cid)).toEqual([]);
});

it("a group of hers: its members read it while both are in it", async () => {
  const { b, ann, ids, groupId, annEvent } = await setUp();
  expect((await tell(b("ann"), annEvent, { group: groupId })).status).toBe(303);
  expect(await told(b("bea"), ids.bea)).toEqual(["ann"]);
  const membership = await findGroupForMember(ann.storage, groupId, ids.bea);
  if (membership === null) throw new Error("member");
  await leaveGroup(ann.storage, membership, ids.bea, NOW);
  expect(await told(b("bea"), ids.bea)).toEqual([]);
});

it("the reply: Bea, told, goes too, and Ann reads hers back", async () => {
  const { b, ids, annEvent, goes } = await setUp();
  await tell(b("ann"), annEvent, { person: ids.bea });
  expect(await told(b("ann"), ids.ann)).toEqual([]);
  await goes(ids.bea);
  expect(await told(b("ann"), ids.ann)).toEqual(["bea"]);
});

it("refused: a stranger, a group she isn't in, everyone on it; Take back and cancelling end it", async () => {
  const { b, ann, ids, annEvent } = await setUp();
  expect((await tell(b("ann"), annEvent, { person: ids.cid })).status).toBe(403);
  const other = await createGroup(ann.storage, { name: "Not hers", creatorId: ids.cid, now: NOW });
  expect((await tell(b("ann"), annEvent, { group: other.id })).status).toBe(403);
  expect((await tell(b("ann"), annEvent, { everyone: "1" })).status).toBe(403);
  await tell(b("ann"), annEvent, { person: ids.bea });
  const page = await (await b("ann").request(`${EVENTS_PATH}/${annEvent}`)).text();
  const tellId = /name="tell" value="([^"]+)"/.exec(page)?.[1] ?? "";
  await b("ann").request(
    `${EVENTS_PATH}/${annEvent}/tell/back`,
    post({ csrf: (await home(b("ann"))).csrf, tell: tellId }),
  );
  expect(await told(b("bea"), ids.bea)).toEqual([]);
  await tell(b("ann"), annEvent, { person: ids.bea });
  const access = await findEventForParticipant(ann.storage, annEvent, ids.ann);
  if (access === null) throw new Error("access");
  await setCancelled(ann.storage, access, { cancelled: true, now: NOW });
  expect(await told(b("bea"), ids.bea)).toEqual([]);
});
