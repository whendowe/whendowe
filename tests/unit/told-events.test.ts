// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { stmt } from "../../src/db/port.js";
import { editEvent, findEventForParticipant } from "../../src/events/event.js";
import { setPrivate } from "../../src/following/follow.js";
import { followSource, go } from "../../src/following/going.js";
import { followedEvent, whatsOn } from "../../src/following/whats-on.js";
import { createGroup } from "../../src/people/group.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { exportPerson } from "../../src/privacy/export.js";
import { EVENTS_PATH } from "../../src/web/routes/events.js";
import { FOLLOWING_PATH } from "../../src/web/routes/following.js";
import { sheetPath, WHATS_ON_PATH } from "../../src/web/routes/whats-on.js";
import {
  addAccount,
  type Browser,
  browser,
  home,
  nameActive,
  post,
} from "../property/one-browser.js";

// rc70 T3b (DESIGN §10 *Who reads your answer*): someone tells you they're going to an event
// from a calendar you don't follow. It is in your What's on anyway, as their copy has it, saying
// who's going, with Going (which tells them back), Not for me (hidden for you, nobody told) and
// Follow this calendar. Calendars travel through people who go to their events.

const NOW = "2101-10-01T10:00:00.000Z";
const CAL = "0190a000-0000-7000-8000-00000000ca02";
const UID = "social-2@dance.example";
const LINK = "https://dance.example/cal.ics";

/** Ann follows the dance school and goes to its social; Bea dances with her but doesn't follow it. */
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
      "INSERT INTO followed_calendar (id, url, name, created_at) VALUES (?, ?, 'Dance school', ?)",
      CAL,
      LINK,
      NOW,
    ),
    stmt(
      "INSERT INTO calendar_follow (id, calendar_id, person_id, group_id, name, colour, created_at) VALUES ('follow-ann', ?, ?, NULL, NULL, 'f1', ?)",
      CAL,
      ids.ann,
      NOW,
    ),
    stmt(
      `INSERT INTO followed_event (calendar_id, uid, title, location, description, url, start_local, end_local, tzid, all_day, status)
       VALUES (?, ?, 'Blues social', 'The hall', NULL, NULL, '2101-10-03T20:00:00', '2101-10-03T23:00:00', 'Europe/Prague', 0, 'confirmed')`,
      CAL,
      UID,
    ),
  ]);
  const e = await followedEvent(ann.storage, ids.ann, CAL, UID, NOW);
  if (e === null) throw new Error("followed");
  const made = await go(ann.storage, { personId: ids.ann, event: e, now: NOW });
  if (made.kind !== "made") throw new Error(made.kind);
  const annB = phones.ann ?? ann;
  await annB.request(
    `${EVENTS_PATH}/${made.eventId}/tell`,
    post({ csrf: (await home(annB)).csrf, person: ids.bea }),
  );
  return { b: (name: string) => phones[name] ?? ann, ann, ids, eventId: made.eventId };
}

const onFor = async (b: Browser, personId: string) =>
  (await whatsOn(b.storage, personId, NOW)).find((x) => x.uid === UID);
const sheet = (b: Browser) => b.request(sheetPath({ calendarId: CAL, uid: UID }));

it("told about an event from a calendar she doesn't follow, Bea sees it in What's on, as Ann's copy has it", async () => {
  const { b, ids } = await setUp();
  const on = await onFor(b("bea"), ids.bea);
  expect(on?.toldOnly).toBe(true);
  expect(on?.toldGoing).toEqual(["ann"]);
  expect(on?.title).toBe("Blues social");
  expect(on?.location).toBe("The hall");
  const page = await (await sheet(b("bea"))).text();
  expect(page).toContain("From Dance school, a calendar you don&#39;t follow.");
  expect(page).toContain("ann is going.");
  expect(page).toContain(`action="${FOLLOWING_PATH}"`);
  expect(page).toContain("Not for me");
  // Nobody else: Cid wasn't told, so there's no such event for him.
  expect(await onFor(b("cid"), ids.cid)).toBeUndefined();
  expect((await sheet(b("cid"))).status).toBe(404);
});

