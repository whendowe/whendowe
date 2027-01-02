// SPDX-License-Identifier: AGPL-3.0-or-later

import { mkdirSync, writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import { createClient } from "@libsql/client";
import { Hono } from "hono";
import { CONNECT_PATH, CONTINUE_PATH, KEY_PATH } from "../../src/app-api/contract.js";
import { createTokenCipher } from "../../src/crypto/tokens.js";
import { sqliteStoragePort } from "../../src/db/sqlite.js";
import { approve, nameCurator } from "../../src/following/directory.js";
import type { PublicResponse } from "../../src/following/fetch.js";
import { claimFound } from "../../src/following/organizer.js";
import { HOLD_MS, runDueHeld } from "../../src/held.js";
import type { MailMessage } from "../../src/mail/port.js";
import { createPkcePair } from "../../src/oauth/pkce.js";
import { acceptInvite } from "../../src/people/invite.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import {
  acceptPlan,
  createPollThread,
  listPlans,
  questionThreadStatements,
} from "../../src/plans/plan.js";
import { issueShareLink } from "../../src/plans/share.js";
import { findThreadForMember } from "../../src/plans/thread.js";
import { createApp, heldRunners } from "../../src/web/app.js";
import { failedPage } from "../../src/web/failed-page.js";
import { ACCOUNT_PATH, PROBLEM_PATH } from "../../src/web/layout.js";
import { CONFIRM_PATH, SIGN_IN_PATH, SWITCH_PATH } from "../../src/web/routes/auth.js";
import { CURATE_PATH, DIRECTORY_PATH } from "../../src/web/routes/directory.js";
import { NEW_IN_WHATS_ON } from "../../src/web/routes/events.js";
import { FOLLOWING_PATH } from "../../src/web/routes/following.js";
import { GROUPS_PATH } from "../../src/web/routes/groups.js";
import { OPERATOR_PATH } from "../../src/web/routes/operator.js";
import { ORGANIZE_PATH } from "../../src/web/routes/organize.js";
import { PLANS_PATH } from "../../src/web/routes/plans.js";
import { SAVE_PATH } from "../../src/web/routes/save.js";
import { SHARE_PATH } from "../../src/web/routes/share.js";
import { sheetPath, WHATS_ON_PATH, WHATS_ON_VIEW } from "../../src/web/routes/whats-on.js";
import type { AppEnv } from "../../src/web/session.js";
import { loadMigrationSql } from "../conftest.js";

// Renders the pages the browser tier drives (DESIGN §9 rc16) through the app itself —
// the same in-process harness as the route tests: in-memory storage, a signed-in
// person, a fixed clock — and writes them out as files for Playwright to open.
// Example data only: the screenshots made from these are committed to a public repo.

const NOW = "2026-10-24T08:00:00.000Z";
const OUT = new URL("./.pages/", import.meta.url);

// A fixed test key: example data only.
const cipher = await createTokenCipher([{ id: 1, material: `${"A".repeat(43)}=` }], 1);
const client = createClient({ url: ":memory:" });
for (const sql of await loadMigrationSql()) await client.executeMultiple(sql);
const sent: MailMessage[] = [];
const app = createApp({
  auth: {
    storage: sqliteStoragePort(client),
    mail: {
      send: (m) => {
        sent.push(m);
        return Promise.resolve();
      },
    },
    publicBaseUrl: "https://whendowe.example",
    secureCookies: false,
    now: () => NOW,
    // Calendar feed links (rc34), and what a report carries (rc77).
    feedCipher: cipher,
  },
  // Followed calendars (rc56): an example server, so following one fetches it at once.
  publicGet: (url) => Promise.resolve(followedAnswer(url)),
});

