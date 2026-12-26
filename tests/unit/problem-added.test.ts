// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { createTokenCipher } from "../../src/crypto/tokens.js";
import { stmt } from "../../src/db/port.js";
import { createEvent } from "../../src/events/event.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { issueToken } from "../../src/people/tokens.js";
import { typedAbout } from "../../src/web/problem-about.js";
import { addAccount, type Browser, browser, home, nameActive } from "../property/one-browser.js";

// Add more to a problem report (DESIGN §10 rc77 B4): nothing unless ticked, only what the
// reporter may see and only as they were shown it, never what lets someone in, and theirs alone
// to change. Its storage is in tests/contract/problem.suite.ts, its scripts in the browser tier.

const NOW = "2101-10-01T10:00:00.000Z";
const TITLE = "Dinner with Kestrel";
const PLACE = "12 Old Mill Lane";
const NOTES = "Bring the blue folder";
const cipher = await createTokenCipher([{ id: 1, material: `${"A".repeat(43)}=` }], 1);
const { token: LINK } = await issueToken();

const unescaped = (s: string) =>
  s
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
const field = (page: string, name: string) =>
  unescaped(new RegExp(`name="${name}" value="([^"]*)"`).exec(page)?.[1] ?? "");
/** What the event's tick shows it adds. */
const preview = (page: string) =>
  unescaped(/data-add="about"[\s\S]*?<pre[^>]*>([\s\S]*?)<\/pre>/.exec(page)?.[1] ?? "");
const alert = (page: string) => unescaped(/role="alert">([^<]*)</.exec(page)?.[1] ?? "");

type Vis = "FULL" | "DETAILS" | "BUSY" | "HIDDEN";
/** Ann's event with Bea and Cy on it, and Bea's browser; Dan is on nothing. */
async function dinner(bea: Vis = "FULL", operators: readonly string[] = []) {
  const b = await browser({
    now: () => NOW,
    feedCipher: cipher,
    capabilities: { default: "all", operators },
  });
  const id = async (name: string) =>
    (await findOrCreatePerson(b.storage, `${name}@example.org`, { now: NOW })).id;
  const [ann, beaId, cy] = [await id("ann"), await id("bea"), await id("cy")];
  const event = await createEvent(b.storage, {
    fields: {
      title: TITLE,
      description: `${NOTES}\nhttps://whendowe.example/vote?t=${LINK}`,
      location: PLACE,
      allDay: false,
      startLocal: "2101-10-20T19:00:00",
      endLocal: "2101-10-20T23:00:00",
      tzid: "Europe/Prague",
    },
    creatorId: ann,
    group: null,
    people: [
      { personId: beaId, editTier: "view", visibility: bea },
      { personId: cy, editTier: "view", visibility: "FULL" },
    ],
    now: NOW,
  });
  await addAccount(b, "bea@example.org");
  await nameActive(b, "bea@example.org");
  return { b, path: `/events/${event.id}`, eventId: event.id, bea: beaId };
}

const formFor = async (b: Browser, about: string) =>
  (await b.request(`/problem?${new URLSearchParams({ from: "/events/:id", about })}`)).text();
type Fields = Record<string, string>;
function multipart(fields: Fields): RequestInit {
  const body = new FormData();
  for (const [name, value] of Object.entries(fields)) body.set(name, value);
  return { method: "POST", body };
}
const send = async (b: Browser, page: string, more: Fields) =>
  b.request(
    "/problem",
    multipart({
      csrf: field(page, "csrf"),
      details: field(page, "details"),
      about: field(page, "about"),
      about_seen: field(page, "about_seen"),
      words: "It broke.",
      ...more,
    }),
  );
const linkOf = (res: Response) => {
  expect(res.status).toBe(303);
  return res.headers.get("location") ?? "";
};
const reports = (b: Browser) => b.storage.query(stmt("SELECT * FROM problem_report"));
const act = async (b: Browser, path: string, fields: Fields) =>
  b.request(path, multipart({ csrf: (await home(b)).csrf, ...fields }));

