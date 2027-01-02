// SPDX-License-Identifier: AGPL-3.0-or-later
import { createClient } from "@libsql/client";
import { expect, it } from "vitest";
import { sqliteStoragePort } from "../../src/db/sqlite.js";
import { fieldEditStatements, findEventForParticipant } from "../../src/events/event.js";
import { MailCapReachedError, SenderShareReachedError } from "../../src/mail/capped.js";
import type { MailMessage } from "../../src/mail/port.js";
import { type CapabilityConfig, grantCapability } from "../../src/people/capability.js";
import { findPersonByEmail } from "../../src/people/person.js";
import { suppress, undoOptOut } from "../../src/privacy/suppression.js";
import { createApp } from "../../src/web/app.js";
import { ACCOUNT_PATH } from "../../src/web/layout.js";
import { EMAIL_AGAIN_PATH } from "../../src/web/routes/account.js";
import { CONFIRM_PATH, SIGN_IN_PATH } from "../../src/web/routes/auth.js";
import { GROUPS_PATH, INVITE_PATH } from "../../src/web/routes/groups.js";
import { loadMigrationSql } from "../conftest.js";
import { written } from "../property/one-browser.js";

// Event pages end to end (in-memory SQLite, recording mail). The centrepiece is
// DESIGN §9 visibility integrity: each tier is checked on the event page, the group
// list AND the change history — where a diff of a hidden field would leak it.

async function harness(capabilities?: CapabilityConfig) {
  const client = createClient({ url: ":memory:" });
  for (const sql of await loadMigrationSql()) await client.executeMultiple(sql);
  const storage = sqliteStoragePort(client);
  const sent: MailMessage[] = [];
  // Set to make every send fail — the mail cap, a provider outage.
  const mailFailure: { error: Error | null } = { error: null };
  const app = createApp({
    auth: {
      storage,
      mail: {
        send: (m) => {
          if (mailFailure.error !== null) return Promise.reject(mailFailure.error);
          sent.push(m);
          return Promise.resolve();
        },
      },
      publicBaseUrl: "https://whendowe.example",
      secureCookies: false,
      now: () => new Date().toISOString(),
      ...(capabilities === undefined ? {} : { capabilities }),
    },
  });
  return { app, sent, mailFailure, storage };
}
type H = Awaited<ReturnType<typeof harness>>;
interface Who {
  cookie: string;
  csrf: string;
}

const post = (fields: Record<string, string>, cookie?: string): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded", ...(cookie ? { cookie } : {}) },
  body: new URLSearchParams(fields).toString(),
});
const get = (h: H, path: string, who?: Who) =>
  h.app.request(path, who ? { headers: { cookie: who.cookie } } : {});
const text = async (h: H, path: string, who?: Who) => (await get(h, path, who)).text();

async function csrfOf(h: H, cookie: string): Promise<string> {
  return (
    /name="csrf" value="([^"]+)"/.exec(
      await (await h.app.request("/", { headers: { cookie } })).text(),
    )?.[1] ?? ""
  );
}

async function signIn(h: H, email: string): Promise<Who> {
  await h.app.request(SIGN_IN_PATH, post({ email }));
  const t =
    new URL(/https?:\/\/\S+/.exec(h.sent.at(-1)?.text ?? "")?.[0] ?? "").searchParams.get("t") ??
    "";
  const cookie =
    ((await h.app.request(CONFIRM_PATH, post({ t }))).headers.get("set-cookie") ?? "").split(
      ";",
    )[0] ?? "";
  return named(h, { cookie, csrf: await csrfOf(h, cookie) }, email);
}

/**
 * People choose a name when they first sign in (DESIGN §10 rc21); here, the part of their
 * address before @, so "dm@example.org" appears to others as "dm" and never by address.
 */
async function named(h: H, who: Who, email: string): Promise<Who> {
  const handle = email.split("@")[0] ?? "";
  await h.app.request(ACCOUNT_PATH, post({ csrf: who.csrf, handle }, who.cookie));
  return who;
}

/** DM + group; returns the group path. */
async function setup(h: H) {
  const dm = await signIn(h, "dm@example.org");
  const res = await h.app.request(
    GROUPS_PATH,
    post({ csrf: dm.csrf, name: "Thursday Table" }, dm.cookie),
  );
  return { dm, group: res.headers.get("location") ?? "" };
}

/** Invite + join at the given tiers; returns the player's session. */
async function join(
  h: H,
  dm: Who,
  group: string,
  email: string,
  editTier: string,
  visibility: string,
): Promise<Who> {
  await h.app.request(
    `${group}/invites`,
    post({ csrf: dm.csrf, email, editTier, visibility }, dm.cookie),
  );
  const link = new URL(
    /https?:\/\/\S+\/invite\?t=\S+/.exec(h.sent.at(-1)?.text ?? "")?.[0] ?? "http://x/",
  );
  const res = await h.app.request(INVITE_PATH, post({ t: link.searchParams.get("t") ?? "" }));
  const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  return named(h, { cookie, csrf: await csrfOf(h, cookie) }, email);
}

/** Someone's id, once the page is seen to have this button for them. */
async function offered(h: H, page: string, email: string, button: string): Promise<string> {
  const id = (await findPersonByEmail(h.storage, email))?.id ?? "";
  expect(page).toContain(`name="person" value="${id}" /><button type="submit">${button}`);
  return id;
}

const NIGHT = {
  title: "Session 12: the Sunken Keep",
  location: "Ann's place",
  description: "SECRET-NOTE: Bob is anxious about the dragon",
  start: "2101-10-20T19:00",
  end: "2101-10-20T23:00",
  tzid: "Europe/Prague",
};

async function createVia(
  h: H,
  dm: Who,
  group: string,
  fields: Record<string, string> = NIGHT,
): Promise<string> {
  const res = await h.app.request(`${group}/events`, post({ csrf: dm.csrf, ...fields }, dm.cookie));
  expect(res.status).toBe(303);
  return res.headers.get("location") ?? "";
}

// --- create + view ------------------------------------------------------------------

it("a member creates an event; it shows on its page and in the group", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const event = await createVia(h, dm, group);
  const page = written(await text(h, event, dm));
  expect(page).toContain("Session 12: the Sunken Keep");
  expect(page).toContain("<p>Thu 20 Oct, 19:00–23:00</p>");
  expect(page).toContain("Times are in Prague.");
  expect(page).toContain("SECRET-NOTE"); // the organizer sees FULL
  expect(page).toContain("created it");
  expect(await text(h, group, dm)).toContain("Session 12: the Sunken Keep");
});

it("re-shows the form with an explanation and the typed values on a bad time", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const res = await h.app.request(
    `${group}/events`,
    post({ csrf: dm.csrf, ...NIGHT, end: "2101-10-20T18:00" }, dm.cookie),
  );
  expect(res.status).toBe(400);
  const body = await res.text();
  expect(body).toContain("must end after it starts");
  expect(body).toContain('value="Session 12: the Sunken Keep"');
});

it("stores all-day events with an exclusive end but shows the last day inclusively", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const event = await createVia(h, dm, group, {
    ...NIGHT,
    allDay: "on",
    start: "2101-10-24T00:00",
    end: "2101-10-25T00:00",
  });
  expect(await text(h, event, dm)).toContain("<p>Mon 24 Oct – Tue 25 Oct</p>");
});

// --- visibility integrity (DESIGN §9, WORKFLOWS US-6) --------------------------------

it("DETAILS sees title, time and place — never notes, people, or notes in the history", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const petra = await join(h, dm, group, "petra@example.org", "view", "DETAILS");
  const event = await createVia(h, dm, group);

  // The organizer changes the private notes AND the place.
  const edit = await text(h, `${event}/edit`, dm);
  const revision = /name="revision" value="(\d+)"/.exec(edit)?.[1] ?? "";
  const saved = await h.app.request(
    event,
    post(
      {
        csrf: dm.csrf,
        revision,
        ...NIGHT,
        location: "Bob's place",
        description: "SECRET-NOTE-2: moved",
      },
      dm.cookie,
    ),
  );

  // Without this, a failed edit would leave nothing to leak and the test would pass vacuously.
  expect(saved.status).toBe(303);
  const page = await text(h, event, petra);
  expect(page).toContain("Session 12: the Sunken Keep");
  expect(page).toContain("Bob&#39;s place"); // the apostrophe arrives escaped
  expect(page).not.toContain("SECRET-NOTE"); // neither the old notes nor the new ones…
  expect(page).not.toContain("Taking part"); // …nor the participant list
  // …yet the place change IS in her history: filtered, not suppressed wholesale.
  expect(page).toMatch(/dm changed the place from Ann&#39;s place to Bob&#39;s place/);
});

it("BUSY sees only that the time is taken — on the page and in the group list", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const grandma = await join(h, dm, group, "grandma@example.org", "view", "BUSY");
  const event = await createVia(h, dm, group);
  const [page, list] = [await text(h, event, grandma), await text(h, group, grandma)];
  // The event's page keeps its zone; the group's, where it is next, says its day large, with its
  // year when it is another one.
  expect(page).toContain("Thu 20 Oct, 19:00");
  expect(list).toContain('Next · Thursday <span class="n">20</span> October 2101</h2>');
  expect(written(list)).toContain("<p>19:00–23:00</p>");
  // The event itself is named Busy: its page's heading, and its row in the list (rc69: every
  // group page now also offers "Busy" as a choice for your own calendar, so the word alone
  // says nothing).
  expect(page).toContain("<h1>Busy");
  expect(list).toContain(`<a href="${event}">Busy</a>`);
  for (const body of [page, list]) {
    expect(body).not.toContain("Sunken Keep");
    expect(body).not.toContain("Ann&#39;s place");
    expect(body).not.toContain("SECRET-NOTE");
  }
});

it("HIDDEN sees nothing at all: no page, not in the list", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  // HIDDEN is a valid tier the server accepts; the invite form simply doesn't offer it.
  const ex = await join(h, dm, group, "hidden@example.org", "view", "HIDDEN");
  const event = await createVia(h, dm, group);
  expect((await get(h, event, ex)).status).toBe(404);
  const list = await text(h, group, ex);
  expect(list).not.toContain(event);
  expect(list).not.toContain(">Busy</a>");
  expect(list).toContain("Nothing planned yet.");
});

// --- editing ------------------------------------------------------------------------

async function revisionOf(h: H, event: string, who: Who): Promise<string> {
  return /name="revision" value="(\d+)"/.exec(await text(h, `${event}/edit`, who))?.[1] ?? "";
}

it("an editor's change is saved and attributed in the history", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const event = await createVia(h, dm, group);
  const res = await h.app.request(
    event,
    post(
      {
        csrf: dm.csrf,
        revision: await revisionOf(h, event, dm),
        ...NIGHT,
        start: "2101-10-20T20:00",
      },
      dm.cookie,
    ),
  );
  expect(res.status).toBe(303);
  const page = await text(h, event, dm);
  expect(page).toContain("dm moved it from Thu 20 Oct, 19:00–23:00 to 20:00–23:00");
  expect(page).not.toContain("startLocal");
});

it("someone with view tier gets no edit link and is refused if they try", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const player = await join(h, dm, group, "player@example.org", "view", "FULL");
  const event = await createVia(h, dm, group);
  expect(await text(h, event, player)).not.toContain("/edit");
  expect((await get(h, `${event}/edit`, player)).status).toBe(403);
  const res = await h.app.request(
    event,
    post({ csrf: player.csrf, revision: "1", ...NIGHT, title: "Hijacked" }, player.cookie),
  );
  expect(res.status).toBe(403);
  expect(await text(h, event, dm)).not.toContain("Hijacked");
});

it("two editors from the same stale form: the second is told, and loses nothing silently", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const event = await createVia(h, dm, group);
  const seen = await revisionOf(h, event, dm); // both "tabs" opened the form here
  const first = await h.app.request(
    event,
    post({ csrf: dm.csrf, revision: seen, ...NIGHT, title: "First edit" }, dm.cookie),
  );
  expect(first.status).toBe(303);
  const second = await h.app.request(
    event,
    post({ csrf: dm.csrf, revision: seen, ...NIGHT, title: "Second edit" }, dm.cookie),
  );
  expect(second.status).toBe(409);
  const body = await second.text();
  expect(body).toContain("Someone else changed this event");
  expect(body).toContain('value="First edit"'); // the form now shows the CURRENT version
  expect(await text(h, event, dm)).toContain("First edit");
});

it("refuses create and edit without this session's CSRF token", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  expect((await h.app.request(`${group}/events`, post({ ...NIGHT }, dm.cookie))).status).toBe(403);
  const event = await createVia(h, dm, group);
  const res = await h.app.request(
    event,
    post({ revision: "1", ...NIGHT, title: "Forged" }, dm.cookie),
  );
  expect(res.status).toBe(403);
  expect(await text(h, event, dm)).not.toContain("Forged");
});

// --- access and escaping --------------------------------------------------------------

it("an outsider gets 404 for the event, its edit form, and an edit POST", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const event = await createVia(h, dm, group);
  const stranger = await signIn(h, "stranger@example.org");
  expect((await get(h, event, stranger)).status).toBe(404);
  expect((await get(h, `${event}/edit`, stranger)).status).toBe(404);
  expect(
    (
      await h.app.request(
        event,
        post({ csrf: stranger.csrf, revision: "1", ...NIGHT }, stranger.cookie),
      )
    ).status,
  ).toBe(404);
  expect((await get(h, `${group}/events/new`, stranger)).status).toBe(404);
});

it("escapes hostile titles, places and notes everywhere they appear", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const evil = '<img src=x onerror="alert(1)">';
  const event = await createVia(h, dm, group, {
    ...NIGHT,
    title: evil,
    location: evil,
    description: evil,
  });
  for (const body of [
    await text(h, event, dm),
    await text(h, group, dm),
    await text(h, `${event}/edit`, dm),
  ]) {
    expect(body).not.toContain("<img src=x");
  }
});

// --- time polls (slice 2C) ------------------------------------------------------------

const POLL = {
  title: "Session 13",
  location: "Ann's place",
  description: "",
  tzid: "Europe/Prague",
  start_0: "2101-10-22T18:00",
  end_0: "2101-10-22T22:00",
  start_1: "2101-10-20T19:00",
  end_1: "2101-10-20T23:00",
};