/** What the example calendars answer: two calendars, and a page that isn't one. */
function followedAnswer(url: string): PublicResponse {
  const event = (uid: string, start: string, end: string, title: string, where: string) => [
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTART;TZID=Europe/Prague:${start}`,
    `DTEND;TZID=Europe/Prague:${end}`,
    `SUMMARY:${title}`,
    `LOCATION:${where}`,
    "END:VEVENT",
  ];
  const calendar = (name: string, events: string[][]) =>
    [
      "BEGIN:VCALENDAR",
      `X-WR-CALNAME:${name}`,
      "X-WR-TIMEZONE:Europe/Prague",
      ...events.flat(),
      "END:VCALENDAR",
    ].join("\r\n");
  const text = url.includes("lindy")
    ? calendar("Lindy Hop Club", [
        event("social", "20261030T200000", "20261030T235900", "Friday social", "Old Mill"),
        event("class", "20261103T190000", "20261103T203000", "Beginners' class", "Studio 2"),
      ])
    : url.includes("climb")
      ? calendar("Boulder hall", [
          event("meet", "20261031T100000", "20261031T130000", "Saturday meet", "Boulder hall"),
        ])
      : url.includes("games")
        ? calendar("Board game café", [
            event("night", "20261029T180000", "20261029T230000", "Game night", "The Meeple"),
          ])
        : url.includes("festival")
          ? // rc72 C2: a day with more than three on it, and one on two days.
            calendar("Autumn festival", [
              event("talk", "20261112T100000", "20261112T110000", "Talk", "Hall"),
              event("lunch", "20261112T120000", "20261112T130000", "Lunch", "Yard"),
              event("workshop", "20261112T150000", "20261112T160000", "Workshop", "Hall"),
              event("panel", "20261112T170000", "20261112T180000", "Panel", "Hall"),
              event("concert", "20261112T200000", "20261112T220000", "Concert", "Yard"),
              event("walk", "20261113T220000", "20261114T020000", "Night walk", "Gate"),
            ])
          : "<!doctype html><title>Not a calendar</title>";
  return {
    status: 200,
    header: () => null,
    body: {
      getReader: () => {
        const chunks = [new TextEncoder().encode(text)];
        return {
          read: () => {
            const value = chunks.shift();
            return Promise.resolve(value === undefined ? { done: true } : { done: false, value });
          },
          cancel: () => Promise.resolve(),
        };
      },
    },
  };
}

const post = (fields: Record<string, string>, cookie?: string): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded", ...(cookie ? { cookie } : {}) },
  body: new URLSearchParams(fields).toString(),
});

function must(value: string | null | undefined, what: string): string {
  if (value === null || value === undefined || value === "") throw new Error(`no ${what}`);
  return value;
}

/** Sign this "browser" in as one more account (DESIGN §13 rc18); returns its cookie. */
async function signIn(email: string, cookie?: string): Promise<string> {
  await app.request(SIGN_IN_PATH, post({ email }, cookie));
  const link = must(/https?:\/\/\S+/.exec(sent.at(-1)?.text ?? "")?.[0], "sign-in link");
  const token = must(new URL(link).searchParams.get("t"), "sign-in token");
  const confirmed = await app.request(CONFIRM_PATH, post({ t: token }, cookie));
  const signedIn = must(confirmed.headers.get("set-cookie")?.split(";")[0], "session cookie");
  // Everyone chooses the name others see (DESIGN §10 rc21): here, the part before @.
  const page = await (await app.request("/", { headers: { cookie: signedIn } })).text();
  const token2 = must(/name="csrf" value="([^"]+)"/.exec(page)?.[1], "CSRF token");
  await app.request(
    ACCOUNT_PATH,
    post({ csrf: token2, handle: email.split("@")[0] ?? "" }, signedIn),
  );
  return signedIn;
}

/**
 * rc68: an example picture, drawn here, not a photo of anyone: a head and shoulders in two
 * tones on a ground, 128 px square, as a PNG.
 */
function examplePicture(): Uint8Array {
  const size = 128;
  const rows: number[] = [];
  for (let y = 0; y < size; y += 1) {
    rows.push(0);
    for (let x = 0; x < size; x += 1) {
      const head = (x - 64) ** 2 + (y - 52) ** 2 < 24 ** 2;
      const shoulders = (x - 64) ** 2 / 46 ** 2 + (y - 128) ** 2 / 44 ** 2 < 1;
      rows.push(...(head ? [242, 196, 160] : shoulders ? [47, 107, 74] : [242, 179, 61]));
    }
  }
  const chunk = (type: string, data: Uint8Array) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Uint8Array.from(rows))),
    chunk("IEND", new Uint8Array(0)),
  ]);
}

/**
 * rc68: the account in use uploads the example picture on its account page, as anyone
 * would. The pages link it at /picture/<id>, which a page opened as a file asks for at
 * file:///picture/<id>; the bytes as served are written beside the pages, under that id,
 * for the fixture to answer with (fixtures.ts).
 */
async function uploadPicture(cookie: string): Promise<void> {
  const page = await (await app.request("/", { headers: { cookie } })).text();
  const form = new FormData();
  form.set("csrf", must(/name="csrf" value="([^"]+)"/.exec(page)?.[1], "CSRF token"));
  form.set("picture", new File([examplePicture()], "lea.png", { type: "image/png" }));
  const res = await app.request(`${ACCOUNT_PATH}/picture`, {
    method: "POST",
    headers: { cookie },
    body: form,
  });
  if (res.status !== 303) throw new Error(`the picture upload answered ${res.status}`);
  const after = await (await app.request("/", { headers: { cookie } })).text();
  const id = must(/<img src="\/picture\/([A-Za-z0-9_-]{22})"/.exec(after)?.[1], "picture id");
  const served = await app.request(`/picture/${id}`);
  mkdirSync(new URL("picture/", OUT), { recursive: true });
  writeFileSync(new URL(`picture/${id}`, OUT), Buffer.from(await served.arrayBuffer()));
}

// Three accounts on this browser, so the header's menu has someone to switch to; the
// DM, signed in last, is the one in use. Lea has a picture (rc68); the DM has none, so
// most pages' header is the initial and the menu shows both.
const withLea = await signIn("lea@example.org", await signIn("dm.work@example.org"));
await uploadPicture(withLea);
const cookie = await signIn("dm@example.org", withLea);
const home = await (await app.request("/", { headers: { cookie } })).text();
const csrf = must(/name="csrf" value="([^"]+)"/.exec(home)?.[1], "CSRF token");

const created = await app.request(GROUPS_PATH, post({ csrf, name: "Thursday Table" }, cookie));
const group = must(created.headers.get("location"), "group location");
const evening = await app.request(
  `${group}/events`,
  post(
    {
      csrf,
      title: "Session 14",
      location: "Martin's place",
      start: "2026-10-30T19:00",
      end: "2026-10-30T22:00",
      tzid: "Europe/Prague",
    },
    cookie,
  ),
);
const event = must(evening.headers.get("location"), "event location");

// Plans (DESIGN §10 rc19): a game table of three, where the DM decides, with Lea's
// answer to the DM's plan on the table; and a pair planning week-long stretches.
const asPost = (fields: Record<string, string | string[]>, c: string): RequestInit => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) for (const x of [v].flat()) body.append(k, x);
  return {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie: c },
    body: body.toString(),
  };
};
const csrfOf = async (c: string) =>
  must(
    /name="csrf" value="([^"]+)"/.exec(
      await (await app.request("/", { headers: { cookie: c } })).text(),
    )?.[1],
    "CSRF token",
  );
async function startThread(c: string, name: string, emails: string[]): Promise<string> {
  const res = await app.request(
    PLANS_PATH,
    asPost({ csrf: await csrfOf(c), name, tzid: "Europe/Prague", email: emails }, c),
  );
  return must(res.headers.get("location"), "thread location");
}
async function draw(
  c: string,
  thread: string,
  events: Record<string, string | string[]>[],
  from?: string,
): Promise<void> {
  const token = await csrfOf(c);
  await app.request(
    `${thread}/drafts`,
    asPost({ csrf: token, ...(from === undefined ? {} : { from }) }, c),
  );
  for (const e of events)
    await app.request(`${thread}/draft/events`, asPost({ csrf: token, ...e }, c));
}
async function send(c: string, thread: string, name: string, message: string): Promise<string> {
  const res = await app.request(
    `${thread}/draft/details`,
    asPost({ csrf: await csrfOf(c), name, message, after: "send" }, c),
  );
  return must(res.headers.get("location"), "plan location").replace("?sent=1", "");
}
const session = (title: string, day: string, start = "19:00", length = "240") => ({
  title,
  kind: "time",
  day,
  start,
  length,
});
// Someone added by address is a guest until they answer or choose a name there (rc82), and a
// guest's name comes from random ids, which a screenshot must not (guests are covered by the
// route tests). So Cat signs in, in a browser of her own, and she and Lea each choose theirs.
const nameThere = async (c: string, thread: string, handle: string) =>
  app.request(`${thread}/me`, asPost({ csrf: await csrfOf(c), handle }, c));
const catCookie = await signIn("cat@example.org");
const table = await startThread(cookie, "Thursday Table", ["lea@example.org", "cat@example.org"]);
await nameThere(catCookie, table, "cat");
await draw(cookie, table, [
  session("Session 15", "2026-11-05"),
  session("Session 16", "2026-11-19"),
  session("Session 17", "2026-12-03"),
]);
const planA = await send(cookie, table, "Every other Thursday", "Same as before, to Christmas.");

const leaCookie = await (async () => {
  const h = await (await app.request("/", { headers: { cookie } })).text();
  const lea = must(
    /name="session" value="([^"]+)" \/>\s*<input type="hidden" name="back"[^>]*>(?:(?!<\/form>)[\s\S])*?<button type="submit">Switch<span class="wd-sr"> to lea@/.exec(
      h,
    )?.[1],
    "Lea's session",
  );
  const sw = await app.request(
    SWITCH_PATH,
    post(
      { csrf: must(/name="csrf" value="([^"]+)"/.exec(h)?.[1], "csrf"), session: lea, back: "/" },
      cookie,
    ),
  );
  return must(sw.headers.get("set-cookie")?.split(";")[0], "Lea's cookie");
})();
// Lea answers: the 19th moves a week, and a Saturday session is new.
await app.request(
  `${table}/drafts`,
  asPost(
    { csrf: await csrfOf(leaCookie), from: must(planA.split("/p/")[1], "plan id") },
    leaCookie,
  ),
);
const leaDraft = await (
  await app.request(`${table}/draft`, { headers: { cookie: leaCookie } })
).text();
const moved = must(
  /draft\?e=([0-9a-f-]+)#w-[^"]*" data-sid="[^"]+" data-kind="plan"[^>]*aria-label="Thu 19 Nov/.exec(
    leaDraft,
  )?.[1],
  "the 19th",
);
await app.request(
  `${table}/draft/events/${moved}`,
  asPost({ csrf: await csrfOf(leaCookie), ...session("Session 16", "2026-11-26") }, leaCookie),
);
await app.request(
  `${table}/draft/events`,
  asPost(
    { csrf: await csrfOf(leaCookie), ...session("Session 18", "2026-12-12", "15:00", "360") },
    leaCookie,
  ),
);
const planB = await send(leaCookie, table, "", "I'm away on the 19th.");

const kid = await startThread(cookie, "Kiddo's weeks", ["lea@example.org"]);
await nameThere(leaCookie, kid, "lea");
await app.request(`${kid}/drafts`, asPost({ csrf: await csrfOf(cookie) }, cookie));
const ids = [
  ...(
    await (
      await app.request(`${kid}/draft?add=2026-11-02&kind=days`, { headers: { cookie } })
    ).text()
  ).matchAll(/name="who" value="([^"]+)" \/> ([^<]+)<\/label>/g),
];
const who = (n: string) => must(ids.find((m) => m[2] === n)?.[1], `${n}'s id`);
const week = (title: string, from: string, to: string, w: string) => ({
  title,
  kind: "days",
  from,
  to,
  who: w,
});
for (const e of [
  week("With dm", "2026-11-02", "2026-11-08", who("dm")),
  week("With lea", "2026-11-09", "2026-11-15", who("lea")),
  week("Scout trip: dm on standby", "2026-11-14", "2026-11-17", who("dm")),
  week("With dm", "2026-11-16", "2026-11-22", who("dm")),
])
  await app.request(`${kid}/draft/events`, asPost({ csrf: await csrfOf(cookie), ...e }, cookie));
const kidDraft = await (await app.request(`${kid}/draft`, { headers: { cookie } })).text();
const stretch = must(
  /draft\?e=([0-9a-f-]+)#w-[^"]*" data-sid="[^"]+" data-kind="plan"[^>]*aria-label="Mon 9 Nov/.exec(
    kidDraft,
  )?.[1],
  "Lea's week",
);

// Ask when (rc46, A2): a question being written — two options, the first two events.
const askPath = must(
  (await app.request("/ask", post({ csrf }, cookie))).headers.get("location"),
  "ask draft",
);
const askFields = {
  csrf,
  title: "Session 17",
  location: "The back room",
  tzid: "Europe/Prague",
  o0e0day: "2026-11-05",
  o0e0from: "19:00",
  o0e0to: "23:00",
  email: "ann@example.org bob@example.org",
  // What the page's own form always sends: a tapped day is 19:00 for 4 hours.
  new_from: "19:00",
  new_hours: "4",
};
await app.request(askPath, post({ ...askFields, act: "and:0" }, cookie));
await app.request(
  askPath,
  post({ ...askFields, o0e1day: "2026-11-07", o0e1last: "2026-11-08", act: "option" }, cookie),
);
await app.request(
  askPath,
  post(
    {
      ...askFields,
      o0e1day: "2026-11-07",
      o0e1last: "2026-11-08",
      o1e0day: "2026-11-12",
      o1e0from: "19:00",
      o1e0to: "23:00",
      act: "save",
    },
    cookie,
  ),
);

// rc49 (A5a): B made like A — the dinner renamed, the weekend a week later — drawn as week
// rows with its changes from A.
const likePath = must(
  (await app.request("/ask", post({ csrf }, cookie))).headers.get("location"),
  "ask like draft",
);
const likeA = { ...askFields, o0e0name: "Dinner", o0e1day: "2026-11-07", o0e1last: "2026-11-08" };
await app.request(likePath, post({ ...likeA, act: "and:0" }, cookie));
await app.request(likePath, post({ ...likeA, act: "like" }, cookie));
await app.request(
  likePath,
  post(
    {
      ...likeA,
      o1e0name: "Pizza",
      o1e0day: "2026-11-05",
      o1e0from: "19:00",
      o1e0to: "23:00",
      o1e1day: "2026-11-14",
      o1e1last: "2026-11-15",
      act: "save",
    },
    cookie,
  ),
);

// rc49 (A5b): A edited on its week rows, its weekend chosen.
const askEditing = await (await app.request(`${askPath}?x=0`, { headers: { cookie } })).text();
const weekendSid = must(
  /value="edit:0:([0-9a-f-]+)"[^>]*aria-label="Sat 7 Nov/.exec(askEditing)?.[1],
  "A's weekend",
);

const pages: Record<string, string> = {
  home: "/",
  ask: askPath,
  "ask-like": likePath,
  "ask-edit": `${askPath}?x=0&e=${weekendSid}`,
  "ask-hours": `${askPath}?v=hours&d=2026-11-05`,
  "plan-thread": table,
  "plan-answer": planB,
  "plan-draft": `${kid}/draft`,
  "plan-draft-editing": `${kid}/draft?e=${stretch}`,
  "event-new": `${group}/events/new`,
  // rc78: as What's on opens it, to be saved there alone.
  "event-new-on": NEW_IN_WHATS_ON,
  "event-edit": `${event}/edit`,
  "poll-new": `${group}/polls/new`,
  "account-feed": `${ACCOUNT_PATH}#feed`,
  "group-shared": `${group}/settings#shared`,
  following: FOLLOWING_PATH,
};
// Calendars followed (rc56): one of the DM's own, renamed and recoloured; one for the table;
// and a link that turned out not to be a calendar.
const lindy = await app.request(
  FOLLOWING_PATH,
  post({ csrf, link: "webcal://lindy.example/club.ics", for: "me" }, cookie),
);
const lindyId = must(/#f-(.+)$/.exec(lindy.headers.get("location") ?? "")?.[1], "a follow");
await app.request(
  `${FOLLOWING_PATH}/${lindyId}/name`,
  post({ csrf, for: "me", name: "Lindy Hop" }, cookie),
);
await app.request(
  `${FOLLOWING_PATH}/${lindyId}/colour`,
  post({ csrf, for: "me", colour: "f3" }, cookie),
);
await app.request(
  FOLLOWING_PATH,
  post({ csrf, link: "https://cinema.example/whats-on", for: "me" }, cookie),
);
await app.request(
  FOLLOWING_PATH,
  post(
    {
      csrf,
      link: "https://games.example/cafe.ics",
      for: must(/\/groups\/(.+)$/.exec(group)?.[1], "group id"),
    },
    cookie,
  ),
);
// What's on when you're free (rc58): the two calendars' events, one of them clashing with
// the table's game night; and the Lindy Hop social's sheet.
const lindyCalendar = must(
  String(
    (
      await client.execute({
        sql: "SELECT id FROM followed_calendar WHERE url LIKE ?",
        args: ["%lindy%"],
      })
    ).rows[0]?.id ?? "",
  ),
  "the lindy calendar",
);
pages["whats-on"] = WHATS_ON_VIEW;
// rc72: Your events as a calendar, asked for by its link.
pages["home-calendar"] = "/?view=calendar";
// rc72 C2: What's on as a calendar, asked for by its link.
pages["whats-on-calendar"] = `${WHATS_ON_VIEW}&view=calendar`;
// And a group's page: its events as a list, and by its link as a calendar.
pages.group = group;
pages["group-calendar"] = `${group}?view=calendar`;
// rc72 C4: the table's options as a calendar on its page, the day both are on picked.
pages["plan-thread-calendar"] = `${table}?view=calendar&on=2026-11-05`;
pages["whats-on-clashes"] = `${WHATS_ON_VIEW}&clashes=1`;
pages["whats-on-sheet"] = sheetPath({ calendarId: lindyCalendar, uid: "social" });
// Invite's step (rc62), from a row of What's on: it makes nothing until asked.
pages["whos-coming"] = `${WHATS_ON_PATH}/${lindyCalendar}/invite?e=social&from=on`;
// The table's calendar shared with people outside it (rc36): two links, at both tiers.
await app.request(
  `${group}/shared`,
  post({ csrf, label: "Grandparents", tier: "DETAILS" }, cookie),
);
await app.request(`${group}/shared`, post({ csrf, label: "Babysitter", tier: "BUSY" }, cookie));
// The account page with a calendar feed link made (rc34): the link is random, the
// screenshot masks it.
await app.request(`${ACCOUNT_PATH}/feed`, post({ csrf }, cookie));
// The instance's directory (rc71): two calendars listed — one the DM follows already, one
// they don't — and a suggestion of theirs still waiting for a curator.
for (const [link, name, area, topics] of [
  ["https://climb.example/hall.ics", "Boulder hall", "Brno", "climbing"],
  ["webcal://lindy.example/club.ics", "Lindy Hop Club", "Brno, Old Mill", "dance, swing"],
  ["https://salsa.example/nights.ics", "Salsa nights", "", "dance"],
] as const)
  await app.request(`${DIRECTORY_PATH}/suggest`, post({ csrf, link, name, area, topics }, cookie));
const curator = await findOrCreatePerson(sqliteStoragePort(client), "operator@example.org", {
  now: NOW,
});
// Both are approved at NOW, so the log's order falls to its ids: fixed here, or it is random.
for (const row of (
  await client.execute(
    "SELECT r.id, c.url FROM directory_request r JOIN followed_calendar c ON c.id = r.calendar_id WHERE c.url NOT LIKE '%salsa%'",
  )
).rows)
  await approve(sqliteStoragePort(client), {
    requestId: String(row.id),
    curatorId: curator.id,
    now: NOW,
    newId: () => (String(row.url).includes("lindy") ? "log-2" : "log-1"),
  });
pages.directory = DIRECTORY_PATH;
// Around here in What's on (rc71 D4): the boulder hall is listed and the DM doesn't follow it,
// so its Saturday meet is added, by its listing's name; its sheet offers Follow this calendar
// and Not for this calendar.
const [climbCalendar] = (
  await client.execute("SELECT id FROM followed_calendar WHERE url LIKE '%climb%'")
).rows;
pages["whats-on-around"] = `${WHATS_ON_VIEW}&around=1`;
pages["whats-on-around-sheet"] = sheetPath({ calendarId: String(climbCalendar?.id), uid: "meet" });
mkdirSync(OUT, { recursive: true });
for (const [name, path] of Object.entries(pages)) {
  const res = await app.request(path, { headers: { cookie } });
  if (res.status !== 200) throw new Error(`${path} answered ${res.status}`);
  writeFileSync(new URL(`${name}.html`, OUT), await res.text());
}

// Going (rc59), after the pages above so they are drawn before it: the DM goes to the
// beginners' class from its row in What's on (rc62), which comes back saying so, with Undo;
// its sheet says so too.
const going = await app.request(
  `${WHATS_ON_PATH}/${encodeURIComponent(lindyCalendar)}/going`,
  asPost({ csrf: await csrfOf(cookie), e: "class", from: "on" }, cookie),
);
if (going.status !== 303) throw new Error(`Going answered ${going.status}`);
const went = (going.headers.get("location") ?? "").replace("#went", "");
for (const [name, path] of [
  ["whats-on-going", went],
  ["whats-on-going-sheet", sheetPath({ calendarId: lindyCalendar, uid: "class" })],
] as const) {
  const res = await app.request(path, { headers: { cookie } });
  if (res.status !== 200) throw new Error(`${path} answered ${res.status}`);
  writeFileSync(new URL(`${name}.html`, OUT), await res.text());
}

// Saving an event from a page (rc61), after the lists above so they are drawn without it: the form
// as the bookmarklet opens it, then the DM saves it — its sheet, and its row in
// What's on.
const read = new URLSearchParams({
  title: "Autumn jam at the Old Mill",
  start: "2026-10-27T18:00:00Z",
  tz: "Europe/Prague",
  place: "Old Mill, Brno",
  about: "Bring an instrument, or come and listen.",
  url: "https://www.oldmill.example/jam",
});
const toSave = await (await app.request(`${SAVE_PATH}?${read}`, { headers: { cookie } })).text();
writeFileSync(new URL("save.html", OUT), toSave);
const oldMill = {
  csrf: await csrfOf(cookie),
  title: "Autumn jam at the Old Mill",
  day: "2026-10-27",
  from: "19:00",
  to: "21:00",
  tzid: "Europe/Prague",
  location: "Old Mill, Brno",
  description: "Bring an instrument, or come and listen.",
  url: "https://www.oldmill.example/jam",
};
// And one months ahead, past What's on's reach.
await app.request(
  SAVE_PATH,
  asPost({ ...oldMill, title: "Spring jam at the Old Mill", day: "2027-03-23" }, cookie),
);
const jam = await app.request(SAVE_PATH, asPost(oldMill, cookie));
if (jam.status !== 303) throw new Error(`Saving answered ${jam.status}`);
for (const [name, path] of [
  ["saved-sheet", jam.headers.get("location") ?? ""],
  ["whats-on-saved", WHATS_ON_VIEW],
  // rc76: the year on both pages, with the one saved months ahead in it; and one month of each.
  ["home-year", "/?view=year"],
  ["whats-on-year", `${WHATS_ON_VIEW}&view=year`],
  ["home-month", "/?view=calendar&m=2026-11"],
  ["whats-on-month", `${WHATS_ON_VIEW}&m=2026-11`],
] as const) {
  const res = await app.request(path, { headers: { cookie } });
  if (res.status !== 200) throw new Error(`${path} answered ${res.status}`);
  writeFileSync(new URL(`${name}.html`, OUT), await res.text());
}

// The phone app (rc74): the pages that connect a phone and that sign the app in, and the account
// page with a phone connected. Its account page is drawn here, so the ones above have none.
const phone = await createPkcePair();
const connect = `${CONNECT_PATH}?${new URLSearchParams({ challenge: phone.challenge, name: "Pixel 9" })}`;
const connected = await app.request(
  CONNECT_PATH,
  asPost({ csrf: await csrfOf(cookie), challenge: phone.challenge, name: "Pixel 9" }, cookie),
);
const phoneCode = new URL(connected.headers.get("location") ?? "").searchParams.get("code");
const phoneKey = await app.request(KEY_PATH, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ code: phoneCode, verifier: phone.verifier }),
});
if (phoneKey.status !== 200) throw new Error(`${KEY_PATH} answered ${phoneKey.status}`);
for (const [name, path] of [
  ["app-connect", connect],
  ["app-continue", `${CONTINUE_PATH}?challenge=${phone.challenge}`],
  ["account-phones", ACCOUNT_PATH],
] as const) {
  const res = await app.request(path, { headers: { cookie } });
  if (res.status !== 200) throw new Error(`${path} answered ${res.status}`);
  writeFileSync(new URL(`${name}.html`, OUT), await res.text());
}

