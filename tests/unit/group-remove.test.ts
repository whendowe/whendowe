// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { createTokenCipher } from "../../src/crypto/tokens.js";
import type { SqlStatement } from "../../src/db/port.js";
import { createEvent, findEventForParticipant, setCancelled } from "../../src/events/event.js";
import { listParticipants } from "../../src/events/participation.js";
import { makeSharedLink, shownSharedLinks } from "../../src/feeds/feed.js";
import { SenderShareReachedError } from "../../src/mail/capped.js";
import { createGroup, findGroupForMember, listMembers } from "../../src/people/group.js";
import { acceptInvite, createInvite, type EditTier, peekInvite } from "../../src/people/invite.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { createPollThread } from "../../src/plans/plan.js";
import { findThreadForMember } from "../../src/plans/thread.js";
import { suppress } from "../../src/privacy/suppression.js";
import { createApp } from "../../src/web/app.js";
import { GROUPS_PATH } from "../../src/web/routes/groups.js";
import {
  addAccount,
  type Browser,
  browser,
  home,
  nameActive,
  post,
  written,
} from "../property/one-browser.js";

// Removing someone from a group (DESIGN §10 rc80 *Removing someone from a group*): who may, what
// goes with it, and what of the group's they are taken off only when it is ticked.

const NOW = "2101-11-21T12:00:00.000Z";

/** Ann's group with Bob and Cid in it, all three named and signed in, each in a browser. */
async function table(options: Parameters<typeof browser>[0] = {}) {
  const ann = await browser({ now: () => NOW, ...options });
  const storage = ann.storage;
  const annId = (await findOrCreatePerson(storage, "ann@example.org", { now: NOW })).id;
  const { id } = await createGroup(storage, { name: "Table", creatorId: annId, now: NOW });
  const mine = async (personId = annId) => {
    const m = await findGroupForMember(storage, id, personId);
    if (m === null) throw new Error("not in the group");
    return m;
  };
  const invite = async (email: string, editTier: EditTier = "view") => {
    const made = await createInvite(storage, await mine(), {
      email,
      invitedBy: annId,
      editTier,
      visibility: "FULL",
      now: NOW,
    });
    if (!made.ok) throw new Error(made.reason);
    return made.token;
  };
  const people: Record<string, { b: Browser; id: string }> = { ann: { b: ann, id: annId } };
  await addAccount(ann, "ann@example.org");
  await nameActive(ann, "ann@example.org");
  for (const name of ["bob", "cid"]) {
    await acceptInvite(storage, await invite(`${name}@example.org`), NOW);
    const b = ann.another();
    await addAccount(b, `${name}@example.org`);
    await nameActive(b, `${name}@example.org`);
    people[name] = {
      b,
      id: (await findOrCreatePerson(storage, `${name}@example.org`, { now: NOW })).id,
    };
  }
  const { bob, cid } = people;
  if (bob === undefined || cid === undefined) throw new Error("nobody there");
  ann.sent.length = 0;
  const at = `${GROUPS_PATH}/${id}`;
  const removal = (personId: string) => `${at}/members/${personId}/remove`;
  /** An event made from the group; Ann's, unless someone else makes it. */
  const make = async (
    title: string,
    day: string,
    more: { by?: string; verified?: boolean; accept?: string } = {},
  ) =>
    createEvent(storage, {
      creatorId: more.by ?? annId,
      group: await mine(more.by),
      fields: {
        title,
        description: null,
        location: null,
        allDay: false,
        startLocal: `${day}T19:00`,
        endLocal: `${day}T21:00`,
        tzid: "Europe/Prague",
      },
      ...(more.verified === undefined ? {} : { verified: more.verified }),
      ...(more.accept === undefined ? {} : { requests: new Map([[more.accept, "accept"]]) }),
      now: NOW,
    });
  const ask = async (title: string, by = annId) =>
    (
      await createPollThread(storage, {
        creatorId: by,
        group: await mine(by),
        fields: { title, description: null, location: null, allDay: false, tzid: "Europe/Prague" },
        candidates: [
          { startLocal: "2101-12-20T19:00", endLocal: "2101-12-20T21:00" },
          { startLocal: "2101-12-21T19:00", endLocal: "2101-12-21T21:00" },
        ],
        now: NOW,
      })
    ).threadId;
  /** Post the removal as `who`, with `more` beside the CSRF token. */
  const remove = async (who: Browser, personId: string, more: readonly [string, string][] = []) => {
    const body = new URLSearchParams([["csrf", (await home(who)).csrf], ...more]);
    return who.request(removal(personId), { ...post({}), body: body.toString() });
  };
  const inGroup = async (personId: string) =>
    (await findGroupForMember(storage, id, personId)) !== null;
  return {
    ann,
    annId,
    bob,
    cid,
    storage,
    id,
    at,
    removal,
    make,
    ask,
    remove,
    inGroup,
    invite,
    mine,
  };
}

