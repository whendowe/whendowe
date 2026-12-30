// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { createEvent } from "../../src/events/event.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { shellSignInLink } from "../../src/people/setup.js";
import { CONFIRM_PATH } from "../../src/web/routes/auth.js";
import { EVENTS_PATH } from "../../src/web/routes/events.js";
import {
  addAccount,
  type Browser,
  browser,
  home,
  nameActive,
  post,
} from "../property/one-browser.js";

// rc69 V5 (DESIGN §10 *Who sees what of an event*, *Bringing someone*): on an event that lets
// anyone coming bring someone — the default — whoever answered Going or Maybe adds a person as
// an editor does. Someone brought can change nothing and sees no more than whoever brought
// them; removing people stays with the editors; an editor can turn it off.

const NOW = "2101-10-01T10:00:00.000Z";

/** Signed in as an instance without mail signs someone in: a link made from its shell (rc60). */
async function signInFromShell(b: Browser, email: string) {
  await findOrCreatePerson(b.storage, email, { now: NOW });
  const link = await shellSignInLink(b.storage, email, { now: NOW });
  if (!link.ok) throw new Error(link.reason);
  await b.request(CONFIRM_PATH, post({ t: link.token }));
}

/** Ann's party: Bea sees everything, Cid only the details. Each on their own phone. */
async function setUp(options: { noMail?: boolean } = {}) {
  const ann = await browser({ now: () => NOW, ...options });
  const phones: Record<string, Browser> = {};
  for (const name of ["ann", "bea", "cid"]) {
    const b = name === "ann" ? ann : ann.another();
    if (options.noMail === true) await signInFromShell(b, `${name}@example.org`);
    else await addAccount(b, `${name}@example.org`);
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
      { personId: ids.bea, editTier: "view", visibility: "FULL" },
      { personId: ids.cid, editTier: "view", visibility: "DETAILS" },
    ],
    now: NOW,
  });
  return { b: (name: string) => phones[name] ?? ann, ann, eventId: event.id };
}

const say = async (b: Browser, eventId: string, attendance: string) =>
  b.request(
    `${EVENTS_PATH}/${eventId}/attendance`,
    post({ csrf: (await home(b)).csrf, attendance }),
  );
const bring = async (b: Browser, eventId: string, email: string) =>
  b.request(`${EVENTS_PATH}/${eventId}/people`, post({ csrf: (await home(b)).csrf, email }));
const terms = async (b: Browser, eventId: string, email: string) =>
  (
    await b.storage.query({
      sql: `SELECT ep.edit_tier, ep.visibility FROM event_participation ep
              JOIN person p ON p.id = ep.person_id
            WHERE ep.canonical_event_id = ? AND p.email = ?`,
      params: [eventId, email],
    })
  )[0];
const pageOf = async (b: Browser, eventId: string) =>
  (await b.request(`${EVENTS_PATH}/${eventId}`)).text();

it("once she answers, a guest brings someone: emailed, unable to change it, seeing what she sees", async () => {
  const { b, ann, eventId } = await setUp();
  // Not yet: no form, and the POST is refused.
  expect(await pageOf(b("bea"), eventId)).not.toContain('id="bring"');
  expect((await bring(b("bea"), eventId, "tom@example.org")).status).toBe(403);
  await say(b("bea"), eventId, "going");
  expect(await pageOf(b("bea"), eventId)).toContain('id="bring"');
  const sent = ann.sent.length;
  expect((await bring(b("bea"), eventId, "tom@example.org")).status).toBe(303);
  expect(await terms(ann, eventId, "tom@example.org")).toEqual({
    edit_tier: "view",
    visibility: "FULL",
  });
  expect(ann.sent.length).toBe(sent + 1);
  expect(ann.sent.at(-1)?.to).toBe("tom@example.org");
  // Cid sees only the details: whoever Cid brings sees no more, whatever the form says.
  await say(b("cid"), eventId, "maybe");
  const cid = b("cid");
  await cid.request(
    `${EVENTS_PATH}/${eventId}/people`,
    post({
      csrf: (await home(cid)).csrf,
      email: "uma@example.org",
      editTier: "edit",
      visibility: "FULL",
    }),
  );
  expect(await terms(ann, eventId, "uma@example.org")).toEqual({
    edit_tier: "view",
    visibility: "DETAILS",
  });
  // It is attributed to Bea in the history Ann sees.
  expect(await pageOf(ann, eventId)).toMatch(/bea<\/[a-z]+> added|bea added/);
});