// The curators' page (rc71 D2c), after the directory is drawn as a member sees it: the DM is
// named a curator, and sees the waiting suggestion, both listings and the log.
const _dm = await findOrCreatePerson(sqliteStoragePort(client), "dm@example.org", { now: NOW });
await nameCurator(sqliteStoragePort(client), {
  email: "dm@example.org",
  actorId: curator.id,
  now: NOW,
});
const curate = await app.request(CURATE_PATH, { headers: { cookie } });
if (curate.status !== 200) throw new Error(`${CURATE_PATH} answered ${curate.status}`);
writeFileSync(new URL("directory-curate.html", OUT), await curate.text());

// The organizer's page (rc71 D3b), after the curators' page so neither lists it: the DM asks
// for codes for two calendars they run; a read finds the first one's, which lists it as theirs,
// and the second waits. The code is random; the screenshot masks it.
for (const [link, name, area, topics] of [
  ["https://swing.example/school.ics", "Swing school", "Brno", "dance, swing"],
  ["https://tango.example/milonga.ics", "Tango milonga", "Brno", "dance"],
] as const)
  await app.request(
    ORGANIZE_PATH,
    post({ csrf: await csrfOf(cookie), link, name, area, topics }, cookie),
  );
const [ownCode] = (
  await client.execute(
    "SELECT r.calendar_id, r.code FROM directory_request r JOIN followed_calendar c ON c.id = r.calendar_id WHERE r.kind = 'claim' AND c.url LIKE '%swing%'",
  )
).rows;
await claimFound(sqliteStoragePort(client), {
  calendarId: String(ownCode?.calendar_id),
  codes: [String(ownCode?.code)],
  now: NOW,
});
const organize = await app.request(ORGANIZE_PATH, { headers: { cookie } });
if (organize.status !== 200) throw new Error(`${ORGANIZE_PATH} answered ${organize.status}`);
writeFileSync(new URL("directory-organize.html", OUT), await organize.text());