const page = async (b: Browser, path: string) => written(await (await b.request(path)).text());

it("an organizer finds Remove beside each member, on a page of its own that writes nothing", async () => {
  const t = await table();
  const group = await page(t.ann, t.at);
  expect(group).toContain(
    `<a href="${t.removal(t.bob.id)}">Remove<span class="wd-sr"> bob</span></a>`,
  );
  expect(group).toContain(t.removal(t.cid.id));
  // Not beside themselves, and not for someone who doesn't organize it.
  expect(group).not.toContain(t.removal(t.annId));
  expect(await page(t.bob.b, t.at)).not.toContain("/remove");

  const before = t.ann.writes;
  const asked = await page(t.ann, t.removal(t.bob.id));
  expect(t.ann.writes).toBe(before);
  expect(asked).toContain("<h1>Remove bob from “Table”?</h1>");
  expect(asked).toContain("They can come back only by a new invitation.");
  expect(asked).not.toContain("bob@example.org");
});

it("removes them, says so, and tells neither them nor the others", async () => {
  const t = await table();
  const res = await t.remove(t.ann, t.bob.id);
  expect(res.status).toBe(200);
  expect(await res.text()).toContain("<h1>bob is no longer in “Table”</h1>");
  expect(await t.inGroup(t.bob.id)).toBe(false);
  // The others see a list without them; the group isn't among theirs, and nothing says why.
  const cids = await page(t.cid.b, t.at);
  expect(cids).not.toContain("bob");
  expect(cids).not.toMatch(/no longer in|was removed/i);
  expect((await t.bob.b.request(t.at)).status).toBe(404);
  const bobs = await page(t.bob.b, GROUPS_PATH);
  expect(bobs).toContain("No groups yet");
  expect(bobs).not.toMatch(/no longer in|was removed/i);
  expect(t.ann.sent).toEqual([]);
});

it("ends an invitation still open for them, and nobody else's; a new one brings them back", async () => {
  const t = await table();
  // Sent before they joined by another, so still unused.
  const stale = await (async () => {
    const token = await t.invite("dan@example.org");
    const other = await t.invite("dan@example.org");
    await acceptInvite(t.storage, token, NOW);
    return other;
  })();
  const evas = await t.invite("eva@example.org");
  const dan = (await findOrCreatePerson(t.storage, "dan@example.org", { now: NOW })).id;
  expect(await peekInvite(t.storage, stale, NOW)).not.toBeNull();
  await t.remove(t.ann, dan);
  expect(await peekInvite(t.storage, stale, NOW)).toBeNull();
  expect(await acceptInvite(t.storage, stale, NOW)).toBeNull();
  expect(await t.inGroup(dan)).toBe(false);
  expect(await peekInvite(t.storage, evas, NOW)).not.toBeNull();
  await acceptInvite(t.storage, await t.invite("dan@example.org"), NOW);
  expect(await t.inGroup(dan)).toBe(true);
});

it("is on nothing made from the group afterwards, and stays on what they were on", async () => {
  const t = await table();
  const dinner = await t.make("Dinner", "2101-12-04");
  const when = await t.ask("Skiing");
  await t.remove(t.ann, t.bob.id);
  expect(await findEventForParticipant(t.storage, dinner.id, t.bob.id)).not.toBeNull();
  expect(await findThreadForMember(t.storage, when, t.bob.id)).not.toBeNull();
  const later = await t.make("Lunch", "2101-12-05");
  const on = await listParticipants(t.storage, later.id, t.annId);
  expect(on.map((p) => p.personId).sort()).toEqual([t.annId, t.cid.id].sort());
  expect(await findThreadForMember(t.storage, await t.ask("Sailing"), t.bob.id)).toBeNull();
});

