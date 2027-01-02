// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { createTokenCipher } from "../../src/crypto/tokens.js";
import { createEvent } from "../../src/events/event.js";
import { titleFor } from "../../src/events/participation.js";
import { issueFeedLink, makeSharedLink, type SharedTier } from "../../src/feeds/feed.js";
import type { FeedEntry } from "../../src/feeds/ics.js";
import { createGroup, findGroupForMember } from "../../src/people/group.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { projectEntry } from "../../src/reconcile/project.js";
import { EVENTS_PATH } from "../../src/web/routes/events.js";
import { feedPath, sharedPath } from "../../src/web/routes/feeds.js";
import {
  addAccount,
  type Browser,
  browser,
  home,
  nameActive,
  post,
} from "../property/one-browser.js";

// rc69 V2 (DESIGN §10 *Who sees what of an event*, *A line instead of Busy*): an event's
// editors write a line that those who see it only as busy time see instead of "Busy" — never
// the title, place or notes. Per person, an editor can show "Busy" instead; a group calendar
// link of the new LINE tier shows the line where a BUSY one shows "Busy".

const NOW = "2101-10-01T10:00:00.000Z";
const KEY = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="; // 32 zero bytes: a test key
const LINE = "Dancing out of town";

describe("titleFor: the one rule for every page", () => {
  const event = (busyLine: string | null) => ({ title: "Rope jam", busyLine });
  it("the title wherever the tier shows it, line or not", () => {
    for (const visibility of ["FULL", "DETAILS"] as const)
      for (const showsLine of [true, false])
        expect(titleFor(event(LINE), { visibility, showsLine })).toBe("Rope jam");
  });
  it("at BUSY, the line where there is one and it's shown; otherwise Busy", () => {
    expect(titleFor(event(LINE), { visibility: "BUSY", showsLine: true })).toBe(LINE);
    expect(titleFor(event(LINE), { visibility: "BUSY", showsLine: false })).toBe("Busy");
    expect(titleFor(event(null), { visibility: "BUSY", showsLine: true })).toBe("Busy");
    expect(titleFor(event(LINE), { visibility: "HIDDEN", showsLine: true })).toBe("Busy");
  });
});

/** Ann made "Rope jam" in Brno; Bea is on it seeing only busy time. Each on their own phone. */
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
  const event = await createEvent(ann.storage, {
    creatorId: ids.ann,
    group: null,
    fields: {
      title: "Rope jam",
      description: "SECRET-NOTE",
      location: "Brno",
      allDay: false,
      startLocal: "2101-11-21T18:00",
      endLocal: "2101-11-21T20:00",
      tzid: "Europe/Prague",
    },
    people: [{ personId: ids.bea, editTier: "view", visibility: "BUSY" }],
    now: NOW,
  });
  const cipher = await createTokenCipher([{ id: 1, material: KEY }], 1);
  const token = await issueFeedLink(ann.storage, cipher, {
    personId: ids.bea,
    groupId: null,
    now: NOW,
  });
  if (token === null) throw new Error("issued");
  return { ann, bea, ids, eventId: event.id, beasFeed: feedPath(token) };
}

const setLine = async (b: Browser, eventId: string, line: string) =>
  b.request(`${EVENTS_PATH}/${eventId}/line`, post({ csrf: (await home(b)).csrf, line }));
const showLine = async (b: Browser, eventId: string, person: string, shows: "0" | "1") =>
  b.request(
    `${EVENTS_PATH}/${eventId}/people/line`,
    post({ csrf: (await home(b)).csrf, person, shows }),
  );
const eventPage = async (b: Browser, eventId: string) =>
  (await b.request(`${EVENTS_PATH}/${eventId}`)).text();
const settingsPage = async (b: Browser, eventId: string) =>
  (await b.request(`${EVENTS_PATH}/${eventId}/settings`)).text();
const summary = async (b: Browser, path: string) =>
  /SUMMARY:([^\r]*)\r\n/.exec(await (await b.request(path)).text())?.[1];

it("an editor's line replaces Busy for someone at BUSY: on the page, at home and in their feed", async () => {
  const { ann, bea, eventId, beasFeed } = await setUp();
  // Before any line: Busy, as always.
  expect(await eventPage(bea, eventId)).toContain("<h1>Busy");
  expect(await summary(bea, beasFeed)).toBe("Busy");
  // Only an editor sees the form.
  expect(await settingsPage(ann, eventId)).toContain(
    `action="${EVENTS_PATH}/${eventId}/line#line"`,
  );
  expect(await settingsPage(bea, eventId)).not.toContain(`/line#line"`);

  const res = await setLine(ann, eventId, `  ${LINE}  `);
  expect(res.status).toBe(303);
  const seen = await eventPage(bea, eventId);
  expect(seen).toContain(`<h1>${LINE}`);
  for (const hidden of ["Rope jam", "Brno", "SECRET-NOTE"]) expect(seen).not.toContain(hidden);
  expect((await home(bea)).text).toContain(LINE);
  expect(await summary(bea, beasFeed)).toBe(LINE);
  // The editor still sees the title, and the line in its field.
  const annSees = await eventPage(ann, eventId);
  expect(annSees).toContain("<h1>Rope jam");
  expect(await settingsPage(ann, eventId)).toContain(`value="${LINE}"`);
});