it("Going makes it hers, and Ann reads hers back", async () => {
  const { b, ids } = await setUp();
  const went = await b("bea").request(
    `${WHATS_ON_PATH}/${CAL}/going`,
    post({ csrf: (await home(b("bea"))).csrf, e: UID }),
  );
  expect(went.status).toBe(303);
  expect(went.headers.get("location")).toMatch(new RegExp(`^${EVENTS_PATH}/`));
  expect((await onFor(b("ann"), ids.ann))?.toldGoing).toEqual(["bea"]);
});

it("Not for me hides it for her only, and tells nobody", async () => {
  const { b, ids } = await setUp();
  const sent = b("ann").sent.length;
  const hidden = await b("bea").request(
    `${WHATS_ON_PATH}/${CAL}/not-for-me`,
    post({ csrf: (await home(b("bea"))).csrf, e: UID }),
  );
  expect(hidden.status).toBe(303);
  expect(await onFor(b("bea"), ids.bea)).toBeUndefined();
  expect((await sheet(b("bea"))).status).toBe(404);
  expect(b("ann").sent.length).toBe(sent);
  // Ann's own view is as it was.
  expect((await onFor(b("ann"), ids.ann))?.going).not.toBeNull();
});

it("Follow this calendar makes it one she follows, still saying who's going", async () => {
  const { b, ids } = await setUp();
  const followed = await b("bea").request(
    FOLLOWING_PATH,
    post({ csrf: (await home(b("bea"))).csrf, link: LINK }),
  );
  expect(followed.status).toBe(303);
  const on = await onFor(b("bea"), ids.bea);
  expect(on?.toldOnly).toBe(false);
  expect(on?.toldGoing).toEqual(["ann"]);
});

it("what Ann writes on her own event stays hers: Bea reads the calendar's text and link", async () => {
  const { b, ids, eventId } = await setUp();
  const { storage } = b("ann");
  await storage.batch([
    stmt(
      "UPDATE followed_event SET description = 'Beginners welcome', url = 'https://dance.example/2' WHERE uid = ?",
      UID,
    ),
  ]);
  const access = await findEventForParticipant(storage, eventId, ids.ann);
  if (access === null) throw new Error("hers");
  const edited = await editEvent(storage, access, {
    expectedRevision: access.event.revision,
    fields: { ...access.event, description: "Ask Cid for the money back" },
    actorId: ids.ann,
    now: NOW,
  });
  expect(edited.kind).toBe("updated");
  const page = await (await sheet(b("bea"))).text();
  expect(page).not.toContain("money back");
  expect(page).toContain("Beginners welcome");
  expect(page).toContain("https://dance.example/2");
  // The calendar dropped it since: still told, with no text at all rather than hers.
  await storage.batch([stmt("DELETE FROM followed_event WHERE uid = ?", UID)]);
  expect(await onFor(b("bea"), ids.bea)).toMatchObject({ description: null, toldGoing: ["ann"] });
});

it("of a calendar Ann follows just for herself, Bea reads the title, time and place, and no more (rc82)", async () => {
  const { b, ids } = await setUp();
  const { storage } = b("ann");
  const source = { description: "Door code 4711", url: "https://dance.example/2" };
  await storage.batch([
    stmt(
      "UPDATE followed_event SET description = ?, url = ? WHERE uid = ?",
      source.description,
      source.url,
      UID,
    ),
  ]);
  const reads = async () => {
    const on = await onFor(b("bea"), ids.bea);
    const { calendarName, calendarUrl, description, url } = on ?? {};
    return { calendarName, calendarUrl, description, url };
  };
  const openly = { calendarName: "Dance school", calendarUrl: LINK, ...source };
  const told = {
    calendarName: "From a calendar",
    calendarUrl: null,
    description: null,
    url: null,
  };
  expect(await reads()).toEqual(openly);

  expect(await setPrivate(storage, ids.ann, "follow-ann", true)).toBe(true);
  expect(await reads()).toEqual(told);
  expect(await onFor(b("bea"), ids.bea)).toMatchObject({
    title: "Blues social",
    location: "The hall",
    toldGoing: ["ann"],
  });
  const page = await (await sheet(b("bea"))).text();
  for (const hers of ["Dance school", "dance.example/", "4711", "Follow this calendar"])
    expect(page).not.toContain(hers);
  expect(page).toContain("Not for me");
  // Ann herself reads all of it.
  expect(await (await sheet(b("ann"))).text()).toContain("Dance school");

  // Stopping following it shows no more of it than before.
  await storage.batch([
    stmt(
      `INSERT INTO calendar_follow (id, calendar_id, person_id, colour, created_at, private)
       VALUES ('follow-cid', ?, ?, 'f1', ?, 1)`,
      CAL,
      ids.cid,
      NOW,
    ),
    stmt("DELETE FROM calendar_follow WHERE id = 'follow-ann'"),
  ]);
  expect(await reads()).toEqual(told);
  // The directory lists it: then it is everyone's to see.
  await storage.batch([
    stmt(
      `INSERT INTO directory_listing (calendar_id, name, topics, added_by, listed_at)
       VALUES (?, 'Dance school', '[]', 'member', ?)`,
      CAL,
      NOW,
    ),
  ]);
  expect((await reads()).calendarUrl).toBe(LINK);
});