it("lists the coming events and open questions this organizer may take them off, none ticked", async () => {
  const t = await table();
  const dinner = await t.make("Dinner", "2101-12-04");
  const skiing = await t.ask("Skiing");
  await t.make("Bob's party", "2101-12-06", { by: t.bob.id }); // his own: he can't be removed
  await t.make("Cid's walk", "2101-12-07", { by: t.cid.id }); // Ann can't edit it
  await t.make("Verified dinner", "2101-12-08", { verified: true });
  await t.make("Waiting for Bob", "2101-12-09", { accept: t.bob.id });
  await t.make("Long ago", "2101-11-04");
  const off = await t.make("Called off", "2101-12-10");
  const access = await findEventForParticipant(t.storage, off.id, t.annId);
  if (access === null) throw new Error("no event");
  await setCancelled(t.storage, access, { cancelled: true, now: NOW });
  await t.ask("Cid's question", t.cid.id);
  const elsewhere = await createEvent(t.storage, {
    creatorId: t.annId,
    group: null,
    people: [{ personId: t.bob.id, editTier: "view", visibility: "FULL" }],
    fields: {
      title: "Not the group's",
      description: null,
      location: null,
      allDay: true,
      startLocal: "2101-12-11",
      endLocal: "2101-12-12",
      tzid: null,
    },
    now: NOW,
  });

  const text = await page(t.ann, t.removal(t.bob.id));
  const boxes = [...text.matchAll(/<input type="checkbox"[^>]*>/g)].map((m) => m[0]);
  expect(boxes).toEqual([
    `<input type="checkbox" name="event" value="${dinner.id}" />`,
    `<input type="checkbox" name="question" value="${skiing}" />`,
  ]);

  // One that isn't offered isn't done either, whatever the form says.
  await t.remove(t.ann, t.bob.id, [["event", elsewhere.id]]);
  expect(await findEventForParticipant(t.storage, elsewhere.id, t.bob.id)).not.toBeNull();
});

it("takes them off what is ticked, and only that", async () => {
  const t = await table();
  const dinner = await t.make("Dinner", "2101-12-04");
  const lunch = await t.make("Lunch", "2101-12-05");
  const brunch = await t.make("Brunch", "2101-12-06");
  const skiing = await t.ask("Skiing");
  const sailing = await t.ask("Sailing");
  const res = await t.remove(t.ann, t.bob.id, [
    ["event", dinner.id],
    ["event", lunch.id],
    ["question", skiing],
  ]);
  const said = await res.text();
  expect(said).toContain("Also taken off");
  for (const name of ["Dinner", "Lunch", "Skiing"]) expect(said).toContain(`>${name}</a>`);
  expect(said).not.toContain("Brunch");
  expect(said).not.toContain("Not taken off");
  expect(await findEventForParticipant(t.storage, dinner.id, t.bob.id)).toBeNull();
  expect(await findEventForParticipant(t.storage, lunch.id, t.bob.id)).toBeNull();
  expect(await findEventForParticipant(t.storage, brunch.id, t.bob.id)).not.toBeNull();
  expect(await findThreadForMember(t.storage, skiing, t.bob.id)).toBeNull();
  expect(await findThreadForMember(t.storage, sailing, t.bob.id)).not.toBeNull();
});

it("refuses anyone but an organizer of this group, for a member of it who isn't one", async () => {
  const t = await table();
  // Another group's organizer, with Bob in theirs.
  const dee = t.ann.another();
  await addAccount(dee, "dee@example.org");
  const deeId = (await findOrCreatePerson(t.storage, "dee@example.org", { now: NOW })).id;
  await createGroup(t.storage, { name: "Dee's", creatorId: deeId, now: NOW });

  expect((await t.bob.b.request(t.removal(t.cid.id))).status).toBe(403);
  expect((await t.remove(t.bob.b, t.cid.id)).status).toBe(403);
  expect((await dee.request(t.removal(t.cid.id))).status).toBe(404);
  expect((await t.remove(dee, t.cid.id)).status).toBe(404);
  expect(await t.inGroup(t.cid.id)).toBe(true);

  // Themselves, another organizer, someone not in it.
  const self = await t.remove(t.ann, t.annId);
  expect(self.status).toBe(409);
  expect(await self.text()).toContain(`<a href="${t.at}/leave">leave the group</a>`);
  await t.storage.batch([
    {
      sql: "UPDATE group_member SET role = 'organizer' WHERE group_id = ? AND person_id = ?",
      params: [t.id, t.cid.id],
    },
  ]);
  expect(await page(t.ann, t.at)).not.toContain(t.removal(t.cid.id));
  expect((await t.ann.request(t.removal(t.cid.id))).status).toBe(409);
  expect((await t.remove(t.ann, t.cid.id)).status).toBe(409);
  expect((await t.remove(t.ann, deeId)).status).toBe(404);
  expect((await listMembers(t.storage, await t.mine())).length).toBe(3);
});