it("refuses a poll with no time, keeping what was typed; one time is a poll (rc33)", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const res = await h.app.request(
    `${group}/polls`,
    post({ csrf: dm.csrf, ...POLL, start_0: "", end_0: "", start_1: "", end_1: "" }, dm.cookie),
  );
  expect(res.status).toBe(400);
  const body = await res.text();
  expect(body).toContain("Offer a time.");
  expect(body).toContain(`value="${POLL.title}"`);
  const one = await h.app.request(
    `${group}/polls`,
    post({ csrf: dm.csrf, ...POLL, start_1: "", end_1: "" }, dm.cookie),
  );
  expect(one.status).toBe(303);
});

it("the form makes a thread: who sees what the group plans votes, busy-only members don't", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  await join(h, dm, group, "petra@example.org", "view", "DETAILS");
  await join(h, dm, group, "gran@example.org", "view", "BUSY");
  const form = await text(h, `${group}/polls/new`, dm);
  expect(form).toContain(`action="${group}/polls"`);
  expect(form).toContain("Everyone in Thursday Table who sees the group&#39;s events is asked;");
  expect(form).not.toContain('name="editTier"');
  expect(form).not.toContain('name="visibility"');
  const res = await h.app.request(`${group}/polls`, post({ csrf: dm.csrf, ...POLL }, dm.cookie));
  expect(res.status).toBe(303);
  const thread = res.headers.get("location") ?? "";
  expect(thread).toMatch(/^\/plans\/[0-9a-f-]+$/);
  const [row] = await h.storage.query({
    sql: `SELECT count(*) AS n, sum(p.email = 'gran@example.org') AS gran FROM plan_thread_member m
          JOIN person p ON p.id = m.person_id WHERE m.thread_id = ?`,
    params: [thread.split("/").at(-1) ?? ""],
  });
  expect(row).toEqual({ n: 2, gran: 0 }); // the DM and Petra
});

it("a poll with nobody to ask is a poll of one, opened on sharing it (rc29)", async () => {
  const h = await harness();
  const dm = await signIn(h, "dm@example.org");
  const res = await h.app.request("/polls", post({ csrf: dm.csrf, ...POLL }, dm.cookie));
  expect(res.status).toBe(303);
  const location = res.headers.get("location") ?? "";
  expect(location).toMatch(/^\/plans\/[0-9a-f-]+#share$/);
  const page = await (
    await h.app.request(location.split("#")[0] ?? "", { headers: { cookie: dm.cookie } })
  ).text();
  expect(page).toContain('id="share"');
  expect(page).toContain("Nobody has been asked yet.");
  expect(page).toContain("Share a link");
  expect(page).not.toContain("Email answer links");
});

it("starting a poll requires CSRF and membership", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const stranger = await signIn(h, "stranger@example.org");
  expect((await h.app.request(`${group}/polls`, post({ ...POLL }, dm.cookie))).status).toBe(403);
  expect(
    (await h.app.request(`${group}/polls`, post({ csrf: stranger.csrf, ...POLL }, stranger.cookie)))
      .status,
  ).toBe(404);
  expect((await get(h, `${group}/polls/new`, stranger)).status).toBe(404);
});

// --- account-less responses (slice 2D) ------------------------------------------------

/** The emailed response link for this address, from the most recent mail to it. */
function linkFor(h: H, email: string): string {
  const mail = [...h.sent].reverse().find((m) => m.to === email);
  const url = /https?:\/\/\S+\/respond\?t=\S+/.exec(mail?.text ?? "")?.[0];
  if (url === undefined) throw new Error(`no response link for ${email}`);
  const parsed = new URL(url);
  return `${parsed.pathname}${parsed.search}`;
}

const tokenOf = (path: string) => new URL(path, "http://x").searchParams.get("t") ?? "";

async function sendLinks(h: H, dm: Who, event: string) {
  return h.app.request(`${event}/links`, post({ csrf: dm.csrf }, dm.cookie));
}

it("an organizer emails answer links: everyone but themself, and no title in a BUSY inbox", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  await join(h, dm, group, "ann@example.org", "view", "FULL");
  await join(h, dm, group, "grandma@example.org", "view", "BUSY");
  const event = await createVia(h, dm, group, { ...NIGHT, title: "Session 13" });
  const before = h.sent.length;
  const res = await sendLinks(h, dm, event);
  expect(res.status).toBe(200);
  expect(await res.text()).toContain("Sent to 2 people.");
  const mails = h.sent.slice(before);
  expect(mails.map((m) => m.to).sort()).toEqual(["ann@example.org", "grandma@example.org"]);
  const ann = mails.find((m) => m.to === "ann@example.org");
  const grandma = mails.find((m) => m.to === "grandma@example.org");
  expect(ann?.subject).toBe('Are you coming to "Session 13"?');
  expect(ann?.text).toContain(
    'dm would like to know whether you\'re coming to "Session 13" (Thu 20 Oct, 19:00–23:00 · Europe/Prague).',
  );
  expect(`${grandma?.subject} ${grandma?.text}`).not.toContain("Session 13");
  expect(grandma?.subject).toBe("Are you coming? (Thu 20 Oct, 19:00–23:00 · Europe/Prague)");
  expect(grandma?.text).toContain(
    "dm would like to know whether you're coming (Thu 20 Oct, 19:00–23:00 · Europe/Prague).",
  );
  // It came through the group, so its opt-out link can stop the group's mail (rc24).
  const t =
    new URL(
      /https:\/\/\S+\/opt-out\?t=\S+/.exec(grandma?.text ?? "")?.[0] ?? "https://x/",
    ).searchParams.get("t") ?? "";
  expect(await text(h, `/opt-out?t=${t}`)).toContain("Stop emails through “Thursday Table”");
});

it("a player answers from the link with no account: GET changes nothing, POST saves, nobody is signed in", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  await join(h, dm, group, "ann@example.org", "view", "FULL");
  const event = await createVia(h, dm, group);
  await sendLinks(h, dm, event);
  const link = linkFor(h, "ann@example.org");

  // No cookie at all: the link is the identity. Opening it (twice, like a mail
  // scanner) records nothing and sets no session.
  for (let i = 0; i < 2; i++) {
    const page = await h.app.request(link);
    expect(page.status).toBe(200);
    expect(page.headers.get("set-cookie")).toBeNull();
    expect(page.headers.get("referrer-policy")).toBe("no-referrer");
    expect(page.headers.get("cache-control")).toBe("no-store");
    expect(await page.text()).toContain("Are you coming?");
  }
  expect(await text(h, event, dm)).toContain("0 going · 0 maybe · 0 can't make it");

  const res = await h.app.request("/respond", post({ t: tokenOf(link), attendance: "going" }));
  expect(res.status).toBe(303);
  expect(res.headers.get("set-cookie")).toBeNull();
  expect(await (await h.app.request(res.headers.get("location") ?? "")).text()).toContain(
    "your answer is saved",
  );
  expect(await text(h, event, dm)).toContain("ann: Going");
});

it("a response link answers only for its own event and person — and a dead link says so", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  await join(h, dm, group, "ann@example.org", "view", "FULL");
  const event = await createVia(h, dm, group);
  await sendLinks(h, dm, event);
  const t = tokenOf(linkFor(h, "ann@example.org"));
  // The link can't be turned on another event by path or body: there is no event id to send.
  const other = await createVia(h, dm, group, { ...NIGHT, title: "Another" });
  await h.app.request("/respond", post({ t, attendance: "going" }));
  expect(await text(h, other, dm)).toContain("0 going · 0 maybe · 0 can't make it");
  expect(await text(h, event, dm)).toContain("1 going");
  for (const bad of ["/respond?t=not-a-token", "/respond", `/respond?t=${t}x`]) {
    const res = await h.app.request(bad);
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("This link no longer works");
  }
  expect((await h.app.request("/respond", post({ t: "nope", attendance: "going" }))).status).toBe(
    404,
  );
});

it("once an event is cancelled, its link says so and refuses a late answer", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  await join(h, dm, group, "ann@example.org", "view", "FULL");
  const event = await createVia(h, dm, group);
  await sendLinks(h, dm, event);
  const link = linkFor(h, "ann@example.org");
  await h.app.request(`${event}/cancel`, post({ csrf: dm.csrf }, dm.cookie));
  expect(await (await h.app.request(link)).text()).toContain("nothing to answer here any more");
  expect(
    (await h.app.request("/respond", post({ t: tokenOf(link), attendance: "going" }))).status,
  ).toBe(409);
});

it("attendance and notes by link; a DETAILS member sees the counts but not who or their notes", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  await join(h, dm, group, "ann@example.org", "view", "FULL");
  const petra = await join(h, dm, group, "petra@example.org", "view", "DETAILS");
  const event = await createVia(h, dm, group);
  await sendLinks(h, dm, event);
  const link = linkFor(h, "ann@example.org");
  expect(await (await h.app.request(link)).text()).toContain("Are you coming?");
  const res = await h.app.request(
    "/respond",
    post({ t: tokenOf(link), attendance: "maybe", note: "NOTE-7: running late" }),
  );
  expect(res.status).toBe(303);

  const dmPage = await text(h, event, dm);
  expect(dmPage).toContain("ann: Maybe");
  expect(dmPage).toContain("ann: <span");
  expect(dmPage).toContain("NOTE-7: running late");
  const petraPage = await text(h, event, petra);
  expect(petraPage).toContain("0 going · 1 maybe · 0 can't make it"); // literal template text
  expect(petraPage).not.toContain("ann@example.org");
  expect(petraPage).not.toContain("ann: "); // nor her name: DETAILS doesn't see who
  // A marker, not "might be late": the note form's own example text says that.
  expect(petraPage).not.toContain("NOTE-7");
});

it("a resend within the hour sends nothing new; a failed send can be retried at once", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  await join(h, dm, group, "ann@example.org", "view", "FULL");
  const event = await createVia(h, dm, group);

  // The cap is hit: nothing goes out, and the page says so.
  h.mailFailure.error = new MailCapReachedError({ daily: 1, monthly: 1 });
  const capped = await sendLinks(h, dm, event);
  expect(capped.status).toBe(503);
  expect(await capped.text()).toContain("Sent to 0 people. Couldn&#39;t send to 1");
  // Mail is back: the retry goes out immediately — the undelivered link was withdrawn,
  // so the resend throttle doesn't lock Ann out for an hour.
  h.mailFailure.error = null;
  expect(await (await sendLinks(h, dm, event)).text()).toContain("Sent to 1 person.");
  const before = h.sent.length;
  expect(await (await sendLinks(h, dm, event)).text()).toContain(
    "1 already got a link in the last hour.",
  );
  expect(h.sent.length).toBe(before);
});

it("signed in: say you're coming and leave a note from the event page", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const ann = await join(h, dm, group, "ann@example.org", "view", "FULL");
  const event = await createVia(h, dm, group);
  expect(
    (
      await h.app.request(
        `${event}/attendance`,
        post({ csrf: ann.csrf, attendance: "going" }, ann.cookie),
      )
    ).status,
  ).toBe(303);
  expect(
    (
      await h.app.request(
        `${event}/feedback`,
        post({ csrf: ann.csrf, note: "bringing dice" }, ann.cookie),
      )
    ).status,
  ).toBe(303);
  const page = await text(h, event, dm);
  expect(page).toContain("ann: Going");
  expect(page).toContain("bringing dice");
  // Ann's own answer is pre-selected for her.
  expect(await text(h, event, ann)).toMatch(/name="attendance" value="going" checked/);
});

it("response routes require CSRF, membership, and an editor to send links", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const ann = await join(h, dm, group, "ann@example.org", "view", "FULL");
  const event = await createVia(h, dm, group);
  const stranger = await signIn(h, "stranger@example.org");
  for (const path of ["attendance", "feedback", "links"]) {
    expect(
      (await h.app.request(`${event}/${path}`, post({ attendance: "going", note: "x" }, dm.cookie)))
        .status,
    ).toBe(403);
    expect(
      (
        await h.app.request(
          `${event}/${path}`,
          post({ csrf: stranger.csrf, attendance: "going", note: "x" }, stranger.cookie),
        )
      ).status,
    ).toBe(404);
  }
  expect(await text(h, event, ann)).not.toContain("Email everyone");
  const before = h.sent.length;
  expect((await h.app.request(`${event}/links`, post({ csrf: ann.csrf }, ann.cookie))).status).toBe(
    403,
  );
  expect(h.sent.length).toBe(before);
});

// --- agreement & acknowledgment (slice 2E-1) ------------------------------------------

/** The person id behind a member's "Ask people" select on the new-event form. */
async function memberId(h: H, dm: Who, group: string, email: string): Promise<string> {
  const formPage = await text(h, `${group}/events/new`, dm);
  const id = new RegExp(`${email.split("@")[0]}\\s*<select name="req_([0-9a-f-]{36})"`).exec(
    formPage,
  )?.[1];
  if (id === undefined) throw new Error(`no request select for ${email}`);
  return id;
}

async function household(h: H) {
  const { dm: mara, group } = await setup(h);
  const david = await join(h, mara, group, "david@example.org", "view", "FULL");
  const petra = await join(h, mara, group, "petra@example.org", "view", "DETAILS");
  return {
    mara,
    group,
    david,
    petra,
    davidId: await memberId(h, mara, group, "david@example.org"),
  };
}

const act = (h: H, event: string, who: Who, path: string, fields: Record<string, string> = {}) =>
  h.app.request(`${event}/${path}`, post({ csrf: who.csrf, ...fields }, who.cookie));

it("asking someone to agree: only the parties see it until they do, then everyone does", async () => {
  const h = await harness();
  const { mara, group, david, petra, davidId } = await household(h);
  const event = await createVia(h, mara, group, { ...NIGHT, [`req_${davidId}`]: "accept" });

  expect(await text(h, event, mara)).toContain("(waiting for agreement)");
  expect(await text(h, event, mara)).toContain("david: must agree — not answered yet");
  expect((await get(h, event, petra)).status).toBe(404); // US-3: scheduled reality only
  expect(await text(h, group, petra)).not.toContain(event);
  const davidPage = await text(h, event, david);
  expect(davidPage).toContain("You're asked to agree to this.");
  // rc62: home lists it under Needs you until he answers.
  expect(await text(h, "/", david)).toContain('<strong class="attn">asks you to agree</strong>');

  expect((await act(h, event, david, "answer", { answer: "accept" })).status).toBe(303);
  expect(await text(h, "/", david)).not.toContain("asks you to agree");
  expect((await get(h, event, petra)).status).toBe(200);
  const after = await text(h, event, mara);
  expect(after).not.toContain("waiting for agreement");
  expect(after).toContain("david: must agree — agreed ✓");
  expect(after).toContain("david agreed, so it&#39;s on");
});

