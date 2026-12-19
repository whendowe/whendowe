// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { stmt } from "../../src/db/port.js";
import { createEvent } from "../../src/events/event.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { EVENTS_PATH } from "../../src/web/routes/events.js";
import {
  addAccount,
  type Browser,
  browser,
  home,
  nameActive,
  post,
} from "../property/one-browser.js";

// rc70 T2 (DESIGN §10 *Who reads your answer*): on an event you were invited to, once you've
// answered Going or Maybe, you tell everyone on it, or people on it, that you're coming. A tell
// is a permission to read your answer: on a private-list party (rc69 V4), whoever you told sees
// you — and nobody else they couldn't. The reply comes back; Take back undoes it; Not going
// takes you out of their view; nothing is in the history.

const NOW = "2101-10-01T10:00:00.000Z";

/** Ann's party; Bea, Cid and Dan are guests. Its guest list: only its organizers, by default. */
async function setUp(peopleShown: "editors" | "answered" = "editors") {
  const ann = await browser({ now: () => NOW });
  const phones: Record<string, Browser> = {};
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
    tom: await id("tom"),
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
    people: ["bea", "cid", "dan"].map((n) => ({
      personId: ids[n === "bea" ? "bea" : n === "cid" ? "cid" : "dan"],
      editTier: "view" as const,
      visibility: "FULL" as const,
    })),
    peopleShown,
    now: NOW,
  });
  return { b: (name: string) => phones[name] ?? ann, ann, ids, eventId: event.id };
}

const say = async (b: Browser, eventId: string, attendance: string) =>
  b.request(
    `${EVENTS_PATH}/${eventId}/attendance`,
    post({ csrf: (await home(b)).csrf, attendance }),
  );
const tell = async (b: Browser, eventId: string, fields: Record<string, string>) =>
  b.request(`${EVENTS_PATH}/${eventId}/tell`, post({ csrf: (await home(b)).csrf, ...fields }));
const pageOf = async (b: Browser, eventId: string) =>
  (await b.request(`${EVENTS_PATH}/${eventId}`)).text();
const sees = async (b: Browser, eventId: string, name: string) =>
  (await pageOf(b, eventId)).includes(`>${name}</li>`) ||
  (await pageOf(b, eventId)).includes(`>${name} <span class="muted">· told you</span>`);

it("a guest who answered tells one other guest: that one sees her, told; nobody else does", async () => {
  // Shown to those who answered: once Bea says Going she sees Cid, and can tell him.
  const { b, ids, eventId } = await setUp("answered");
  expect((await tell(b("bea"), eventId, { person: ids.cid })).status).toBe(403);
  await say(b("bea"), eventId, "going");
  expect(await pageOf(b("bea"), eventId)).toContain('id="tell"');
  expect((await tell(b("bea"), eventId, { person: ids.cid })).status).toBe(303);
  const cidSees = await pageOf(b("cid"), eventId);
  expect(cidSees).toContain('bea <span class="muted">· told you</span>');
  expect(cidSees).toContain("bea: Going");
  expect(await sees(b("dan"), eventId, "bea")).toBe(false);
  // Bea's page lists whom she told, with Take back.
  const beaSees = await pageOf(b("bea"), eventId);
  expect(beaSees).toMatch(/<li>cid <form method="post" action="[^"]+\/tell\/back#tell"/);
});

it("everyone on it; Take back; and Not going takes her out of their view", async () => {
  const { b, eventId } = await setUp();
  await say(b("bea"), eventId, "maybe");
  await tell(b("bea"), eventId, { everyone: "1" });
  for (const guest of ["cid", "dan"]) {
    expect(await pageOf(b(guest), eventId)).toContain("bea: Maybe");
  }
  await say(b("bea"), eventId, "not_going");
  expect(await sees(b("cid"), eventId, "bea")).toBe(false);
  await say(b("bea"), eventId, "going");
  expect(await pageOf(b("cid"), eventId)).toContain("bea: Going");
  const tellId = /name="tell" value="([^"]+)"/.exec(await pageOf(b("bea"), eventId))?.[1] ?? "";
  // Only she can take it back.
  await b("cid").request(
    `${EVENTS_PATH}/${eventId}/tell/back`,
    post({ csrf: (await home(b("cid"))).csrf, tell: tellId }),
  );
  expect(await pageOf(b("dan"), eventId)).toContain("bea: Going");
  await b("bea").request(
    `${EVENTS_PATH}/${eventId}/tell/back`,
    post({ csrf: (await home(b("bea"))).csrf, tell: tellId }),
  );
  expect(await sees(b("dan"), eventId, "bea")).toBe(false);
});

it("the reply comes back: Cid, told, says Going, and Bea reads his answer", async () => {
  // Only its organizers see the list: Bea can't see Cid, so she tells everyone on it.
  const { b, eventId } = await setUp();
  await say(b("bea"), eventId, "going");
  await tell(b("bea"), eventId, { everyone: "1" });
  expect(await sees(b("bea"), eventId, "cid")).toBe(false);
  await say(b("cid"), eventId, "going");
  expect(await pageOf(b("bea"), eventId)).toContain('cid <span class="muted">· told you</span>');
  // It is Cid's tell, which he sees and can take back.
  expect(await pageOf(b("cid"), eventId)).toMatch(
    /<li>bea <form method="post" action="[^"]+\/tell\/back#tell"/,
  );
  // Cid told nobody but Bea: Dan, told by Bea, sees Bea and not Cid.
  expect(await sees(b("dan"), eventId, "cid")).toBe(false);
});

it("only people on it she may see, never herself; and nothing is in the history", async () => {
  const { b, ann, ids, eventId } = await setUp();
  await say(b("bea"), eventId, "going");
  expect((await tell(b("bea"), eventId, { person: ids.tom })).status).toBe(403);
  // Cid is on it, but hidden from her: the same answer as for someone who isn't.
  expect((await tell(b("bea"), eventId, { person: ids.cid })).status).toBe(403);
  expect((await tell(b("bea"), eventId, { person: ids.bea })).status).toBe(403);
  expect((await tell(b("bea"), eventId, {})).status).toBe(400);
  await tell(b("bea"), eventId, { everyone: "1" });
  const changes = await ann.storage.query(
    stmt("SELECT COUNT(*) AS n FROM change_log WHERE canonical_event_id = ?", eventId),
  );
  expect(changes[0]?.n).toBe(1); // only its creation
  const history = (await pageOf(ann, eventId)).split("<h2>History</h2>")[1] ?? "";
  expect(history).not.toMatch(/told|tell/i);
});