it("not going, or an event that says no: nobody but its organizers adds people", async () => {
  const { b, ann, eventId } = await setUp();
  await say(b("bea"), eventId, "not_going");
  expect((await bring(b("bea"), eventId, "tom@example.org")).status).toBe(403);
  await say(b("bea"), eventId, "going");
  const off = await ann.request(
    `${EVENTS_PATH}/${eventId}/bringing`,
    post({ csrf: (await home(ann)).csrf, bringing: "off" }),
  );
  expect(off.status).toBe(303);
  expect(await pageOf(b("bea"), eventId)).not.toContain('id="bring"');
  expect((await bring(b("bea"), eventId, "tom@example.org")).status).toBe(403);
  expect(await terms(ann, eventId, "tom@example.org")).toBeUndefined();
  expect(await pageOf(b("bea"), eventId)).toContain(
    "changed bringing someone to: only its organizers add people",
  );
  // The organizer still adds people.
  expect((await bring(ann, eventId, "tom@example.org")).status).toBe(303);
});

it("only an editor sets it, and only to a choice there is; removing stays with the editors", async () => {
  const { b, ann, eventId } = await setUp();
  const set = async (who: Browser, bringing: string) =>
    who.request(
      `${EVENTS_PATH}/${eventId}/bringing`,
      post({ csrf: (await home(who)).csrf, bringing }),
    );
  expect((await set(b("bea"), "off")).status).toBe(403);
  expect((await set(ann, "sometimes")).status).toBe(400);
  await say(b("bea"), eventId, "going");
  await bring(b("bea"), eventId, "tom@example.org");
  const tom = (await findOrCreatePerson(ann.storage, "tom@example.org", { now: NOW })).id;
  const removed = await b("bea").request(
    `${EVENTS_PATH}/${eventId}/people/remove`,
    post({ csrf: (await home(b("bea"))).csrf, person: tom }),
  );
  expect(removed.status).toBe(403);
  expect(await terms(ann, eventId, "tom@example.org")).toBeDefined();
});

it("with no email, whoever brought someone is shown their link once, to send themselves", async () => {
  const { b, ann, eventId } = await setUp({ noMail: true });
  await say(b("bea"), eventId, "going");
  const res = await bring(b("bea"), eventId, "tom@example.org");
  expect(res.status).toBe(200);
  const page = await res.text();
  expect(page).toContain("Brought tom@example.org. Send them the link below.");
  expect(page).toMatch(/This link answers as tom@example\.org/);
  expect(page).toMatch(/\/respond\?t=[A-Za-z0-9_-]+/);
  expect(ann.sent).toEqual([]);
});

it("a page showing a brought person's link is kept out of caches and Referer headers", async () => {
  const { b, eventId } = await setUp({ noMail: true });
  await say(b("bea"), eventId, "going");
  const res = await bring(b("bea"), eventId, "tom@example.org");
  expect(await res.text()).toMatch(/\/respond\?t=[A-Za-z0-9_-]+/);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(res.headers.get("referrer-policy")).toBe("no-referrer");
});

it("a guest who is going gets a link for nobody already on it, and the links they have still work", async () => {
  for (const noMail of [false, true]) {
    const { b, ann, eventId } = await setUp({ noMail });
    const copy = async (who: Browser, person: string) =>
      who.request(
        `${EVENTS_PATH}/${eventId}/people/link`,
        post({ csrf: (await home(who)).csrf, person }),
      );
    const idOf = async (name: string) =>
      (await findOrCreatePerson(ann.storage, `${name}@example.org`, { now: NOW })).id;
    const tokens = () =>
      ann.storage.query({
        sql: "SELECT person_id, token_hash, issued_by FROM response_token ORDER BY person_id",
        params: [],
      });
    // Cid has a link from Ann, who may copy one.
    const cids = /\/respond\?t=[A-Za-z0-9_-]+/.exec(
      await (await copy(ann, await idOf("cid"))).text(),
    )?.[0];
    if (cids === undefined) throw new Error("Ann got no link for Cid");
    // Bea may bring someone, and brings Tom, whom she may not get a second link for either.
    await say(b("bea"), eventId, "going");
    await bring(b("bea"), eventId, "tom@example.org");
    const before = await tokens();
    expect(before).toHaveLength(2);

    for (const name of ["ann", "cid", "tom"]) {
      const refused = await copy(b("bea"), await idOf(name));
      expect(refused.status, name).toBe(403);
      expect(await refused.text(), name).not.toContain("/respond?t=");
    }
    expect(await tokens()).toEqual(before);
    expect((await ann.request(cids)).status).toBe(200);
  }
});

it("a refused guest isn't told whether someone takes answers only from their own email", async () => {
  const { b, ann, eventId } = await setUp();
  await say(b("bea"), eventId, "going");
  const cid = (await findOrCreatePerson(ann.storage, "cid@example.org", { now: NOW })).id;
  await ann.storage.batch([
    {
      sql: "UPDATE event_participation SET own_answers_only = 1 WHERE person_id = ?",
      params: [cid],
    },
  ]);
  const refused = await b("bea").request(
    `${EVENTS_PATH}/${eventId}/people/link`,
    post({ csrf: (await home(b("bea"))).csrf, person: cid }),
  );
  expect(refused.status).toBe(403);
  expect(await refused.text()).not.toContain("own email");
});