it("one decline turns it down; the creator sees who and can no longer withdraw", async () => {
  const h = await harness();
  const { mara, group, david, davidId } = await household(h);
  const event = await createVia(h, mara, group, { ...NIGHT, [`req_${davidId}`]: "accept" });
  expect(await text(h, event, david)).not.toContain("Withdraw");
  expect((await act(h, event, david, "answer", { answer: "decline" })).status).toBe(303);
  const page = await text(h, event, mara);
  expect(page).toContain("(declined)");
  expect(page).toMatch(/david didn&#39;t agree, so it&#39;s off/);
  expect(page).not.toContain("Withdraw");
  expect((await act(h, event, mara, "withdraw")).status).toBe(409);
});

it("the creator withdraws a proposal nobody answered", async () => {
  const h = await harness();
  const { mara, group, david, davidId } = await household(h);
  const event = await createVia(h, mara, group, { ...NIGHT, [`req_${davidId}`]: "accept" });
  expect((await act(h, event, david, "withdraw")).status).toBe(403);
  expect((await act(h, event, mara, "withdraw")).status).toBe(303);
  expect(await text(h, event, mara)).toContain("(withdrawn)");
  expect((await act(h, event, david, "answer", { answer: "accept" })).status).toBe(409);
});

it("an acknowledgment request: scheduled at once, 'seen ✓' with a time, asked again after a move", async () => {
  const h = await harness();
  const { mara, group, david, petra, davidId } = await household(h);
  const event = await createVia(h, mara, group, { ...NIGHT, [`req_${davidId}`]: "ack" });
  expect((await get(h, event, petra)).status).toBe(200); // never gates
  expect(await text(h, event, david)).toContain("You&#39;re asked to acknowledge this."); // an interpolated string: escaped
  expect(await text(h, "/", david)).toContain("asks you to say you&#39;ve seen it"); // rc62
  expect((await act(h, event, david, "acknowledge")).status).toBe(303);
  expect(await text(h, "/", david)).not.toContain("Needs you");
  expect(await text(h, event, mara)).toMatch(
    /david: please acknowledge — seen ✓ <span class="muted">\w{3} \d+ \w{3} \d\d:\d\d</,
  );
  expect((await act(h, event, david, "acknowledge")).status).toBe(400); // nothing left to acknowledge

  // A retitle doesn't nag; a move does.
  const revision = async () =>
    /name="revision" value="(\d+)"/.exec(await text(h, `${event}/edit`, mara))?.[1] ?? "";
  await h.app.request(
    event,
    post({ csrf: mara.csrf, revision: await revision(), ...NIGHT, title: "Renamed" }, mara.cookie),
  );
  expect(await text(h, event, david)).not.toContain("please look again");
  await h.app.request(
    event,
    post(
      {
        csrf: mara.csrf,
        revision: await revision(),
        ...NIGHT,
        title: "Renamed",
        start: "2101-10-20T20:00",
      },
      mara.cookie,
    ),
  );
  expect(await text(h, event, david)).toContain(
    "This changed since you last saw it — please look again.",
  );
  expect(await text(h, "/", david)).toContain("changed: look again"); // rc62
  expect(await text(h, event, mara)).toContain("david: please acknowledge — asked to look again");
});

it("a DETAILS member sees only their own request line, not everyone's", async () => {
  const h = await harness();
  const { mara, group, petra, davidId } = await household(h);
  const petraId = await memberId(h, mara, group, "petra@example.org");
  const event = await createVia(h, mara, group, {
    ...NIGHT,
    [`req_${davidId}`]: "ack",
    [`req_${petraId}`]: "ack",
  });
  const page = await text(h, event, petra);
  expect(page).toContain("petra: please acknowledge");
  expect(page).not.toContain("david: please acknowledge");
});

it("editors cancel and restore; others don't get the buttons and are refused", async () => {
  const h = await harness();
  const { mara, group, david } = await household(h);
  const event = await createVia(h, mara, group);
  expect(await text(h, event, david)).not.toContain("Cancel the event");
  expect((await act(h, event, david, "cancel")).status).toBe(403);
  expect((await act(h, event, mara, "cancel")).status).toBe(303);
  expect(await text(h, event, david)).toContain("(cancelled)");
  expect(await text(h, group, david)).toContain("(cancelled)");
  expect((await act(h, event, mara, "restore")).status).toBe(303);
  const page = await text(h, event, mara);
  expect(page).toContain("dm restored it");
  expect(page).toContain("Cancel the event");
});

it("by emailed link: David agrees with no account; acknowledgment by link too", async () => {
  const h = await harness();
  const { mara, group, davidId } = await household(h);
  const proposal = await createVia(h, mara, group, { ...NIGHT, [`req_${davidId}`]: "accept" });
  const before = h.sent.length;
  expect(await (await sendLinks(h, mara, proposal)).text()).toContain("Sent to 1 person."); // not Petra
  expect(h.sent.slice(before).map((m) => [m.to, m.subject])).toEqual([
    ["david@example.org", 'dm asks you to agree: "Session 12: the Sunken Keep"'],
  ]);
  expect(h.sent.at(-1)?.text).toContain(
    'dm proposes "Session 12: the Sunken Keep" (Thu 20 Oct, 19:00–23:00 · Europe/Prague) and asks whether you agree.',
  );
  const link = linkFor(h, "david@example.org");
  expect(await (await h.app.request(link)).text()).toContain("Do you agree?");
  expect(
    (await h.app.request("/respond", post({ t: tokenOf(link), decision: "accept" }))).status,
  ).toBe(303);
  expect(await (await h.app.request(link)).text()).toContain("It's settled.");
  expect(await text(h, proposal, mara)).toContain("david: must agree — agreed ✓");

  const fyi = await createVia(h, mara, group, {
    ...NIGHT,
    title: "Dentist",
    [`req_${davidId}`]: "ack",
  });
  await sendLinks(h, mara, fyi);
  const ackLink = linkFor(h, "david@example.org");
  expect(await (await h.app.request(ackLink)).text()).toContain("I&#39;ve seen this");
  expect((await h.app.request("/respond", post({ t: tokenOf(ackLink), ack: "on" }))).status).toBe(
    303,
  );
  expect(await text(h, fyi, mara)).toContain("david: please acknowledge — seen ✓");
});

it("lifecycle buttons require CSRF and membership", async () => {
  const h = await harness();
  const { mara, group } = await household(h);
  const event = await createVia(h, mara, group);
  const stranger = await signIn(h, "stranger@example.org");
  for (const path of [
    "answer",
    "acknowledge",
    "withdraw",
    "cancel",
    "restore",
    "proposal",
    "proposal/withdraw",
  ]) {
    expect(
      (await h.app.request(`${event}/${path}`, post({ answer: "accept" }, mara.cookie))).status,
    ).toBe(403);
    expect((await act(h, event, stranger, path, { answer: "accept" })).status).toBe(404);
  }
});

// --- change proposals: the propose tier (slice 2E-2) ----------------------------------

/** Submit the edit form as `who`, from the revision their form page carried. */
async function submitEdit(h: H, event: string, who: Who, fields: Record<string, string>) {
  const revision = /name="revision" value="(\d+)"/.exec(await text(h, `${event}/edit`, who))?.[1];
  return h.app.request(
    event,
    post({ csrf: who.csrf, revision: revision ?? "", ...fields }, who.cookie),
  );
}
const proposalIdOf = (page: string) =>
  /name="proposal" value="([0-9a-f-]{36})"/.exec(page)?.[1] ?? "";

it("a propose-tier change waits for an editor; accepted, history names both", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const ann = await join(h, dm, group, "ann@example.org", "propose", "FULL");
  const petra = await join(h, dm, group, "petra@example.org", "view", "DETAILS");
  const event = await createVia(h, dm, group);

  expect(await text(h, event, ann)).toContain("Propose a change");
  expect(await text(h, event, petra)).not.toContain("Propose a change");
  expect(await text(h, `${event}/edit`, ann)).toContain("Propose this change");
  expect((await submitEdit(h, event, ann, { ...NIGHT, location: "Bob's place" })).status).toBe(303);

  const before = await text(h, event, dm);
  expect(before).toContain("📍 Ann&#39;s place"); // nothing changed yet
  expect(before).toContain("<strong>ann</strong> proposes:");
  expect(before).toContain("<li>change the place from Ann&#39;s place to Bob&#39;s place</li>");
  expect(await text(h, event, ann)).toContain("You proposed a change — waiting");
  expect(await text(h, event, petra)).not.toContain("Proposed changes");

  const id = proposalIdOf(before);
  expect((await act(h, event, ann, "proposal", { proposal: id, decision: "accept" })).status).toBe(
    403,
  );
  expect((await act(h, event, dm, "proposal", { proposal: id, decision: "accept" })).status).toBe(
    303,
  );
  const after = await text(h, event, petra); // attribution reaches every tier (rc13)
  expect(after).toContain("📍 Bob&#39;s place");
  expect(after).toContain("dm accepted ann&#39;s change");
  expect(await text(h, event, ann)).toContain("Your change was accepted by dm.");
  expect(await text(h, event, dm)).not.toContain("Proposed changes");
});

it("the proposer is told when it is turned down, or when the event moved on first", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const ann = await join(h, dm, group, "ann@example.org", "propose", "FULL");
  const event = await createVia(h, dm, group);

  await submitEdit(h, event, ann, { ...NIGHT, location: "Bob's place" });
  expect((await submitEdit(h, event, dm, { ...NIGHT, title: "Session 12, moved" })).status).toBe(
    303,
  );
  expect(await text(h, event, dm)).not.toContain("Proposed changes");
  expect(await text(h, event, ann)).toContain("wasn&#39;t decided before the event changed");

  await submitEdit(h, event, ann, { ...NIGHT, title: "Session 12, moved", location: "Park" });
  const id = proposalIdOf(await text(h, event, dm));
  expect((await act(h, event, dm, "proposal", { proposal: id, decision: "reject" })).status).toBe(
    303,
  );
  expect(await text(h, event, ann)).toContain("Your change was turned down by dm.");
  expect(await text(h, event, dm)).toContain("📍 Ann&#39;s place");
});

it("the proposer can withdraw; view tier can't propose; cancelled events take no proposals", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const ann = await join(h, dm, group, "ann@example.org", "propose", "FULL");
  const bob = await join(h, dm, group, "bob@example.org", "view", "FULL");
  const event = await createVia(h, dm, group);

  await submitEdit(h, event, ann, { ...NIGHT, location: "Park" });
  const mine = await text(h, event, ann);
  expect(
    (await act(h, event, ann, "proposal/withdraw", { proposal: proposalIdOf(mine) })).status,
  ).toBe(303);
  expect(await text(h, event, dm)).not.toContain("Proposed changes");

  expect(await text(h, event, bob)).not.toContain("Propose a change");
  expect((await get(h, `${event}/edit`, bob)).status).toBe(403);
  expect((await submitEdit(h, event, bob, { ...NIGHT, location: "Park" })).status).toBe(403);

  await act(h, event, dm, "cancel");
  expect(await text(h, event, ann)).not.toContain("Propose a change");
  expect((await get(h, `${event}/edit`, ann)).status).toBe(409);
});

it("the edit form never shows a field the tier can't see, and saving keeps it", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const ann = await join(h, dm, group, "ann@example.org", "propose", "DETAILS");
  const carl = await join(h, dm, group, "carl@example.org", "edit", "DETAILS");
  const gran = await join(h, dm, group, "gran@example.org", "propose", "BUSY");
  const event = await createVia(h, dm, group);

  for (const who of [ann, carl]) {
    const form = await text(h, `${event}/edit`, who);
    expect(form).toContain("Ann&#39;s place");
    expect(form).not.toContain("SECRET-NOTE");
    expect(form).not.toContain('name="description"');
  }
  const busyForm = await text(h, `${event}/edit`, gran);
  expect(busyForm).not.toContain("Sunken Keep");
  expect(busyForm).not.toContain("Ann&#39;s place");

  // Carl edits the place; Ann proposes a later start and it is accepted.
  const { description: _notes, ...visible } = NIGHT;
  expect((await submitEdit(h, event, carl, { ...visible, location: "Bob's place" })).status).toBe(
    303,
  );
  await submitEdit(h, event, ann, {
    ...visible,
    location: "Bob's place",
    start: "2101-10-20T20:00",
  });
  const id = proposalIdOf(await text(h, event, dm));
  await act(h, event, dm, "proposal", { proposal: id, decision: "accept" });

  const page = written(await text(h, event, dm));
  expect(page).toContain("📍 Bob&#39;s place");
  expect(page).toContain("<p>Thu 20 Oct, 20:00");
  expect(page).toContain("SECRET-NOTE: Bob is anxious"); // the notes survived both saves
  expect(page).not.toContain("the notes");
});

it("a pending proposal is shown at the editor's own tier", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const ann = await join(h, dm, group, "ann@example.org", "propose", "FULL");
  const carl = await join(h, dm, group, "carl@example.org", "edit", "DETAILS");
  const event = await createVia(h, dm, group);

  await submitEdit(h, event, ann, {
    ...NIGHT,
    location: "Park",
    description: "SECRET-NOTE-3: bring the map",
  });
  expect(await text(h, event, dm)).toContain("SECRET-NOTE-3"); // FULL sees the whole proposal
  const page = await text(h, event, carl);
  expect(page).toContain("<li>change the place from Ann&#39;s place to Park</li>");
  expect(page).not.toContain("SECRET-NOTE");
});

// --- recurring series (slice 2E-3) ---------------------------------------------------

it("a weekly series: described in words, its next dates listed, editable as a whole", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const event = await createVia(h, dm, group, {
    ...NIGHT,
    repeat: "FREQ=WEEKLY",
    until: "2101-12-31",
  });
  const page = written(await text(h, event, dm));
  expect(page).toContain("↻ Every week, until 31 Dec 2101");
  // Each with its Skip (rc79) for whoever may change it.
  expect(page).toMatch(
    /Next:<\/p><ul><li [^>]+><span>Thu 20 Oct, 19:00–23:00<\/span><button .+?<\/li><li [^>]+><span>Thu 27 Oct, 19:00/,
  );
  expect(await text(h, group, dm)).toContain("↻ Every week, until 31 Dec 2101");

  const form = await text(h, `${event}/edit`, dm);
  expect(form).toContain('<option value="FREQ=WEEKLY" selected>');
  expect(form).toContain('name="until" value="2101-12-31"');

  // Every 2 weeks, open-ended; then back to a single event.
  expect(
    (await submitEdit(h, event, dm, { ...NIGHT, repeat: "FREQ=WEEKLY;INTERVAL=2" })).status,
  ).toBe(303);
  const after = written(await text(h, event, dm));
  expect(after).toContain("↻ Every 2 weeks");
  expect(after).toMatch(/<li id="d2101-11-03"[^>]*><span>Thu 3 Nov, 19:00/);
  expect(after).not.toContain('<li id="d2101-10-27"');
  expect(after).toContain(
    "changed how it repeats from every week, until 31 Dec 2101 to every 2 weeks",
  );
  expect((await submitEdit(h, event, dm, { ...NIGHT, repeat: "" })).status).toBe(303);
  const single = await text(h, event, dm);
  expect(single).not.toContain("↻");
  expect(single).toContain("stopped it repeating (it was every 2 weeks)");
});

