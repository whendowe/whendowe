// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { stmt } from "../../src/db/port.js";
import { createEvent, findEventForParticipant } from "../../src/events/event.js";
import { ADDS_PER_EVENT_PER_DAY } from "../../src/events/participation.js";
import { suggestGuest } from "../../src/events/suggestion.js";
import { createGroup } from "../../src/people/group.js";
import { findOrCreatePerson, setAccountHandle } from "../../src/people/person.js";
import { EVENTS_PATH } from "../../src/web/routes/events.js";
import {
  addAccount,
  type Browser,
  browser,
  home,
  nameActive,
  post,
} from "../property/one-browser.js";

// rc69 V6 (DESIGN §10 *Who sees what of an event*, *Bringing someone*): on an event whose guests
// suggest, whoever answered Going or Maybe suggests someone; the suggestion waits on the event's
// page for its editors only. Invite adds them as an editor would, at the suggester's visibility,
// and mails them; No thanks deletes it. The person suggested hears nothing until invited, and
// nothing at all if not.

const NOW = "2101-10-01T10:00:00.000Z";

/** Ann's party, whose guests suggest; Bea sees only the details, Cid everything. */
async function setUp() {
  const ann = await browser({ now: () => NOW });
  const phones: Record<string, Browser> = {};
  for (const name of ["ann", "bea", "cid"]) {
    const b = name === "ann" ? ann : ann.another();
    await addAccount(b, `${name}@example.org`);
    await nameActive(b, `${name}@example.org`);
    phones[name] = b;
  }
  const id = async (email: string) =>
    (await findOrCreatePerson(ann.storage, email, { now: NOW })).id;
  const ids = {
    ann: await id("ann@example.org"),
    bea: await id("bea@example.org"),
    cid: await id("cid@example.org"),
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
    people: [
      { personId: ids.bea, editTier: "view", visibility: "DETAILS" },
      { personId: ids.cid, editTier: "view", visibility: "FULL" },
    ],
    now: NOW,
  });
  const set = await ann.request(
    `${EVENTS_PATH}/${event.id}/bringing`,
    post({ csrf: (await home(ann)).csrf, bringing: "suggest" }),
  );
  if (set.status !== 303) throw new Error("set");
  return { b: (name: string) => phones[name] ?? ann, ann, ids, eventId: event.id };
}

const say = async (b: Browser, eventId: string, attendance: string) =>
  b.request(
    `${EVENTS_PATH}/${eventId}/attendance`,
    post({ csrf: (await home(b)).csrf, attendance }),
  );
const suggest = async (b: Browser, eventId: string, email: string, name = "") =>
  b.request(
    `${EVENTS_PATH}/${eventId}/suggestions`,
    post({ csrf: (await home(b)).csrf, email, newName: name }),
  );
const decide = async (b: Browser, eventId: string, decision: string) => {
  const page = await pageOf(b, eventId);
  const suggestion = /name="suggestion" value="([^"]+)"/.exec(page)?.[1] ?? "";
  return b.request(
    `${EVENTS_PATH}/${eventId}/suggestions/${decision}`,
    post({ csrf: (await home(b)).csrf, suggestion }),
  );
};
const pageOf = async (b: Browser, eventId: string) =>
  (await b.request(`${EVENTS_PATH}/${eventId}`)).text();
const personNamed = async (b: Browser, email: string) =>
  (await b.storage.query(stmt("SELECT id FROM person WHERE email = ?", email))).length;
const taking = async (b: Browser, eventId: string, email: string) =>
  (
    await b.storage.query(
      stmt(
        `SELECT ep.edit_tier, ep.visibility FROM event_participation ep JOIN person p ON p.id = ep.person_id
         WHERE ep.canonical_event_id = ? AND p.email = ?`,
        eventId,
        email,
      ),
    )
  )[0];