describe("nothing is added unless it is ticked", () => {
  it("offers each thing with its own tick, off, the event with all it would add", async () => {
    const { b, path } = await dinner();
    const event = await (await b.request(path)).text();
    expect(event).toContain(
      `<a href="/problem?from=%2Fevents%2F%3Aid&amp;about=${encodeURIComponent(path)}">Report a problem</a>`,
    );
    b.writes = 0;
    const page = await formFor(b, path);
    expect(b.writes).toBe(0);
    expect(page.match(/type="checkbox" name="add_\w+"/g)).toHaveLength(3);
    expect(page).not.toMatch(/type="checkbox"[^>]*checked/);
    // What only scripts can fill isn't there without them.
    for (const kind of ["page", "where"]) expect(page).toContain(`data-add="${kind}" hidden`);
    expect(page).toContain("<div data-add-more>");
    expect(await formFor(b, "/")).toContain("<div data-add-more hidden>");
    const shown = preview(page);
    for (const said of [`Event: ${TITLE}`, `Place: ${PLACE}`, NOTES, "- bea", "created it"])
      expect(shown).toContain(said);
    expect(shown).toContain("https://whendowe.example/vote?[removed]");
    expect(page).not.toContain(LINK);
  });

  it("ignores what is posted without its tick", async () => {
    const { b, path } = await dinner();
    const res = await send(b, await formFor(b, path), {
      page: `The words of ${TITLE}`,
      where: `2101-10-01 10:00 ${path}`,
    });
    const link = linkOf(res);
    const seen = [
      JSON.stringify((await reports(b)).map(({ person_id: _, ...r }) => r)),
      await (await b.another().request(link)).text(),
      await (await b.another().request(`${link}.txt`)).text(),
    ];
    for (const s of seen)
      for (const said of ["Kestrel", "Old Mill", "folder", path]) expect(s).not.toContain(said);
    expect((await reports(b))[0]).toMatchObject({ added: "{}" });
  });

  it("with everything ticked has the event's words, and still no token", async () => {
    const { b, path } = await dinner();
    const form = await formFor(b, path);
    const link = linkOf(
      await send(b, form, {
        add_page: "1",
        add_about: "1",
        add_where: "1",
        page: `${TITLE}\r\nhttps://whendowe.example/s?t=${LINK} ${LINK}`,
        where: `2101-10-01 10:00 ${path}\r\n2101-10-01 10:01 /vote?t=${LINK}`,
      }),
    );
    const reader = b.another();
    const page = await (await reader.request(link)).text();
    const text = await (await reader.request(`${link}.txt`)).text();
    expect(page).toContain("This has names of events and people in it.");
    // Kept as it was shown.
    expect(unescaped(page)).toContain(preview(form));
    for (const s of [page, text, JSON.stringify(await reports(b))]) {
      expect(s).toContain(TITLE);
      expect(s).toContain(`2101-10-01 10:01 /vote?t=[removed]`);
      expect(s).not.toContain(LINK);
      expect(s).not.toContain("ann@example.org");
    }
    // Everyone's words but ours are marked, whatever is in them.
    const [, theirs = ""] = text.split("Kept until: ");
    const loose = theirs.split("\n").filter((l) => l !== "" && !l.startsWith(">"));
    expect(loose.join("\n")).not.toMatch(/Kestrel|folder|removed/);
    expect(await (await reader.request(link)).text()).not.toContain("Take it out");
  });

  it("offers nothing more to someone without an account, and takes nothing more from them", async () => {
    const { b, path } = await dinner();
    const nobody = b.another();
    await b.storage.batch([stmt("ALTER TABLE instance_operator RENAME TO broken")]);
    const failed = await nobody.request("/", { headers: { accept: "text/html" } });
    const details = field(await failed.text(), "details");
    const form = await (
      await nobody.request("/problem", multipart({ details, about: path }))
    ).text();
    expect(form).toContain("Send the report");
    expect(form).not.toContain("data-add");
    expect(form).not.toContain("Kestrel");
    const link = linkOf(
      await nobody.request(
        "/problem",
        multipart({
          details,
          words: "x",
          add_page: "1",
          page: "Words",
          add_about: "1",
          about: path,
        }),
      ),
    );
    expect((await reports(b))[0]).toMatchObject({ added: null });
    expect(
      (await nobody.request(`${link}/take-out`, multipart({ what: "page" }))).headers.get(
        "location",
      ),
    ).toBe("/auth/sign-in");
  });
});