it("the line is an edit: one revision and a history entry for those who see the title; the same line again writes nothing", async () => {
  const { ann, bea, eventId } = await setUp();
  await setLine(ann, eventId, LINE);
  const revision = async () =>
    (
      await ann.storage.query({
        sql: "SELECT revision FROM canonical_event WHERE id = ?",
        params: [eventId],
      })
    )[0]?.revision;
  expect(await revision()).toBe(2);
  const before = ann.writes;
  await setLine(ann, eventId, LINE);
  expect(await revision()).toBe(2);
  expect(ann.writes - before).toBe(0);
  expect(await eventPage(ann, eventId)).toContain(
    `added the line shown instead of Busy: “${LINE}”`,
  );
  // Bea sees the line as the title, never its changes (partOfField: the line is the title's).
  expect(await eventPage(bea, eventId)).not.toContain("the line shown instead of Busy");
  // Emptied, it's Busy again.
  await setLine(ann, eventId, "  ");
  expect(await eventPage(bea, eventId)).toContain("<h1>Busy");
  expect(await revision()).toBe(3);
});

it("an editor can show one person Busy instead of the line, and back", async () => {
  const { ann, bea, ids, eventId, beasFeed } = await setUp();
  await setLine(ann, eventId, LINE);
  const annSees = await eventPage(ann, eventId);
  expect(annSees).toContain(`· sees “${LINE}”`);
  expect(annSees).toContain("Show Busy</button>");
  expect((await showLine(ann, eventId, ids.bea, "0")).status).toBe(303);
  expect(await eventPage(bea, eventId)).toContain("<h1>Busy");
  expect(await summary(bea, beasFeed)).toBe("Busy");
  expect(await eventPage(ann, eventId)).toContain("· sees “Busy”");
  await showLine(ann, eventId, ids.bea, "1");
  expect(await eventPage(bea, eventId)).toContain(`<h1>${LINE}`);
});

it("only an editor writes the line or the lever, with its CSRF token; a long line is refused", async () => {
  const { ann, bea, ids, eventId } = await setUp();
  expect((await setLine(bea, eventId, LINE)).status).toBe(403);
  expect((await showLine(bea, eventId, ids.bea, "0")).status).toBe(403);
  const forged = await ann.request(
    `${EVENTS_PATH}/${eventId}/line`,
    post({ csrf: "not-the-token", line: LINE }),
  );
  expect(forged.status).toBe(403);
  expect((await setLine(ann, eventId, "x".repeat(201))).status).toBe(400);
  expect(await eventPage(bea, eventId)).toContain("<h1>Busy");
});

it("a line in Google is a Busy copy titled with the line: no place, notes or link", () => {
  const entry: FeedEntry = {
    id: "evt-1",
    revision: 2,
    updatedAt: NOW,
    status: "scheduled",
    visibility: "BUSY",
    title: "Rope jam",
    description: "SECRET-NOTE",
    location: "Brno",
    allDay: false,
    startLocal: "2101-11-21T18:00:00",
    endLocal: "2101-11-21T20:00:00",
    tzid: "Europe/Prague",
    rrule: null,
    exdates: [],
    url: null,
    busyLine: LINE,
  };
  expect(projectEntry(entry)).toMatchObject({
    title: LINE,
    description: null,
    location: null,
    sourceUrl: null,
  });
  expect(projectEntry({ ...entry, busyLine: null }).title).toBe("Busy");
});

describe("group calendar links: details, a line, or busy only", () => {
  async function linked(tier: SharedTier) {
    const b = await browser({ now: () => NOW });
    const ann = await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW });
    const group = await createGroup(b.storage, { name: "Dancers", creatorId: ann.id, now: NOW });
    const membership = await findGroupForMember(b.storage, group.id, ann.id);
    const event = await createEvent(b.storage, {
      creatorId: ann.id,
      group: membership,
      fields: {
        title: "Rope jam",
        description: "SECRET-NOTE",
        location: "Brno",
        allDay: false,
        startLocal: "2101-11-21T18:00",
        endLocal: "2101-11-21T20:00",
        tzid: "Europe/Prague",
      },
      now: NOW,
    });
    await b.storage.batch([
      { sql: "UPDATE canonical_event SET busy_line = ? WHERE id = ?", params: [LINE, event.id] },
    ]);
    const cipher = await createTokenCipher([{ id: 1, material: KEY }], 1);
    const token = await makeSharedLink(b.storage, cipher, {
      groupId: group.id,
      organizerId: ann.id,
      label: "Grandparents",
      tier,
      now: NOW,
    });
    if (token === null) throw new Error("made");
    const page = await (await b.request(sharedPath(token))).text();
    return { page, feed: await summary(b, sharedPath(token, true)) };
  }

  it("a LINE link shows the line, never the title, place or notes", async () => {
    const { page, feed } = await linked("LINE");
    expect(page).toContain(`<strong>${LINE}</strong>`);
    expect(feed).toBe(LINE);
    for (const hidden of ["Rope jam", "Brno", "SECRET-NOTE"]) expect(page).not.toContain(hidden);
  });

  it("a BUSY link still shows Busy, and a DETAILS link the title", async () => {
    const busy = await linked("BUSY");
    expect(busy.page).toContain("<strong>Busy</strong>");
    expect(busy.page).not.toContain(LINE);
    expect(busy.feed).toBe("Busy");
    const details = await linked("DETAILS");
    expect(details.page).toContain("Rope jam");
    expect(details.feed).toBe("Rope jam");
  });
});