it("Bea's own event from it follows its time, and never takes its text (rc82)", async () => {
  const { b, ids } = await setUp();
  const { storage } = b("ann");
  await setPrivate(storage, ids.ann, "follow-ann", true);
  const went = await b("bea").request(
    `${WHATS_ON_PATH}/${CAL}/going`,
    post({ csrf: (await home(b("bea"))).csrf, e: UID }),
  );
  const beas = went.headers.get("location")?.split(/[/?#]/)[2] ?? "";
  const source = {
    uid: UID,
    title: "Blues social",
    location: "The attic",
    description: "Door code 4711",
    allDay: false,
    startLocal: "2101-10-03T20:00:00",
    endLocal: "2101-10-03T23:00:00",
    tzid: "Europe/Prague",
    status: "confirmed",
  };
  const fields = async () => {
    const e = (await findEventForParticipant(storage, beas, ids.bea))?.event;
    return [e?.location, e?.description];
  };
  await followSource(storage, { calendarId: CAL, source, now: NOW });
  expect(await fields()).toEqual(["The attic", null]);
  // Followed openly by someone, its text comes too.
  await setPrivate(storage, ids.ann, "follow-ann", false);
  await followSource(storage, { calendarId: CAL, source, now: NOW });
  expect(await fields()).toEqual(["The attic", "Door code 4711"]);
});

it("Follow this calendar goes by its id: its address is neither on the page nor shown afterwards (rc82)", async () => {
  const { b, ids } = await setUp();
  const { storage } = b("ann");
  const post_ = async (who: string, fields: Record<string, string>) =>
    b(who).request(FOLLOWING_PATH, post({ csrf: (await home(b(who))).csrf, ...fields }));
  const following = async (who: string) => (await b(who).request(FOLLOWING_PATH)).text();
  const page = await (await sheet(b("bea"))).text();
  expect(page).toContain(`<input type="hidden" name="calendar" value="${CAL}" />`);
  expect(page).not.toContain(LINK);

  // Only for who was told, and only that calendar: anyone else hears nothing of whether it's there.
  for (const [who, calendar] of [
    ["cid", CAL],
    ["bea", "0190a000-0000-7000-8000-00000000cafe"],
  ] as const)
    expect((await post_(who, { calendar })).status).toBe(404);

  expect((await post_("bea", { calendar: CAL })).status).toBe(303);
  expect((await onFor(b("bea"), ids.bea))?.toldOnly).toBe(false);
  const hers = await following("bea");
  expect(hers).toContain("dance.example");
  expect(hers).not.toContain(LINK);
  const exported = async (id: string) =>
    (await exportPerson(storage, id, NOW)).calendars_you_follow;
  expect(await exported(ids.bea)).toMatchObject([{ link: null, site: "dance.example" }]);
  expect(JSON.stringify(await exported(ids.bea))).not.toContain(LINK);

  // Pasting the address herself, it is hers to see; and everyone's once the directory lists it.
  await post_("bea", { link: LINK });
  expect(await following("bea")).toContain(LINK);
  expect(await exported(ids.bea)).toMatchObject([{ link: LINK }]);
});

it("a calendar followed just for herself can't be followed by its id either (rc82)", async () => {
  const { b, ids } = await setUp();
  await setPrivate(b("ann").storage, ids.ann, "follow-ann", true);
  const { csrf } = await home(b("bea"));
  const res = await b("bea").request(FOLLOWING_PATH, post({ csrf, calendar: CAL }));
  expect(res.status).toBe(404);
});
