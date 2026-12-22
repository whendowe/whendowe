// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { stmt } from "../../src/db/port.js";
import { findEventForParticipant } from "../../src/events/event.js";
import { addParticipant } from "../../src/events/participation.js";
import type { PublicGet } from "../../src/following/fetch.js";
import { undoable } from "../../src/following/going.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { FOLLOWING_PATH } from "../../src/web/routes/following.js";
import { fromOf, listPath, WHATS_ON_PATH } from "../../src/web/routes/whats-on.js";
import { addAccount, type Browser, browser, home, post } from "../property/one-browser.js";

/** rc72: home's list view alone; its calendar lists the same rows again, by day. */
const listView = (text: string) =>
  text.slice(text.indexOf('data-view="list"'), text.indexOf('data-view="calendar"'));

// Going on each row of home's list (DESIGN §10 rc62): the sheet's Going, posted from the row,
// back to the same list, which says "You're going to Social · Undo" on the row, now your event.
// Undo deletes the event Going made, while nothing of yours has changed it and nobody else is
// on it. GETs write nothing.

const NOW = "2026-11-21T12:00:00.000Z"; // a Saturday, 13:00 in Prague

const FEED = [
  "BEGIN:VCALENDAR",
  "X-WR-CALNAME:Swing school",
  "X-WR-TIMEZONE:Europe/Prague",
  ...[
    ["UID:social", "DTSTART:20261121T180000Z", "DTEND:20261121T220000Z", "SUMMARY:Social"],
    // A moment: it can't be an event of yours, so it has no Going.
    ["UID:bell", "DTSTART:20261124T170000Z", "DTEND:20261124T170000Z", "SUMMARY:Bell"],
  ].flatMap((e) => ["BEGIN:VEVENT", ...e, "END:VEVENT"]),
  "END:VCALENDAR",
].join("\r\n");

const serving: PublicGet = async () => ({
  status: 200,
  header: () => null,
  body: {
    getReader: () => {
      const chunks = [new TextEncoder().encode(FEED)];
      return {
        read: async () => {
          const value = chunks.shift();
          return value === undefined ? { done: true } : { done: false, value };
        },
        cancel: async () => {},
      };
    },
  },
});

async function following(): Promise<{ b: Browser; csrf: string; ann: string; cal: string }> {
  const b = await browser({ now: () => NOW, publicGet: serving });
  await addAccount(b, "ann@example.org");
  const { csrf } = await home(b);
  await b.request(
    FOLLOWING_PATH,
    post({ csrf, link: "https://club.example/swing.ics", for: "me" }),
  );
  const [row] = await b.storage.query({ sql: "SELECT id FROM followed_calendar", params: [] });
  const ann = await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW });
  return { b, csrf, ann: ann.id, cal: String(row?.id) };
}

const squash = (s: string) => s.replace(/\s+/g, " ");
const page = async (b: Browser, path: string) => squash(await (await b.request(path)).text());
const events = async (b: Browser) =>
  (await b.storage.query({ sql: "SELECT id FROM canonical_event", params: [] })).length;

it("a row's Going comes back to the list, which says so on the row, with Undo", async () => {
  const { b, csrf, cal } = await following();
  const going = `${WHATS_ON_PATH}/${cal}/going`;
  const list = await page(b, "/");
  expect(list).toContain(
    `· Swing school</span><div class="acts"> <form class="go" method="post" action="${going}"><input type="hidden" name="csrf" value="${csrf}" /><input type="hidden" name="e" value="social" /><input type="hidden" name="from" value="all" /><button type="submit">Going</button></form> <form class="go" method="get" action="${WHATS_ON_PATH}/${cal}/invite"><input type="hidden" name="e" value="social" /><input type="hidden" name="from" value="all" /><button type="submit">Invite</button></form></div></li>`,
  );
  // A moment has no Going, only Invite, as on its sheet.
  expect(list).toMatch(
    />Bell<\/a> <span class="muted">· Swing school<\/span><div class="acts"> <form class="go" method="get" [^>]*><input type="hidden" name="e" value="bell" \/><input type="hidden" name="from" value="all" \/><button type="submit">Invite<\/button><\/form><\/div><\/li>/,
  );

  const res = await b.request(going, post({ csrf, e: "social", from: "all" }));
  expect(res.status).toBe(303);
  const location = res.headers.get("location") ?? "";
  const id = /^\/\?went=([0-9a-f-]{36})#went$/.exec(location)?.[1] ?? "";
  expect(id).not.toBe("");

  const before = b.writes;
  const back = await page(b, location.replace("#went", ""));
  expect(b.writes).toBe(before);
  // The row is your event now, once, with the line under it.
  expect(listView(back).split(">Social</a>").length - 1).toBe(1);
  expect(back).toContain(
    `<a href="/events/${id}">Social</a><div class="went" id="went">You're going to Social · <form class="go" method="post" action="${WHATS_ON_PATH}/${cal}/undo"><input type="hidden" name="csrf" value="${csrf}" /><input type="hidden" name="e" value="social" /><input type="hidden" name="from" value="all" /><button type="submit">Undo</button></form></div></li>`,
  );
  // Without `went`, no line.
  expect(await page(b, "/")).not.toContain('id="went"');

  // Undo: a POST with its CSRF, deleting the event, back to the list with Going again.
  const undo = `${WHATS_ON_PATH}/${cal}/undo`;
  expect((await b.request(undo, post({ csrf: "wrong", e: "social", from: "all" }))).status).toBe(
    403,
  );
  expect(await events(b)).toBe(1);
  const undone = await b.request(undo, post({ csrf, e: "social", from: "all" }));
  expect(undone.status).toBe(303);
  expect(undone.headers.get("location")).toBe("/");
  expect(await events(b)).toBe(0);
  expect(await page(b, "/")).toContain(`action="${going}"`);
  // Again: nothing to undo, and nothing written.
  const was = b.writes;
  const again = await b.request(undo, post({ csrf, e: "social", from: "all" }));
  expect(again.headers.get("location")).toBe("/");
  expect(b.writes).toBe(was);
});

