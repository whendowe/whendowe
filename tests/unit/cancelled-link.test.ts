// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { stmt } from "../../src/db/port.js";
import type { FeedEntry } from "../../src/feeds/ics.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { acceptPlan, createPollThread, goneSince } from "../../src/plans/plan.js";
import { issueShareLink } from "../../src/plans/share.js";
import { findThreadForMember } from "../../src/plans/thread.js";
import { issueVoteLinks } from "../../src/plans/vote-link.js";
import { decidedLines, decidedPart, nothingOn, VOTE_PATH } from "../../src/web/routes/respond.js";
import { SHARE_PATH } from "../../src/web/routes/share.js";
import { addAccount, type Browser, browser, post, written } from "../property/one-browser.js";

// A cancelled event says so on every link (DESIGN §10 rc73): a vote link, a shared link and
// the question's own page say Cancelled in place of Decided, at the tier each may see; deleted
// for everyone, that it isn't on any more; restored, Decided again. With no email, the
// organizer has a line to paste.

const NOW = "2101-11-01T10:00:00.000Z";
const TIME = "Sun 4 Dec, 19:00–21:00";

/** Mara's question, its first time chosen, with David's vote link and a shared link. */
async function question(b: Browser) {
  await addAccount(b, "mara@example.org");
  const mara = await findOrCreatePerson(b.storage, "mara@example.org", { now: NOW });
  const david = await findOrCreatePerson(b.storage, "david@example.org", { now: NOW });
  const { threadId, planIds } = await createPollThread(b.storage, {
    creatorId: mara.id,
    group: null,
    fields: {
      title: "Dinner <b>out</b>",
      location: "Café & Lisboa",
      description: null,
      allDay: false,
      tzid: "Europe/Prague",
    },
    candidates: [
      { startLocal: "2101-12-04T19:00", endLocal: "2101-12-04T21:00" },
      { startLocal: "2101-12-05T19:00", endLocal: "2101-12-05T21:00" },
    ],
    people: [david.id],
    now: NOW,
  });
  const access = async () => {
    const a = await findThreadForMember(b.storage, threadId, mara.id);
    if (a === null) throw new Error("member");
    return a;
  };
  const votes = await issueVoteLinks(b.storage, await access(), { now: NOW });
  if (votes.kind !== "issued") throw new Error(votes.kind);
  const shared = await issueShareLink(b.storage, await access(), { now: NOW });
  if (shared.kind !== "issued") throw new Error(shared.kind);
  const done = await acceptPlan(b.storage, await access(), { planId: planIds[0] ?? "", now: NOW });
  expect(done.kind).toBe("accepted");
  const [row] = await b.storage.query(stmt("SELECT id FROM canonical_event"));
  const q = (t: string) => `?t=${encodeURIComponent(t)}`;
  const vt = votes.links.find((l) => l.personId === david.id)?.token ?? "";
  const thread = `/plans/${threadId}`;
  const get = async (path: string) => written(await (await b.request(path)).text());
  const guest = async (path: string) => written(await (await b.another().request(path)).text());
  const csrf = async () => /name="csrf" value="([^"]+)"/.exec(await get(thread))?.[1] ?? "";
  const event = `/events/${String(row?.id)}`;
  return {
    david,
    thread,
    event,
    vote: `${VOTE_PATH}${q(vt)}`,
    voteIcs: `${VOTE_PATH}/event.ics${q(vt)}`,
    share: `${SHARE_PATH}${q(shared.token)}`,
    shareIcs: `${SHARE_PATH}/event.ics${q(shared.token)}`,
    get,
    guest,
    act: async (what: "cancel" | "restore" | "delete") =>
      b.request(`${event}/${what}`, post({ csrf: await csrf() })),
  };
}

it("cancelled, each link says so with the time it was, and offers nothing to add", async () => {
  const b = await browser({ now: () => NOW });
  const f = await question(b);
  expect((await f.act("cancel")).status).toBe(303);
  const line = `<p class="decided"><strong>Cancelled:</strong> ${TIME} · Café &amp; Lisboa</p>`;
  const before = b.writes;
  for (const page of [await f.get(f.vote), await f.guest(f.share)]) {
    expect(page).toContain(line);
    for (const not of ["Decided", "In calendars", "Add to your calendar", "nothing to answer"])
      expect(page).not.toContain(not);
  }
  for (const path of [f.voteIcs, f.shareIcs]) {
    const gone = await b.request(path);
    expect(gone.status).toBe(404);
    expect(await gone.text()).toBe("Nothing here is on, or this link no longer works.");
  }
  expect(b.writes).toBe(before);

  // The question's own page says it too, linked to the event.
  const own = await f.get(f.thread);
  expect(own).toContain(
    `<p class="decided"><strong>Cancelled:</strong> <a href="${f.event}">${TIME}</a> · Café &amp; Lisboa</p>`,
  );
  expect(own).not.toContain("In calendars");
  expect(own).not.toContain("once the answers are in");

  // Restored, it is decided again, and can be added.
  expect((await f.act("restore")).status).toBe(303);
  for (const page of [await f.get(f.vote), await f.guest(f.share)]) {
    expect(page).toContain(`<strong>Decided:</strong> ${TIME}`);
    expect(page).toContain("Add to your calendar");
    // rc73: the steps, and what is in whose calendar, are the organizer's page's to say.
    expect(page).not.toContain("In calendars");
    expect(page).not.toContain("of 4");
    expect(page).not.toContain("Cancelled");
  }
  expect(await f.get(f.thread)).toContain("In calendars");
  expect((await b.request(f.voteIcs)).status).toBe(200);
});