it("does nothing without this session's CSRF token, or signed out", async () => {
  const t = await table();
  expect((await t.ann.request(t.removal(t.bob.id), post({}))).status).toBe(403);
  expect((await t.ann.request(t.removal(t.bob.id), post({ csrf: "nope" }))).status).toBe(403);
  expect((await t.ann.another().request(t.removal(t.bob.id), post({}))).status).toBe(303);
  expect(await t.inGroup(t.bob.id)).toBe(true);
});

it("a message goes out as one email, as the organizer's words and under their name, on their share", async () => {
  const t = await table();
  const asked = await page(t.ann, t.removal(t.bob.id));
  expect(asked).toContain(
    '<textarea name="message" rows="3" maxlength="1000" style="width:100%"></textarea>',
  );
  const res = await t.remove(t.ann, t.bob.id, [
    ["message", "Sorry, we play online now.\r\nYou're no longer <welcome>."],
  ]);
  expect(await res.text()).toContain("Your message was emailed to them.");
  expect(t.ann.sent).toHaveLength(1);
  const [mail] = t.ann.sent;
  expect(mail).toMatchObject({
    to: "bob@example.org",
    subject: 'You\'re no longer in "Table" on WhenDoWe',
    // From: what the sender's share counts (mail/capped.ts) and an opt-out is asked about.
    cause: { kind: "from", senderId: t.annId, groupId: t.id },
  });
  expect(mail?.anonymous).toBeUndefined();
  expect(mail?.text).toMatch(
    /^You're no longer in the group "Table" on WhenDoWe\.\n\nann, who organizes it, wrote:\n\n> Sorry, we play online now\.\n> You're no longer <welcome>\.\n\n--\n/,
  );
  // Sent again, it does nothing: they aren't in it any more.
  expect((await t.remove(t.ann, t.bob.id, [["message", "Again"]])).status).toBe(404);
  expect(t.ann.sent).toHaveLength(1);
});

it("of two presses at once, one email", async () => {
  const t = await table();
  await Promise.all([
    t.remove(t.ann, t.bob.id, [["message", "Bye"]]),
    t.remove(t.ann, t.bob.id, [["message", "Bye"]]),
  ]);
  expect(await t.inGroup(t.bob.id)).toBe(false);
  expect(t.ann.sent).toHaveLength(1);
});

it("nothing written, nothing sent; and it isn't kept anywhere", async () => {
  const t = await table();
  await t.remove(t.ann, t.cid.id, [["message", "  \n "]]);
  expect(t.ann.sent).toEqual([]);
  // Everything the app gives its database while it removes Bob, and nothing it was told is in it.
  const given: unknown[] = [];
  const note = (s: SqlStatement) => given.push(s.sql, ...s.params);
  const app = createApp({
    auth: {
      storage: {
        query: (s) => {
          note(s);
          return t.storage.query(s);
        },
        batch: (all) => {
          all.forEach(note);
          return t.storage.batch(all);
        },
      },
      mail: {
        send: (m) => {
          t.ann.sent.push(m);
          return Promise.resolve();
        },
      },
      publicBaseUrl: "https://whendowe.example",
      secureCookies: true,
      now: () => NOW,
    },
  });
  const res = await app.request(t.removal(t.bob.id), {
    ...post({ csrf: (await home(t.ann)).csrf, message: "Peculiar words" }),
    headers: { "content-type": "application/x-www-form-urlencoded", cookie: t.ann.cookie },
  });
  expect(res.status).toBe(200);
  expect(t.ann.sent).toHaveLength(1);
  expect(given.length).toBeGreaterThan(20);
  expect(JSON.stringify(given)).not.toContain("Peculiar");
  const kept = await t.storage.query({
    sql: `SELECT (SELECT count(*) FROM event_participant_change) AS changes,
                 (SELECT count(*) FROM capability_change) AS log,
                 (SELECT count(*) FROM held_action) AS held,
                 (SELECT count(*) FROM mail_trail) AS trail,
                 (SELECT count(*) FROM opt_out_token WHERE email = 'bob@example.org') AS optout`,
    params: [],
  });
  // The one email's own opt-out link, as every email has.
  expect(kept[0]).toMatchObject({ changes: 0, log: 0, held: 0, trail: 0, optout: 1 });
});

