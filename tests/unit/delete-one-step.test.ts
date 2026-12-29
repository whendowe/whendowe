// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import {
  createEvent,
  findEventForParticipant,
  listEventsFor,
  setCancelled,
} from "../../src/events/event.js";
import { addParticipant } from "../../src/events/participation.js";
import { feedEntries } from "../../src/feeds/feed.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { purgeDeleted, UNDO_MS } from "../../src/privacy/deleting.js";
import { addAccount, browser, home, post } from "../property/one-browser.js";

// Deleting in one step (DESIGN §10 *A calendar of your own*, rc79 E2): an event nobody else is on
// goes at once, still ahead or not, and Undo brings it back for ten minutes. With anyone else on
// it, it is cancelled first and asked about, as before.

const NOW = "2026-10-24T08:00:00.000Z";
const later = (ms: number) => new Date(Date.parse(NOW) + ms).toISOString();

async function setUp(rrule: string | null = null) {
  let now = NOW;
  const b = await browser({ now: () => now });
  await addAccount(b, "ann@example.org");
  const { csrf } = await home(b);
  const s = b.storage;
  const ann = await findOrCreatePerson(s, "ann@example.org", { now: NOW });
  const event = await createEvent(s, {
    creatorId: ann.id,
    group: null,
    fields: {
      title: "Dentist <3",
      description: null,
      location: null,
      allDay: false,
      startLocal: "2026-10-29T14:30",
      endLocal: "2026-10-29T15:30",
      tzid: "Europe/Prague",
      rrule,
    },
    now: NOW,
  });
  const path = `/events/${event.id}`;
  const access = async () => {
    const a = await findEventForParticipant(s, event.id, ann.id);
    if (a === null) throw new Error("not hers");
    return a;
  };
  return {
    b,
    s,
    path,
    csrf,
    annId: ann.id,
    eventId: event.id,
    access,
    at: (ms: number) => {
      now = later(ms);
    },
    text: async (p: string) => (await b.request(p)).text(),
    status: async (p: string) => (await b.request(p)).status,
    send: (p: string) => b.request(p, post({ csrf })),
    listed: async () => (await listEventsFor(s, ann.id)).length,
    feed: () =>
      feedEntries(
        s,
        { personId: ann.id, groupId: null },
        { now, eventUrl: (id) => `https://x.example/${id}` },
      ),
    rows: async () =>
      (await s.query({ sql: "SELECT 1 FROM canonical_event WHERE id = ?", params: [event.id] }))
        .length,
  };
}

it("one press on its page deletes it everywhere, and home offers Undo, which brings it back", async () => {
  const t = await setUp();
  const page = await t.text(t.path);
  expect(page).toContain("Delete the event</button>");
  for (const not of ["Cancel the event", "Leave this event", "every date"])
    expect(page).not.toContain(not);
  expect(await t.text(`${t.path}/settings`)).toContain("Delete the event</button>");

  const res = await t.send(`${t.path}/delete`);
  expect(res.status).toBe(303);
  const back = res.headers.get("location") ?? "";
  expect(back).toBe(`/?deleted=${t.eventId}`);
  expect(await t.status(t.path)).toBe(404);
  expect(await t.listed()).toBe(0);
  expect(await t.feed()).toEqual([]);
  const said = await t.text(back);
  expect(said).toContain("Deleted Dentist &lt;3 ·");
  expect(said).toContain(`action="${t.path}/delete/undo"`);

  const undone = await t.send(`${t.path}/delete/undo`);
  expect(undone.headers.get("location")).toBe(t.path);
  expect(await t.status(t.path)).toBe(200);
  expect(await t.listed()).toBe(1);
  expect(await t.feed()).toHaveLength(1);
  expect(await t.text(back)).not.toContain("Deleted Dentist");
  // Pressed twice: nothing to undo, and nothing changes.
  expect((await t.send(`${t.path}/delete/undo`)).status).toBe(404);
  // Brought back, it is not purged.
  expect(await purgeDeleted(t.s, later(2 * UNDO_MS))).toBe(0);
  expect(await t.rows()).toBe(1);
});

it("after ten minutes it is gone for good, and Undo says so", async () => {
  const t = await setUp();
  await t.send(`${t.path}/delete`);
  expect(await purgeDeleted(t.s, later(UNDO_MS - 1))).toBe(0);
  t.at(UNDO_MS);
  // In time or purged, never both: from here Undo is over, even before the pass has run.
  expect(await t.text(`/?deleted=${t.eventId}`)).not.toContain("Deleted Dentist");
  const late = await t.send(`${t.path}/delete/undo`);
  expect(late.status).toBe(404);
  expect(await late.text()).toContain("There's nothing to undo");
  expect(await purgeDeleted(t.s, later(UNDO_MS))).toBe(1);
  expect(await t.rows()).toBe(0);
});

it("a series says it deletes every date; a cancelled one can be restored or deleted", async () => {
  const t = await setUp("FREQ=WEEKLY");
  expect(await t.text(t.path)).toContain(
    'Delete the event</button> <span class="muted">Deletes every date.</span>',
  );
  await setCancelled(t.s, await t.access(), { cancelled: true, now: NOW });
  const page = await t.text(t.path);
  expect(page).toContain("Restore the event</button>");
  expect(page).toContain("Delete the event</button>");
});

it("with someone else on it, even one who sees nothing of it, it is cancelled first", async () => {
  const t = await setUp();
  const added = await addParticipant(t.s, await t.access(), {
    email: "bea@example.org",
    editTier: "view",
    visibility: "HIDDEN",
    now: NOW,
  });
  expect(added.kind).toBe("added");
  const page = await t.text(t.path);
  expect(page).toContain("Cancel the event</button>");
  expect(page).not.toContain("Delete the event");
  expect((await t.send(`${t.path}/delete`)).status).toBe(409);
  expect(await t.listed()).toBe(1);
  // Cancelled, it is deleted at once, with no Undo.
  await setCancelled(t.s, await t.access(), { cancelled: true, now: NOW });
  expect((await t.send(`${t.path}/delete`)).headers.get("location")).toBe("/");
  expect(await t.rows()).toBe(0);
});

it("Undo is its own editor's alone", async () => {
  const t = await setUp();
  await t.send(`${t.path}/delete`);
  const other = t.b.another();
  await addAccount(other, "eve@example.org");
  const { csrf } = await home(other);
  expect(await (await other.request(`/?deleted=${t.eventId}`)).text()).not.toContain("Dentist");
  expect((await other.request(`${t.path}/delete/undo`, post({ csrf }))).status).toBe(404);
  expect(await t.status(t.path)).toBe(404);
});
