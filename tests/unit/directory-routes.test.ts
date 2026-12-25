// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { stmt } from "../../src/db/port.js";
import { approve, MAX_WAITING } from "../../src/following/directory.js";
import type { PublicGet, PublicResponse } from "../../src/following/fetch.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { CURATE_PATH, DIRECTORY_PATH } from "../../src/web/routes/directory.js";
import { FOLLOWING_PATH } from "../../src/web/routes/following.js";
import { OPERATOR_PATH } from "../../src/web/routes/operator.js";
import { addAccount, type Browser, browser, home, post } from "../property/one-browser.js";

// The directory page (DESIGN §10 rc71 *Around here*, D2b): for everyone signed in and nobody
// else; what is listed, each with Follow; suggesting, which waits for a curator and is read at
// once; your own suggestions with Withdraw; and where to ask for a removal. Every action a POST
// form with its CSRF, the GET writing nothing. D2c: the curators' page, for curators only —
// Approve, Decline, Remove and the log — and naming curators on the operator page.

const NOW = "2026-12-20T12:00:00.000Z";
const URL_ICS = "https://club.example/swing.ics";

function answer(text: string): PublicResponse {
  const chunks = [new TextEncoder().encode(text)];
  return {
    status: 200,
    header: () => null,
    body: {
      getReader: () => ({
        read: async () => {
          const value = chunks.shift();
          return value === undefined ? { done: true } : { done: false, value };
        },
        cancel: async () => {},
      }),
    },
  };
}
const CAL = [
  "BEGIN:VCALENDAR",
  "X-WR-CALNAME:Swing school",
  "BEGIN:VEVENT",
  "UID:social",
  "DTSTART:20261226T180000Z",
  "DTEND:20261226T210000Z",
  "SUMMARY:Social",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

function serving() {
  const asked: string[] = [];
  const get: PublicGet = async (url) => {
    asked.push(url);
    return answer(CAL);
  };
  return { get, asked };
}

async function signedIn(b: Browser, email: string) {
  await addAccount(b, email);
  return (await home(b)).csrf;
}
const page = async (b: Browser) => (await b.request(DIRECTORY_PATH)).text();
const suggestion = (csrf: string, fields: Record<string, string> = {}) =>
  post({
    csrf,
    link: URL_ICS,
    name: "Swing school",
    area: "Brno",
    topics: "Dance, swing",
    ...fields,
  });

it("is for the signed in only: 404 for anyone else, and its GET writes nothing", async () => {
  const b = await browser({ now: () => NOW });
  expect((await b.request(DIRECTORY_PATH)).status).toBe(404);
  expect((await b.request(`${DIRECTORY_PATH}/suggest`, post({ link: URL_ICS }))).status).toBe(404);
  await signedIn(b, "ann@example.org");
  const before = b.writes;
  const res = await b.request(DIRECTORY_PATH);
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("private, no-store");
  const text = await res.text();
  expect(text).toContain("<h1>Around here</h1>");
  expect(text).toContain("Nothing is listed yet.");
  expect(text).toContain("ask whoever runs this instance");
  expect(b.writes).toBe(before);
  // The following page links to it.
  expect(await (await b.request(FOLLOWING_PATH)).text()).toContain(
    `<a href="${DIRECTORY_PATH}">Around here</a>`,
  );
});

it("suggesting reads the calendar at once, and waits for a curator; withdrawing takes it back", async () => {
  const server = serving();
  const b = await browser({ now: () => NOW, publicGet: server.get });
  const csrf = await signedIn(b, "ann@example.org");
  const res = await b.request(
    `${DIRECTORY_PATH}/suggest`,
    suggestion(csrf, { link: "webcal://club.example/swing.ics" }),
  );
  expect(res.status).toBe(303);
  expect(res.headers.get("location")).toBe(`${DIRECTORY_PATH}?suggested=1#suggest`);
  expect(server.asked).toEqual([URL_ICS]);
  const text = await (await b.request(`${DIRECTORY_PATH}?suggested=1`)).text();
  expect(text).toContain("<strong>Suggested.</strong>");
  expect(text).toContain("<h2>Your suggestions</h2>");
  expect(text).toContain("Nothing is listed yet."); // it waits
  const [row] = await b.storage.query(
    stmt("SELECT id, topics FROM directory_request WHERE kind = 'suggest'"),
  );
  expect(row?.topics).toBe('["dance","swing"]');
  const id = String(row?.id);
  expect(text).toContain(`action="${DIRECTORY_PATH}/suggestions/${id}/withdraw"`);

  // Someone else can't withdraw it.
  const bob = b.another();
  const bobCsrf = await signedIn(bob, "bob@example.org");
  const theirs = await bob.request(
    `${DIRECTORY_PATH}/suggestions/${id}/withdraw`,
    post({ csrf: bobCsrf }),
  );
  expect(theirs.status).toBe(404);
  // Nor suggest it again while it waits.
  const again = await bob.request(`${DIRECTORY_PATH}/suggest`, suggestion(bobCsrf));
  expect(again.status).toBe(400);
  expect(await again.text()).toContain("Someone has suggested that calendar already");

  const out = await b.request(`${DIRECTORY_PATH}/suggestions/${id}/withdraw`, post({ csrf }));
  expect(out.status).toBe(303);
  expect(await page(b)).not.toContain("Your suggestions");
});

it("a listed calendar shows with Follow, which follows it, and then says you do", async () => {
  const server = serving();
  const b = await browser({ now: () => NOW, publicGet: server.get, contact: "dsa@example.org" });
  const csrf = await signedIn(b, "ann@example.org");
  await b.request(`${DIRECTORY_PATH}/suggest`, suggestion(csrf));
  const [row] = await b.storage.query(stmt("SELECT id FROM directory_request"));
  const kim = await findOrCreatePerson(b.storage, "kim@example.org", { now: NOW });
  await approve(b.storage, { requestId: String(row?.id), curatorId: kim.id, now: NOW });

  const text = await page(b);
  expect(text).toContain("<strong>Swing school</strong>");
  expect(text).toContain("· Brno · dance, swing");
  expect(text).toContain("Suggested by a member");
  // Never who suggested it (the header names who is signed in, so look at the list only).
  expect(/<ul class="listings">[\s\S]*?<\/ul>/.exec(text)?.[0]).not.toContain("ann@");
  expect(text).toContain('<a href="mailto:dsa@example.org">dsa@example.org</a>');
  expect(text).toContain(`<input type="hidden" name="link" value="${URL_ICS}" />`);

  const followed = await b.request(FOLLOWING_PATH, post({ csrf, for: "me", link: URL_ICS }));
  expect(followed.status).toBe(303);
  const after = await page(b);
  expect(after).toContain("You follow this.");
  expect(after).not.toContain(`<input type="hidden" name="link" value="${URL_ICS}" />`);
  // Listed already: it can't be suggested again.
  const again = await b.request(`${DIRECTORY_PATH}/suggest`, suggestion(csrf));
  expect(await again.text()).toContain("That calendar is in the directory already.");
});

it("a calendar that can't be read is left out here", async () => {
  const b = await browser({
    now: () => NOW,
    publicGet: async () => answer("<!doctype html><title>Not a calendar</title>"),
  });
  const csrf = await signedIn(b, "ann@example.org");
  await b.request(`${DIRECTORY_PATH}/suggest`, suggestion(csrf));
  const [row] = await b.storage.query(stmt("SELECT id FROM directory_request"));
  const kim = await findOrCreatePerson(b.storage, "kim@example.org", { now: NOW });
  await approve(b.storage, { requestId: String(row?.id), curatorId: kim.id, now: NOW });
  expect(await page(b)).toContain("Nothing is listed yet.");
});

it("refuses what can't be suggested, on the page, kept in the fields, escaped, unwritten", async () => {
  const b = await browser({
    now: () => NOW,
    publicGet: serving().get,
    contact: "https://x.example/contact",
  });
  const csrf = await signedIn(b, "ann@example.org");
  const before = b.writes;
  const cases: [Record<string, string>, string][] = [
    [{ link: '"><script>x</script>' }, "That isn&#39;t a link we can read."],
    [{ link: "http://club.example/a.ics" }, "Only https: and webcal: links can be suggested."],
    [{ name: "  " }, "Give the calendar a name"],
    [{ name: "n".repeat(201) }, "A name has at most 200 characters."],
    [{ area: "a".repeat(101) }, "An area has at most 100 characters."],
    [{ topics: "a, b, c, d" }, "At most 3 topics"],
  ];
  for (const [fields, message] of cases) {
    const res = await b.request(`${DIRECTORY_PATH}/suggest`, suggestion(csrf, fields));
    expect(res.status, message).toBe(400);
    const text = await res.text();
    expect(text, message).toContain(message);
    expect(text, message).not.toContain("<script>x");
    expect(text).toContain('<a href="https://x.example/contact">');
  }
  const kept = await (
    await b.request(`${DIRECTORY_PATH}/suggest`, suggestion(csrf, { name: "", area: "<b>Brno" }))
  ).text();
  expect(kept).toContain('value="&lt;b&gt;Brno"');
  expect(b.writes).toBe(before);
});

it("at most MAX_WAITING suggestions wait for one member", async () => {
  const b = await browser({ now: () => NOW });
  const csrf = await signedIn(b, "ann@example.org");
  for (let i = 0; i < MAX_WAITING; i++)
    await b.request(
      `${DIRECTORY_PATH}/suggest`,
      suggestion(csrf, { link: `https://club.example/${i}.ics` }),
    );
  const over = await b.request(
    `${DIRECTORY_PATH}/suggest`,
    suggestion(csrf, { link: "https://club.example/more.ics" }),
  );
  expect(over.status).toBe(400);
  expect(await over.text()).toContain(`You have ${MAX_WAITING} suggestions waiting`);
});

it("a form without its CSRF token changes nothing", async () => {
  const b = await browser({ now: () => NOW });
  await signedIn(b, "ann@example.org");
  const before = b.writes;
  const res = await b.request(`${DIRECTORY_PATH}/suggest`, suggestion("wrong"));
  expect(res.status).toBe(403);
  expect(b.writes).toBe(before);
});

const OPERATORS = { default: "all", operators: ["op@example.org"] } as const;

/** An operator and a member, each signed in; the member has suggested the swing school. */
async function curating() {
  const op = await browser({ now: () => NOW, publicGet: serving().get, capabilities: OPERATORS });
  const opCsrf = await signedIn(op, "op@example.org");
  const ann = op.another();
  const annCsrf = await signedIn(ann, "ann@example.org");
  await ann.request(`${DIRECTORY_PATH}/suggest`, suggestion(annCsrf));
  const [row] = await op.storage.query(stmt("SELECT id, calendar_id FROM directory_request"));
  return { op, opCsrf, ann, annCsrf, id: String(row?.id), calendarId: String(row?.calendar_id) };
}

it("the curators' page is for curators only: 404 for members and for anyone signed out", async () => {
  const { op, ann, annCsrf, id } = await curating();
  expect((await ann.request(CURATE_PATH)).status).toBe(404);
  expect(await page(ann)).not.toContain(CURATE_PATH);
  const before = ann.writes;
  expect((await ann.request(`${CURATE_PATH}/${id}/approve`, post({ csrf: annCsrf }))).status).toBe(
    404,
  );
  expect(ann.writes).toBe(before);
  const out = op.another();
  expect((await out.request(CURATE_PATH)).status).toBe(404);
  // The operator is a curator; the directory leads them to it, and the GET writes nothing.
  expect(await page(op)).toContain(`<a href="${CURATE_PATH}">Curate the directory</a>`);
  const w = op.writes;
  const res = await op.request(CURATE_PATH);
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("private, no-store");
  const text = await res.text();
  expect(text).toContain("<h1>Curating the directory</h1>");
  // What waits, who suggested it, and what the calendar holds.
  expect(text).toContain(
    '<strong>Swing school</strong> <span class="muted">· Brno · dance, swing</span>',
  );
  expect(text).toContain("Suggested by ann@example.org");
  expect(text).toContain("1 event in the next 366 days");
  expect(text).toContain(`action="${CURATE_PATH}/${id}/approve"`);
  expect(op.writes).toBe(w);
});

it("approving lists it; the log says who approved it, never who suggested it", async () => {
  const { op, opCsrf, ann, id, calendarId } = await curating();
  const res = await op.request(`${CURATE_PATH}/${id}/approve`, post({ csrf: opCsrf }));
  expect(res.status).toBe(303);
  expect(res.headers.get("location")).toBe(CURATE_PATH);
  // Approved twice (another curator first): nothing more happens.
  await op.request(`${CURATE_PATH}/${id}/approve`, post({ csrf: opCsrf }));
  const text = await (await op.request(CURATE_PATH)).text();
  expect(text).toContain("Nothing waits.");
  expect(text).toContain(`action="${CURATE_PATH}/listings/${calendarId}/remove"`);
  const log = /<h2>Log<\/h2>[\s\S]*$/.exec(text)?.[0] ?? "";
  expect(log).toContain("op@example.org approved <strong>Swing school</strong>");
  expect(log).not.toContain("ann@");
  expect((log.match(/approved/g) ?? []).length).toBe(1);
  expect(await page(ann)).toContain("Suggested by a member");
});

it("declining and removing are at once, and logged", async () => {
  const { op, opCsrf, ann, annCsrf, id } = await curating();
  await op.request(`${CURATE_PATH}/${id}/decline`, post({ csrf: opCsrf }));
  await ann.request(`${DIRECTORY_PATH}/suggest`, suggestion(annCsrf, { name: "Swing again" }));
  const [row] = await op.storage.query(stmt("SELECT id, calendar_id FROM directory_request"));
  await op.request(`${CURATE_PATH}/${String(row?.id)}/approve`, post({ csrf: opCsrf }));
  expect(await page(ann)).toContain("<strong>Swing again</strong>");
  const removed = await op.request(
    `${CURATE_PATH}/listings/${String(row?.calendar_id)}/remove`,
    post({ csrf: opCsrf }),
  );
  expect(removed.status).toBe(303);
  expect(await page(ann)).toContain("Nothing is listed yet.");
  const text = await (await op.request(CURATE_PATH)).text();
  for (const line of [
    "op@example.org declined <strong>Swing school</strong>",
    "op@example.org approved <strong>Swing again</strong>",
    "op@example.org removed <strong>Swing again</strong>",
  ])
    expect(text).toContain(line);
});

it("a curator's form without its CSRF token changes nothing", async () => {
  const { op, id } = await curating();
  const before = op.writes;
  expect((await op.request(`${CURATE_PATH}/${id}/approve`, post({ csrf: "wrong" }))).status).toBe(
    403,
  );
  expect(op.writes).toBe(before);
});

it("an operator names a curator on the operator page, and removes them; both logged", async () => {
  const { op, opCsrf, ann } = await curating();
  const named = await op.request(
    `${OPERATOR_PATH}/curators`,
    post({ csrf: opCsrf, email: "Ann@Example.org" }),
  );
  expect(named.status).toBe(303);
  let text = await (await op.request(OPERATOR_PATH)).text();
  expect(text).toContain("<h2>Curators</h2>");
  expect(text).toContain("Curate the directory to ann@example.org");
  // Ann curates now.
  expect((await ann.request(CURATE_PATH)).status).toBe(200);
  const annId = /name="person" value="([^"]+)" \/><button type="submit">Remove<\/button>/.exec(
    text,
  )?.[1];
  expect(annId).toBeDefined();
  await op.request(`${OPERATOR_PATH}/curators/remove`, post({ csrf: opCsrf, person: annId ?? "" }));
  text = await (await op.request(OPERATOR_PATH)).text();
  expect(text).toContain("Curate the directory from ann@example.org");
  expect((await ann.request(CURATE_PATH)).status).toBe(404);
  // Not an address: refused, nothing named.
  const bad = await op.request(`${OPERATOR_PATH}/curators`, post({ csrf: opCsrf, email: "nope" }));
  expect(bad.status).toBe(400);
  // A member can't name one.
  const annCsrf = (await home(ann)).csrf;
  expect(
    (
      await ann.request(
        `${OPERATOR_PATH}/curators`,
        post({ csrf: annCsrf, email: "x@example.org" }),
      )
    ).status,
  ).toBe(404);
});