// What the grandparents see: the details link opened with no account at all.
const groupSettings = await (
  await app.request(`${group}/settings`, { headers: { cookie } })
).text();
const calendarLink = must(
  /https:\/\/whendowe\.example(\/c\/[A-Za-z0-9_-]{43})/.exec(groupSettings)?.[1],
  "group calendar link",
);
const calendar = await app.request(calendarLink);
if (calendar.status !== 200) throw new Error(`${calendarLink} answered ${calendar.status}`);
writeFileSync(new URL("shared-calendar.html", OUT), await calendar.text());

// The table's shared link (DESIGN §10 rc25), opened on a phone with no account: after
// the pages above, so the thread page is drawn before it was shared.
const shared = await (
  await app.request(`${table}/share`, asPost({ csrf: await csrfOf(cookie) }, cookie))
).text();
const shareUrl = new URL(
  must(
    /you\? (https:\/\/whendowe\.example\/s\?t=[^\s<]+)<\/textarea>/.exec(shared)?.[1],
    "shared link",
  ),
);
// The page that made the link: the message to paste, with Share… and Copy (rc25).
writeFileSync(new URL("plan-thread-shared.html", OUT), shared);
const guestPage = await app.request(`${shareUrl.pathname}${shareUrl.search}`);
if (guestPage.status !== 200) throw new Error(`the shared link answered ${guestPage.status}`);
const guestHtml = await guestPage.text();
writeFileSync(new URL("share-guest.html", OUT), guestHtml);
// rc72 C4: the same page as a calendar, the day both options are on picked.
const guestCalendar = await app.request(
  `${shareUrl.pathname}${shareUrl.search}&view=calendar&on=2026-11-05`,
);
if (guestCalendar.status !== 200)
  throw new Error(`the shared link's calendar answered ${guestCalendar.status}`);
