// SPDX-License-Identifier: AGPL-3.0-or-later
import { createClient } from "@libsql/client";
import { expect, it } from "vitest";
import { sqliteStoragePort } from "../../src/db/sqlite.js";
import type { MailMessage } from "../../src/mail/port.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { shellSignInLink } from "../../src/people/setup.js";
import { createApp } from "../../src/web/app.js";
import { madeLinksNote } from "../../src/web/layout.js";
import { ASK_PATH } from "../../src/web/routes/ask.js";
import { CONFIRM_PATH } from "../../src/web/routes/auth.js";
import { EVENTS_PATH } from "../../src/web/routes/events.js";
import { loadMigrationSql } from "../conftest.js";

// All the copy links on one page (DESIGN §10 rc62, U5): copying someone's link comes back to
// the same list with the link in their row, and Make links for everyone without one makes
// links only for people with none that still works, so no link already sent stops working.
// On an instance without mail, as the owner's is, where copying is the only way to send one.

async function harness() {
  const client = createClient({ url: ":memory:" });
  for (const sql of await loadMigrationSql()) await client.executeMultiple(sql);
  const storage = sqliteStoragePort(client);
  const sent: MailMessage[] = [];
  const now = () => new Date().toISOString();
  const app = createApp({
    auth: {
      storage,
      mail: {
        send: (m: MailMessage) => {
          sent.push(m);
          return Promise.resolve();
        },
      },
      publicBaseUrl: "https://whendowe.example",
      secureCookies: false,
      now,
      noMail: true,
    },
  });
  return { app, storage, sent, now };
}

type H = Awaited<ReturnType<typeof harness>>;
interface Who {
  readonly cookie: string;
  readonly csrf: string;
}

const post = (fields: Record<string, string>, cookie?: string): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded", ...(cookie ? { cookie } : {}) },
  body: new URLSearchParams(fields).toString(),
});
const cookieOf = (res: Response) => (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

async function signIn(h: H, email: string): Promise<Who> {
  await findOrCreatePerson(h.storage, email, { now: h.now() });
  const link = await shellSignInLink(h.storage, email, { now: h.now() });
  if (!link.ok) throw new Error(link.reason);
  const cookie = cookieOf(await h.app.request(CONFIRM_PATH, post({ t: link.token })));
  const home = await (await h.app.request("/", { headers: { cookie } })).text();
  return { cookie, csrf: /name="csrf" value="([^"]+)"/.exec(home)?.[1] ?? "" };
}

const text = async (h: H, path: string, who: Who) =>
  (await h.app.request(path, { headers: { cookie: who.cookie } })).text();

const idOf = async (h: H, email: string) =>
  (await findOrCreatePerson(h.storage, email, { now: h.now() })).id;

/** Every answer or vote link on a page, as paths. */
const linksIn = (page: string, kind: "respond" | "vote") =>
  [...page.matchAll(new RegExp(`https://[^\\s"<]+/${kind}\\?t=[A-Za-z0-9_-]+`, "g"))].map(([u]) => {
    const url = new URL(u);
    return `${url.pathname}${url.search}`;
  });

/** A person's row in an event's list: their `<li>`, found by the id its buttons carry. */
const rowOf = (page: string, personId: string) =>
  page
    .split("<li>")
    .find((li) => li.includes(`value="${personId}"`))
    ?.split("</li>")[0] ?? "";

const NIGHT = {
  title: "Board games",
  start: "2101-10-20T19:00",
  end: "2101-10-20T23:00",
  tzid: "Europe/Prague",
};

/** An event Mara made with Ann, Bo and Cat on it, by address. */
async function eventWithThree(h: H) {
  const mara = await signIn(h, "mara@example.org");
  const made = await h.app.request(
    EVENTS_PATH,
    post(
      { csrf: mara.csrf, ...NIGHT, email: "ann@example.org bo@example.org cat@example.org" },
      mara.cookie,
    ),
  );
  expect(made.status).toBe(303);
  const event = made.headers.get("location") ?? "";
  return {
    mara,
    event,
    ann: await idOf(h, "ann@example.org"),
    bo: await idOf(h, "bo@example.org"),
    cat: await idOf(h, "cat@example.org"),
  };
}