it("a guest who answered suggests someone; they hear nothing, and only the organizers see it", async () => {
  const { b, ann, eventId } = await setUp();
  expect((await suggest(b("bea"), eventId, "tom@example.org")).status).toBe(403);
  await say(b("bea"), eventId, "maybe");
  const page = await pageOf(b("bea"), eventId);
  expect(page).toContain('id="suggest"');
  expect(page).not.toContain('id="bring"');
  const res = await suggest(b("bea"), eventId, "tom@example.org", "Tom");
  expect(res.status).toBe(200);
  expect(await res.text()).toContain("Suggested tom@example.org. The organizers decide");
  // Nothing reaches Tom: no mail, no person, not on the event.
  expect(ann.sent.some((m) => m.to === "tom@example.org")).toBe(false);
  expect(await personNamed(ann, "tom@example.org")).toBe(0);
  // The organizer sees who suggested whom; the guests don't.
  const annSees = await pageOf(ann, eventId);
  expect(annSees).toContain("bea suggests <strong>Tom</strong>");
  expect(annSees).toContain("tom@example.org");
  for (const guest of ["bea", "cid"]) {
    const theirs = await pageOf(b(guest), eventId);
    expect(theirs).not.toContain('id="suggestions"');
    expect(theirs).not.toContain("tom@example.org");
  }
});

it("Invite adds them as an organizer would, at the suggester's visibility, and emails them", async () => {
  const { b, ann, eventId } = await setUp();
  await say(b("bea"), eventId, "going");
  await suggest(b("bea"), eventId, "tom@example.org", "Tom");
  expect((await decide(ann, eventId, "invite")).status).toBe(303);
  expect(await taking(ann, eventId, "tom@example.org")).toEqual({
    edit_tier: "view",
    visibility: "DETAILS",
  });
  expect(ann.sent.at(-1)?.to).toBe("tom@example.org");
  expect(await pageOf(ann, eventId)).not.toContain('id="suggestions"');
});

it("someone suggested by name is a name to the organizers, never an address, invited or not", async () => {
  const { b, ann, ids, eventId } = await setUp();
  const [vera, noName] = await Promise.all(
    ["vera@example.org", "uma@example.org"].map((e) =>
      findOrCreatePerson(ann.storage, e, { now: NOW }),
    ),
  );
  if (vera === undefined || noName === undefined) throw new Error("people");
  await setAccountHandle(ann.storage, vera.id, "Vera N");
  const group = await createGroup(ann.storage, { name: "Band", creatorId: ids.bea, now: NOW });
  await ann.storage.batch(
    [vera, noName].map((p) =>
      stmt(
        "INSERT INTO group_member (group_id, person_id, role, joined_at) VALUES (?, ?, 'member', ?)",
        group.id,
        p.id,
        NOW,
      ),
    ),
  );
  await say(b("bea"), eventId, "going");
  for (const { id, email } of [vera, noName]) {
    const res = await b("bea").request(
      `${EVENTS_PATH}/${eventId}/suggestions`,
      post({ csrf: (await home(b("bea"))).csrf, person: id }),
    );
    expect(res.status).toBe(200);
    const waiting = await pageOf(ann, eventId);
    expect(waiting).toContain("bea suggests <strong>");
    expect(waiting).not.toContain(email);
    expect((await decide(ann, eventId, "invite")).status).toBe(303);
    expect(ann.sent.at(-1)?.to).toBe(email); // it goes to them all the same
    expect(await taking(ann, eventId, email)).toBeDefined();
    expect(await pageOf(ann, eventId)).not.toContain(email);
  }
  expect(await pageOf(ann, eventId)).toContain("Vera N");
  // An address a guest typed is still shown, with the name they gave.
  await suggest(b("bea"), eventId, "tom@example.org", "Tom");
  expect(await pageOf(ann, eventId)).toContain("tom@example.org");
});

it("No thanks leaves no trace for them: no person, no mail, and the suggestion gone", async () => {
  const { b, ann, eventId } = await setUp();
  await say(b("bea"), eventId, "going");
  await suggest(b("bea"), eventId, "tom@example.org");
  const sent = ann.sent.length;
  expect((await decide(ann, eventId, "decline")).status).toBe(303);
  expect(await personNamed(ann, "tom@example.org")).toBe(0);
  expect(ann.sent.length).toBe(sent);
  expect(
    await ann.storage.query(
      stmt("SELECT id FROM guest_suggestion WHERE canonical_event_id = ?", eventId),
    ),
  ).toEqual([]);
});

