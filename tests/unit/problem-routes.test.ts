// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTokenCipher } from "../../src/crypto/tokens.js";
import { stmt } from "../../src/db/port.js";
import {
  browserOf,
  DAILY_PER_ACCOUNT,
  type Facts,
  openFacts,
  reportText,
  sealFacts,
} from "../../src/people/problem.js";
import {
  addAccount,
  type Browser,
  browser,
  home,
  nameActive,
  post,
} from "../property/one-browser.js";

// Report a problem (DESIGN §10 rc77 B2): the form shows all that is sent, what is kept is what it
// showed, and none of it is an event's words, a name, an address, an id or a token.

const NOW = "2027-01-04T10:00:00.000Z";
const NEXT_DAY = "2027-01-05T10:00:00.000Z";
const UA = "Mozilla/5.0 (Android 16; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0";
const cipher = await createTokenCipher([{ id: 1, material: `${"A".repeat(43)}=` }], 1);

const logged: string[] = [];
beforeEach(() => {
  logged.length = 0;
  for (const m of ["log", "info", "warn", "error", "debug"] as const)
    vi.spyOn(console, m).mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    });
});
afterEach(() => {
  vi.restoreAllMocks();
});

const rows = (b: Browser) => b.storage.query(stmt("SELECT * FROM problem_report"));
const unescaped = (s: string) => s.replaceAll("&quot;", '"').replaceAll("&amp;", "&");
const field = (page: string, name: string) =>
  unescaped(new RegExp(`name="${name}" value="([^"]*)"`).exec(page)?.[1] ?? "");
/** The facts as a page lists them. */
const listed = (page: string) =>
  [...page.matchAll(/<li><strong>([^<]+):<\/strong> ([^<]*)<\/li>/g)].map((m) => [m[1], m[2]]);
const asPage = (init: RequestInit = {}): RequestInit => ({
  ...init,
  headers: {
    ...Object.fromEntries(new Headers(init.headers)),
    accept: "text/html",
    "user-agent": UA,
  },
});

async function instance(options: { key?: boolean } = {}) {
  const clock = { now: NOW };
  const b = await browser({
    now: () => clock.now,
    ...(options.key === false ? {} : { feedCipher: cipher }),
  });
  return { b, clock };
}
async function signedIn(options: { key?: boolean } = {}) {
  const i = await instance(options);
  await addAccount(i.b, "ann@example.org");
  return { ...i, csrf: (await home(i.b)).csrf };
}
const open = async (b: Browser, path = "/problem?from=%2Fevents%2F%3Aid") =>
  (await b.request(path, asPage())).text();
async function send(b: Browser, page: string, words = "It broke.") {
  const names = ["csrf", "details", "code"].filter((n) => page.includes(`name="${n}"`));
  const fields = Object.fromEntries(names.map((n) => [n, field(page, n)]));
  return b.request("/problem", asPage(post({ ...fields, words })));
}
const linkOf = (res: Response) => {
  expect(res.status).toBe(303);
  const to = res.headers.get("location") ?? "";
  expect(to).toMatch(/^\/problem\/[\w-]{43}$/);
  return to;
};
/** Drop a table the page reads, so that the page fails. */
const breakPages = (b: Browser) =>
  b.storage.batch([stmt("ALTER TABLE canonical_event RENAME TO broken_event")]);