it("a series is time: BUSY sees when it repeats, never what it is", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const gran = await join(h, dm, group, "gran@example.org", "view", "BUSY");
  const event = await createVia(h, dm, group, { ...NIGHT, repeat: "FREQ=MONTHLY" });
  await submitEdit(h, event, dm, { ...NIGHT, repeat: "FREQ=YEARLY" });
  const page = written(await text(h, event, gran));
  expect(page).toContain("↻ Every year");
  expect(page).toContain("<li>Fri 20 Oct, 19:00");
  expect(page).toContain("changed how it repeats from every month to every year"); // in her history too
  expect(page).not.toContain("Sunken Keep");
});

it("a rule the presets don't cover is offered as itself, and kept on save", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const event = await createVia(h, dm, group, { ...NIGHT, repeat: "FREQ=WEEKLY;BYDAY=TU,TH" });
  expect(await text(h, event, dm)).toContain("↻ Every week on Tuesday, Thursday");
  const form = await text(h, `${event}/edit`, dm);
  expect(form).toContain(
    '<option value="FREQ=WEEKLY;BYDAY=TU,TH" selected>Every week on Tuesday, Thursday</option>',
  );
  await submitEdit(h, event, dm, {
    ...NIGHT,
    title: "Renamed",
    repeat: "FREQ=WEEKLY;BYDAY=TU,TH",
  });
  const page = await text(h, event, dm);
  expect(page).toContain("Renamed");
  expect(page).toContain("↻ Every week on Tuesday, Thursday");

  // Cancelled: still says how it repeated, but lists no dates that won't happen.
  await act(h, event, dm, "cancel");
  const cancelled = await text(h, event, dm);
  expect(cancelled).toContain("↻ Every week on Tuesday, Thursday");
  expect(cancelled).not.toContain("Next:");
});

it("refuses an unsupported rule and a series that ends before it starts", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const bad = async (fields: Record<string, string>) => {
    const res = await h.app.request(
      `${group}/events`,
      post({ csrf: dm.csrf, ...NIGHT, ...fields }, dm.cookie),
    );
    expect(res.status).toBe(400);
    return res.text();
  };
  expect(await bad({ repeat: "FREQ=HOURLY" })).toContain("isn&#39;t supported");
  // Every 7th day from a Thursday, on a Tuesday: no dates, and refused without looking for one.
  expect(await bad({ repeat: "FREQ=DAILY;INTERVAL=7;BYDAY=TU" })).toContain("has no dates");
  expect(await bad({ repeat: "FREQ=WEEKLY", until: "2101-10-01" })).toContain(
    "must end after its first date",
  );
});

// --- people on an existing event (DESIGN rc15, slice 2F) ------------------------------

const addVia = (h: H, who: Who, event: string, email: string, extra = {}) =>
  h.app.request(
    `${event}/people`,
    post({ csrf: who.csrf, email, editTier: "view", visibility: "FULL", ...extra }, who.cookie),
  );

it("an editor adds someone by email: they're mailed a link, and can then sign in to it", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const event = await createVia(h, dm, group);
  const before = h.sent.length;
  const res = await addVia(h, dm, event, "Newcomer@Example.org");
  expect(res.status).toBe(303);
  expect(h.sent.slice(before).map((m) => m.to)).toEqual(["newcomer@example.org"]);
  expect(h.sent.at(-1)?.text).toMatch(/https:\/\/whendowe\.example\/respond\?t=/);

  const page = await text(h, event, dm);
  // Never signed in, so no handle: a guest name (§10 rc21) — and, to dm, who typed it, the
  // address (rc62).
  expect(page).toMatch(/<li>Guest \d{4} <span class="muted">newcomer@example.org<\/span>/);
  expect(page).toMatch(/dm added Guest \d{4}/);
  // Not in the group: joining an event is not joining its group.
  const newcomer = await signIn(h, "newcomer@example.org");
  expect((await get(h, event, newcomer)).status).toBe(200);
  expect((await get(h, group, newcomer)).status).toBe(404);
});

it("who was added is in the trail only for a tier that sees the people", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const petra = await join(h, dm, group, "petra@example.org", "view", "DETAILS");
  const event = await createVia(h, dm, group);
  expect((await addVia(h, dm, event, "secret-guest@example.org")).status).toBe(303);
  const page = await text(h, event, petra);
  expect(page).toContain("Session 12"); // she does see the event…
  expect(page).not.toContain("secret-guest"); // …but not who was added to it
  expect(page).not.toContain("Add someone by email");
});

it("only editors add or remove; the creator has no Remove button", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const ann = await join(h, dm, group, "ann@example.org", "propose", "FULL");
  const event = await createVia(h, dm, group);
  const asAnn = await text(h, event, ann);
  expect(asAnn).not.toContain("Add someone by email");
  expect(asAnn).not.toContain(">Remove<");
  expect((await addVia(h, ann, event, "x@example.org")).status).toBe(403);

  const asDm = await text(h, event, dm);
  // Remove buttons only: the Copy their link buttons (rc36) carry a person too.
  const removable = [
    ...asDm.matchAll(/name="person" value="([^"]+)" \/><button type="submit">Remove</g),
  ].map((m) => m[1]);
  expect(removable).toHaveLength(1); // Ann, not the DM
  const refused = await h.app.request(
    `${event}/people/remove`,
    post({ csrf: ann.csrf, person: removable[0] ?? "" }, ann.cookie),
  );
  expect(refused.status).toBe(403);
});

it("removing someone ends their access and their emailed link", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const event = await createVia(h, dm, group);
  await addVia(h, dm, event, "guest@example.org");
  const link = /https?:\/\/\S+\/respond\?t=\S+/.exec(h.sent.at(-1)?.text ?? "")?.[0] ?? "";
  expect((await h.app.request(new URL(link).pathname + new URL(link).search)).status).toBe(200);
  const guest = await signIn(h, "guest@example.org");

  const person =
    /name="person" value="([^"]+)" \/><button type="submit">Remove</.exec(
      await text(h, event, dm),
    )?.[1] ?? "";
  const res = await h.app.request(
    `${event}/people/remove`,
    post({ csrf: dm.csrf, person }, dm.cookie),
  );
  expect(res.status).toBe(303);
  expect((await get(h, event, guest)).status).toBe(404);
  expect((await h.app.request(new URL(link).pathname + new URL(link).search)).status).not.toBe(200);
  const after = await text(h, event, dm);
  // They signed in, but hadn't answered: the history names them as the page did (rc82).
  expect(after).toMatch(/dm removed Guest \d{4}/);
  expect(after).not.toContain("guest@example.org");
});

it("a failed mail keeps the person and says so; a resend then works at once", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const event = await createVia(h, dm, group);
  h.mailFailure.error = new MailCapReachedError({ daily: 1, monthly: 1 });
  const res = await addVia(h, dm, event, "unlucky@example.org");
  expect(res.status).toBe(503);
  expect(await res.text()).toContain("Added unlucky@example.org, but couldn&#39;t email them");
  expect(await text(h, event, dm)).toMatch(/<li>Guest \d{4}/);

  h.mailFailure.error = null;
  const before = h.sent.length;
  await h.app.request(`${event}/links`, post({ csrf: dm.csrf }, dm.cookie));
  expect(h.sent.slice(before).map((m) => m.to)).toContain("unlucky@example.org");
});

it("an organizer whose own share of mail is used is told so, not that mail is down (rc37)", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const event = await createVia(h, dm, group);
  h.mailFailure.error = new SenderShareReachedError({ daily: 1, monthly: 1 }, "day", null);
  const res = await addVia(h, dm, event, "unlucky@example.org");
  expect(res.status).toBe(503);
  expect(await res.text()).toContain(
    "Added unlucky@example.org, but couldn&#39;t email them. You&#39;ve sent as much email today as one person can. You can send more tomorrow, or copy their links to send yourself.",
  );
  await join(h, dm, group, "ann@example.org", "view", "FULL");
  const bulk = await sendLinks(h, dm, event);
  expect(bulk.status).toBe(503);
  expect(await bulk.text()).toMatch(
    /Sent to 0 people\. Couldn&#39;t send to \d+\. You&#39;ve sent as much email today as one person can\./,
  );
});

it("refuses a bad address, someone already there, a hidden tier, and no CSRF", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const event = await createVia(h, dm, group);
  expect((await addVia(h, dm, event, "not an address")).status).toBe(400);
  expect((await addVia(h, dm, event, "dm@example.org")).status).toBe(409);
  expect((await addVia(h, dm, event, "h@example.org", { visibility: "HIDDEN" })).status).toBe(400);
  expect(
    (
      await h.app.request(
        `${event}/people`,
        post({ email: "c@example.org", editTier: "view", visibility: "FULL" }, dm.cookie),
      )
    ).status,
  ).toBe(403);
});

it("in an event: your name there, and your address only if you show it (§10 rc21)", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const ann = await join(h, dm, group, "ann@example.org", "view", "FULL");
  const event = await createVia(h, dm, group);
  expect(await text(h, event, dm)).not.toContain("ann@example.org");
  expect(await text(h, `${event}/settings`, ann)).toContain(
    "You appear here as <strong>ann</strong>",
  );

  expect((await act(h, event, ann, "me", { handle: "Annie", show_email: "1" })).status).toBe(303);
  const page = await text(h, event, dm);
  expect(page).toContain('<li>Annie <span class="muted">ann@example.org</span>');
  // The group is untouched: the event's setting is the event's.
  expect(await text(h, group, dm)).not.toContain("ann@example.org");

  const forged = await h.app.request(
    `${event}/me`,
    post({ csrf: "nope", handle: "X" }, ann.cookie),
  );
  expect(forged.status).toBe(403);
  // An account needs a name: empty is refused, and changes nothing.
  const empty = await h.app.request(
    ACCOUNT_PATH,
    post({ csrf: ann.csrf, handle: " " }, ann.cookie),
  );
  expect(empty.status).toBe(400);
  expect(await text(h, group, dm)).toContain("<li>ann");
});

it("leaving and deleting: a page that says what will happen, then a POST that does it (§10 rc21)", async () => {
  const h = await harness();
  const { mara, group, david } = await household(h);
  const event = await createVia(h, mara, group);

  // David leaves: the page says so, the POST needs his token, and afterwards he's gone
  // from it and the history says he left.
  const confirm = await text(h, `${event}/leave`, david);
  expect(confirm).toContain("Your answers and notes here go");
  expect(confirm).not.toContain("deletes it");
  const forged = await h.app.request(`${event}/leave`, post({ csrf: "nope" }, david.cookie));
  expect(forged.status).toBe(403);
  expect((await act(h, event, david, "leave")).status).toBe(303);
  expect((await get(h, event, david)).status).toBe(404);
  expect(await text(h, event, mara)).toContain("david left");

  // Deleting: only editors, and not while it's still ahead and on.
  expect(await text(h, `${event}/settings`, mara)).toContain("Delete it for everyone");
  const ahead = await get(h, `${event}/delete`, mara);
  expect(ahead.status).toBe(409);
  expect(await ahead.text()).toContain("Cancel it first");
  expect((await act(h, event, mara, "cancel")).status).toBe(303);
  expect(await text(h, `${event}/delete`, mara)).toContain("This can't be undone");
  expect((await act(h, event, mara, "delete")).status).toBe(303);
  expect((await get(h, event, mara)).status).toBe(404);

  // The last editor leaving is warned that it deletes the event for the others.
  const other = await createVia(h, mara, group);
  expect(await text(h, `${other}/leave`, mara)).toContain(
    "leaving deletes it for the 2 other people",
  );
});

it("your data: a download of your own, and deleting your account behind a typed address (§10 rc21/rc22)", async () => {
  const h = await harness();
  const { mara, group, david } = await household(h);
  const event = await createVia(h, mara, group);
  await act(h, event, david, "feedback", { note: "NOTE-42 bringing snacks" });

  const exported = await get(h, "/account/export", david);
  expect(exported.headers.get("content-disposition")).toContain("attachment");
  expect(exported.headers.get("cache-control")).toBe("no-store");
  const data = JSON.stringify(await exported.json());
  expect(data).toContain("david@example.org"); // his own address, in his own file
  expect(data).toContain("NOTE-42");
  expect(data).not.toContain("dm@example.org"); // nobody else's

  const page = await text(h, "/account/delete", david);
  expect(page).toContain("a former member");
  // A wrong address deletes nothing; neither does a missing token.
  const wrong = await h.app.request(
    "/account/delete",
    post({ csrf: david.csrf, confirm: "dm@example.org" }, david.cookie),
  );
  expect(wrong.status).toBe(400);
  const forged = await h.app.request(
    "/account/delete",
    post({ csrf: "nope", confirm: "david@example.org" }, david.cookie),
  );
  expect(forged.status).toBe(403);
  expect((await get(h, event, david)).status).toBe(200);

  const asked = await h.app.request(
    "/account/delete",
    post({ csrf: david.csrf, confirm: "David@Example.org" }, david.cookie),
  );
  expect(asked.status).toBe(200);
  // It waits 7 days (§10 rc22)…
  const day =
    /will be deleted on (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) UTC/.exec(await asked.text())?.[1] ?? "";
  expect(Date.parse(`${day.replace(" ", "T")}Z`) - Date.now()).toBeGreaterThan(
    6.9 * 24 * 3600 * 1000,
  );
  // …he's signed out everywhere at once: this cookie signs nobody in…
  expect((await get(h, event, david)).status).toBe(303);
  // …and nothing changed for anyone else.
  expect(await text(h, event, mara)).toContain("NOTE-42");

  // The email names the day and carries one link. Opening it acts on nothing.
  const mail = h.sent.at(-1);
  expect(mail?.to).toBe("david@example.org");
  expect(mail?.subject).toContain(`${day} UTC`);
  const link = new URL(
    /https:\/\/whendowe\.example\/account\/deletion\?t=\S+/.exec(mail?.text ?? "")?.[0] ??
      "http://x/",
  );
  const t = link.searchParams.get("t") ?? "";
  const opened = await h.app.request(`${link.pathname}${link.search}`);
  expect(opened.headers.get("referrer-policy")).toBe("no-referrer");
  expect(await opened.text()).toContain("Keep my account");
  expect(await text(h, event, mara)).toContain("NOTE-42");

  // "Delete it now": gone, and the link is spent.
  const done = await h.app.request("/account/deletion", post({ t, do: "now" }));
  expect(done.status).toBe(200);
  expect(await done.text()).toContain("Your account is deleted");
  expect((await h.app.request("/account/deletion", post({ t, do: "keep" }))).status).toBe(400);
  // His note went with him; nothing in the history needed a stand-in for him here.
  const after = await text(h, event, mara);
  expect(after).not.toContain("david");
  expect(after).not.toContain("NOTE-42");
});

