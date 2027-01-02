// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { createTokenCipher } from "../../src/crypto/tokens.js";
import { createEvent } from "../../src/events/event.js";
import {
  asInOwnCalendar,
  feedEntries,
  issueFeedLink,
  makeSharedLink,
} from "../../src/feeds/feed.js";
import type { FeedEntry } from "../../src/feeds/ics.js";
import { findGroupForMember } from "../../src/people/group.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { EXPORT_PATH } from "../../src/web/routes/account.js";
import { EVENTS_PATH } from "../../src/web/routes/events.js";
import { feedPath, sharedPath } from "../../src/web/routes/feeds.js";
import { GROUPS_PATH } from "../../src/web/routes/groups.js";
import {
  addAccount,
  type Browser,
  browser,
  home,
  nameActive,
  post,
} from "../property/one-browser.js";

// rc69 V3 (DESIGN §10 *Who sees what of an event*, *In my calendar as*): how an event goes into
// your OWN feed and Google calendar — as it is, a line, or Busy — per event, with a default per
// group. Your line wins there; nobody else's view changes, and a group calendar link you keep
// is not yours to dress.

const NOW = "2101-10-01T10:00:00.000Z";
const KEY = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="; // 32 zero bytes: a test key

describe("asInOwnCalendar: the rule", () => {
  const entry: FeedEntry = {
    id: "e",
    revision: 1,
    updatedAt: NOW,
    status: "scheduled",
    visibility: "FULL",
    title: "Rope jam",
    description: "SECRET-NOTE",
    location: "Brno",
    allDay: false,
    startLocal: "2101-11-21T18:00:00",
    endLocal: "2101-11-21T20:00:00",
    tzid: "Europe/Prague",
    rrule: null,
    exdates: [],
    url: "https://whendowe.example/events/e",
    busyLine: "Out",
  };
  const own = (o: Partial<Parameters<typeof asInOwnCalendar>[1]>) =>
    asInOwnCalendar(entry, {
      eventAs: null,
      eventLine: null,
      groupAs: null,
      groupLine: null,
      ...o,
    });

  it("with nothing chosen, as it is", () => {
    expect(own({})).toEqual(entry);
  });
  it("the event's choice wins over the group's; as it is can undo a group's line", () => {
    expect(own({ eventAs: "as_is", groupAs: "busy" })).toEqual(entry);
    expect(own({ eventAs: "busy", groupAs: "as_is" }).busyLine).toBeNull();
    expect(own({ groupAs: "busy" }).visibility).toBe("BUSY");
  });
  it("a line: yours here, else yours for the group, else the event's, else Busy", () => {
    expect(own({ eventAs: "line", eventLine: "Mine", groupLine: "Ours" }).busyLine).toBe("Mine");
    expect(own({ groupAs: "line", groupLine: "Ours" }).busyLine).toBe("Ours");
    expect(own({ eventAs: "line" }).busyLine).toBe("Out");
    expect(
      asInOwnCalendar(
        { ...entry, busyLine: null },
        {
          eventAs: "line",
          eventLine: null,
          groupAs: null,
          groupLine: null,
        },
      ).busyLine,
    ).toBeNull();
  });
  it("a line or Busy is a BUSY entry: no link, so no place or notes either", () => {
    for (const eventAs of ["line", "busy"] as const) {
      const e = own({ eventAs });
      expect(e.visibility).toBe("BUSY");
      expect(e.url).toBeNull();
    }
  });
});

/** Ann's band; Ann made "Rope jam" in it with Bea on it; Ann's own feed, and a link she keeps. */
async function setUp() {
  const ann = await browser({ now: () => NOW });
  await addAccount(ann, "ann@example.org");
  await nameActive(ann, "ann@example.org");
  const bea = ann.another();
  await addAccount(bea, "bea@example.org");
  await nameActive(bea, "bea@example.org");
  const id = async (email: string) =>
    (await findOrCreatePerson(ann.storage, email, { now: NOW })).id;
  const ids = { ann: await id("ann@example.org"), bea: await id("bea@example.org") };
  const made = await ann.request(GROUPS_PATH, post({ csrf: (await home(ann)).csrf, name: "Band" }));
  const groupId = made.headers.get("location")?.split("/").at(-1) ?? "";
  const event = await createEvent(ann.storage, {
    creatorId: ids.ann,
    group: await findGroupForMember(ann.storage, groupId, ids.ann),
    fields: {
      title: "Rope jam",
      description: "SECRET-NOTE",
      location: "Brno",
      allDay: false,
      startLocal: "2101-11-21T18:00",
      endLocal: "2101-11-21T20:00",
      tzid: "Europe/Prague",
    },
    people: [{ personId: ids.bea, editTier: "view", visibility: "FULL" }],
    now: NOW,
  });
  const cipher = await createTokenCipher([{ id: 1, material: KEY }], 1);
  const feed = async (personId: string) => {
    const token = await issueFeedLink(ann.storage, cipher, { personId, groupId: null, now: NOW });
    if (token === null) throw new Error("issued");
    return feedPath(token);
  };
  const shared = await makeSharedLink(ann.storage, cipher, {
    groupId,
    organizerId: ids.ann,
    label: "Grandparents",
    tier: "DETAILS",
    now: NOW,
  });
  if (shared === null) throw new Error("made");
  return {
    ann,
    bea,
    ids,
    groupId,
    eventId: event.id,
    feeds: { ann: await feed(ids.ann), bea: await feed(ids.bea) },
    shared: sharedPath(shared, true),
  };
}