writeFileSync(new URL("share-calendar.html", OUT), await guestCalendar.text());

// Kestrel claims a name there and votes (rc30): the one page that shows the claim link,
// with Confirm with email below.
const firstPlan = must(/name="(plan_[^"]+)"/.exec(guestHtml)?.[1], "a plan to vote on");
const claimed = await app.request(
  shareUrl.pathname,
  asPost({ t: shareUrl.searchParams.get("t") ?? "", name: "Kestrel", [firstPlan]: "yes" }, ""),
);
if (claimed.status !== 200) throw new Error(`claiming a name answered ${claimed.status}`);
writeFileSync(new URL("share-claimed.html", OUT), await claimed.text());

// The same phone, later signed in as an account (rc30): the page offers to move Kestrel's
// answers to it.
const claims = must(claimed.headers.get("set-cookie")?.split(";")[0], "claim cookie");
const kestrelAccount = await signIn("kestrel@example.org");
const over = await app.request(`${shareUrl.pathname}${shareUrl.search}`, {
  headers: { cookie: `${kestrelAccount}; ${claims}` },
});
if (over.status !== 200) throw new Error(`the shared link, signed in, answered ${over.status}`);
writeFileSync(new URL("share-over-claim.html", OUT), await over.text());

// A poll of one time, shared (rc33): "who's in?" is answered in one tap.
const pizza = await app.request(
  "/polls",
  asPost(
    {
      csrf: await csrfOf(cookie),
      title: "Pizza at Ann's",
      tzid: "Europe/Prague",
      start_0: "2026-11-05T19:00",
      end_0: "2026-11-05T22:00",
    },
    cookie,
  ),
);
const pizzaThread = must(pizza.headers.get("location"), "pizza poll").split("#")[0] ?? "";
const pizzaShared = await (
  await app.request(`${pizzaThread}/share`, asPost({ csrf: await csrfOf(cookie) }, cookie))
).text();
const pizzaUrl = new URL(
  // The link ends the message to paste (rc25), whatever the message asks.
  must(
    / (https:\/\/whendowe\.example\/s\?t=[^\s<]+)<\/textarea>/.exec(pizzaShared)?.[1],
    "pizza link",
  ),
);
const pizzaGuest = await app.request(`${pizzaUrl.pathname}${pizzaUrl.search}`);
if (pizzaGuest.status !== 200) throw new Error(`the pizza link answered ${pizzaGuest.status}`);
writeFileSync(new URL("share-one-time.html", OUT), await pizzaGuest.text());

// Back on the DM's thread page (rc30): Kestrel is marked "not confirmed", with Remove.
const withGuest = await app.request(table, { headers: { cookie } });
if (withGuest.status !== 200) throw new Error(`${table} with a guest answered ${withGuest.status}`);
writeFileSync(new URL("plan-thread-guest.html", OUT), await withGuest.text());