it("the 7-day wait can be undone: from the emailed link, or signed in again (§10 rc22)", async () => {
  const h = await harness();
  const { mara, group, david } = await household(h);
  const event = await createVia(h, mara, group);
  const ask = (who: Who) =>
    h.app.request(
      "/account/delete",
      post({ csrf: who.csrf, confirm: "david@example.org" }, who.cookie),
    );
  const linkIn = () =>
    new URL(
      /https?:\/\/\S+\/account\/deletion\?t=\S+/.exec(h.sent.at(-1)?.text ?? "")?.[0] ??
        "http://x/",
    ).searchParams.get("t") ?? "";

  expect((await ask(david)).status).toBe(200);
  const kept = await h.app.request("/account/deletion", post({ t: linkIn(), do: "keep" }));
  expect(await kept.text()).toContain("Your account is kept");

  // Signed in again: the same account, its events intact, and no banner.
  const back = await signIn(h, "david@example.org");
  expect(await text(h, event, back)).not.toContain("will be deleted");
  expect((await get(h, event, back)).status).toBe(200);

  // Asked again, then signed in during the wait: every page says when, with a keep button.
  // Signing in alone doesn't cancel it.
  expect((await ask(back)).status).toBe(200);
  const during = await signIn(h, "david@example.org");
  const home = await text(h, "/", during);
  expect(home).toMatch(/This account will be deleted on \d{4}-\d{2}-\d{2}/);
  expect(await text(h, "/account/delete", during)).toContain("Your account is being deleted");
  const keep = await h.app.request("/account/keep", post({ csrf: during.csrf }, during.cookie));
  expect(keep.status).toBe(303);
  expect(await text(h, "/", during)).not.toContain("will be deleted");
  // A forged keep does nothing (CSRF), and a made-up link works for nobody.
  expect((await h.app.request("/account/keep", post({ csrf: "nope" }, during.cookie))).status).toBe(
    403,
  );
  expect((await get(h, "/account/deletion?t=made-up")).status).toBe(400);
});

it("if the email can't go, the deletion still stands and the page says so (§10 rc22)", async () => {
  const h = await harness();
  const { david } = await household(h);
  h.mailFailure.error = new MailCapReachedError({ daily: 1, monthly: 1 });
  const asked = await h.app.request(
    "/account/delete",
    post({ csrf: david.csrf, confirm: "david@example.org" }, david.cookie),
  );
  h.mailFailure.error = null;
  expect(asked.status).toBe(200);
  const page = await asked.text();
  expect(page).toContain("will be deleted on");
  expect(page).toContain("We couldn't email you just now");
  const during = await signIn(h, "david@example.org");
  expect(await text(h, "/", during)).toContain("This account will be deleted on");
});

// --- retention (DESIGN §10 rc23) ----------------------------------------------------

async function retainOf(h: H, table: "canonical_event" | "person_group", path: string) {
  const id = path.split("/").at(-1) ?? "";
  const rows = await h.storage.query({
    sql:
      table === "canonical_event"
        ? "SELECT retain_days AS d, revision, updated_at FROM canonical_event WHERE id = ?"
        : "SELECT retain_days AS d FROM person_group WHERE id = ?",
    params: [id],
  });
  return rows[0];
}

it("a group's organizers choose its period; it applies to events made afterwards", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const before = await createVia(h, dm, group);
  expect(await text(h, `${group}/settings`, dm)).toContain("kept for <strong>1 year</strong>");
  const res = await h.app.request(
    `${group}/retention`,
    post({ csrf: dm.csrf, retain_days: "90" }, dm.cookie),
  );
  expect(res.status).toBe(303);
  const page = await text(h, `${group}/settings`, dm);
  expect(page).toContain("kept for <strong>3 months</strong>");
  expect(page).toContain("events already made keep theirs");
  // The form opens on the period in force, so saving it unchanged changes nothing.
  expect(page).toContain('<option value="90" selected>3 months</option>');
  expect(page).not.toContain('<option value="365" selected>');
  const after = await createVia(h, dm, group);
  expect((await retainOf(h, "canonical_event", after))?.d).toBe(90);
  // The earlier event keeps its own: its organizer might not have been able to edit it.
  expect((await retainOf(h, "canonical_event", before))?.d).toBe(365);
});

it("a member sees the group's period but can't change it", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const player = await join(h, dm, group, "player@example.org", "edit", "FULL");
  const page = await text(h, `${group}/settings`, player);
  expect(page).toContain("kept for <strong>1 year</strong>");
  expect(page).not.toContain("/retention");
  const res = await h.app.request(
    `${group}/retention`,
    post({ csrf: player.csrf, retain_days: "30" }, player.cookie),
  );
  expect(res.status).toBe(403);
  expect((await retainOf(h, "person_group", group))?.d).toBe(365);
});

it("an event's editors change its period without editing it; others can't", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const viewer = await join(h, dm, group, "viewer@example.org", "view", "FULL");
  const proposer = await join(h, dm, group, "proposer@example.org", "propose", "FULL");
  const event = await createVia(h, dm, group);
  const was = await retainOf(h, "canonical_event", event);
  const res = await h.app.request(
    `${event}/retention`,
    post({ csrf: dm.csrf, retain_days: "730" }, dm.cookie),
  );
  expect(res.status).toBe(303);
  const now = await retainOf(h, "canonical_event", event);
  expect(now?.d).toBe(730);
  // Not a change to the event: same revision, same updated_at, no history line.
  expect(now?.revision).toBe(was?.revision);
  expect(now?.updated_at).toBe(was?.updated_at);
  const trail = /<h2>History<\/h2>\s*<ul>(.*?)<\/ul>/s.exec(await text(h, event, dm))?.[1] ?? "";
  expect(trail.match(/<li>/g)).toHaveLength(1);
  expect(trail).toContain("dm created it");
  expect(await text(h, `${event}/settings`, dm)).toContain("kept for <strong>2 years</strong>");
  for (const who of [viewer, proposer]) {
    const page = await text(h, `${event}/settings`, who);
    expect(page).toContain("kept for <strong>2 years</strong>");
    expect(page).not.toContain("/retention");
    const refused = await h.app.request(
      `${event}/retention`,
      post({ csrf: who.csrf, retain_days: "30" }, who.cookie),
    );
    expect(refused.status).toBe(403);
  }
  expect((await retainOf(h, "canonical_event", event))?.d).toBe(730);
});

it("retention routes take only a listed period, with CSRF, from someone in it", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const event = await createVia(h, dm, group);
  const outsider = await signIn(h, "outsider@example.org");
  for (const path of [`${group}/retention`, `${event}/retention`]) {
    for (const days of ["0", "31", "3650", "1e3", "forever", ""]) {
      const res = await h.app.request(path, post({ csrf: dm.csrf, retain_days: days }, dm.cookie));
      expect(res.status).toBe(400);
    }
    const forged = await h.app.request(path, post({ csrf: "nope", retain_days: "30" }, dm.cookie));
    expect(forged.status).toBe(403);
    const outside = await h.app.request(
      path,
      post({ csrf: outsider.csrf, retain_days: "30" }, outsider.cookie),
    );
    expect(outside.status).toBe(404);
  }
  expect((await retainOf(h, "person_group", group))?.d).toBe(365);
  expect((await retainOf(h, "canonical_event", event))?.d).toBe(365);
});

// --- Copying someone's answer link (rc36) -----------------------------------------------

it("an editor copies a person's link instead of emailing it: fresh each time, shown once, with what it is", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const ann = await join(h, dm, group, "ann@example.org", "view", "FULL");
  const event = await createVia(h, dm, group);
  const page = await text(h, event, dm);
  expect(page).toContain(`action="${event}/people/link#people"`);
  expect(page).toContain("Copy their link");
  const annId = await offered(h, page, "ann@example.org", "Copy their link");

  const before = h.sent.length;
  const copy = () =>
    h.app.request(`${event}/people/link`, post({ csrf: dm.csrf, person: annId }, dm.cookie));
  const res = await copy();
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  const body = await res.text();
  expect(body).toContain("This link answers as ann. Send it only to ann.");
  expect(body).toContain("It works for 14 days");
  expect(body).toContain('aria-label="ann&#39;s link"');
  // rc62: back on the event, in ann's row, not on a page of its own.
  expect(body).toMatch(/<title>[^<]*Session 12/);
  expect(body.indexOf('aria-label="ann&#39;s link"')).toBeGreaterThan(body.indexOf('id="people"'));
  expect(h.sent.length).toBe(before); // copied, not mailed
  const link = /https:\/\/[^\s"<]+\/respond\?t=[A-Za-z0-9_-]+/.exec(body)?.[0] ?? "";
  const path = new URL(link).pathname + new URL(link).search;
  expect(await (await h.app.request(path)).text()).toContain("Are you coming?");

  // Again at once: no resend throttle for a copy, and the first link stops working.
  const again =
    /https:\/\/[^\s"<]+\/respond\?t=[A-Za-z0-9_-]+/.exec(await (await copy()).text())?.[0] ?? "";
  expect(again).not.toBe(link);
  expect((await h.app.request(path)).status).toBe(404);

  // Ann can't copy anyone's link, and nobody without the CSRF token can.
  expect(await text(h, event, ann)).not.toContain("Copy their link");
  expect(
    (
      await h.app.request(
        `${event}/people/link`,
        post({ csrf: ann.csrf, person: annId }, ann.cookie),
      )
    ).status,
  ).toBe(403);
  expect(
    (await h.app.request(`${event}/people/link`, post({ person: annId }, dm.cookie))).status,
  ).toBe(403);
  const refused = await h.app.request(
    `${event}/people/link`,
    post({ csrf: ann.csrf, person: annId }, ann.cookie),
  );
  expect(await refused.text()).toContain("Only people who can edit it copy links");
  // Someone not on the event, or HIDDEN from it, can't even find it.
  const ghost = await join(h, dm, group, "ghost2@example.org", "view", "HIDDEN");
  const stranger = await signIn(h, "stranger@example.org");
  for (const who of [ghost, stranger])
    expect(
      (
        await h.app.request(
          `${event}/people/link`,
          post({ csrf: who.csrf, person: annId }, who.cookie),
        )
      ).status,
    ).toBe(404);
});

it("the pages say how an answer arrived (rc42): the emailed link, or the link someone copied", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const ann = await join(h, dm, group, "ann@example.org", "view", "FULL");
  const bob = await join(h, dm, group, "bob@example.org", "view", "FULL");
  const event = await createVia(h, dm, group);

  // Signed in, an answer and a note say nothing about how they came.
  await h.app.request(
    `${event}/attendance`,
    post({ csrf: dm.csrf, attendance: "going", note: "I'll bring dice" }, dm.cookie),
  );
  const signedIn = await text(h, event, dm);
  expect(signedIn).toContain("1 going");
  expect(signedIn).not.toMatch(/emailed link<|copied for/);

  // Bob answers with the link he was mailed. Its page names nobody.
  await sendLinks(h, dm, event);
  const bobLink = linkFor(h, "bob@example.org");
  expect(await (await h.app.request(bobLink)).text()).not.toContain("gave you this link");
  await h.app.request(bobLink, post({ t: tokenOf(bobLink), attendance: "maybe" }));

  // Ann answers with a link the DM copied. Her page says who gave it to her.
  const annId = await offered(h, await text(h, event, dm), "ann@example.org", "Copy their link");
  const copied = await (
    await h.app.request(`${event}/people/link`, post({ csrf: dm.csrf, person: annId }, dm.cookie))
  ).text();
  const url = new URL(/https:\/\/[^\s"<]+\/respond\?t=[A-Za-z0-9_-]+/.exec(copied)?.[0] ?? "");
  const annLink = `${url.pathname}${url.search}`;
  expect(await (await h.app.request(annLink)).text()).toContain(
    "dm gave you this link, and your answer will say so.",
  );
  await h.app.request(
    annLink,
    post({ t: tokenOf(annLink), attendance: "going", note: "see you there" }),
  );

  // The DM, who copied it, reads "you"; Ann reads the DM's name, and "for you".
  const asDm = await text(h, event, dm);
  expect(asDm).toContain("· by the link you copied for them</span>");
  expect(asDm).toContain("· by their emailed link</span>");
  expect(asDm.match(/by the link you copied for them/g)).toHaveLength(2); // the answer and the note
  const asAnn = await text(h, event, ann);
  expect(asAnn).toContain("· by the link dm copied for you</span>");
  expect(asAnn).toContain("· by their emailed link</span>");
  expect(await text(h, event, bob)).toContain("· by your emailed link</span>");

  // Signed in, an answer says nothing extra, and replaces the label on that answer only.
  await h.app.request(
    `${event}/attendance`,
    post({ csrf: ann.csrf, attendance: "maybe" }, ann.cookie),
  );
  expect((await text(h, event, dm)).match(/by the link you copied for them/g)).toHaveLength(1);

  // Once whoever copied it is gone (erasure sets it null), the note and the link's page say "someone".
  await h.storage.batch([
    { sql: "UPDATE event_feedback SET answered_via_by = NULL", params: [] },
    { sql: "UPDATE response_token SET issued_by = NULL", params: [] },
  ]);
  expect(await text(h, event, dm)).toContain("· by the link someone copied for them</span>");
  expect(await (await h.app.request(annLink)).text()).toContain("Someone gave you this link");

  // Answers and links from before rc42 recorded nothing: no label, and the link's page still opens.
  await h.storage.batch([
    { sql: "UPDATE event_feedback SET answered_via = NULL", params: [] },
    { sql: "UPDATE event_participation SET attendance_via = NULL", params: [] },
    { sql: "UPDATE response_token SET origin = NULL", params: [] },
  ]);
  const unlabelled = await text(h, event, dm);
  expect(unlabelled).toContain("see you there");
  expect(unlabelled).not.toMatch(/emailed link<|copied for/);
  const older = await h.app.request(annLink);
  expect(older.status).toBe(200);
  expect(await older.text()).not.toContain("gave you this link");
});

it("only my own email (rc42): set from the group, a signed-in page or a mailed link; never copied", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const ann = await join(h, dm, group, "ann@example.org", "view", "FULL");
  const bob = await join(h, dm, group, "bob@example.org", "view", "FULL");

  // Ann turns her default on in the group; it is hers, so the form shows it checked to her.
  const forged = await h.app.request(
    `${group}/own-answers`,
    post({ csrf: "x", on: "1" }, ann.cookie),
  );
  expect(forged.status).toBe(403);
  await h.app.request(`${group}/own-answers`, post({ csrf: ann.csrf, on: "1" }, ann.cookie));
  const box =
    /<input type="checkbox" name="on" value="1"( checked)? \/> Only my own email answers for me on new events from this group/;
  expect(
    box.exec(
      await (await h.app.request(`${group}/settings`, { headers: { cookie: ann.cookie } })).text(),
    )?.[1],
  ).toBe(" checked");
  expect(
    box.exec(
      await (await h.app.request(`${group}/settings`, { headers: { cookie: bob.cookie } })).text(),
    )?.[1],
  ).toBeUndefined();

  // On the event made from it, the organizer sees why there's no copy for Ann.
  const event = await createVia(h, dm, group);
  const asDm = await text(h, event, dm);
  expect(asDm.split("bob")[0]).toContain("· takes answers only from their own email");
  expect(asDm.match(/>Copy their link</g)).toHaveLength(1); // Bob's only
  const idOf = (name: string) =>
    /name="person" value="([^"]+)" \/><button type="submit">Remove/.exec(
      asDm.split(name)[1] ?? "",
    )?.[1] ?? "";
  const refused = await h.app.request(
    `${event}/people/link`,
    post({ csrf: dm.csrf, person: idOf("ann") }, dm.cookie),
  );
  expect(refused.status).toBe(409);
  expect(await refused.text()).toContain(
    "takes answers only from their own email. You can still send them their link by email.",
  );

  // Bob's link is copied. Its page offers no switch, and posting one anyway is refused.
  const copied = await (
    await h.app.request(
      `${event}/people/link`,
      post({ csrf: dm.csrf, person: idOf("bob") }, dm.cookie),
    )
  ).text();
  const url = new URL(
    /https:\/\/[^\s"<]+\/respond\?t=[A-Za-z0-9_-]+/.exec(copied)?.[0] ?? "https://x/",
  );
  const copiedLink = `${url.pathname}${url.search}`;
  expect(await (await h.app.request(copiedLink)).text()).not.toContain("Only my own email");
  const fromCopy = await h.app.request(
    "/respond/own-answers",
    post({ t: tokenOf(copiedLink), on: "1" }),
  );
  expect(fromCopy.status).toBe(403);
  expect(await fromCopy.text()).toContain("Only a link sent to your own address can change that.");

  // Signed in, he turns it on: the copied link dies, and the DM sees why.
  const here =
    /<input type="checkbox" name="on" value="1"( checked)? \/> Only my own email answers for me here/;
  expect(here.exec(await text(h, `${event}/settings`, bob))?.[1]).toBeUndefined();
  expect(
    (await h.app.request(`${event}/own-answers`, post({ csrf: "x", on: "1" }, bob.cookie))).status,
  ).toBe(403);
  await h.app.request(`${event}/own-answers`, post({ csrf: bob.csrf, on: "1" }, bob.cookie));
  expect(here.exec(await text(h, `${event}/settings`, bob))?.[1]).toBe(" checked");
  expect((await h.app.request(copiedLink)).status).toBe(404);
  expect((await text(h, event, dm)).match(/takes answers only from their own email/g)).toHaveLength(
    2,
  );
  expect(await text(h, event, dm)).not.toContain(">Copy their link<");

  // Ann, from the link mailed to her, sees hers on and turns it off: her copy button returns.
  await sendLinks(h, dm, event);
  const mailed = linkFor(h, "ann@example.org");
  expect(here.exec(await (await h.app.request(mailed)).text())?.[1]).toBe(" checked");
  const off = await h.app.request("/respond/own-answers", post({ t: tokenOf(mailed) }));
  expect(off.status).toBe(303);
  expect(off.headers.get("location")).toBe(mailed);
  expect(here.exec(await (await h.app.request(mailed)).text())?.[1]).toBeUndefined();
  expect((await text(h, event, dm)).match(/>Copy their link</g)).toHaveLength(1);
  expect((await h.app.request("/respond/own-answers", post({ t: "nope", on: "1" }))).status).toBe(
    404,
  );

  // Signed in, Bob turns his off again; Ann turns her group default off.
  await h.app.request(`${event}/own-answers`, post({ csrf: bob.csrf }, bob.cookie));
  expect(here.exec(await text(h, `${event}/settings`, bob))?.[1]).toBeUndefined();
  await h.app.request(`${group}/own-answers`, post({ csrf: ann.csrf }, ann.cookie));
  expect(
    box.exec(
      await (await h.app.request(`${group}/settings`, { headers: { cookie: ann.cookie } })).text(),
    )?.[1],
  ).toBeUndefined();
});