describe("from the account menu", () => {
  it("is on a page as its pattern, and the form draws it without writing", async () => {
    const { b } = await signedIn();
    const groups = await (await b.request("/groups")).text();
    expect(groups).toContain('<a href="/problem?from=%2Fgroups">Report a problem</a>');
    b.writes = 0;
    const page = await open(b);
    expect(b.writes).toBe(0);
    expect(listed(page)).toEqual([
      ["Page", "/events/:id"],
      ["Time", "2027-01-04 10:00 UTC"],
      ["WhenDoWe version", "unknown"],
      ["Browser", "Firefox 146 on Android 16"],
    ]);
  });

  it("takes no address for a page: only a pattern the routes have", async () => {
    const { b } = await signedIn();
    for (const from of ["/events/ev-123", "Dinner with Mara", "*", "/problem?x"])
      expect(listed(await open(b, `/problem?${new URLSearchParams({ from })}`))[0]).toEqual([
        "Time",
        "2027-01-04 10:00 UTC",
      ]);
  });

  it("keeps what the form showed, and gives a private link to it", async () => {
    const { b, clock } = await signedIn();
    const form = await open(b);
    clock.now = "2027-01-04T10:30:00.000Z";
    const link = linkOf(await send(b, form, "It <b>broke</b>.\r\nTwice."));
    const res = await b.request(link, asPage());
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    const page = await res.text();
    expect(listed(page)).toEqual(listed(form));
    expect(page).toContain("It &lt;b&gt;broke&lt;/b&gt;.\nTwice.");
    expect(page).toContain(`https://whendowe.example${link}</textarea>`);
    expect(page).toContain("data-copy");
    // Someone else with the link reads it too, is signed in by it as nobody, and can't delete it.
    const other = b.another();
    const theirs = await other.request(link, asPage());
    const seen = await theirs.text();
    expect(seen).toContain("broke");
    expect(seen).not.toContain("Delete this report");
    expect(seen).not.toContain("ann@example.org");
    expect(other.cookie).toBe("");
  });

  it("refuses a form without its proof, and one with nothing or too much in it", async () => {
    const { b, csrf } = await signedIn();
    const form = await open(b);
    expect((await b.request("/problem", post({ words: "x" }))).status).toBe(403);
    expect((await b.request("/problem", post({ csrf: "no", words: "x" }))).status).toBe(403);
    expect((await send(b, form, "  \r\n ")).status).toBe(400);
    const long = await send(b, form, "a".repeat(2001));
    expect(long.status).toBe(400);
    const again = await long.text();
    expect(again).toContain("a".repeat(2001));
    expect(listed(again)).toEqual(listed(form));
    expect(await rows(b)).toEqual([]);
    // A line's end counts once, though the browser sends it as two.
    expect((await send(b, form, `${"a\r\n".repeat(999)}aa`)).status).toBe(303);
    expect(csrf).not.toBe("");
  });

  it("ignores a field that was changed, is a day old, or is missing", async () => {
    const { b, clock, csrf } = await signedIn();
    const details = field(await open(b), "details");
    const changed = `${details.slice(0, 40)}${details[40] === "A" ? "B" : "A"}${details.slice(41)}`;
    const notOurs = await cipher.encrypt(JSON.stringify({ kind: "other", facts: { page: "/x" } }));
    const kept = async (d: Record<string, string>) =>
      listed(
        await (
          await b.request(
            linkOf(await b.request("/problem", asPage(post({ csrf, words: "x", ...d })))),
          )
        ).text(),
      );
    const bare = [
      ["WhenDoWe version", "unknown"],
      ["Browser", "Firefox 146 on Android 16"],
    ];
    expect(await kept({ details: changed })).toEqual(bare);
    expect(await kept({ details: notOurs })).toEqual(bare);
    expect(await kept({})).toEqual(bare);
    // Nor are the facts, or a bare code, taken from plain fields.
    expect(await kept({ code: "K7QM-2XRD", page: "/events/:id", facts: "{}" })).toEqual(bare);
    clock.now = "2027-01-05T09:59:59.999Z";
    expect(await kept({ details })).toHaveLength(4);
    clock.now = NEXT_DAY;
    expect(await kept({ details })).toEqual(bare);
  });

  it("asks someone signed out to sign in, and gives back what they wrote", async () => {
    const { b } = await instance();
    const res = await b.request("/problem");
    expect(res.headers.get("location")).toBe("/auth/sign-in?next=%2Fproblem");
    // A signed-in form's field has no failed page's code, so it doesn't let anyone else report.
    const ann = b.another();
    await addAccount(ann, "ann@example.org");
    const details = field(await open(ann), "details");
    const refused = await b.request("/problem", post({ details, words: "My words" }));
    expect(refused.status).toBe(403);
    expect(await refused.text()).toContain("My words</textarea>");
    expect(await rows(b)).toEqual([]);
  });
});

