// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { capabilityConfigOf, loadConfig } from "../../src/config.js";
import { createEvent, findEventForParticipant } from "../../src/events/event.js";
import { removeParticipant } from "../../src/events/participation.js";
import { createGroup, findGroupForMember, leaveGroup } from "../../src/people/group.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { createThread, findThreadForMember, leaveThread } from "../../src/plans/thread.js";
import { createApp } from "../../src/web/app.js";
import { everywhere } from "../contract/erasure.suite.js";
import { form, harness, NOW } from "./google-harness.js";

// Who may act (DESIGN §13), asked of every route the app has rather than of a list kept here:
// a form without its own account's CSRF token does nothing, and an event, group or plan answers
// "not found" to whoever isn't in it, is no longer in it, or is hidden from it. A new route is
// covered the day it is added; one that needs no session is named in PUBLIC, with why.

const FIELDS = {
  title: "Secret supper",
  description: "Bring a mask",
  location: "The cellar",
  allDay: false,
  startLocal: "2101-11-21T20:00",
  endLocal: "2101-11-21T23:00",
  tzid: "Europe/Prague",
};

/** Ann, an operator, has an event, a group and a plan. Hid is hidden on the event; Out was in all three; Eve never was. */
async function setUp() {
  const h = await harness({
    capabilities: capabilityConfigOf(loadConfig({ OPERATOR_EMAILS: "ann@example.org" })),
  });
  const app = createApp({ auth: { ...h.auth, feedCipher: h.oauth.cipher }, oauth: h.oauth });
  const s = h.storage;
  const id = async (name: string) =>
    (await findOrCreatePerson(s, `${name}@example.org`, { now: NOW })).id;
  const [hid, out, eve] = [
    await h.signIn("hid@example.org"),
    await h.signIn("out@example.org"),
    await h.signIn("eve@example.org"),
  ];
  const ids = { ann: await id("ann"), hid: await id("hid"), out: await id("out") };

  const event = await createEvent(s, {
    creatorId: ids.ann,
    group: null,
    fields: FIELDS,
    now: NOW,
    people: [
      { personId: ids.hid, editTier: "edit", visibility: "HIDDEN" },
      { personId: ids.out, editTier: "edit", visibility: "FULL" },
    ],
  });
  const access = await findEventForParticipant(s, event.id, ids.ann);
  if (access === null) throw new Error("access");
  const removed = await removeParticipant(s, access, { personId: ids.out, now: NOW });
  expect(removed.kind).toBe("removed");

  const group = await createGroup(s, { name: "Secret society", creatorId: ids.ann, now: NOW });
  await s.batch([
    {
      sql: "INSERT INTO group_member (group_id, person_id, role, joined_at) VALUES (?, ?, 'organizer', ?)",
      params: [group.id, ids.out, NOW],
    },
  ]);
  const member = await findGroupForMember(s, group.id, ids.out);
  if (member === null) throw new Error("member");
  await leaveGroup(s, member, ids.out, NOW);

  const thread = await createThread(s, {
    name: "Secret season",
    tzid: "Europe/Prague",
    creatorId: ids.ann,
    memberIds: [ids.out],
    now: NOW,
  });
  const inThread = await findThreadForMember(s, thread.id, ids.out);
  if (inThread === null) throw new Error("in the plan");
  await leaveThread(s, inThread, NOW);

  /** A route's path on Ann's own things; ids of anything else are unknown ones. */
  const at = (path: string) =>
    path
      .replace(/^\/events\/:id/, `/events/${event.id}`)
      .replace(/^\/groups\/:(id|groupId)/, `/groups/${group.id}`)
      .replace(/^\/plans\/:thread/, `/plans/${thread.id}`)
      .replace(/:\w+/g, "x");
  const routes = (method: "GET" | "POST") => [
    ...new Set(app.routes.filter((r) => r.method === method).map((r) => r.path)),
  ];
  return { h, app, hid, out, eve, at, routes };
}

/** No session acts here: a link's or key's own secret does, or the page is for signing in. */
const PUBLIC = [
  "/account/deletion", // the emailed link that keeps or deletes the account
  "/agree",
  "/api/app/key", // the phone app, by its key, never a cookie
  "/api/app/saved",
  "/app/session", // a one-use code
  "/auth/confirm",
  "/auth/sign-in",
  "/invite",
  "/oauth/google/sign-in",
  "/opt-out",
  "/respond",
  "/respond/own-answers",
  "/s",
  "/s/confirm",
  "/s/forget",
  "/s/move",
  "/setup",
  "/vote",
  "/vote/own-answers",
];
/** These check the token only after the app's own request, in app-connect and app-continue's tests. */
const FROM_THE_APP = ["/app/connect", "/app/continue"];
/** With no words it only draws the form, for a failed page's button (rc77); sending is refused below. */
const DRAWS_ITS_FORM = ["/problem"];

it("no form acts without its own account's token: another account's is refused, on every route", async () => {
  const { h, app, eve, at, routes } = await setUp();
  const before = await everywhere(h.storage);
  const open: string[] = [];
  for (const path of routes("POST")) {
    const res = await app.request(at(path), form({ csrf: eve.csrf }, h.ann.cookie));
    const refused = res.status === 403 && (await res.text()).includes("<h1>Request rejected</h1>");
    if (!refused) open.push(path);
  }
  expect(open.sort()).toEqual([...PUBLIC, ...FROM_THE_APP, ...DRAWS_ITS_FORM].sort());
  const report = form({ csrf: eve.csrf, words: "It broke" }, h.ann.cookie);
  const sent = await app.request("/problem", report);
  expect(sent.status).toBe(403);
  expect(await sent.text()).toContain("<h1>Request rejected</h1>");
  expect(await everywhere(h.storage)).toBe(before);
});

it("an event, group or plan isn't found by someone removed, gone, hidden from it or never in it", async () => {
  const { h, app, hid, out, eve, at, routes } = await setUp();
  const before = await everywhere(h.storage);
  const answered: string[] = [];
  const ask = async (name: string, who: typeof eve, roots: RegExp) => {
    let asked = 0;
    for (const method of ["GET", "POST"] as const) {
      for (const path of routes(method).filter((p) => roots.test(p))) {
        asked += 1;
        const res = await app.request(
          at(path),
          method === "GET"
            ? { headers: { cookie: who.cookie } }
            : form({ csrf: who.csrf }, who.cookie),
        );
        const leaks = /secret|cellar|mask/i.test(await res.text());
        if (res.status !== 404 || leaks) answered.push(`${name}: ${method} ${path} ${res.status}`);
      }
    }
    return asked;
  };
  const things = /^\/(events\/:id|groups\/:(id|groupId)|plans\/:thread)(\/|$)/;
  expect(await ask("out", out, things)).toBeGreaterThan(70);
  expect(await ask("eve", eve, things)).toBeGreaterThan(70);
  expect(await ask("hid", hid, /^\/events\/:id(\/|$)/)).toBeGreaterThan(30);
  expect(answered).toEqual([]);
  expect(await everywhere(h.storage)).toBe(before);
});