it("verified (rc42): made so at creation or by an editor; every page says so; no copies", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const ann = await join(h, dm, group, "ann@example.org", "view", "FULL");
  await join(h, dm, group, "bob@example.org", "view", "FULL");
  const grandma = await join(h, dm, group, "grandma@example.org", "view", "BUSY");
  const LINE = "<strong>Answers here are verified:</strong> each person's own email, or signed in.";

  // The new-event form offers it; ticked, the event is verified from the start.
  const form = await (
    await h.app.request(`${group}/events/new`, { headers: { cookie: dm.cookie } })
  ).text();
  expect(form).toContain('<input type="checkbox" name="verified" />');
  const born = await createVia(h, dm, group, { ...NIGHT, verified: "on" });
  const bornPage = await text(h, born, dm);
  expect(bornPage).toContain(LINE);
  expect(bornPage).not.toContain(">Copy their link<");
  const bornSettings = await text(h, `${born}/settings`, dm);
  expect(bornSettings).not.toContain("Only my own email answers for me here");
  expect(bornSettings).not.toContain("Verify answers here");

  // An ordinary one: its editor may verify it, a viewer may not.
  const event = await createVia(h, dm, group);
  expect(await text(h, `${event}/settings`, dm)).toContain("Verify answers here");
  expect(await text(h, `${event}/settings`, ann)).not.toContain("Verify answers here");
  expect(await text(h, event, ann)).not.toContain(LINE);
  const asViewer = await h.app.request(`${event}/verify`, post({ csrf: ann.csrf }, ann.cookie));
  expect(asViewer.status).toBe(403);
  expect(await asViewer.text()).toContain("Only people who can edit it verify it.");
  expect((await h.app.request(`${event}/verify`, post({ csrf: "x" }, dm.cookie))).status).toBe(403);
  await sendLinks(h, dm, event);
  const mailed = linkFor(h, "ann@example.org");
  const done = await h.app.request(`${event}/verify`, post({ csrf: dm.csrf }, dm.cookie));
  expect(done.status).toBe(303);
  expect(done.headers.get("location")).toBe(`${event}/settings#verifying`);

  // Every page says so: the event's, for each tier that sees it, and the answer link's.
  const page = await text(h, event, ann);
  expect(page).toContain(LINE);
  expect(page).toMatch(/dm@example\.org<\/span> turned on verified answers/);
  // Even someone who sees only busy time is told, and by whom, as with a status.
  const busy = await text(h, event, grandma);
  expect(busy).toContain(LINE);
  expect(busy).toMatch(/dm(@example\.org)?(<\/span>)? turned on verified answers/);
  const answerPage = await (await h.app.request(mailed)).text();
  expect(answerPage).toContain(LINE);
  expect(answerPage).not.toContain("Only my own email answers for me here");

  // No copy button, and a copy attempt is refused.
  const asDm = await text(h, event, dm);
  expect(asDm).not.toContain(">Copy their link<");
  expect(await text(h, `${event}/settings`, dm)).not.toContain("Verify answers here");
  const annId = (await findPersonByEmail(h.storage, "ann@example.org"))?.id ?? "";
  expect(asDm).not.toContain(`name="person" value="${annId}"`);
  const copy = await h.app.request(
    `${event}/people/link`,
    post({ csrf: dm.csrf, person: annId }, dm.cookie),
  );
  expect(copy.status).toBe(409);
  expect(await copy.text()).toContain(
    "Answers here are verified, so links are only emailed, never copied.",
  );
});

it("verified (rc42): addresses shown, nobody removed, not deleted or shortened; the mail says so", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const ann = await join(h, dm, group, "ann@example.org", "view", "FULL");
  const event = await createVia(h, dm, group, {
    ...NIGHT,
    start: "2101-01-01T19:00",
    end: "2101-01-01T23:00",
  });
  const before = await text(h, event, ann);
  expect(before).not.toContain("dm@example.org");
  expect(await text(h, event, dm)).toContain(">Remove</button>");
  expect(await text(h, `${event}/settings`, dm)).toContain("Delete it for everyone");
  const annId = await offered(h, await text(h, event, dm), "ann@example.org", "Remove");
  await h.app.request(`${event}/verify`, post({ csrf: dm.csrf }, dm.cookie));

  // Her answer link's mail says that answering shows her address, and so do the pages.
  await sendLinks(h, dm, event);
  expect([...h.sent].reverse().find((m) => m.to === "ann@example.org")?.text).toContain(
    "answering shows your email address to everyone asked",
  );
  const SHOWS = "Answering shows your email address to everyone here.";
  const linked = /https:\/\/[^\s"<]+\/respond\?t=[A-Za-z0-9_-]+/.exec(
    [...h.sent].reverse().find((m) => m.to === "ann@example.org")?.text ?? "",
  )?.[0];
  const link = new URL(linked ?? "");
  expect(await text(h, `${link.pathname}${link.search}`, ann)).toContain(SHOWS);
  // Whoever verified it is shown with their address; the others once they answer (rc82).
  const asAnn = await text(h, event, ann);
  expect(asAnn).toContain("dm@example.org");
  expect(asAnn).toContain(SHOWS);
  const unanswered = await text(h, event, dm);
  expect(unanswered).not.toContain(SHOWS);
  expect(unanswered).not.toContain('<span class="muted">ann@example.org</span>');
  await h.app.request(
    `${event}/attendance`,
    post({ csrf: ann.csrf, attendance: "going" }, ann.cookie),
  );
  expect(await text(h, event, dm)).toContain('<span class="muted">ann@example.org</span>');
  expect(await text(h, event, ann)).not.toContain(SHOWS);

  // No remove buttons, and a remove is refused; no delete link, and deleting is refused.
  const asDm = await text(h, event, dm);
  expect(asDm).not.toContain(">Remove</button>");
  const settings = await text(h, `${event}/settings`, dm);
  expect(settings).not.toContain("Delete it for everyone");
  expect(settings).toContain("Answers here are verified: it can be kept longer, not shorter.");
  const remove = await h.app.request(
    `${event}/people/remove`,
    post({ csrf: dm.csrf, person: annId }, dm.cookie),
  );
  expect(remove.status).toBe(409);
  expect(await remove.text()).toContain(
    "nobody removes anyone else. People can leave by themselves.",
  );
  await h.app.request(`${event}/cancel`, post({ csrf: dm.csrf }, dm.cookie));
  const asks = await h.app.request(`${event}/delete`, { headers: { cookie: dm.cookie } });
  expect(asks.status).toBe(409);
  expect(await asks.text()).toContain(
    "it stays as the record until everyone on it agrees to remove it",
  );
  expect((await h.app.request(`${event}/delete`, post({ csrf: dm.csrf }, dm.cookie))).status).toBe(
    409,
  );
  expect((await h.app.request(event, { headers: { cookie: dm.cookie } })).status).toBe(200);

  // Kept longer, yes; shorter, no.
  const shorter = await h.app.request(
    `${event}/retention`,
    post({ csrf: dm.csrf, retain_days: "180" }, dm.cookie),
  );
  expect(shorter.status).toBe(409);
  expect(await shorter.text()).toContain("it can be kept longer but not shorter");
  expect(
    (
      await h.app.request(
        `${event}/retention`,
        post({ csrf: dm.csrf, retain_days: "730" }, dm.cookie),
      )
    ).status,
  ).toBe(303);

  // Someone added now is told in their mail that their address is shown.
  const added = await createVia(h, dm, group, { ...NIGHT, verified: "on" });
  await h.app.request(
    `${added}/people`,
    post(
      { csrf: dm.csrf, email: "newcomer@example.org", editTier: "view", visibility: "FULL" },
      dm.cookie,
    ),
  );
  const mail = [...h.sent].reverse().find((m) => m.to === "newcomer@example.org");
  expect(mail?.text).toContain(
    "Answers here are verified: they count only from your own email or signed in, and answering shows your email address to everyone asked.",
  );
});

