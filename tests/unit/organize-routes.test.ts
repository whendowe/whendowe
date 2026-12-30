// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { stmt } from "../../src/db/port.js";
import { MAX_WAITING } from "../../src/following/directory.js";
import type { PublicGet, PublicResponse } from "../../src/following/fetch.js";
import { refreshCalendar } from "../../src/following/follow.js";
import { DIRECTORY_PATH } from "../../src/web/routes/directory.js";
import { ORGANIZE_PATH } from "../../src/web/routes/organize.js";
import { addAccount, type Browser, browser, home, post } from "../property/one-browser.js";

// The organizer's page (DESIGN §10 rc71 *Around here*, D3b): for everyone signed in and nobody
// else; getting a code for a calendar you run, which fetches nothing; the code waiting, with what
// to do and Withdraw; once a read of the calendar finds it, the listing as yours, with Change and
// Remove, which only you can do. Every action a POST form with its CSRF, the GET writing nothing.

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
/** The calendar, with `code` in its description. */
const calendar = (code: string) =>
  [
    "BEGIN:VCALENDAR",
    "X-WR-CALNAME:Swing school",
    `X-WR-CALDESC:Socials every Saturday. ${code}`,
    "BEGIN:VEVENT",
    "UID:social",
    "DTSTART:20261226T180000Z",
    "DTEND:20261226T210000Z",
    "SUMMARY:Social",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");

async function signedIn(b: Browser, email: string) {
  await addAccount(b, email);
  return (await home(b)).csrf;
}
const text = async (b: Browser, path = ORGANIZE_PATH) => (await b.request(path)).text();
const adding = (csrf: string, fields: Record<string, string> = {}) =>
  post({
    csrf,
    link: URL_ICS,
    name: "Swing school",
    area: "Brno",
    topics: "Dance, swing",
    ...fields,
  });

/** Ann asks for a code for the swing school; the code, and the calendar's id. */
async function asked(b: Browser, csrf: string) {
  const res = await b.request(ORGANIZE_PATH, adding(csrf));
  expect(res.status).toBe(303);
  expect(res.headers.get("location")).toBe(`${ORGANIZE_PATH}#codes`);
  const [row] = await b.storage.query(
    stmt("SELECT id, code, calendar_id FROM directory_request WHERE kind = 'claim'"),
  );
  return { id: String(row?.id), code: String(row?.code), calendarId: String(row?.calendar_id) };
}

/** The instance reads the calendar, and finds `code` in it. */
async function readWith(b: Browser, calendarId: string, code: string) {
  const get: PublicGet = async () => answer(calendar(code));
  await refreshCalendar(b.storage, get, calendarId, NOW);
}

it("is for the signed in only: 404 for anyone else, and its GET writes nothing", async () => {
  const b = await browser({ now: () => NOW });
  expect((await b.request(ORGANIZE_PATH)).status).toBe(404);
  expect((await b.request(ORGANIZE_PATH, post({ link: URL_ICS }))).status).toBe(404);
  const csrf = await signedIn(b, "ann@example.org");
  await asked(b, csrf);
  const before = b.writes;
  const res = await b.request(ORGANIZE_PATH);
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("private, no-store");
  expect(await res.text()).toContain("<h1>Your calendars in the directory</h1>");
  expect(b.writes).toBe(before);
  // The directory links to it.
  expect(await text(b, DIRECTORY_PATH)).toContain(`<a href="${ORGANIZE_PATH}">`);
});

it("a code waits with what to do and until when; asking fetches nothing", async () => {
  const fetched: string[] = [];
  const b = await browser({
    now: () => NOW,
    publicGet: async (url) => {
      fetched.push(url);
      return answer(calendar(""));
    },
  });
  const csrf = await signedIn(b, "ann@example.org");
  const { id, code } = await asked(b, csrf);
  expect(fetched).toEqual([]);
  expect(code).toMatch(/^whendowe-[2-9A-Z]{4}-[2-9A-Z]{4}$/);
  const page = await text(b);
  expect(page).toContain('<h2 id="codes">Waiting for its code</h2>');
  expect(page).toContain(`<code class="code">${code}</code>`);
  expect(page).toContain("The code works until 2026-12-27 12:00 (UTC)");
  expect(page).toContain(`action="${ORGANIZE_PATH}/codes/${id}/withdraw"`);
  expect(page).not.toContain("Listed by you");
  // Nothing is listed yet: the directory says so.
  expect(await text(b, DIRECTORY_PATH)).toContain("Nothing is listed yet.");
});

it("a read that finds the code lists it as yours, added by its organizer", async () => {
  const b = await browser({ now: () => NOW });
  const csrf = await signedIn(b, "ann@example.org");
  const { code, calendarId } = await asked(b, csrf);
  await readWith(b, calendarId, code);
  const page = await text(b);
  expect(page).toContain('<h2 id="listed">Listed by you</h2>');
  expect(page).not.toContain("Waiting for its code");
  expect(page).toContain(`action="${ORGANIZE_PATH}/listings/${calendarId}/change"`);
  expect(page).toContain(`action="${ORGANIZE_PATH}/listings/${calendarId}/remove"`);
  expect(page).toContain('value="dance, swing"');
  const directory = await text(b, DIRECTORY_PATH);
  expect(directory).toContain("<strong>Swing school</strong>");
  expect(directory).toContain("Added by its organizer");
  // Asking again for a calendar you listed is refused, on the page.
  const again = await b.request(ORGANIZE_PATH, adding(csrf));
  expect(again.status).toBe(400);
  expect(await again.text()).toContain("listed by you");
});

it("a code for a calendar another organizer listed says that it waits for a curator", async () => {
  const b = await browser({ now: () => NOW });
  const csrf = await signedIn(b, "ann@example.org");
  const { code, calendarId } = await asked(b, csrf);
  expect(await text(b)).not.toContain("added by another organizer");
  await readWith(b, calendarId, code);
  const bob = b.another();
  await bob.request(ORGANIZE_PATH, adding(await signedIn(bob, "bob@example.org")));
  expect(await text(bob)).toContain(
    "added by another organizer. Your code lists it only once a curator has removed that listing.",
  );
});

it("only its organizer changes or removes a listing; a wrong field shows beside it, unwritten", async () => {
  const b = await browser({ now: () => NOW });
  const csrf = await signedIn(b, "ann@example.org");
  const { code, calendarId } = await asked(b, csrf);
  await readWith(b, calendarId, code);
  const change = `${ORGANIZE_PATH}/listings/${calendarId}/change`;
  const remove = `${ORGANIZE_PATH}/listings/${calendarId}/remove`;

  const bob = b.another();
  const bobCsrf = await signedIn(bob, "bob@example.org");
  const before = b.writes;
  expect((await bob.request(change, post({ csrf: bobCsrf, name: "Mine" }))).status).toBe(404);
  expect((await bob.request(remove, post({ csrf: bobCsrf }))).status).toBe(404);
  expect(b.writes).toBe(before);

  const wrong = await b.request(change, post({ csrf, name: " ", area: "<b>Brno", topics: "" }));
  expect(wrong.status).toBe(400);
  const shown = await wrong.text();
  expect(shown).toContain("Give the calendar a name");
  expect(shown).toContain("<details open>");
  expect(shown).toContain('value="&lt;b&gt;Brno"');
  expect(b.writes).toBe(before);

  const changed = await b.request(
    change,
    post({ csrf, name: "Swing School Brno", area: "Old Mill", topics: "dance" }),
  );
  expect(changed.status).toBe(303);
  expect(await text(b, DIRECTORY_PATH)).toContain("<strong>Swing School Brno</strong>");

  const removed = await b.request(remove, post({ csrf }));
  expect(removed.status).toBe(303);
  expect(await text(b)).not.toContain("Listed by you");
  expect(await text(b, DIRECTORY_PATH)).toContain("Nothing is listed yet.");
});

it("withdrawing a code is yours alone", async () => {
  const b = await browser({ now: () => NOW });
  const csrf = await signedIn(b, "ann@example.org");
  const { id } = await asked(b, csrf);
  const bob = b.another();
  const bobCsrf = await signedIn(bob, "bob@example.org");
  const path = `${ORGANIZE_PATH}/codes/${id}/withdraw`;
  expect((await bob.request(path, post({ csrf: bobCsrf }))).status).toBe(404);
  expect((await b.request(path, post({ csrf }))).status).toBe(303);
  expect(await text(b)).not.toContain("Waiting for its code");
});

it("refuses what can't be added, on the page, kept in the fields, escaped, unwritten", async () => {
  const b = await browser({ now: () => NOW });
  const csrf = await signedIn(b, "ann@example.org");
  const before = b.writes;
  const cases: [Record<string, string>, string][] = [
    [{ link: '"><script>x</script>' }, "That isn&#39;t a link we can read."],
    [{ link: "http://club.example/a.ics" }, "Only https: and webcal: links"],
    [{ name: "  " }, "Give the calendar a name"],
    [{ topics: "a, b, c, d" }, "At most 3 topics"],
  ];
  for (const [fields, message] of cases) {
    const res = await b.request(ORGANIZE_PATH, adding(csrf, fields));
    expect(res.status, message).toBe(400);
    const page = await res.text();
    expect(page, message).toContain(message);
    expect(page, message).not.toContain("<script>x");
  }
  expect(b.writes).toBe(before);
});

it("at most MAX_WAITING codes wait for one person", async () => {
  const b = await browser({ now: () => NOW });
  const csrf = await signedIn(b, "ann@example.org");
  for (let i = 0; i < MAX_WAITING; i++)
    await b.request(ORGANIZE_PATH, adding(csrf, { link: `https://club.example/${i}.ics` }));
  const over = await b.request(
    ORGANIZE_PATH,
    adding(csrf, { link: "https://club.example/more.ics" }),
  );
  expect(over.status).toBe(400);
  expect(await over.text()).toContain(`You have ${MAX_WAITING} codes waiting`);
});

it("a form without its CSRF token changes nothing", async () => {
  const b = await browser({ now: () => NOW });
  await signedIn(b, "ann@example.org");
  const before = b.writes;
  expect((await b.request(ORGANIZE_PATH, adding("wrong"))).status).toBe(403);
  expect(b.writes).toBe(before);
});