describe("the event is only as its reporter may see it", () => {
  it("isn't there for someone not on it, or at the hidden tier, as if there were none", async () => {
    const { b, path } = await dinner("HIDDEN");
    const dan = b.another();
    await addAccount(dan, "dan@example.org");
    const none = path.replace(/.$/, (c) => (c === "0" ? "1" : "0"));
    for (const [who, about] of [
      [dan, path],
      [b, path],
      [dan, none],
    ] as const) {
      const page = await formFor(who, about);
      expect(page).not.toContain('data-add="about"');
      expect(page).not.toContain("Kestrel");
      const res = await send(who, page, { add_about: "1", about, about_seen: "x" });
      expect(res.status).toBe(400);
      expect(alert(await res.text())).toBe(
        "There’s nothing at that address that you can add. Nothing was sent.",
      );
    }
    expect(await reports(b)).toEqual([]);
  });

  it("at Busy says Busy, in its history too; with only its details, neither notes nor people", async () => {
    const busy = await dinner("BUSY");
    await busy.b.storage.batch([
      stmt(
        `INSERT INTO change_log (canonical_event_id, revision, actor, source, diff, created_at)
         VALUES (?, 2, ?, 'ui', ?, ?)`,
        busy.eventId,
        busy.bea,
        JSON.stringify({ title: { before: TITLE, after: "Supper with Kestrel" } }),
        NOW,
      ),
    ]);
    const shown = preview(await formFor(busy.b, busy.path));
    expect(shown).toContain("Event: Busy");
    // Its author is in the history at every tier, as on the page (rc13).
    expect(shown).toMatch(/Guest \d{4} created it/);
    expect(shown).not.toMatch(/Kestrel|Old Mill|folder|renamed|Taking part/);
    const details = await dinner("DETAILS");
    const some = preview(await formFor(details.b, details.path));
    expect(some).toContain(`Place: ${PLACE}`);
    expect(some).not.toMatch(/folder|Taking part/);
  });

  it("names only whom its page names, and an address only where it is shown", async () => {
    const { b, path, eventId } = await dinner();
    await b.storage.batch([
      stmt("UPDATE canonical_event SET people_shown = 'editors' WHERE id = ?", eventId),
      stmt(
        `UPDATE event_participation SET handle = CASE edit_tier WHEN 'edit' THEN 'Ann' ELSE 'Cyril' END
         WHERE canonical_event_id = ? AND person_id <> (SELECT id FROM person WHERE email = 'bea@example.org')`,
        eventId,
      ),
    ]);
    const shown = preview(await formFor(b, path));
    expect(shown).toContain("- Ann, can edit");
    expect(shown).toContain("- and 1 more");
    expect(shown).not.toMatch(/Cyril|@example/);
    await b.storage.batch([
      stmt("UPDATE event_participation SET show_email = 1 WHERE canonical_event_id = ?", eventId),
    ]);
    const now = preview(await formFor(b, path));
    expect(now).toContain("- Ann <ann@example.org>, can edit");
    expect(now).not.toContain("cy@example.org");
  });

  it("is read again when it is sent: taken off it since, or changed since, nothing goes", async () => {
    const { b, path, eventId, bea } = await dinner();
    const form = await formFor(b, path);
    await b.storage.batch([
      stmt("UPDATE canonical_event SET location = 'Elsewhere' WHERE id = ?", eventId),
    ]);
    const changed = await send(b, form, { add_about: "1", words: "My words" });
    expect(changed.status).toBe(400);
    const again = await changed.text();
    expect(alert(again)).toContain("Look at what is added about it now");
    expect(preview(again)).toContain("Place: Elsewhere");
    expect(again).toMatch(/name="add_about" value="1"[^>]*checked/);
    expect(again).toContain("My words</textarea>");
    await b.storage.batch([
      stmt(
        "DELETE FROM event_participation WHERE person_id = ? AND canonical_event_id = ?",
        bea,
        eventId,
      ),
    ]);
    const gone = await send(b, again, { add_about: "1" });
    expect(gone.status).toBe(400);
    expect(await gone.text()).not.toContain("Elsewhere");
    expect(await reports(b)).toEqual([]);
  });

  it("is offered from a page that failed too, unless reading it fails as well", async () => {
    const { b, path } = await dinner();
    await b.storage.batch([stmt("ALTER TABLE guest_suggestion RENAME TO broken")]);
    // Its page may or may not read that; the form is what is tested, with a failed page's fields.
    const failed = await formFor(b, path);
    expect(preview(failed)).toContain(TITLE);
    await b.storage.batch([stmt("ALTER TABLE change_log RENAME TO broken_log")]);
    const page = await b.request(path, { headers: { accept: "text/html" } });
    expect(page.status).toBe(500);
    const html = await page.text();
    expect(field(html, "about")).toBe(path);
    const form = await b.request(
      "/problem",
      multipart({ details: field(html, "details"), about: field(html, "about") }),
    );
    expect(form.status).toBe(200);
    expect(await form.text()).not.toContain('data-add="about"');
  });

  it("is taken from an address on this instance only", () => {
    const id = "0193a5c0-1f2e-7abc-8def-0123456789ab";
    const from = (typed: string) => typedAbout(typed, "https://whendowe.example");
    expect(from(` https://whendowe.example/events/${id}/edit?x=1#y `)).toBe(`/events/${id}`);
    expect(from(`/groups/${id}`)).toBe(`/groups/${id}`);
    for (const other of [
      `https://evil.example/events/${id}`,
      `//evil.example/events/${id}`,
      `/people/${id}`,
      "/events/new",
      "https://",
      "",
    ])
      expect(from(other)).toBeNull();
  });
});