it("someone who may see only busy time reads only the time of what was cancelled; hidden, nothing", async () => {
  const b = await browser({ now: () => NOW });
  const f = await question(b);
  await f.act("cancel");
  const tier = (v: string) =>
    b.storage.batch([
      stmt("UPDATE event_participation SET visibility = ? WHERE person_id = ?", v, f.david.id),
    ]);
  await tier("BUSY");
  const busy = await f.get(f.vote);
  expect(busy).toContain(`<p class="decided"><strong>Cancelled:</strong> ${TIME}</p>`);
  expect(busy).not.toContain("Lisboa");
  await tier("HIDDEN");
  const hidden = await f.get(f.vote);
  expect(hidden).not.toContain("Cancelled");
  expect(hidden).toContain("There's nothing to answer any more.");
});

it("deleted for everyone, the links and the question's page say it isn't on any more", async () => {
  const b = await browser({ now: () => NOW });
  const f = await question(b);
  // Still ahead, it is cancelled before it can be deleted (rc21).
  await f.act("cancel");
  expect((await f.act("delete")).status).toBe(303);
  expect(await b.storage.query(stmt("SELECT id FROM canonical_event"))).toEqual([]);
  const line = `<p class="decided"><strong>This isn't on any more.</strong></p>`;
  for (const page of [await f.get(f.vote), await f.guest(f.share), await f.get(f.thread)]) {
    expect(page).toContain(line);
    expect(page).not.toContain("Decided");
    expect(page).not.toContain("In calendars");
  }
  expect((await b.request(f.voteIcs)).status).toBe(404);
});

const entry = (over: Partial<FeedEntry>): FeedEntry => ({
  id: "e1",
  revision: 1,
  updatedAt: NOW,
  status: "scheduled",
  visibility: "DETAILS",
  title: "Hike <up>",
  description: null,
  location: null,
  allDay: true,
  startLocal: "2101-12-04",
  endLocal: "2101-12-05",
  tzid: null,
  rrule: null,
  exdates: [],
  url: null,
  busyLine: null,
  ...over,
});

it("an option of several events marks each cancelled one, and says when another was deleted", () => {
  const off = entry({ id: "e2", title: "Dinner", status: "cancelled" });
  const some = String(decidedPart("in_calendars", [entry({}), off], "/x", 1)?.value);
  expect(some).toBe(
    `<p class="decided"><strong>Decided:</strong></p><ul><li>Hike &lt;up&gt;, Sun 4 Dec, all day</li><li><strong>Cancelled:</strong> Dinner, Sun 4 Dec, all day</li></ul><p class="muted">One other isn&#39;t on any more.</p><p><a href="/x" download="event.ics">Add to your calendar</a></p>`,
  );
  // A BUSY reader's cancelled one keeps its title to itself.
  const busy = String(decidedLines([entry({}), { ...off, visibility: "BUSY" }], 0)?.value);
  expect(busy).toContain("<li><strong>Cancelled:</strong> Sun 4 Dec, all day</li>");
  // All of them cancelled: said once, with nothing to add.
  const all = String(decidedPart("in_calendars", [off, off], "/x", 2)?.value);
  expect(all).toBe(
    `<p class="decided"><strong>Cancelled:</strong></p><ul><li>Dinner, Sun 4 Dec, all day</li><li>Dinner, Sun 4 Dec, all day</li></ul><p class="muted">2 others aren&#39;t on any more.</p>`,
  );
  expect(nothingOn([entry({}), off], 1)).toBe(false);
  expect(nothingOn([off], 0)).toBe(true);
  expect(nothingOn([], 1)).toBe(true);
  expect(nothingOn([], 0)).toBe(false);
});

it("counts as deleted only accepted options' events, and only those for this person", () => {
  const e = (canonicalEventId: string | null, who: string[] = []) => ({
    sid: "s",
    title: "Dinner",
    allDay: true,
    startLocal: "2101-12-04",
    endLocal: "2101-12-05",
    who,
    location: null,
    description: null,
    canonicalEventId,
  });
  const plans = [
    { status: "accepted" as const, events: [e(null), e("e1"), e(null, ["ann"])] },
    { status: "replaced" as const, events: [e(null)] },
  ];
  expect(goneSince(plans, "ann")).toBe(2);
  expect(goneSince(plans, "bob")).toBe(1);
  expect(goneSince(plans, null)).toBe(2);
});