// Another phone claims a long name on the table's shared link and answers "if need be" (rc65).
// Kestrel's phone, opening the link again, sees its sticker under each option with the whole
// name, wrapped, never cut. After every page that shows the table's people, so they are drawn
// without it.
const longName = "Maximilian Alexander Hohenberg-Lindqvist";
const longClaimed = await app.request(
  shareUrl.pathname,
  asPost({ t: shareUrl.searchParams.get("t") ?? "", name: longName, [firstPlan]: "ifneedbe" }, ""),
);
if (longClaimed.status !== 200)
  throw new Error(`claiming a long name answered ${longClaimed.status}`);
const asKestrel = await app.request(`${shareUrl.pathname}${shareUrl.search}`, {
  headers: { cookie: claims },
});
if (asKestrel.status !== 200) throw new Error(`the link as Kestrel answered ${asKestrel.status}`);
writeFileSync(new URL("share-long-name.html", OUT), await asKestrel.text());

// Pizza at Ann's decided (rc62): its shared link now leads with what was decided, and Add to
// your calendar. After every page that shows the pizza question open.
const storage = sqliteStoragePort(client);
const dm = await findOrCreatePerson(storage, "dm@example.org", { now: NOW });
const pizzaAccess = await findThreadForMember(
  storage,
  must(pizzaThread.split("/").at(-1), "pizza thread"),
  dm.id,
);
if (pizzaAccess === null) throw new Error("the DM isn't in the pizza question");
const [pizzaPlan] = await listPlans(storage, pizzaAccess);
// Robin claims a name and says yes first (rc73), so once decided Robin's phone says "You're
// going"; a phone that only opens the link shows none of it.
const robin = await app.request(
  pizzaUrl.pathname,
  asPost(
    {
      t: pizzaUrl.searchParams.get("t") ?? "",
      name: "Robin",
      [`plan_${must(pizzaPlan?.id, "pizza plan")}`]: "yes",
    },
    "",
  ),
);
if (robin.status !== 200) throw new Error(`Robin's answer to pizza: ${robin.status}`);
const robinCookie = must(robin.headers.get("set-cookie")?.split(";")[0], "Robin's cookie");
const pizzaAccepted = await acceptPlan(storage, pizzaAccess, {
  planId: must(pizzaPlan?.id, "pizza plan"),
  now: NOW,
});
if (pizzaAccepted.kind !== "accepted") throw new Error(`accepting pizza: ${pizzaAccepted.kind}`);
const pizzaDecided = await app.request(`${pizzaUrl.pathname}${pizzaUrl.search}`);
if (pizzaDecided.status !== 200)
  throw new Error(`the decided link answered ${pizzaDecided.status}`);
writeFileSync(new URL("share-decided.html", OUT), await pizzaDecided.text());
const robinDecided = await app.request(`${pizzaUrl.pathname}${pizzaUrl.search}`, {
  headers: { cookie: robinCookie },
});
if (robinDecided.status !== 200)
  throw new Error(`the decided link as Robin answered ${robinDecided.status}`);
writeFileSync(new URL("share-coming.html", OUT), await robinDecided.text());

// The question's own page once chosen (rc73): it leads with what was decided, the choice just
// run is said under it, and the option that lost can still be planned. Made and answered in a
// question of its own, so no page above changes.
const { threadId: climbId, planIds: climbPlans } = await createPollThread(storage, {
  creatorId: dm.id,
  group: null,
  fields: {
    title: "January climb",
    location: "Boulder hall",
    description: null,
    allDay: false,
    tzid: "Europe/Prague",
  },
  candidates: [
    { startLocal: "2026-11-10T19:00", endLocal: "2026-11-10T21:00" },
    { startLocal: "2026-11-14T10:00", endLocal: "2026-11-14T13:00" },
  ],
  people: [
    (await findOrCreatePerson(storage, "lea@example.org", { now: NOW })).id,
    (await findOrCreatePerson(storage, "cat@example.org", { now: NOW })).id,
  ],
  now: NOW,
});
const climb = `${PLANS_PATH}/${climbId}`;
await app.request(
  `${climb}/p/${must(climbPlans[0], "the first time")}/accept`,
  asPost({ csrf: await csrfOf(cookie) }, cookie),
);
// The choice waits its minute, with Undo beside it; then the pass runs it.
const waitingChoice = await app.request(climb, { headers: { cookie } });
writeFileSync(new URL("plan-choosing.html", OUT), await waitingChoice.text());
await runDueHeld(
  storage,
  heldRunners({
    storage,
    mail: { send: () => Promise.resolve() },
    publicBaseUrl: "https://whendowe.example",
    secureCookies: false,
    now: () => NOW,
  }),
  new Date(Date.parse(NOW) + HOLD_MS + 1000).toISOString(),
);
const climbDecided = await app.request(climb, { headers: { cookie } });
if (climbDecided.status !== 200) throw new Error(`${climb} answered ${climbDecided.status}`);
writeFileSync(new URL("plan-decided.html", OUT), await climbDecided.text());

// Lea is signed in here but not in the group; switched to her, the DM's event offers
// the switch back (DESIGN §13 rc18). A 404, as the page is not hers to see.
const leaSession = must(
  /name="session" value="([^"]+)" \/>\s*<input type="hidden" name="back"[^>]*>(?:(?!<\/form>)[\s\S])*?<button type="submit">Switch<span class="wd-sr"> to lea@/.exec(
    home,
  )?.[1],
  "Lea's session",
);
const switched = await app.request(
  SWITCH_PATH,
  post({ csrf, session: leaSession, back: "/" }, cookie),
);
const asLea = must(switched.headers.get("set-cookie")?.split(";")[0], "Lea's cookie");
const elsewhere = await app.request(event, { headers: { cookie: asLea } });
if (elsewhere.status !== 404) throw new Error(`${event} as Lea answered ${elsewhere.status}`);
writeFileSync(new URL("visible-elsewhere.html", OUT), await elsewhere.text());

// What's on's calendar with a festival followed too (rc72 C2): after every other page of the
// DM's, so none of them holds it.
await app.request(
  FOLLOWING_PATH,
  post({ csrf: await csrfOf(cookie), link: "https://festival.example/all.ics", for: "me" }, cookie),
);
const festival = await app.request(`${WHATS_ON_VIEW}&view=calendar`, { headers: { cookie } });
if (festival.status !== 200) throw new Error(`What's on answered ${festival.status}`);
writeFileSync(new URL("whats-on-calendar-festival.html", OUT), await festival.text());