it("refused: someone on it already, a second suggestion of them, a guest deciding, or an event that doesn't take them", async () => {
  const { b, ann, eventId } = await setUp();
  await say(b("bea"), eventId, "going");
  // Cid sees who is on it, so is told Bea is; Bea doesn't see that, and isn't told of Cid.
  await say(b("cid"), eventId, "going");
  expect((await suggest(b("cid"), eventId, "bea@example.org")).status).toBe(409);
  await suggest(b("bea"), eventId, "tom@example.org");
  expect((await suggest(b("bea"), eventId, "TOM@example.org")).status).toBe(409);
  // A guest can't decide, even knowing the id.
  const id = (
    await ann.storage.query(
      stmt("SELECT id FROM guest_suggestion WHERE canonical_event_id = ?", eventId),
    )
  )[0]?.id;
  const guest = await b("bea").request(
    `${EVENTS_PATH}/${eventId}/suggestions/invite`,
    post({ csrf: (await home(b("bea"))).csrf, suggestion: String(id) }),
  );
  expect(guest.status).toBe(403);
  expect(await taking(ann, eventId, "tom@example.org")).toBeUndefined();
  // Where anyone coming may bring someone, there is nothing to suggest.
  await ann.request(
    `${EVENTS_PATH}/${eventId}/bringing`,
    post({ csrf: (await home(ann)).csrf, bringing: "anyone" }),
  );
  expect((await suggest(b("bea"), eventId, "uma@example.org")).status).toBe(403);
});

it("where a guest doesn't see who is on it, suggesting someone who is says what it says of anyone", async () => {
  const { b, ann, ids, eventId } = await setUp();
  const dan = await findOrCreatePerson(ann.storage, "dan@example.org", { now: NOW });
  // Cid knows Bea, who is on it, and Dan, who isn't.
  const group = await createGroup(ann.storage, { name: "Band", creatorId: ids.cid, now: NOW });
  await ann.storage.batch([
    ...[ids.bea, dan.id].map((p) =>
      stmt(
        "INSERT INTO group_member (group_id, person_id, role, joined_at) VALUES (?, ?, 'member', ?)",
        group.id,
        p,
        NOW,
      ),
    ),
    stmt("UPDATE canonical_event SET people_shown = 'editors' WHERE id = ?", eventId),
  ]);
  await say(b("cid"), eventId, "going");
  const page = await pageOf(b("cid"), eventId);
  for (const id of [ids.bea, dan.id]) expect(page).toContain(`value="${id}"`);
  const answer = async (fields: Record<string, string>) => {
    const res = await b("cid").request(
      `${EVENTS_PATH}/${eventId}/suggestions`,
      post({ csrf: (await home(b("cid"))).csrf, ...fields }),
    );
    return [res.status, /<p class="(?:error|notice)">([^<]*)/.exec(await res.text())?.[1]];
  };
  const said = (label: string) => [
    200,
    `Suggested ${label}. The organizers decide; nobody hears of it unless they invite them.`,
  ];
  expect(await answer({ email: "bea@example.org" })).toEqual(said("bea@example.org"));
  expect(await answer({ email: "uma@example.org" })).toEqual(said("uma@example.org"));
  expect(await answer({ person: ids.bea })).toEqual(said("bea"));
  // The organizers are asked about Uma alone.
  const waiting = await pageOf(ann, eventId);
  expect(waiting.match(/ suggests <strong>/g)).toHaveLength(1);
});

it("suggestions count toward the event's adds per day, with the adds", async () => {
  const { b, ann, ids, eventId } = await setUp();
  await say(b("bea"), eventId, "going");
  await ann.storage.batch(
    Array.from({ length: ADDS_PER_EVENT_PER_DAY }, (_, i) =>
      stmt(
        "INSERT INTO event_participant_change (id, canonical_event_id, person_id, action, actor_id, created_at) VALUES (?, ?, ?, 'added', ?, ?)",
        `chg-${i}`,
        eventId,
        ids.cid,
        ids.ann,
        NOW,
      ),
    ),
  );
  const access = await findEventForParticipant(ann.storage, eventId, ids.bea);
  if (access === null) throw new Error("access");
  expect(
    await suggestGuest(ann.storage, access, { email: "tom@example.org", name: null, now: NOW }),
  ).toBe("rate_limited");
});