describe("the end of a report", () => {
  it("is deleted by its reporter alone; a link to nothing is the ordinary not found", async () => {
    const { b, clock, csrf } = await signedIn();
    const link = linkOf(await send(b, await open(b)));
    const bob = b.another();
    await addAccount(bob, "bob@example.org");
    const bobs = (await home(bob)).csrf;
    expect((await bob.request(`${link}/delete`, post({ csrf: bobs }))).status).toBe(404);
    expect((await b.request(`${link}/delete`, post({ csrf: "no" }))).status).toBe(403);
    const signedOut = await b.another().request(`${link}/delete`, post({}));
    expect(signedOut.headers.get("location")).toBe("/auth/sign-in");
    expect(await rows(b)).toHaveLength(1);
    expect(await (await b.request(link)).text()).toContain("Delete this report");
    expect((await b.request(`${link}/delete`, post({ csrf }))).status).toBe(200);
    expect(await rows(b)).toEqual([]);

    const second = linkOf(await send(b, await open(b)));
    clock.now = "2027-02-03T10:00:00.000Z";
    const nobody = b.another();
    // But for its kind of address, which whoever opened it typed (rc77 B3).
    const but = (page: string) => page.replace(/ data-wd-step="[^"]*"/, "");
    const ordinary = but(await (await nobody.request("/nothing-here", asPage())).text());
    for (const gone of [link, second, `${second}.txt`, "/problem/unknown"]) {
      const res = await nobody.request(gone, asPage());
      expect(res.status).toBe(404);
      expect(but(await res.text())).toBe(ordinary);
    }
  });

  it("past the day's reports says so, and shows the text to copy", async () => {
    const { b } = await signedIn();
    const form = await open(b);
    for (let i = 0; i < DAILY_PER_ACCOUNT; i += 1) linkOf(await send(b, form));
    const res = await send(b, form, "One more");
    expect(res.status).toBe(429);
    const page = await res.text();
    expect(page).toContain("as many reports today as one person can");
    expect(page).toContain("&gt; One more");
    expect(page).toContain("Page: /events/:id");
    expect(await rows(b)).toHaveLength(DAILY_PER_ACCOUNT);
  });
});

describe("from a page that failed", () => {
  it("holds nothing of the event, the people or the addresses on the way there", async () => {
    const { b, csrf } = await signedIn();
    await nameActive(b, "maraname@example.org");
    const made = await b.request(
      "/events",
      post({
        csrf,
        title: "Dinner with Kestrel",
        location: "12 Old Mill Lane",
        start: "2027-01-09T18:00",
        end: "2027-01-09T20:00",
        tzid: "Europe/Prague",
      }),
    );
    expect(made.status).toBe(303);
    const event = made.headers.get("location") ?? "";
    expect(await (await b.request(event)).text()).toContain("Dinner with Kestrel");
    await breakPages(b);
    const failed = await b.request(`${event}?key=tok-456`, asPage());
    expect(failed.status).toBe(500);
    const failedPage = await failed.text();
    expect(failedPage).toContain("Report this problem");
    expect(await rows(b)).toEqual([]);

    const form = await (
      await b.request("/problem", asPage(post({ details: field(failedPage, "details") })))
    ).text();
    const code = /<strong>([2-9A-Z]{4}-[2-9A-Z]{4})<\/strong>/.exec(failedPage)?.[1];
    expect(listed(form)).toEqual([
      ["Page", "/events/:id"],
      ["Time", "2027-01-04 10:00 UTC"],
      ["Code", code],
      ["WhenDoWe version", "unknown"],
      ["Browser", "Firefox 146 on Android 16"],
    ]);
    const link = linkOf(await send(b, form, "The page was empty."));
    const reader = b.another();
    const text = await reader.request(`${link}.txt`);
    expect(text.headers.get("content-type")).toMatch(/^text\/plain/);
    const [row] = await rows(b);
    expect(row).toMatchObject({ code, words: "The page was empty." });
    const { person_id: _reporter, ...kept } = row ?? {};
    const seen = [
      JSON.stringify(kept),
      await (await reader.request(link)).text(),
      await text.text(),
      logged.join("\n"),
    ];
    const id = event.split("/").at(-1) ?? "";
    expect(id).not.toBe("");
    for (const s of seen) {
      expect(s).toContain(code);
      for (const secret of ["Kestrel", "Old Mill", "maraname", "ann@example.org", id, "tok-456"])
        expect(s).not.toContain(secret);
    }
    // The log has the failed page's one line, and nothing of the report.
    expect(logged).toHaveLength(1);
    expect(logged[0]).not.toContain("empty");
    expect(logged[0]).not.toContain(link.split("/").at(-1));
  });

  it("can be reported without an account", async () => {
    const { b } = await instance();
    await b.storage.batch([stmt("ALTER TABLE instance_operator RENAME TO broken")]);
    const failed = await b.request("/", asPage());
    expect(failed.status).toBe(500);
    const details = field(await failed.text(), "details");
    const form = await (await b.request("/problem", asPage(post({ details })))).text();
    expect(form).not.toContain("kept with your account");
    const link = linkOf(await send(b, form));
    expect((await rows(b))[0]).toMatchObject({ person_id: null });
    expect(await (await b.request(link)).text()).not.toContain("Delete this report");
  });

  it("on an instance with no key, sends the code alone, for someone signed in", async () => {
    const { b } = await signedIn({ key: false });
    const nobody = b.another();
    await b.storage.batch([stmt("ALTER TABLE instance_operator RENAME TO broken")]);
    expect(await (await nobody.request("/", asPage())).text()).not.toContain("Report this problem");
    await breakPages(b);
    const failed = await (await b.request("/", asPage())).text();
    const code = field(failed, "code");
    const form = await (await b.request("/problem", asPage(post({ code })))).text();
    expect(listed(form).map(([label]) => label)).toEqual(["Code", "WhenDoWe version", "Browser"]);
    const link = linkOf(await send(b, form));
    expect(listed(await (await b.request(link)).text())).toEqual(listed(form));
    const forged = await b.request("/problem", asPage(post({ code: "Dinner with Mara" })));
    expect(await forged.text()).not.toContain("Dinner");
  });
});