describe("on the report's own page", () => {
  it("its reporter adds the event by its address, seeing it first, and takes it out again", async () => {
    const { b, path } = await dinner();
    const link = linkOf(await send(b, await formFor(b, "/"), {}));
    const page = await (await b.request(link)).text();
    expect(page).toContain("Add more to this report");
    expect(page).not.toContain("names of events");
    const typed = { add_about: "1", about: `https://whendowe.example${path}` };
    const first = await act(b, `${link}/add`, typed);
    expect(first.status).toBe(400);
    const looked = await first.text();
    expect(preview(looked)).toContain(TITLE);
    expect(JSON.stringify(await reports(b))).not.toContain("Kestrel");
    const about_seen = field(looked, "about_seen");
    expect(linkOf(await act(b, `${link}/add`, { ...typed, about_seen }))).toBe(link);
    const reader = b.another();
    expect(await (await reader.request(link)).text()).toContain(TITLE);
    expect(linkOf(await act(b, `${link}/take-out`, { what: "about" }))).toBe(link);
    expect(await (await reader.request(link)).text()).not.toContain("Kestrel");
    expect(JSON.stringify(await reports(b))).not.toContain("Kestrel");
  });

  it("nobody else changes it: the link alone doesn't, nor another account with it", async () => {
    const { b, path } = await dinner();
    const link = linkOf(
      await send(b, await formFor(b, path), {
        add_about: "1",
      }),
    );
    const dan = b.another();
    await addAccount(dan, "dan@example.org");
    const seen = await (await dan.request(link)).text();
    expect(seen).toContain(TITLE);
    expect(seen).not.toMatch(/Take it out|Add more to this report|Delete this report/);
    const before = await reports(b);
    expect((await act(dan, `${link}/take-out`, { what: "about" })).status).toBe(404);
    const add = { add_page: "1", page: "Not Bea's" };
    expect((await act(dan, `${link}/add`, add)).status).toBe(404);
    // Nor does its reporter's browser without the form's proof.
    for (const at of ["add", "take-out"])
      expect((await b.request(`${link}/${at}`, multipart({ what: "about" }))).status).toBe(403);
    expect(await reports(b)).toEqual(before);
  });
});

describe("the instance's operators", () => {
  /** An operator's phone, and the one report's page as they have it. */
  async function operator(b: Browser) {
    const op = b.another();
    await addAccount(op, "op@example.org");
    const list = await (await op.request("/operator")).text();
    const path = /href="(\/operator\/problems\/[^"]+)"/.exec(list)?.[1] ?? "";
    const page = await (await op.request(path)).text();
    return { op, path, page };
  }

  it("read what was added, without who sent it, and change none of it", async () => {
    const { b, path } = await dinner("FULL", ["op@example.org"]);
    const link = linkOf(
      await send(b, await formFor(b, path), {
        add_about: "1",
        add_page: "1",
        page: "The page's own words",
        where: `2101-10-01 10:00 ${path}`,
      }),
    );
    const { op, path: at, page } = await operator(b);
    expect(page).toContain(TITLE);
    expect(page).toContain("The page&#39;s own words");
    // Not ticked, so not there either.
    expect(page).not.toContain("Where they were");
    expect(page).not.toMatch(/Take it out|Add more to this report|Delete this report/);
    expect(page).not.toContain("bea@example.org");
    expect(page).not.toContain(link);
    // Only operators; and what is taken out is gone for them too.
    expect((await b.request(at)).status).toBe(404);
    linkOf(await act(b, `${link}/take-out`, { what: "about" }));
    expect(await (await op.request(at)).text()).not.toContain("Kestrel");
  });
});