it("receipts (rc42): one per answering POST on a verified event, to whoever it belongs to", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const ann = await join(h, dm, group, "ann@example.org", "view", "FULL");
  const grandma = await join(h, dm, group, "grandma@example.org", "view", "BUSY");
  const receipts = (to: string) =>
    h.sent.filter((m) => m.to === to && m.subject.startsWith("Your answer"));

  // Not verified: answers send nothing.
  const plain = await createVia(h, dm, group);
  await h.app.request(
    `${plain}/attendance`,
    post({ csrf: ann.csrf, attendance: "going" }, ann.cookie),
  );
  expect(receipts("ann@example.org")).toHaveLength(0);

  const event = await createVia(h, dm, group, { ...NIGHT, verified: "on" });
  // Signed in: one receipt, saying how.
  await h.app.request(
    `${event}/attendance`,
    post({ csrf: ann.csrf, attendance: "maybe" }, ann.cookie),
  );
  const signedIn = receipts("ann@example.org");
  expect(signedIn).toHaveLength(1);
  expect(signedIn[0]?.subject).toBe('Your answer to "Session 12: the Sunken Keep"');
  expect(signedIn[0]?.text).toContain("- Maybe");
  expect(signedIn[0]?.text).toContain("How: signed in as you");
  expect(signedIn[0]?.text).toMatch(/See it: https:\/\/whendowe\.example\/events\//);
  // A note: one receipt, which says a note was added and never what it says.
  await h.app.request(
    `${event}/feedback`,
    post({ csrf: ann.csrf, note: "SECRET-NOTE-42" }, ann.cookie),
  );
  expect(receipts("ann@example.org")).toHaveLength(2);
  expect(receipts("ann@example.org")[1]?.text).toContain("- You added a note");
  expect(receipts("ann@example.org")[1]?.text).not.toContain("SECRET-NOTE-42");

  // By her mailed link: opening it (GET) sends nothing; answering and a note in one POST,
  // one receipt with both.
  await sendLinks(h, dm, event);
  const link = linkFor(h, "ann@example.org");
  await h.app.request(link);
  expect(receipts("ann@example.org")).toHaveLength(2);
  await h.app.request(link, post({ t: tokenOf(link), attendance: "going", note: "SECRET-2" }));
  const byLink = receipts("ann@example.org");
  expect(byLink).toHaveLength(3);
  expect(byLink[2]?.text).toContain("- You're going\n- You added a note");
  expect(byLink[2]?.text).toContain("How: with the link emailed to you");
  expect(byLink[2]?.text).not.toContain("SECRET-2");
  // Each carries the opt-out footer, as all mail someone else could cause does.
  expect(byLink[2]?.text).toContain("You got this because an answer was given for you");

  // Someone who sees only busy time gets no title.
  await h.app.request(
    `${event}/attendance`,
    post({ csrf: grandma.csrf, attendance: "going" }, grandma.cookie),
  );
  const busy = receipts("grandma@example.org")[0];
  expect(busy?.subject).toMatch(/^Your answer \(/);
  expect(busy?.text).not.toContain("Sunken Keep");
  expect(busy?.text).toContain("An answer was given for you to an event on ");
  // Nothing went unsent, so the history says nothing about receipts.
  expect(await text(h, event, dm)).not.toContain("No receipt went to");
});

it("receipts (rc42): agreeing and acknowledging signed in send one each, too", async () => {
  const h = await harness();
  const { mara, group, david, davidId } = await household(h);
  const receipts = () =>
    h.sent.filter((m) => m.to === "david@example.org" && m.subject.startsWith("Your answer"));
  const asked = await createVia(h, mara, group, {
    ...NIGHT,
    verified: "on",
    [`req_${davidId}`]: "accept",
  });
  expect((await act(h, asked, david, "answer", { answer: "decline" })).status).toBe(303);
  expect(receipts().map((m) => m.text.includes("- You don't agree"))).toEqual([true]);
  const acked = await createVia(h, mara, group, {
    ...NIGHT,
    verified: "on",
    [`req_${davidId}`]: "ack",
  });
  expect((await act(h, acked, david, "acknowledge")).status).toBe(303);
  expect(receipts()).toHaveLength(2);
  expect(receipts()[1]?.text).toContain("- You've seen it");
  // A refused answer sends nothing.
  expect((await act(h, asked, david, "answer", { answer: "accept" })).status).toBe(409);
  expect(receipts()).toHaveLength(2);

  // By his mailed links, the same lines.
  const askedAgain = await createVia(h, mara, group, {
    ...NIGHT,
    verified: "on",
    [`req_${davidId}`]: "accept",
  });
  await sendLinks(h, mara, askedAgain);
  const agreeLink = linkFor(h, "david@example.org");
  await h.app.request(agreeLink, post({ t: tokenOf(agreeLink), decision: "accept" }));
  expect(receipts()).toHaveLength(3);
  expect(receipts()[2]?.text).toContain("- You agree\n");
  const ackAgain = await createVia(h, mara, group, {
    ...NIGHT,
    verified: "on",
    [`req_${davidId}`]: "ack",
  });
  await sendLinks(h, mara, ackAgain);
  const ackLink = linkFor(h, "david@example.org");
  await h.app.request(ackLink, post({ t: tokenOf(ackLink), ack: "on" }));
  expect(receipts()).toHaveLength(4);
  expect(receipts()[3]?.text).toContain("- You've seen it\n");
});

it("receipts (rc42): an opt-out, the cap or the provider stop one; the answer stands and the history says so", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const ann = await join(h, dm, group, "ann@example.org", "view", "FULL");
  const event = await createVia(h, dm, group, { ...NIGHT, verified: "on" });
  const receipts = () =>
    h.sent.filter((m) => m.to === "ann@example.org" && m.subject.startsWith("Your answer"));

  await suppress(h.storage, "ann@example.org", { kind: "all" }, new Date().toISOString());
  const opted = await h.app.request(
    `${event}/attendance`,
    post({ csrf: ann.csrf, attendance: "going" }, ann.cookie),
  );
  expect(opted.status).toBe(303);
  expect(receipts()).toHaveLength(0);
  await h.storage.batch([{ sql: "DELETE FROM mail_suppression", params: [] }]);

  h.mailFailure.error = new MailCapReachedError({ daily: 1, monthly: 1 });
  expect(
    (
      await h.app.request(
        `${event}/attendance`,
        post({ csrf: ann.csrf, attendance: "maybe" }, ann.cookie),
      )
    ).status,
  ).toBe(303);
  h.mailFailure.error = new Error("provider down");
  expect(
    (await h.app.request(`${event}/feedback`, post({ csrf: ann.csrf, note: "late" }, ann.cookie)))
      .status,
  ).toBe(303);
  h.mailFailure.error = null;

  // Every answer stands.
  const page = await text(h, event, dm);
  expect(page).toMatch(/ann <span class="muted">ann@example\.org<\/span>: Maybe/);
  expect(page).toContain("late");
  // And the history says which receipts didn't go, to whom and why, with the address (verified).
  expect(page).toContain("their address takes no mail from here");
  expect(page).toContain("the email limit was reached");
  expect(page).toContain("the email could not be sent");
  expect(
    page.match(
      /No receipt went to ann <span class="muted">ann@example\.org<\/span> for their answer/g,
    ),
  ).toHaveLength(3);
});

it("everyone agrees (rc42): anyone on it asks; each is emailed a link; the page and history say who", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const ann = await join(h, dm, group, "ann@example.org", "view", "FULL");
  await join(h, dm, group, "grandma@example.org", "view", "BUSY");
  const plain = await createVia(h, dm, group);
  expect(await text(h, `${plain}/settings`, ann)).not.toContain("Ask everyone to agree");
  const event = await createVia(h, dm, group, { ...NIGHT, verified: "on" });
  const page = await text(h, `${event}/settings`, ann);
  expect(page).toContain("Ask everyone to agree");
  expect(page).toContain(">Stop verifying answers<");
  expect(page).toContain(">Remove it for good<");
  // Shorter than the year it has: three choices, and not the year itself.
  const asking = page.split("Ask everyone to agree")[1]?.split("</details>")[0] ?? "";
  expect(asking.match(/<option value="\d+">/g)).toEqual([
    '<option value="30">',
    '<option value="90">',
    '<option value="180">',
  ]);
  expect(
    (await h.app.request(`${event}/ask`, post({ csrf: "x", kind: "unverify" }, ann.cookie))).status,
  ).toBe(403);
  expect(
    (await h.app.request(`${event}/ask`, post({ csrf: ann.csrf, kind: "nope" }, ann.cookie)))
      .status,
  ).toBe(400);

  // Ann, a viewer, asks: everyone else who sees it is emailed, in their tier's words.
  const before = h.sent.length;
  const asked = await h.app.request(
    `${event}/ask`,
    post({ csrf: ann.csrf, kind: "unverify" }, ann.cookie),
  );
  expect(asked.status).toBe(303);
  const mails = h.sent.slice(before);
  expect(mails.map((m) => m.to).sort()).toEqual(["dm@example.org", "grandma@example.org"]);
  const toDm = mails.find((m) => m.to === "dm@example.org");
  expect(toDm?.subject).toBe('Do you agree? "Session 12: the Sunken Keep"');
  expect(toDm?.text).toContain('asks everyone on "Session 12: the Sunken Keep"');
  expect(toDm?.text).toContain("to agree to stop verifying answers here.");
  const toGrandma = mails.find((m) => m.to === "grandma@example.org");
  expect(toGrandma?.subject).toMatch(/^Do you agree\? \(/);
  expect(toGrandma?.text).not.toContain("Sunken Keep");
  const again = await h.app.request(
    `${event}/ask`,
    post({ csrf: ann.csrf, kind: "remove" }, ann.cookie),
  );
  expect(again.status).toBe(409);
  expect(await again.text()).toContain("Everyone is already being asked something");
  // The page says so; Ann said yes by asking, and may still say no, which ends it.
  const open = await text(h, event, ann);
  expect(open).toContain(
    "asks everyone on it to agree to <strong>stop verifying answers here</strong>",
  );
  expect(open).toContain('<span class="muted">You said yes. </span>');
  expect(open).toMatch(/Waiting for: [^<]*dm/);

  // Grandma, by her emailed link (a GET writes nothing, a POST answers).
  const agreeUrl = new URL(
    /https:\/\/[^\s]+\/agree\?t=[A-Za-z0-9_-]+/.exec(toGrandma?.text ?? "")?.[0] ?? "https://x/",
  );
  const linkPath = `${agreeUrl.pathname}${agreeUrl.search}`;
  const linkPage = await (await h.app.request(linkPath)).text();
  expect(linkPage).toContain(
    "asks everyone on it to agree to <strong>stop verifying answers here</strong>",
  );
  expect(linkPage).not.toContain("Sunken Keep");
  expect(
    (await h.app.request("/agree", post({ t: agreeUrl.searchParams.get("t") ?? "" }))).status,
  ).toBe(400);
  const yes = await h.app.request(
    "/agree",
    post({ t: agreeUrl.searchParams.get("t") ?? "", answer: "yes" }),
  );
  expect(yes.status).toBe(303);
  expect(await (await h.app.request(linkPath)).text()).toContain("You said yes.");
  expect((await h.app.request("/agree", post({ t: "nope", answer: "yes" }))).status).toBe(404);

  // The DM, signed in: the last yes. Verifying is off; the history tells each step.
  const dmPage = await text(h, event, dm);
  const requestId = /name="request" value="([^"]+)"/.exec(dmPage)?.[1] ?? "";
  await h.app.request(
    `${event}/agree`,
    post({ csrf: dm.csrf, request: requestId, answer: "yes" }, dm.cookie),
  );
  const after = await text(h, event, dm);
  expect(after).not.toContain("Answers here are verified:");
  expect(await text(h, `${event}/settings`, dm)).not.toContain("Ask everyone to agree");
  expect(after).toContain("Everyone agreed to stop verifying answers here.");
  expect(after).toMatch(
    /grandma said yes to stop verifying answers here <span class="muted">· by their emailed link/,
  );
  expect(after).toMatch(/asked everyone to agree to stop verifying answers here/);
  // The asker's own yes is the asking: it isn't listed again.
  expect(after.match(/ said yes to stop verifying/g)).toHaveLength(2);
  expect(after).toContain("turned off verified answers");
});

it("everyone agrees (rc42): one no keeps it; removing for good needs everyone, then it's gone", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const ann = await join(h, dm, group, "ann@example.org", "view", "FULL");
  const event = await createVia(h, dm, group, { ...NIGHT, verified: "on" });
  const answer = async (who: Who, a: string) => {
    const requestId = /name="request" value="([^"]+)"/.exec(await text(h, event, who))?.[1] ?? "";
    return h.app.request(
      `${event}/agree`,
      post({ csrf: who.csrf, request: requestId, answer: a }, who.cookie),
    );
  };
  await h.app.request(
    `${event}/ask`,
    post({ csrf: dm.csrf, kind: "shorten", retain_days: "90" }, dm.cookie),
  );
  expect(await text(h, event, ann)).toContain("keep it for 3 months instead");
  expect((await answer(ann, "no")).status).toBe(303);
  const kept = await text(h, event, dm);
  expect(kept).toContain(
    "Not everyone agreed to keep it for 3 months instead, so it stays as it is.",
  );
  expect(kept).toContain("Answers here are verified:");
  expect(
    (
      await h.app.request(
        `${event}/ask`,
        post({ csrf: dm.csrf, kind: "shorten", retain_days: "730" }, dm.cookie),
      )
    ).status,
  ).toBe(400);

  await h.app.request(`${event}/ask`, post({ csrf: dm.csrf, kind: "remove" }, dm.cookie));
  // A no-change POST ("Pick yes or no") leaves it open.
  expect((await answer(ann, "maybe")).status).toBe(400);
  const gone = await answer(ann, "yes");
  expect(gone.status).toBe(303);
  expect(gone.headers.get("location")).toBe("/");
  expect((await h.app.request(event, { headers: { cookie: dm.cookie } })).status).toBe(404);

  // Alone on an event, asking to remove it is agreeing: it's gone, and you're sent home.
  const solo = await h.app.request(
    "/events",
    post({ csrf: dm.csrf, ...NIGHT, verified: "on" }, dm.cookie),
  );
  const soloPath = solo.headers.get("location") ?? "";
  const alone = await h.app.request(
    `${soloPath}/ask`,
    post({ csrf: dm.csrf, kind: "remove" }, dm.cookie),
  );
  expect(alone.status).toBe(303);
  expect(alone.headers.get("location")).toBe("/");
  expect((await h.app.request(soloPath, { headers: { cookie: dm.cookie } })).status).toBe(404);
});

it("a group's organizers make its new events verified; a member sees that, and can't change it (rc42)", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const ann = await join(h, dm, group, "ann@example.org", "view", "FULL");
  const asAnn = async () =>
    (await h.app.request(`${group}/settings`, { headers: { cookie: ann.cookie } })).text();
  expect(await asAnn()).toContain(
    "New events in this group aren't verified unless whoever makes one says so.",
  );
  expect(await asAnn()).not.toContain(`action="${group}/verified`);
  const refused = await h.app.request(
    `${group}/verified`,
    post({ csrf: ann.csrf, on: "1" }, ann.cookie),
  );
  expect(refused.status).toBe(403);
  expect(
    (await h.app.request(`${group}/verified`, post({ csrf: "x", on: "1" }, dm.cookie))).status,
  ).toBe(403);

  await h.app.request(`${group}/verified`, post({ csrf: dm.csrf, on: "1" }, dm.cookie));
  expect(await asAnn()).toContain("New events in this group are verified");
  const box =
    /<input type="checkbox" name="on" value="1"( checked)? \/> Verify answers on new events/;
  expect(
    box.exec(
      await (await h.app.request(`${group}/settings`, { headers: { cookie: dm.cookie } })).text(),
    )?.[1],
  ).toBe(" checked");
  // The new-event form says so instead of asking; the event is verified however it's sent.
  const form = await (
    await h.app.request(`${group}/events/new`, { headers: { cookie: dm.cookie } })
  ).text();
  expect(form).toContain("Events from this group are verified");
  expect(form).not.toContain('name="verified"');
  expect(await text(h, await createVia(h, dm, group), dm)).toContain("Answers here are verified");
  // Off again: new events are ordinary.
  await h.app.request(`${group}/verified`, post({ csrf: dm.csrf }, dm.cookie));
  expect(await text(h, await createVia(h, dm, group), dm)).not.toContain(
    "Answers here are verified",
  );
});