it("an opt-out stops the message, not the removal, and the page says it didn't go out", async () => {
  for (const scope of ["person", "group", "all"] as const) {
    const t = await table();
    await suppress(
      t.storage,
      "bob@example.org",
      scope === "all" ? { kind: "all" } : { kind: scope, id: scope === "person" ? t.annId : t.id },
      NOW,
    );
    const res = await t.remove(t.ann, t.bob.id, [["message", "Bye"]]);
    expect(res.status).toBe(200);
    const said = await res.text();
    expect(said).toContain("Your message didn&#39;t go out.");
    expect(said).not.toContain("was emailed");
    expect(t.ann.sent).toEqual([]);
    expect(await t.inGroup(t.bob.id)).toBe(false);
  }
});

it("past the organizer's share, or not delivered, the page says it didn't go out", async () => {
  const cap = { daily: 200, monthly: 2500 };
  for (const [error, why] of [
    [new SenderShareReachedError(cap, "day", null), "as much email today as one person can"],
    [new Error("the provider is down"), "tell them yourself"],
  ] as const) {
    const t = await table({ mailFails: (m) => (m.cause.kind === "from" ? error : null) });
    const res = await t.remove(t.ann, t.bob.id, [["message", "Bye"]]);
    expect(res.status).toBe(200);
    const said = await res.text();
    expect(said).toContain("Your message didn&#39;t go out.");
    expect(said).toContain(why);
    expect(await t.inGroup(t.bob.id)).toBe(false);
  }
});

it("a message too long is refused before anything is done, with everything as it was", async () => {
  const t = await table();
  const dinner = await t.make("Dinner", "2101-12-04");
  const long = `<${"x".repeat(1000)}`;
  const res = await t.remove(t.ann, t.bob.id, [
    ["message", long],
    ["event", dinner.id],
  ]);
  expect(res.status).toBe(400);
  const text = await res.text();
  expect(text).toContain("Keep the message to 1000 characters.");
  expect(text).toContain(`&lt;${"x".repeat(1000)}</textarea>`);
  expect(text).toContain(`name="event" value="${dinner.id}" checked />`);
  expect(await t.inGroup(t.bob.id)).toBe(true);
  expect(t.ann.sent).toEqual([]);
});

it("without email there is no field, and it says to tell them yourself", async () => {
  const t = await table();
  // The same instance, once it stops sending: sessions and rows are as they were.
  const quiet = createApp({
    auth: {
      storage: t.storage,
      mail: { send: () => Promise.reject(new Error("nothing is sent")) },
      publicBaseUrl: "https://whendowe.example",
      secureCookies: true,
      now: () => NOW,
      noMail: true,
    },
  });
  const cookie = t.ann.cookie;
  const text = await (await quiet.request(t.removal(t.bob.id), { headers: { cookie } })).text();
  expect(text).not.toContain('name="message"');
  expect(text).toContain("if you want bob to know, tell them yourself");
  const res = await quiet.request(t.removal(t.bob.id), {
    ...post({ csrf: (await home(t.ann)).csrf, message: "Bye" }),
    headers: { "content-type": "application/x-www-form-urlencoded", cookie },
  });
  expect(res.status).toBe(200);
  expect(await res.text()).not.toContain("Your message");
  expect(await t.inGroup(t.bob.id)).toBe(false);
});

it("offers new calendar links, unticked; ticked, every old one stops and new ones take over", async () => {
  const cipher = await createTokenCipher(
    [{ id: 1, material: Buffer.alloc(32, 7).toString("base64") }],
    1,
  );
  const t = await table({ feedCipher: cipher });
  expect(await page(t.ann, t.removal(t.bob.id))).not.toContain('name="links"');
  const share = async (label: string) => {
    const token = await makeSharedLink(t.storage, cipher, {
      groupId: t.id,
      organizerId: t.annId,
      label,
      tier: "DETAILS",
      now: NOW,
    });
    if (token === null) throw new Error("no link");
    return token;
  };
  const old = [await share("Grandparents"), await share("Babysitter")];
  const text = await page(t.ann, t.removal(t.bob.id));
  expect(text).toContain('<input type="checkbox" name="links" value="new" />');
  expect(text).toContain("everyone who uses the old one has to add the new one");
  const opens = async (token: string) => (await t.cid.b.request(`/c/${token}`)).status;

  await t.remove(t.ann, t.cid.id);
  for (const token of old) expect(await opens(token)).toBe(200);
  const res = await t.remove(t.ann, t.bob.id, [["links", "new"]]);
  expect(await res.text()).toContain("The old calendar links have stopped working.");
  for (const token of old) expect(await opens(token)).toBe(404);
  const now = [...(await shownSharedLinks(t.storage, cipher, t.id)).values()];
  expect(now).toHaveLength(2);
  for (const token of now) expect(await opens(token)).toBe(200);
});