// An event's page and its settings (rc73), for its organizer and for a guest who is coming. Both
// are new here, on phones of their own, and Ann knows one person besides, from another event:
// what the pages list has one order, whatever the ids are.
const annsPhone = await signIn("ann@example.org");
const beasPhone = await signIn("bea@example.org");
const annMakes = async (fields: Record<string, string>) => {
  const res = await app.request(
    "/events",
    asPost({ csrf: await csrfOf(annsPhone), tzid: "Europe/Prague", ...fields }, annsPhone),
  );
  return must(res.headers.get("location"), "Ann's event");
};
await annMakes({
  title: "Mila's birthday",
  start: "2026-11-20T18:00",
  end: "2026-11-20T21:00",
  pc_0: "e:mila@example.org",
  pn_0: "Mila",
});
// A group of Ann's with Mila in it: whole groups are ticked above the people.
const climbers = must(
  (
    await app.request(
      GROUPS_PATH,
      asPost({ csrf: await csrfOf(annsPhone), name: "Tuesday climbers" }, annsPhone),
    )
  ).headers.get("location"),
  "Ann's group",
);
await app.request(
  `${climbers}/invites`,
  asPost(
    {
      csrf: await csrfOf(annsPhone),
      email: "mila@example.org",
      editTier: "view",
      visibility: "FULL",
    },
    annsPhone,
  ),
);
await acceptInvite(
  storage,
  must(/\/invite\?t=([A-Za-z0-9_-]+)/.exec(sent.at(-1)?.text ?? "")?.[1], "Mila's invite"),
  NOW,
);
const supper = await annMakes({
  title: "Supper club",
  location: "Ann's kitchen",
  description: "Bring a dish that travels well.",
  start: "2026-11-06T19:00",
  end: "2026-11-06T22:30",
  pc_0: "e:bea@example.org",
});
for (const [path, fields] of [
  ["attendance", { attendance: "going" }],
  ["feedback", { note: "Might be ten minutes late." }],
] as const) {
  const res = await app.request(
    `${supper}/${path}`,
    asPost({ csrf: await csrfOf(beasPhone), ...fields }, beasPhone),
  );
  if (res.status !== 303) throw new Error(`Bea's ${path} answered ${res.status}`);
}
for (const [name, path, phone] of [
  ["event", supper, annsPhone],
  ["event-settings", `${supper}/settings`, annsPhone],
  ["event-guest", supper, beasPhone],
  ["event-settings-guest", `${supper}/settings`, beasPhone],
] as const) {
  const res = await app.request(path, { headers: { cookie: phone } });
  if (res.status !== 200) throw new Error(`${path} answered ${res.status}`);
  writeFileSync(new URL(`${name}.html`, OUT), await res.text());
}
// Adding someone there, with an address that can't be read: nobody is added, and it says so.
const refused = await app.request(
  `${supper}/people`,
  asPost(
    {
      csrf: await csrfOf(annsPhone),
      email: "cid@example.org, dan@",
      visibility: "DETAILS",
      person: (await findOrCreatePerson(storage, "mila@example.org", { now: NOW })).id,
    },
    annsPhone,
  ),
);
if (refused.status !== 400) throw new Error(`adding dan@ answered ${refused.status}`);
writeFileSync(new URL("event-add-refused.html", OUT), await refused.text());

// What repeats, with one of its next dates skipped (rc79), for who may change it and for a guest.
const choir = await annMakes({
  title: "Choir",
  start: "2026-10-27T18:30",
  end: "2026-10-27T20:00",
  repeat: "FREQ=WEEKLY",
  pc_0: "e:bea@example.org",
});
const skipping = await app.request(
  `${choir}/dates`,
  asPost({ csrf: await csrfOf(annsPhone), skip: "2026-11-10" }, annsPhone),
);
if (skipping.status !== 303) throw new Error(`skipping a date answered ${skipping.status}`);
for (const [name, phone] of [
  ["event-dates", annsPhone],
  ["event-dates-guest", beasPhone],
] as const) {
  const res = await app.request(choir, { headers: { cookie: phone } });
  if (res.status !== 200) throw new Error(`${name} answered ${res.status}`);
  writeFileSync(new URL(`${name}.html`, OUT), await res.text());
}

// Signed out, on an instance with Google credentials: the sign-in page offers Google
// beside the email link (DESIGN §13 rc20). Placeholder credentials; nothing is called.
// Like the hosted instance it stands for, it names its operators (rc43), so it has an owner
// and the page says nothing about one (rc60).
const withGoogle = createApp({
  auth: {
    storage: sqliteStoragePort(client),
    mail: { send: () => Promise.resolve() },
    publicBaseUrl: "https://whendowe.example",
    secureCookies: false,
    now: () => NOW,
    capabilities: { default: "all", operators: ["operator@example.org"] },
  },
  oauth: {
    storage: sqliteStoragePort(client),
    cipher: await createTokenCipher([{ id: 1, material: `${"A".repeat(43)}=` }], 1),
    clientId: "example-client-id",
    clientSecret: "example-client-secret",
    redirectUri: "https://whendowe.example/oauth/google/callback",
    now: () => NOW,
    secureCookies: false,
  },
});
const signInPage = await withGoogle.request(SIGN_IN_PATH);
if (signInPage.status !== 200) throw new Error(`sign-in answered ${signInPage.status}`);
writeFileSync(new URL("sign-in.html", OUT), await signInPage.text());

// A group's page and its settings (rc73), for its organizer and for a member. The group is new
// here, on phones of their own, so what the pages list has one order, whatever the ids are.
const noorsPhone = await signIn("noor@example.org");
const mondays = must(
  (
    await app.request(
      GROUPS_PATH,
      asPost({ csrf: await csrfOf(noorsPhone), name: "Monday climbers" }, noorsPhone),
    )
  ).headers.get("location"),
  "Noor's group",
);
const samsPhone = await signIn("sam@example.org");
await app.request(
  `${mondays}/invites`,
  asPost(
    {
      csrf: await csrfOf(noorsPhone),
      email: "sam@example.org",
      editTier: "view",
      visibility: "FULL",
    },
    noorsPhone,
  ),
);
const samsInvite = must(/\/invite\?t=(\S+)/.exec(sent.at(-1)?.text ?? "")?.[1], "Sam's invite");
await app.request("/invite", asPost({ t: decodeURIComponent(samsInvite) }, samsPhone));
// rc78: two gone, one going on every week since September, and three to come, one next year.
const noorsCsrf = await csrfOf(noorsPhone);
const climbs: Record<string, string>[] = [
  { title: "First climb", start: "2026-08-31T18:00", end: "2026-08-31T20:00" },
  {
    title: "Monday climbing",
    location: "The hall by the river",
    start: "2026-09-07T18:00",
    end: "2026-09-07T20:00",
    repeat: "FREQ=WEEKLY",
  },
  { title: "Bouldering", start: "2026-10-10T10:00", end: "2026-10-10T13:00" },
  { title: "Rope course", start: "2026-11-01T10:00", end: "2026-11-01T16:00" },
  {
    title: "Weekend in the rocks",
    start: "2026-12-05T00:00",
    end: "2026-12-06T00:00",
    allDay: "on",
  },
  { title: "New Year climb", start: "2027-01-09T10:00", end: "2027-01-09T13:00" },
];
for (const more of climbs) {
  const res = await app.request(
    `${mondays}/events`,
    asPost({ csrf: noorsCsrf, tzid: "Europe/Prague", ...more }, noorsPhone),
  );
  if (res.status !== 303) throw new Error(`the climbers' event answered ${res.status}`);
}
// rc80: where Noor removes Sam from it, by the link beside Sam's name.
const mondaysPage = await (await app.request(mondays, { headers: { cookie: noorsPhone } })).text();
const removeSam = must(/href="(\/groups\/[^"]+\/remove)"/.exec(mondaysPage)?.[1], "remove Sam");
for (const [name, path, phone] of [
  ["group-page", mondays, noorsPhone],
  ["group-remove", removeSam, noorsPhone],
  ["group-settings", `${mondays}/settings`, noorsPhone],
  ["group-page-member", mondays, samsPhone],
  ["group-settings-member", `${mondays}/settings`, samsPhone],
] as const) {
  const res = await app.request(path, { headers: { cookie: phone } });
  if (res.status !== 200) throw new Error(`${path} answered ${res.status}`);
  writeFileSync(new URL(`${name}.html`, OUT), await res.text());
}

