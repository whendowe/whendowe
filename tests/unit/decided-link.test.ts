// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { stmt } from "../../src/db/port.js";
import type { FeedEntry } from "../../src/feeds/ics.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { acceptPlan, createPollThread, withdrawPlan } from "../../src/plans/plan.js";
import { issueShareLink } from "../../src/plans/share.js";
import { findThreadForMember } from "../../src/plans/thread.js";
import { issueVoteLinks } from "../../src/plans/vote-link.js";
import { decidedPart, VOTE_PATH } from "../../src/web/routes/respond.js";
import { SHARE_PATH } from "../../src/web/routes/share.js";
import { type Browser, browser, written } from "../property/one-browser.js";

// A guest's link after deciding says what was decided (DESIGN §10 rc62): a vote link (rc26)
// or a shared link (rc25) leads with "Decided: …" at the tier that link sees, and Add to your
// calendar, `<link>/event.ics`. Both are GETs that change nothing. Withdrawn says so.

const NOW = "2101-11-01T10:00:00.000Z";

async function decidedPoll(b: Browser, accept = true) {
  const mara = await findOrCreatePerson(b.storage, "mara@example.org", { now: NOW });
  const david = await findOrCreatePerson(b.storage, "david@example.org", { now: NOW });
  const { threadId, planIds } = await createPollThread(b.storage, {
    creatorId: mara.id,
    group: null,
    fields: {
      title: "Dinner <b>out</b>",
      location: "Café & Lisboa",
      description: "Bring a cake",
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
  const access = await findThreadForMember(b.storage, threadId, mara.id);
  if (access === null) throw new Error("member");
  const votes = await issueVoteLinks(b.storage, access, { now: NOW });
  if (votes.kind !== "issued") throw new Error(votes.kind);
  const shared = await issueShareLink(b.storage, access, { now: NOW });
  if (shared.kind !== "issued") throw new Error(shared.kind);
  const vt = votes.links.find((l) => l.personId === david.id)?.token ?? "";
  const shareT = shared.token;
  if (accept) {
    // Sharing hands the decision to Mara (rc29); she takes the first time.
    const again = await findThreadForMember(b.storage, threadId, mara.id);
    if (again === null) throw new Error("member");
    const done = await acceptPlan(b.storage, again, { planId: planIds[0] ?? "", now: NOW });
    expect(done.kind).toBe("accepted");
  }
  const q = (t: string) => `?t=${encodeURIComponent(t)}`;
  return {
    mara,
    david,
    threadId,
    planIds,
    vote: `${VOTE_PATH}${q(vt)}`,
    voteIcs: `${VOTE_PATH}/event.ics${q(vt)}`,
    share: `${SHARE_PATH}${q(shareT)}`,
    shareIcs: `${SHARE_PATH}/event.ics${q(shareT)}`,
    voteHref: `${VOTE_PATH}/event.ics${q(vt)}`.replaceAll("&", "&amp;"),
  };
}

const ics = (body: string) => body.split("\r\n");

it("a vote link leads with what was decided, at its own tier, and its .ics holds that event", async () => {
  const b = await browser({ now: () => NOW });
  const f = await decidedPoll(b);
  const before = b.writes;
  const page = written(await (await b.request(f.vote)).text());
  expect(page).toContain(
    '<p class="decided"><strong>Decided:</strong> Sun 4 Dec, 19:00–21:00 · Café &amp; Lisboa</p>',
  );
  expect(page).toContain(
    `<p><a href="${f.voteHref}" download="event.ics">Add to your calendar</a></p>`,
  );
  expect(page).not.toContain("There's nothing to answer any more.");

  const res = await b.request(f.voteIcs);
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("text/calendar; charset=utf-8");
  expect(res.headers.get("content-disposition")).toBe('attachment; filename="event.ics"');
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  const lines = ics(await res.text());
  expect(lines).toContain("X-WR-CALNAME:Dinner <b>out</b>");
  expect(lines).toContain("SUMMARY:Dinner <b>out</b>");
  expect(lines).toContain("LOCATION:Café & Lisboa");
  // David takes part at FULL, so the notes too; no URL, since the link is his way in.
  expect(lines).toContain("DESCRIPTION:Bring a cake");
  expect(lines).toContain("DTSTART:21011204T180000Z");
  expect(lines).toContain("DTEND:21011204T200000Z");
  expect(lines.filter((l) => l === "BEGIN:VEVENT")).toHaveLength(1);
  expect(lines.some((l) => l.startsWith("URL:"))).toBe(false);
  expect(lines.some((l) => l.startsWith("UID:") && l.endsWith("@whendowe.example"))).toBe(true);
  expect(b.writes).toBe(before);
});

it("at BUSY a vote link shows only the time; HIDDEN, nothing decided is shown; cancelled, not Decided", async () => {
  const b = await browser({ now: () => NOW });
  const f = await decidedPoll(b);
  const tier = (v: string) =>
    b.storage.batch([
      stmt("UPDATE event_participation SET visibility = ? WHERE person_id = ?", v, f.david.id),
    ]);
  await tier("BUSY");
  const busy = written(await (await b.request(f.vote)).text());
  expect(busy).toContain('<p class="decided"><strong>Decided:</strong> Sun 4 Dec, 19:00–21:00</p>');
  expect(busy).not.toContain("Lisboa");
  const lines = ics(await (await b.request(f.voteIcs)).text());
  expect(lines).toContain("SUMMARY:Busy");
  expect(lines.some((l) => l.startsWith("LOCATION:") || l.startsWith("DESCRIPTION:"))).toBe(false);

  await tier("HIDDEN");
  const hidden = await (await b.request(f.vote)).text();
  expect(hidden).not.toContain("Decided:");
  expect(hidden).toContain("There's nothing to answer any more.");
  expect((await b.request(f.voteIcs)).status).toBe(404);

  await tier("FULL");
  await b.storage.batch([stmt("UPDATE canonical_event SET status = 'cancelled'")]);
  expect(await (await b.request(f.vote)).text()).not.toContain("Decided:");
  const gone = await b.request(f.voteIcs);
  expect(gone.status).toBe(404);
  expect(await gone.text()).toBe("Nothing here is on, or this link no longer works.");
  // The shared link says it was cancelled (rc73), not that it is decided.
  const share = written(await (await b.another().request(f.share)).text());
  expect(share).not.toContain("Decided:");
  expect(share).toContain("<strong>Cancelled:</strong> Sun 4 Dec, 19:00–21:00");
  expect(share).not.toContain("This is decided.");
});

it("a shared link leads with what was decided at DETAILS, never above", async () => {
  const b = await browser({ now: () => NOW });
  const f = await decidedPoll(b);
  const guest = b.another();
  const page = written(await (await guest.request(f.share)).text());
  expect(page).toContain(
    '<p class="decided"><strong>Decided:</strong> Sun 4 Dec, 19:00–21:00 · Café &amp; Lisboa</p>',
  );
  expect(page).toContain(`href="${f.shareIcs.replaceAll("&", "&amp;")}" download="event.ics"`);
  expect(page).not.toContain("This is decided.");
  // Nobody can answer any more, so the page doesn't say they can.
  expect(page).not.toContain("Anyone with this link can answer");
  const res = await guest.request(f.shareIcs);
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("no-store");
  const lines = ics(await res.text());
  expect(lines).toContain("SUMMARY:Dinner <b>out</b>");
  expect(lines).toContain("LOCATION:Café & Lisboa");
  expect(lines.some((l) => l.startsWith("DESCRIPTION:"))).toBe(false);
});

it("while it's open there is nothing to add; withdrawn says so; a dead link is 404", async () => {
  const b = await browser({ now: () => NOW });
  const f = await decidedPoll(b, false);
  expect((await b.request(f.voteIcs)).status).toBe(404);
  expect((await b.request(f.shareIcs)).status).toBe(404);
  expect(await (await b.request(f.vote)).text()).not.toContain("Decided:");

  const mara = await findThreadForMember(b.storage, f.threadId, f.mara.id);
  if (mara === null) throw new Error("member");
  for (const planId of f.planIds) await withdrawPlan(b.storage, mara, { planId, now: NOW });
  const vote = await (await b.request(f.vote)).text();
  expect(vote).toContain("<p><strong>This question was withdrawn.</strong></p>");
  expect(vote).not.toContain("There's nothing to answer any more.");
  const share = written(await (await b.another().request(f.share)).text());
  expect(share).toContain("<p><strong>This question was withdrawn.</strong></p>");
  expect(share).not.toContain("This is decided.");
  expect((await b.request(f.voteIcs)).status).toBe(404);

  for (const path of [`${VOTE_PATH}/event.ics?t=nope`, `${SHARE_PATH}/event.ics?t=nope`]) {
    const dead = await b.request(path);
    expect(dead.status).toBe(404);
    expect(dead.headers.get("cache-control")).toBe("no-store");
  }
  expect((await b.request(`${VOTE_PATH}/event.ics`)).status).toBe(404);
});

it("a decided plan of several events lists each, its title only where the tier shows it", () => {
  const entry = (over: Partial<FeedEntry>): FeedEntry => ({
    id: "e",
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
  const part = decidedPart(
    "in_calendars",
    [
      entry({ location: "Hut" }),
      entry({
        visibility: "BUSY",
        location: "Secret",
        allDay: false,
        startLocal: "2101-12-05T19:00:00",
        endLocal: "2101-12-05T21:00:00",
      }),
    ],
    "/vote/event.ics?t=x",
  );
  expect(String(part?.value)).toBe(
    '<p class="decided"><strong>Decided:</strong></p><ul><li>Hike &lt;up&gt;, Sun 4 Dec, all day · Hut</li><li>Mon 5 Dec, 19:00–21:00</li></ul><p><a href="/vote/event.ics?t=x" download="event.ics">Add to your calendar</a></p>',
  );
  // At DETAILS with no place, no dangling "·".
  expect(String(decidedPart("in_calendars", [entry({})], "/x")?.value)).toContain(
    "<strong>Decided:</strong> Sun 4 Dec, all day</p>",
  );
  expect(decidedPart("in_calendars", [], "/x")).toBeNull();
  expect(decidedPart("asking", [], "/x")).toBeNull();
});

it("only this question's accepted options count: not another question's, nor one replaced", async () => {
  const b = await browser({ now: () => NOW });
  const open = await decidedPoll(b, false);
  // Another question of Mara's, decided: nothing of it shows on this one's links.
  const other = await decidedPoll(b);
  expect(await (await b.request(other.vote)).text()).toContain("Decided:");
  expect(await (await b.request(open.vote)).text()).not.toContain("Decided:");
  expect((await b.request(open.voteIcs)).status).toBe(404);
  // An option no longer accepted (rc19: replaced by a later one) is not what was decided.
  await b.storage.batch([
    stmt("UPDATE plan SET status = 'replaced' WHERE id = ?", other.planIds[0] ?? ""),
  ]);
  expect(await (await b.request(other.vote)).text()).not.toContain("Decided:");
  expect((await b.request(other.voteIcs)).status).toBe(404);
});