it("comes back to What's on, with or without what clashes; the sheet's Going to your event", async () => {
  const { b, csrf, cal } = await following();
  const going = `${WHATS_ON_PATH}/${cal}/going`;
  expect(await page(b, "/?show=on")).toContain('name="from" value="on"');
  expect(await page(b, "/?show=on&clashes=1")).toContain('name="from" value="clashes"');
  const res = await b.request(going, post({ csrf, e: "social", from: "clashes" }));
  const location = res.headers.get("location") ?? "";
  expect(location).toMatch(/^\/\?show=on&clashes=1&went=[0-9a-f-]{36}#went$/);
  const view = await page(b, location.replace("#went", ""));
  expect(view).toContain(
    `· <a href="/events/${/went=([^#]+)/.exec(location)?.[1]}">You're going</a><div class="acts"> <form class="go" method="get" action="${WHATS_ON_PATH}/${cal}/invite"><input type="hidden" name="e" value="social" /><input type="hidden" name="from" value="clashes" /><button type="submit">Invite</button></form></div><div class="went" id="went">You're going to Social · <form`,
  );
  expect(view).toContain(
    '<input type="hidden" name="from" value="clashes" /><button type="submit">Undo</button>',
  );
  // From the sheet, or a list that isn't one: to your event, as before.
  const sheet = await b.request(going, post({ csrf, e: "social", from: "elsewhere" }));
  expect(sheet.headers.get("location")).toMatch(/^\/events\/[0-9a-f-]{36}$/);
});

it("is not offered once it's yours: changed by you, or someone added", async () => {
  const { b, csrf, ann, cal } = await following();
  const res = await b.request(
    `${WHATS_ON_PATH}/${cal}/going`,
    post({ csrf, e: "social", from: "all" }),
  );
  const id = /went=([^#]+)/.exec(res.headers.get("location") ?? "")?.[1] ?? "";
  expect(await undoable(b.storage, ann, id)).toEqual({
    calendarId: cal,
    uid: "social",
    title: "Social",
  });
  // Nobody else's: not theirs to undo.
  const bob = await findOrCreatePerson(b.storage, "bob@example.org", { now: NOW });
  expect(await undoable(b.storage, bob.id, id)).toBeNull();

  // Someone added: no revision is written, and still it isn't undone.
  const access = await findEventForParticipant(b.storage, id, ann);
  if (access === null) throw new Error("access");
  await addParticipant(b.storage, access, {
    email: "cat@example.org",
    editTier: "view",
    visibility: "FULL",
    now: NOW,
  });
  expect(await undoable(b.storage, ann, id)).toBeNull();
  const list = await page(b, `/?went=${id}`);
  expect(list).toContain('<div class="went" id="went">You\'re going to Social.</div>');
  expect(list).not.toContain("Undo");
  const undo = await b.request(
    `${WHATS_ON_PATH}/${cal}/undo`,
    post({ csrf, e: "social", from: "on" }),
  );
  expect(undo.status).toBe(409);
  const text = await undo.text();
  expect(text).toContain("<title>It&#39;s yours now · WhenDoWe</title>");
  expect(text).toContain("<h1>It's yours now</h1>");
  expect(text).toContain('<a href="/?show=on">Back</a>');
  expect(await events(b)).toBe(1);
});

it("is not offered after an edit of yours", async () => {
  const { b, csrf, ann, cal } = await following();
  const res = await b.request(`${WHATS_ON_PATH}/${cal}/going`, post({ csrf, e: "social" }));
  const id = /^\/events\/(.+)$/.exec(res.headers.get("location") ?? "")?.[1] ?? "";
  await b.storage.batch([
    stmt("UPDATE canonical_event SET revision = revision + 1 WHERE id = ?", id),
  ]);
  expect(await undoable(b.storage, ann, id)).toBeNull();
});

it("in your calendar already, it is left for its page, so its copy goes too", async () => {
  const { b, csrf, ann, cal } = await following();
  const res = await b.request(`${WHATS_ON_PATH}/${cal}/going`, post({ csrf, e: "social" }));
  const id = /^\/events\/(.+)$/.exec(res.headers.get("location") ?? "")?.[1] ?? "";
  await b.storage.batch([
    stmt(
      `INSERT INTO calendar_connection (id, owner_id, provider, account_email, calendar_id,
         access_token_enc, refresh_token_enc, created_at, updated_at)
       VALUES ('c1', ?, 'google', 'ann@example.org', 'primary', 'x', 'x', ?, ?)`,
      ann,
      NOW,
      NOW,
    ),
    stmt(
      `INSERT INTO projection (id, canonical_event_id, calendar_connection_id, visibility_profile,
         provider_event_id, state, created_at, updated_at)
       VALUES ('p1', ?, 'c1', 'FULL', 'g1', 'synced', ?, ?)`,
      id,
      NOW,
      NOW,
    ),
  ]);
  const undo = await b.request(`${WHATS_ON_PATH}/${cal}/undo`, post({ csrf, e: "social" }));
  expect(undo.status).toBe(409);
  const text = await undo.text();
  expect(text).toContain("<title>In your calendar · WhenDoWe</title>");
  expect(text).toContain("<h1>It's in your calendar already</h1>");
  // Posted with no list, the way back is home's.
  expect(text).toContain('<a href="/">Back</a>');
  expect(await events(b)).toBe(1);
});

it("one you cancelled offers no Going on its row", async () => {
  const { b, csrf, cal } = await following();
  const res = await b.request(`${WHATS_ON_PATH}/${cal}/going`, post({ csrf, e: "social" }));
  const id = /^\/events\/(.+)$/.exec(res.headers.get("location") ?? "")?.[1] ?? "";
  await b.storage.batch([stmt("UPDATE canonical_event SET status = 'cancelled' WHERE id = ?", id)]);
  const list = await page(b, "/?show=on");
  expect(list).toContain(">Social</a>");
  expect(list).not.toContain(`/going"`);
});

it("Undo needs you signed in, and an event", async () => {
  const { b, csrf, cal } = await following();
  const undo = `${WHATS_ON_PATH}/${cal}/undo`;
  await b.request(`${WHATS_ON_PATH}/${cal}/going`, post({ csrf, e: "social" }));
  const stranger = b.another();
  const out = await stranger.request(undo, post({ csrf, e: "social", from: "all" }));
  expect(out.status).toBe(303);
  expect(out.headers.get("location")).toBe("/auth/sign-in");
  expect(await events(b)).toBe(1);
  // No event named: nothing to undo, and nothing written.
  const was = b.writes;
  const none = await b.request(undo, post({ csrf, from: "on" }));
  expect(none.status).toBe(303);
  expect(none.headers.get("location")).toBe("/?show=on");
  expect(b.writes).toBe(was);
  expect(await events(b)).toBe(1);
});

it("someone else's event in `went` says nothing", async () => {
  const { b, csrf, cal } = await following();
  const res = await b.request(`${WHATS_ON_PATH}/${cal}/going`, post({ csrf, e: "social" }));
  const id = /^\/events\/(.+)$/.exec(res.headers.get("location") ?? "")?.[1] ?? "";
  const bob = b.another();
  await addAccount(bob, "bob@example.org");
  const link = "https://club.example/swing.ics";
  await bob.request(FOLLOWING_PATH, post({ csrf: (await home(bob)).csrf, link, for: "me" }));
  // He sees the social, with his own Going, and no line about Ann's event.
  expect(squash(await (await bob.request(`/?went=${id}`)).text())).toContain(">Going</button>");
  expect(squash(await (await bob.request(`/?went=${id}`)).text())).not.toContain('id="went"');
});

it("reads which list a row was in, and nothing else", () => {
  expect(fromOf("all")).toBe("all");
  expect(fromOf("on")).toBe("on");
  expect(fromOf("clashes")).toBe("clashes");
  expect(fromOf("/evil")).toBeNull();
  expect(fromOf(undefined)).toBeNull();
  expect(listPath("all")).toBe("/");
  expect(listPath("on")).toBe("/?show=on");
  expect(listPath("clashes")).toBe("/?show=on&clashes=1");
  expect(listPath("all", "e1")).toBe("/?went=e1#went");
  expect(listPath("on", "e/1")).toBe("/?show=on&went=e%2F1#went");
});