const ics = async (b: Browser, path: string) => (await b.request(path)).text();
const summaryOf = (body: string) => /SUMMARY:([^\r]*)\r\n/.exec(body)?.[1];
const setGroup = async (b: Browser, groupId: string, as: string, line = "") =>
  b.request(
    `${GROUPS_PATH}/${groupId}/calendar-as`,
    post({ csrf: (await home(b)).csrf, as, line }),
  );
const setEvent = async (b: Browser, eventId: string, as: string, line = "") =>
  b.request(
    `${EVENTS_PATH}/${eventId}/calendar-as`,
    post({ csrf: (await home(b)).csrf, as, line }),
  );

it("a group's default line goes into your own feed for its events, with no place, notes or link", async () => {
  const { ann, groupId, eventId, feeds } = await setUp();
  expect(summaryOf(await ics(ann, feeds.ann))).toBe("Rope jam");
  expect((await setGroup(ann, groupId, "line", "Rehearsal")).status).toBe(303);
  const body = await ics(ann, feeds.ann);
  expect(summaryOf(body)).toBe("Rehearsal");
  for (const hidden of ["Rope jam", "Brno", "SECRET-NOTE", "URL:"])
    expect(body).not.toContain(hidden);
  // The event's own form offers the group's choice first, and it is the one in use.
  const page = await (await ann.request(`${EVENTS_PATH}/${eventId}/settings`)).text();
  expect(page).toMatch(
    /<input type="radio" name="as" value="" checked \/> As for the group: “Rehearsal”/,
  );
  // On the site Ann still sees the event as it is.
  const event = await (await ann.request(`${EVENTS_PATH}/${eventId}`)).text();
  expect(event).toContain("<h1>Rope jam");
});

it("an event says otherwise: as it is, Busy, or a line of your own; empty follows the group again", async () => {
  const { ann, groupId, eventId, feeds } = await setUp();
  await setGroup(ann, groupId, "line", "Rehearsal");
  await setEvent(ann, eventId, "as_is");
  expect(summaryOf(await ics(ann, feeds.ann))).toBe("Rope jam");
  await setEvent(ann, eventId, "busy");
  expect(summaryOf(await ics(ann, feeds.ann))).toBe("Busy");
  await setEvent(ann, eventId, "line", "Dancing out of town");
  expect(summaryOf(await ics(ann, feeds.ann))).toBe("Dancing out of town");
  await setEvent(ann, eventId, "", "");
  expect(summaryOf(await ics(ann, feeds.ann))).toBe("Rehearsal");
});

it("a line with none of your own is the event's line, or Busy", async () => {
  const { ann, eventId, feeds } = await setUp();
  await setEvent(ann, eventId, "line");
  expect(summaryOf(await ics(ann, feeds.ann))).toBe("Busy");
  await ann.request(
    `${EVENTS_PATH}/${eventId}/line`,
    post({ csrf: (await home(ann)).csrf, line: "Out" }),
  );
  expect(summaryOf(await ics(ann, feeds.ann))).toBe("Out");
});

it("it is yours alone: Bea's feed, Ann's pages and the link Ann keeps are unchanged", async () => {
  const { ann, bea, ids, groupId, eventId, feeds, shared } = await setUp();
  await setGroup(ann, groupId, "busy");
  await setEvent(ann, eventId, "line", "Mine");
  expect(summaryOf(await ics(bea, feeds.bea))).toBe("Rope jam");
  expect(summaryOf(await ics(ann, shared))).toBe("Rope jam");
  // The sync reads the same entries as the feed: own calendar dressed, anyone else's not.
  const own = await feedEntries(
    ann.storage,
    { personId: ids.ann, groupId: null, ownCalendar: true },
    { now: NOW, eventUrl: (e) => e },
  );
  const notOwn = await feedEntries(
    ann.storage,
    { personId: ids.ann, groupId: null },
    { now: NOW, eventUrl: (e) => e },
  );
  expect(own.map((e) => [e.visibility, e.busyLine])).toEqual([["BUSY", "Mine"]]);
  expect(notOwn.map((e) => e.visibility)).toEqual(["FULL"]);
});

it("refused: a line too long, a choice that isn't one, someone not in the group, a forged token", async () => {
  const { ann, bea, groupId, eventId, feeds } = await setUp();
  expect((await setEvent(ann, eventId, "line", "x".repeat(201))).status).toBe(400);
  expect((await setEvent(ann, eventId, "sometimes")).status).toBe(400);
  expect((await setGroup(ann, groupId, "line", "x".repeat(201))).status).toBe(400);
  expect((await setGroup(ann, groupId, "")).status).toBe(400);
  // Bea is on the event but not in the band.
  expect((await setGroup(bea, groupId, "busy")).status).toBe(404);
  const forged = await ann.request(
    `${EVENTS_PATH}/${eventId}/calendar-as`,
    post({ csrf: "not-the-token", as: "busy", line: "" }),
  );
  expect(forged.status).toBe(403);
  expect(summaryOf(await ics(ann, feeds.ann))).toBe("Rope jam");
});

it("the export holds your choices, for the event and for the group", async () => {
  const { ann, groupId, eventId } = await setUp();
  await setGroup(ann, groupId, "line", "Rehearsal");
  await setEvent(ann, eventId, "busy");
  const data = await (await ann.request(EXPORT_PATH)).text();
  expect(data).toContain('"its_events_in_your_calendar_as":"line"');
  expect(data).toContain('"your_line_here":"Rehearsal"');
  expect(data).toContain('"in_your_calendar_as":"busy"');
});