// Report a problem (rc77 B2): the form from the menu, the report as its link opens it, and a page
// that failed, from an app whose one page always does.
const firefox = {
  cookie,
  "User-Agent": "Mozilla/5.0 (Android 16; Mobile; rv:146.0) Firefox/146.0",
};
const toReport = await app.request(`${PROBLEM_PATH}?from=/events/:id&about=${event}`, {
  headers: firefox,
});
const reportForm = await toReport.text();
writeFileSync(new URL("problem-form.html", OUT), reportForm);
// What the form's script fills in (rc77 B3).
const exampleTab = JSON.stringify({
  width: 412,
  height: 915,
  dark: false,
  text: 16,
  zone: "Europe/Prague",
  steps: [
    { page: "/", at: "2026-10-24T07:58:40Z", answered: 200 },
    { page: "/events/:id", at: "2026-10-24T07:59:12Z", answered: 200 },
  ],
  errors: [],
});
const reported = await app.request(PROBLEM_PATH, {
  method: "POST",
  headers: { ...firefox, "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({
    csrf: await csrfOf(cookie),
    details: must(/name="details" value="([^"]+)"/.exec(reportForm)?.[1], "report details"),
    words: "I tapped Going and the page came back the same.\nI expected it to say I'm going.",
    tab: exampleTab,
  }).toString(),
});
if (reported.status !== 303) throw new Error(`reporting answered ${reported.status}`);
const report = await app.request(reported.headers.get("location") ?? "", { headers: { cookie } });
writeFileSync(new URL("problem-report.html", OUT), await report.text());

// The same with more added to it (rc77 B4): the page's words, the event, the addresses and a
// picture, whose bytes as served are written beside the pages for the spec to answer with.
const more = new FormData();
for (const [name, value] of Object.entries({
  csrf: await csrfOf(cookie),
  details: must(/name="details" value="([^"]+)"/.exec(reportForm)?.[1], "report details"),
  about: event,
  about_seen: must(/name="about_seen" value="([^"]+)"/.exec(reportForm)?.[1], "the event shown"),
  words: "The time on the event is an hour off.",
  tab: exampleTab,
  add_page: "1",
  page: "Session 12\nThu 5 Nov, 18:00–22:00\nTaking part\nAnn · can edit",
  add_about: "1",
  add_where: "1",
  where: "2026-10-24 07:58 /\n2026-10-24 07:59 /groups?view=month",
  add_pictures: "1",
}))
  more.set(name, value);
more.set("pictures", new File([new Uint8Array(examplePicture())], "a.png", { type: "image/png" }));
const reportedMore = await app.request(PROBLEM_PATH, {
  method: "POST",
  headers: firefox,
  body: more,
});
if (reportedMore.status !== 303) throw new Error(`adding more answered ${reportedMore.status}`);
const moreReport = await app.request(reportedMore.headers.get("location") ?? "", {
  headers: { cookie },
});
const moreText = await moreReport.text();
writeFileSync(new URL("problem-report-more.html", OUT), moreText);
const picturePath = must(/<img src="(\/problem\/[^"]+)"/.exec(moreText)?.[1], "report picture");
const pictureServed = await app.request(picturePath);
writeFileSync(
  new URL("problem-picture.png", OUT),
  new Uint8Array(await pictureServed.arrayBuffer()),
);
// Deleted again: the operators' list below is of the two others.
await app.request(`${reportedMore.headers.get("location")}/delete`, {
  method: "POST",
  headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({ csrf: await csrfOf(cookie) }).toString(),
});

const failing = new Hono<AppEnv>();
failing.get("/events/:id", () => {
  throw new Error("an example");
});
failing.onError(failedPage({ now: () => NOW, log: () => {}, report: { cipher } }));
const failedAt = await failing.request("/events/1", { headers: { Accept: "text/html" } });
// The code is a new one each time: a fixed one here, so that the picture stays the same.
const failedText = (await failedAt.text()).replace(
  /<strong>[^<]+<\/strong>/,
  "<strong>K7QM-2XRD</strong>",
);
writeFileSync(new URL("page-failed.html", OUT), failedText);

// The operators' list of reports (rc77 B3): the one above, and one from the page that failed,
// whose code is again a fixed one here.
const fromFailed = await app.request(PROBLEM_PATH, {
  method: "POST",
  headers: { ...firefox, "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({
    csrf: await csrfOf(cookie),
    details: must(/name="details" value="([^"]+)"/.exec(failedText)?.[1], "failed page's details"),
    words: "It failed twice.",
  }).toString(),
});
if (fromFailed.status !== 303) throw new Error(`reporting answered ${fromFailed.status}`);
const operatorsPhone = await signIn("operator@example.org");
const operated = await withGoogle.request(OPERATOR_PATH, { headers: { cookie: operatorsPhone } });
if (operated.status !== 200) throw new Error(`the operator page answered ${operated.status}`);
const reportsText = (await operated.text()).replace(
  /(a page that failed, <strong[^>]*>)[^<]+/,
  "$1K7QM-2XRD",
);
writeFileSync(new URL("operator-problems.html", OUT), reportsText);

// A course of eight evenings over the new year against one of two (rc78), as someone with only
// the shared link reads them. Tereza asks nobody else yet, and is on no other page.
await signIn("tereza@example.org");
const tereza = await findOrCreatePerson(storage, "tereza@example.org", { now: NOW });
const lesson = (day: string, title?: string) => ({
  allDay: false,
  startLocal: `${day}T19:00`,
  endLocal: `${day}T20:30`,
  ...(title === undefined ? {} : { title }),
});
const course = await questionThreadStatements(storage, {
  creatorId: tereza.id,
  group: null,
  fields: {
    title: "Swing for beginners",
    location: "Dance hall, Long Street 4",
    description: null,
    tzid: "Europe/Prague",
    rrule: null,
  },
  options: [
    [
      lesson("2026-11-19", "Welcome evening"),
      lesson("2026-11-26"),
      lesson("2026-12-03"),
      lesson("2026-12-10"),
      lesson("2026-12-17"),
      lesson("2027-01-07"),
      lesson("2027-01-14"),
      lesson("2027-01-21", "Practice with a band"),
    ],
    [lesson("2026-11-21"), lesson("2026-11-28")],
  ],
  now: NOW,
});
await storage.batch(course.statements);
const courseAccess = await findThreadForMember(storage, course.threadId, tereza.id);
if (courseAccess === null) throw new Error("Tereza isn't in the course question");
const courseLink = await issueShareLink(storage, courseAccess, { now: NOW });
if (courseLink.kind !== "issued") throw new Error(`the course link: ${courseLink.kind}`);
const courseGuest = await app.request(`${SHARE_PATH}?t=${encodeURIComponent(courseLink.token)}`);
if (courseGuest.status !== 200) throw new Error(`the course link answered ${courseGuest.status}`);
writeFileSync(new URL("share-dates.html", OUT), await courseGuest.text());
console.log(`rendered ${Object.keys(pages).length + 4} pages`);