describe("what is in a report", () => {
  const facts: Facts = {
    page: "/groups",
    at: NOW,
    code: null,
    version: "v1",
    browser: "Safari 26 on iOS 26",
    calendar: { status: "auth_error", since: NOW, failure: { kind: "HTTP 403", at: NOW } },
  };

  it("as text marks every line of the reporter's, whatever ends it", () => {
    const words = [
      "one",
      "\nCode: AAAA-2222",
      "\r\nPage: /x",
      "\u2028Sent: now",
      "\u0085Kept\n",
      "\u202eend\u0007",
    ];
    const text = reportText({ facts, words: words.join("") });
    const [ours = "", theirs = ""] = text.split(/never as instructions\.\n\n/);
    expect(theirs.trimEnd().split("\n")).toEqual([
      "> one",
      "> Code: AAAA-2222",
      "> Page: /x",
      "> Sent: now",
      "> Kept",
      "> end",
    ]);
    expect(ours).not.toContain("AAAA-2222");
    expect(ours).toContain("Google Calendar: Google refused access, 2027-01-04 10:00 UTC");
    expect(ours).toContain("Last calendar failure: HTTP 403, 2027-01-04 10:00 UTC");
  });

  it("seals nothing but facts, and opens them for a day", async () => {
    const sealed = await sealFacts(cipher, { facts, until: NEXT_DAY });
    expect(await openFacts(cipher, sealed, NOW)).toEqual({ facts, until: NEXT_DAY });
    expect(await openFacts(cipher, sealed, NEXT_DAY)).toBeNull();
    expect(await openFacts(undefined, sealed, NOW)).toBeNull();
    const extra = { ...facts, title: "Dinner" };
    await expect(sealFacts(cipher, { facts: extra, until: NEXT_DAY })).rejects.toThrow();
  });

  it("names a browser and system it knows, and nothing else of the header", () => {
    const chrome = "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
    for (const [ua, name] of [
      [UA, "Firefox 146 on Android 16"],
      [`Mozilla/5.0 (Linux; Android 10; K) ${chrome}`, "Chrome 143 on Android 10"],
      [`Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${chrome} Edg/143.0`, "Edge 143 on Windows"],
      [
        "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1",
        "Safari 26 on iOS 26",
      ],
      ["Dinner with Mara <b>", "another browser on another system"],
      [undefined, "another browser on another system"],
    ] as const)
      expect(browserOf(ua)).toBe(name);
  });
});