it("a cancelled event offers no link to copy; someone not on it gets none; HIDDEN has no button", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  await join(h, dm, group, "ann@example.org", "view", "FULL");
  await join(h, dm, group, "ghost@example.org", "view", "HIDDEN");
  const event = await createVia(h, dm, group);
  const annId = /name="person" value="([^"]+)" \/><button type="submit">Copy their link/.exec(
    await text(h, event, dm),
  )?.[1];
  const stranger = await h.app.request(
    `${event}/people/link`,
    post({ csrf: dm.csrf, person: "nobody" }, dm.cookie),
  );
  // Ann has a button; the HIDDEN member, who can't see the event at all, has none.
  expect((await text(h, event, dm)).match(/>Copy their link</g)).toHaveLength(1);
  expect(stranger.status).toBe(409);
  expect(await stranger.text()).toContain("They have nothing to answer here.");
  await h.app.request(`${event}/cancel`, post({ csrf: dm.csrf }, dm.cookie));
  expect(await text(h, event, dm)).not.toContain("Copy their link");
  expect(
    (
      await h.app.request(
        `${event}/people/link`,
        post({ csrf: dm.csrf, person: annId ?? "" }, dm.cookie),
      )
    ).status,
  ).toBe(409);
});

// --- Capabilities (DESIGN §10 rc43): `verify` ------------------------------------------

const GRANTED: CapabilityConfig = { default: "granted", operators: [] };
// As the page has it: the line is escaped like any text.
const OFF = "Turning verifying on isn&#39;t available to this account.";

it("without `verify`: every way to turn verifying on is disabled with its line, and refused", async () => {
  const h = await harness(GRANTED);
  const { dm, group } = await setup(h);
  const ann = await join(h, dm, group, "ann@example.org", "edit", "FULL");
  const form = await (
    await h.app.request(`${group}/events/new`, { headers: { cookie: dm.cookie } })
  ).text();
  expect(form).toContain('<input type="checkbox" name="verified" disabled />');
  expect(form).toContain(OFF);
  const ask = await h.app.request(
    `${group}/events`,
    post({ csrf: dm.csrf, ...NIGHT, verified: "on" }, dm.cookie),
  );
  expect(ask.status).toBe(403);
  expect(await ask.text()).toContain(OFF);
  const poll = await h.app.request(
    `${group}/polls`,
    post(
      {
        csrf: dm.csrf,
        title: "Q",
        tzid: "UTC",
        start_0: "2101-11-21T10:00",
        end_0: "2101-11-21T11:00",
        verified: "on",
      },
      dm.cookie,
    ),
  );
  expect(poll.status).toBe(403);
  expect(
    await (await h.app.request("/polls/new", { headers: { cookie: dm.cookie } })).text(),
  ).toContain(OFF);

  // An event made without it: its editor sees the button disabled; a POST is refused.
  const event = await createVia(h, dm, group);
  const page = await text(h, `${event}/settings`, dm);
  expect(page).toContain('<button type="button" disabled>Verify answers here</button>');
  expect(page).toContain(OFF);
  const verify = await h.app.request(`${event}/verify`, post({ csrf: dm.csrf }, dm.cookie));
  expect(verify.status).toBe(403);
  expect(await text(h, event, dm)).not.toContain("Answers here are verified:");

  // The group default: disabled for an organizer without it, refused when posted.
  const settings = await text(h, `${group}/settings`, dm);
  expect(settings).toContain(
    '<input type="checkbox" name="on" disabled /> Verify answers on new events',
  );
  expect(
    (await h.app.request(`${group}/verified`, post({ csrf: dm.csrf, on: "1" }, dm.cookie))).status,
  ).toBe(403);
  // Ann can't either.
  expect(
    (await h.app.request(`${event}/verify`, post({ csrf: ann.csrf }, ann.cookie))).status,
  ).toBe(403);
});

// --- Capabilities (DESIGN §10 rc43): `long_history` ------------------------------------

const OLDER = "History older than 90 days isn&#39;t available to this account.";
const DAY_MS = 86_400_000;

it("without `long_history` an event's history shows 90 days; older entries are hidden, not gone", async () => {
  const h = await harness(GRANTED);
  const { dm, group } = await setup(h);
  const event = await createVia(h, dm, group);
  const id = event.split("/").at(-1) ?? "";
  // Created 91 days ago, as far as the history knows.
  const backdate = (days: number) =>
    h.storage.batch([
      {
        sql: "UPDATE change_log SET created_at = ? WHERE canonical_event_id = ? AND revision = 1",
        params: [new Date(Date.now() - days * DAY_MS).toISOString(), id],
      },
    ]);
  expect(await text(h, event, dm)).toContain("created it");
  expect(await text(h, event, dm)).not.toContain(OLDER);
  await backdate(91);
  const old = await text(h, event, dm);
  expect(old).not.toContain("created it");
  expect(old).toContain(OLDER);
  await backdate(89);
  expect(await text(h, event, dm)).toContain("created it");

  // Granted, all of it shows again: hiding never removed anything.
  await backdate(91);
  const dmId = (await findPersonByEmail(h.storage, "dm@example.org"))?.id ?? "";
  await grantCapability(h.storage, {
    email: "dm@example.org",
    capability: "long_history",
    actorId: dmId,
    now: new Date().toISOString(),
  });
  const all = await text(h, event, dm);
  expect(all).toContain("created it");
  expect(all).not.toContain(OLDER);
});

it("with the default `all` an event's history is never cut", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const event = await createVia(h, dm, group);
  await h.storage.batch([
    {
      sql: "UPDATE change_log SET created_at = ? WHERE canonical_event_id = ?",
      params: [new Date(Date.now() - 400 * DAY_MS).toISOString(), event.split("/").at(-1) ?? ""],
    },
  ]);
  const page = await text(h, event, dm);
  expect(page).toContain("created it");
  expect(page).not.toContain(OLDER);
});

it("with `verify`: the controls work; taking part in a verified event needs nothing", async () => {
  const h = await harness(GRANTED);
  const { dm, group } = await setup(h);
  const ann = await join(h, dm, group, "ann@example.org", "view", "FULL");
  const dmId = (await findPersonByEmail(h.storage, "dm@example.org"))?.id ?? "";
  await grantCapability(h.storage, {
    email: "dm@example.org",
    capability: "verify",
    actorId: dmId,
    now: new Date().toISOString(),
  });
  const form = await (
    await h.app.request(`${group}/events/new`, { headers: { cookie: dm.cookie } })
  ).text();
  expect(form).toContain('<input type="checkbox" name="verified" />');
  expect(form).not.toContain(OFF);
  const event = await createVia(h, dm, group, { ...NIGHT, verified: "on" });
  expect(await text(h, event, dm)).toContain("Answers here are verified:");
  // Ann, without it, answers, and asks everyone to agree: participating is never gated.
  expect(
    (
      await h.app.request(
        `${event}/attendance`,
        post({ csrf: ann.csrf, attendance: "going" }, ann.cookie),
      )
    ).status,
  ).toBe(303);
  expect(
    (await h.app.request(`${event}/ask`, post({ csrf: ann.csrf, kind: "unverify" }, ann.cookie)))
      .status,
  ).toBe(303);

  // The group default set by the DM verifies an event Ann makes, though she can't herself.
  await h.app.request(`${group}/verified`, post({ csrf: dm.csrf, on: "1" }, dm.cookie));
  const annGroup = await join(h, dm, group, "bea@example.org", "edit", "FULL");
  const fromDefault = await createVia(h, annGroup, group);
  expect(await text(h, fromDefault, annGroup)).toContain("Answers here are verified:");
  // Revoked, what is verified stays verified; turning the default off is still the organizer's.
  await h.storage.batch([{ sql: "DELETE FROM account_capability", params: [] }]);
  expect(await text(h, event, dm)).toContain("Answers here are verified:");
  expect(
    (await h.app.request(`${group}/verified`, post({ csrf: dm.csrf }, dm.cookie))).status,
  ).toBe(303);
});

it("mail that stops (rc51): a verified event of two says so in its history, to both, never which opt-out", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const ann = await join(h, dm, group, "ann@example.org", "view", "FULL");
  const event = await createVia(h, dm, group, { ...NIGHT, verified: "on" });
  const plain = await createVia(h, dm, group, NIGHT);
  const dmId = (await findPersonByEmail(h.storage, "dm@example.org"))?.id ?? "";
  const asked = () =>
    h.sent.filter((m) => m.to === "ann@example.org" && m.subject.startsWith("Are you coming"));

  await suppress(
    h.storage,
    "ann@example.org",
    { kind: "person", id: dmId },
    new Date().toISOString(),
  );
  await sendLinks(h, dm, event);
  await sendLinks(h, dm, plain);
  expect(asked()).toHaveLength(0);
  for (const viewer of [dm, ann]) {
    const page = await text(h, event, viewer);
    expect(page).toContain("ann stopped emails about this.");
    expect(page).toContain(
      "An answer link to ann didn&#39;t go out: ann isn&#39;t receiving email about this.",
    );
  }
  // Not verified: the opt-out stays silent, as everywhere else (rc24).
  expect(await text(h, plain, dm)).not.toContain("emails about this");

  // Taking it back from the account page is recorded too.
  const back = await h.app.request(
    EMAIL_AGAIN_PATH,
    post({ csrf: ann.csrf, scope: "person", scope_id: dmId }, ann.cookie),
  );
  expect(back.status).toBe(303);
  expect(await text(h, event, dm)).toContain("ann gets emails about this again.");
  // Once Ann has left, the lines stay, and say "someone who has left".
  expect((await act(h, event, ann, "leave")).status).toBe(303);
  expect(await text(h, event, dm)).toContain("Someone who has left gets emails about this again.");
});

it("mail that stops (rc51): the other of two sees it on the name, and Copy link instead of email", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const ann = await join(h, dm, group, "ann@example.org", "view", "FULL");
  const event = await createVia(h, dm, group, { ...NIGHT, verified: "on" });
  const plain = await createVia(h, dm, group, NIGHT);
  const groupId = group.split("/").at(-1) ?? "";
  const q = "(&#39;|')";
  const line = new RegExp(`ann isn${q}t receiving email about this`);
  const url = `https://whendowe.example${event}`;
  const box = `<textarea class="paste wide" rows="1" readonly aria-label="Link to this page">${url}</textarea>`;

  expect(await text(h, event, dm)).toContain("Email everyone a link");
  expect(await text(h, event, dm)).not.toMatch(line);

  await suppress(
    h.storage,
    "ann@example.org",
    { kind: "group", id: groupId },
    new Date().toISOString(),
    { prefersLinks: true },
  );
  const page = await text(h, event, dm);
  expect(page).toMatch(
    new RegExp(`ann isn${q}t receiving email about this, and asked for the link instead\\.`),
  );
  // The plain address: no token, nothing but the event's own path.
  expect(page).toContain(box);
  expect(page).not.toContain("Email everyone a link");
  // On her name only: the viewer's own row says nothing.
  expect(page.match(/receiving email about this/g)).toHaveLength(1);
  // Ann's own page has nothing to say about her; an event that isn't verified, nothing at all.
  expect(await text(h, event, ann)).not.toMatch(/receiving email about this/);
  expect(await text(h, plain, dm)).not.toMatch(line);
  expect(await text(h, plain, dm)).toContain("Email everyone a link");

  // Opened signed out, it asks Ann to sign in and comes back; her answer there is signed in.
  const asked = await get(h, event);
  expect(asked.headers.get("location")).toBe(`${SIGN_IN_PATH}?next=${encodeURIComponent(event)}`);
  await h.app.request(SIGN_IN_PATH, post({ email: "ann@example.org", next: event }));
  const t =
    new URL(/https?:\/\/\S+/.exec(h.sent.at(-1)?.text ?? "")?.[0] ?? "").searchParams.get("t") ??
    "";
  const confirmed = await h.app.request(CONFIRM_PATH, post({ t }));
  expect(confirmed.headers.get("location")).toBe(event);
  const cookie = (confirmed.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  const answered = await h.app.request(
    `${event}/attendance`,
    post({ csrf: await csrfOf(h, cookie), attendance: "going" }, cookie),
  );
  expect(answered.status).toBe(303);
  const via = await h.storage.query({
    sql: `SELECT ep.attendance_via FROM event_participation ep JOIN person p ON p.id = ep.person_id
          WHERE p.email = ? AND ep.canonical_event_id = ?`,
    params: ["ann@example.org", event.split("/").at(-1) ?? ""],
  });
  expect(via).toEqual([{ attendance_via: "session" }]);

  // Started again, the line goes and email is offered again.
  await undoOptOut(h.storage, "ann@example.org", "group", groupId, new Date().toISOString());
  expect(await text(h, event, dm)).not.toMatch(line);
  expect(await text(h, event, dm)).toContain("Email everyone a link");
});

it("rc53: a change taken in from Google says so in the history", async () => {
  const h = await harness();
  const { dm, group } = await setup(h);
  const event = await createVia(h, dm, group);
  const dmId = (await findPersonByEmail(h.storage, "dm@example.org"))?.id ?? "";
  const access = await findEventForParticipant(h.storage, event.split("/").at(-1) ?? "", dmId);
  if (access === null) throw new Error("access");
  await h.storage.batch(
    fieldEditStatements({
      eventId: access.event.id,
      expected: access.event.revision,
      fields: { ...access.event, location: "The park" },
      change: { location: { before: access.event.location, after: "The park" } },
      actorId: dmId,
      now: new Date().toISOString(),
      source: "inbound_sync",
    }),
  );
  const page = await text(h, event, dm);
  expect(page).toContain("dm changed it in Google");
  expect(page).toContain("The park");
});