/** A question Mara asked Ann and Bo on the Ask page; asking lands on its links (rc60). */
async function askedThread(h: H) {
  const mara = await signIn(h, "mara@example.org");
  const draft =
    (await h.app.request(ASK_PATH, post({ csrf: mara.csrf }, mara.cookie))).headers.get(
      "location",
    ) ?? "";
  const asked = await h.app.request(
    draft,
    post(
      {
        csrf: mara.csrf,
        title: "Pizza",
        tzid: "Europe/Prague",
        o0e0day: "2101-12-17",
        o0e0from: "19:00",
        o0e0to: "21:00",
        new_from: "19:00",
        new_hours: "2",
        email: "ann@example.org bo@example.org",
        act: "ask",
      },
      mara.cookie,
    ),
  );
  expect(asked.status).toBe(303);
  const location = asked.headers.get("location") ?? "";
  expect(location).toMatch(/#links$/);
  return {
    mara,
    thread: location.split("#")[0] ?? "",
    ann: await idOf(h, "ann@example.org"),
    bo: await idOf(h, "bo@example.org"),
  };
}

it("an event: Copy their link comes back to the list, with the link in that person's row", async () => {
  const h = await harness();
  const f = await eventWithThree(h);
  const page = await text(h, f.event, f.mara);
  // Each button lands on the list, below anything sticky.
  expect(page).toContain('<h2 id="people">Taking part</h2>');
  expect(page).toContain(`action="${f.event}/people/link#people"`);
  expect(page).toContain(`action="${f.event}/people/links#people"`);
  expect(page).toContain("Make links for everyone without one");

  const res = await h.app.request(
    `${f.event}/people/link`,
    post({ csrf: f.mara.csrf, person: f.ann }, f.mara.cookie),
  );
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  const body = await res.text();
  // Ann's link is in Ann's row, once, with what it is; the others keep their buttons.
  expect(linksIn(body, "respond")).toHaveLength(1);
  expect(linksIn(rowOf(body, f.ann), "respond")).toHaveLength(1);
  expect(rowOf(body, f.ann)).toContain("This link answers as");
  expect(rowOf(body, f.bo)).toContain("Copy their link");
  expect(linksIn(rowOf(body, f.bo), "respond")).toHaveLength(0);
  expect(body).toContain("data-copy"); // the page's Copy buttons are wired
  expect(h.sent).toHaveLength(0);
});

it("an event: Make links for everyone without one never replaces a link that works", async () => {
  const h = await harness();
  const f = await eventWithThree(h);
  const copy = (person: string) =>
    h.app.request(`${f.event}/people/link`, post({ csrf: f.mara.csrf, person }, f.mara.cookie));
  const makeAll = async () =>
    (
      await h.app.request(`${f.event}/people/links`, post({ csrf: f.mara.csrf }, f.mara.cookie))
    ).text();
  const [annLink = ""] = linksIn(await (await copy(f.ann)).text(), "respond");

  // Bo and Cat had none: links for them, in their rows. Ann's is left as it is.
  const all = await makeAll();
  expect(linksIn(all, "respond")).toHaveLength(2);
  expect(linksIn(rowOf(all, f.ann), "respond")).toHaveLength(0);
  expect(linksIn(rowOf(all, f.bo), "respond")).toHaveLength(1);
  expect(linksIn(rowOf(all, f.cat), "respond")).toHaveLength(1);
  expect(all).toContain(madeLinksNote(2, 1));
  expect((await h.app.request(annLink)).status).toBe(200);

  // Again: everyone has one, so nothing is made and nothing stops working.
  const again = await makeAll();
  expect(linksIn(again, "respond")).toHaveLength(0);
  expect(again).toContain(madeLinksNote(0, 3));
  expect((await h.app.request(annLink)).status).toBe(200);

  // A link that has run out is no link: Bo gets a new one, and only Bo.
  await h.storage.batch([
    {
      sql: "UPDATE response_token SET expires_at = ? WHERE person_id = ?",
      params: ["2000-01-01T00:00:00.000Z", f.bo],
    },
  ]);
  const expired = await makeAll();
  expect(linksIn(expired, "respond")).toHaveLength(1);
  expect(linksIn(rowOf(expired, f.bo), "respond")).toHaveLength(1);
  expect((await h.app.request(annLink)).status).toBe(200);
  expect(h.sent).toHaveLength(0);
});

it("an event: Make links is offered only with two or more to make, and only to an editor", async () => {
  const h = await harness();
  const mara = await signIn(h, "mara@example.org");
  const made = await h.app.request(
    EVENTS_PATH,
    post({ csrf: mara.csrf, ...NIGHT, email: "ann@example.org" }, mara.cookie),
  );
  const event = made.headers.get("location") ?? "";
  // One person: their own Copy their link is the whole of it.
  const page = await text(h, event, mara);
  expect(page).toContain("Copy their link");
  expect(page).not.toContain("Make links for everyone without one");

  const f = await eventWithThree(h);
  const ann = await signIn(h, "ann@example.org");
  expect(await text(h, f.event, ann)).not.toContain("Make links for everyone without one");
  const refused = await h.app.request(
    `${f.event}/people/links`,
    post({ csrf: ann.csrf }, ann.cookie),
  );
  expect(refused.status).toBe(403);
  expect(await refused.text()).toContain("Only people who can edit it copy links");
  // No CSRF token, no links.
  expect((await h.app.request(`${f.event}/people/links`, post({}, f.mara.cookie))).status).toBe(
    403,
  );
  // A stranger can't find it.
  const stranger = await signIn(h, "stranger@example.org");
  expect(
    (await h.app.request(`${f.event}/people/links`, post({ csrf: stranger.csrf }, stranger.cookie)))
      .status,
  ).toBe(404);
  // A verified event takes no copied links at all.
  await h.storage.batch([
    {
      sql: "UPDATE canonical_event SET verified_at = ? WHERE id = ?",
      params: [h.now(), f.event.split("/").at(-1) ?? ""],
    },
  ]);
  const verified = await h.app.request(
    `${f.event}/people/links`,
    post({ csrf: f.mara.csrf }, f.mara.cookie),
  );
  expect(verified.status).toBe(409);
  expect(await h.storage.query({ sql: "SELECT 1 FROM response_token", params: [] })).toHaveLength(
    0,
  );
});

it("a question: its links come back to the list, which lands below the sticky head", async () => {
  const h = await harness();
  const f = await askedThread(h);
  const page = await text(h, f.thread, f.mara);
  expect(page).toContain('<section class="links" id="links">');
  expect(page).toContain(".pl .links { scroll-margin-top: 7rem; }");
  expect(page).toContain(`action="${f.thread}/links/copy#links"`);
  expect(page).toContain(`action="${f.thread}/links/copy-all#links"`);

  const res = await h.app.request(
    `${f.thread}/links/copy`,
    post({ csrf: f.mara.csrf, person: f.ann }, f.mara.cookie),
  );
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("no-store");
  const body = await res.text();
  const [annLink = ""] = linksIn(body, "vote");
  expect(linksIn(body, "vote")).toHaveLength(1);
  // In Ann's row: after her Copy button, before Bo's.
  const at = body.indexOf(annLink.split("?")[1] ?? "-");
  expect(at).toBeGreaterThan(body.indexOf(`value="${f.ann}"`));
  expect(body.indexOf(`value="${f.ann}"`)).toBeGreaterThan(body.indexOf('id="links"'));

  // Make links: Bo only; Ann's still works.
  const all = await (
    await h.app.request(`${f.thread}/links/copy-all`, post({ csrf: f.mara.csrf }, f.mara.cookie))
  ).text();
  const made = linksIn(all, "vote");
  expect(made).toHaveLength(1);
  expect(made[0]).not.toBe(annLink);
  expect(all).toContain(madeLinksNote(1, 1));
  expect((await h.app.request(annLink)).status).toBe(200);
  expect((await h.app.request(made[0] ?? "")).status).toBe(200);

  // Only the organizer makes them.
  const ann = await signIn(h, "ann@example.org");
  const refused = await h.app.request(
    `${f.thread}/links/copy-all`,
    post({ csrf: ann.csrf }, ann.cookie),
  );
  expect(refused.status).toBe(403);
  expect(h.sent).toHaveLength(0);
});

it("what Make links says, beside the links it made", () => {
  expect(madeLinksNote(2, 0)).toBe("Made links for 2 people, shown in their rows.");
  expect(madeLinksNote(1, 1)).toBe(
    "Made links for 1 person, shown in their rows. 1 person already has a link that works, left as it is; Copy their link makes a new one.",
  );
  expect(madeLinksNote(0, 3)).toBe(
    "Nobody here was without a link. 3 people already have links that work, left as they are; Copy their link makes a new one.",
  );
});
