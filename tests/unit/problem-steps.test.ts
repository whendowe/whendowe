// SPDX-License-Identifier: AGPL-3.0-or-later
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createTokenCipher } from "../../src/crypto/tokens.js";
import { stmt } from "../../src/db/port.js";
import { NO_TAB, type Tab, tabLines, tabOf, tabSchema } from "../../src/people/problem-tab.js";
import { exportPerson } from "../../src/privacy/export.js";
import { problemTabAssets } from "../../src/web/problem-tab.js";
import { OPERATOR_PATH } from "../../src/web/routes/operator.js";
import { STEPS_KEY, stepsAssets } from "../../src/web/steps.js";
import {
  addAccount,
  type Browser,
  browser,
  home,
  post,
  tokensIn,
} from "../property/one-browser.js";

// The last steps, and the operators' list of reports (DESIGN §10 rc77 B3). The two scripts are
// taken from the assets and run as the pages run them, against a stand-in for the page; the real
// thing is driven in tests/browser/problem.spec.ts.

const sourceOf = (assets: string) =>
  assets.slice(assets.indexOf("<script>") + 8, assets.lastIndexOf("</script>"));
const STEPS = sourceOf(stepsAssets().value);
const FORM = sourceOf(problemTabAssets().value);

it("the scripts hold nothing a tagged template would cook or escape", () => {
  for (const source of [STEPS, FORM]) expect(source).not.toMatch(/[\\`]|\$\{|&(?:amp|quot|#)/);
});

const keptSchema = z.object({
  who: z.string(),
  steps: tabSchema.shape.steps,
  errors: tabSchema.shape.errors,
  where: z.array(z.string()),
  words: z.string(),
});
interface Opened {
  readonly page: string;
  /** Its address (B4); the pattern when it doesn't matter. */
  readonly at?: string;
  readonly answered?: number;
  readonly who?: string;
  readonly copy?: boolean;
}

/** One tab: open() runs the script as a page does, and gives what the tab holds after it. */
function tab(blocked = false) {
  const held = new Map<string, string>();
  const refuse = () => {
    throw new Error("blocked");
  };
  const sessionStorage = {
    getItem: (k: string) => (blocked ? refuse() : (held.get(k) ?? null)),
    setItem: (k: string, v: string) => (blocked ? refuse() : held.set(k, v)),
  };
  const raw = () => held.get(STEPS_KEY) ?? "";
  const kept = () => keptSchema.parse(JSON.parse(raw()));
  const open = (o: Opened) => {
    const on = new Map<string, (e: unknown) => void>();
    const attributes: Record<string, string> = {
      "data-wd-step": o.page,
      "data-answered": String(o.answered ?? 200),
      "data-who": o.who ?? "ann",
    };
    runInNewContext(STEPS, {
      sessionStorage,
      location: {
        protocol: "https:",
        pathname: (o.at ?? o.page).split("?")[0],
        search: (o.at ?? "").replace(/^[^?]*/, ""),
      },
      window: { addEventListener: (name: string, f: (e: unknown) => void) => on.set(name, f) },
      getComputedStyle: () => ({ display: "block", visibility: "visible" }),
      document: {
        body: {
          nodeType: 1,
          tagName: "BODY",
          childNodes: [{ nodeType: 3, data: `The words of ${o.page}` }],
        },
        querySelector: (q: string) =>
          q === "[data-wd-step]"
            ? { getAttribute: (name: string) => attributes[name] ?? null }
            : q === ".wd-copy" && o.copy === true
              ? {}
              : null,
      },
    });
    const fire = (name: string, e: unknown) => on.get(name)?.(e);
    /** Taps Report a problem in the menu, or something else. */
    const tap = (report = true) =>
      fire("click", { target: { closest: () => (report ? {} : null) } });
    return { fire, tap };
  };
  return { open, kept, raw, pages: () => kept().steps.map((s) => s.page) };
}

describe("the steps in a tab", () => {
  it("are the last twenty pages: which kind, when to the second, how each was answered", () => {
    const t = tab();
    for (let i = 0; i < 25; i += 1) t.open({ page: `/p${i}`, answered: i === 24 ? 500 : 200 });
    expect(t.pages()).toEqual(Array.from({ length: 20 }, (_, i) => `/p${i + 5}`));
    expect(t.kept().steps.at(-1)).toMatchObject({ page: "/p24", answered: 500 });
    expect(t.kept().steps[0]?.at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  });

  it("leave out the report's own pages", () => {
    const t = tab();
    for (const page of ["/groups", "/problem", "/problem/:token"]) t.open({ page });
    expect(t.pages()).toEqual(["/groups"]);
  });

  it("go when the account they were made with is no longer the one in use", () => {
    const t = tab();
    t.open({ page: "/", who: "-" });
    t.open({ page: "/groups", who: "ann" });
    // What came before signing in stays; a page that couldn't tell who it was changes nothing.
    t.open({ page: "/events/:id", who: "?", answered: 500 });
    expect(t.pages()).toEqual(["/", "/groups", "/events/:id"]);
    t.open({ page: "/", who: "-" });
    expect(t.pages()).toEqual(["/"]);
    t.open({ page: "/groups", who: "ann" });
    // Signed out in another tab, and in as someone else, before this one opened the form.
    t.open({ page: "/problem", who: "bob" });
    expect(t.pages()).toEqual([]);
  });

  it("say a copy read offline is one, and don't take who it was kept for as who is here", () => {
    const t = tab();
    t.open({ page: "/groups", who: "bob" });
    t.open({ page: "/", who: "ann", copy: true });
    expect(t.kept().steps.map((s) => s.answered)).toEqual([200, 0]);
    expect(t.kept().who).toBe("bob");
  });

  it("have errors as kinds and places, never what they say; the last five, and only ours", () => {
    const t = tab();
    const page = t.open({ page: "/events/:id" });
    const error = new TypeError("Dinner with Kestrel is not a function");
    const at = { filename: "https://x.example/events/ev-1?t=tok", lineno: 41, colno: 7 };
    page.fire("error", { ...at, error, message: error.message });
    page.fire("error", { ...at, filename: "moz-extension://a/b.js", error });
    page.fire("error", { ...at, filename: "", error });
    page.fire("unhandledrejection", { reason: "Kestrel" });
    page.fire("unhandledrejection", { reason: { name: "Kestrel Error" } });
    expect(t.kept().errors).toMatchObject([
      { page: "/events/:id", kind: "TypeError", line: 41, column: 7 },
      { page: "/events/:id", kind: "another error", line: 0, column: 0 },
      { page: "/events/:id", kind: "another error", line: 0, column: 0 },
    ]);
    expect(t.raw()).not.toMatch(/Kestrel|ev-1|tok/);
    for (let i = 0; i < 9; i += 1) page.fire("error", { ...at, error, lineno: i + 1 });
    expect(t.kept().errors.map((e) => e.line)).toEqual([5, 6, 7, 8, 9]);
  });

  it("have their addresses beside them, cleaned, and never in a step (B4)", () => {
    const t = tab();
    const token = "A1b2".repeat(11).slice(0, 43);
    t.open({ page: "/vote", at: `/vote?t=${token}&view=list`, who: "-" });
    t.open({ page: "/feed/:file", at: `/feed/${token}.ics`, who: "-" });
    t.open({ page: "/problem/:token", at: `/problem/${token}` });
    expect(t.kept().where.map((line) => line.slice(17))).toEqual([
      "/vote?t=[removed]&view=list",
      "/feed/[removed]",
    ]);
    expect(t.kept().where[0]).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d \/vote/);
    expect(t.raw()).not.toContain(token);
    expect(JSON.stringify(t.kept().steps)).not.toContain("removed");
    for (let i = 0; i < 25; i += 1) t.open({ page: `/p${i}` });
    expect(t.kept().where).toHaveLength(20);
  });

  it("have the words of the page Report a problem was tapped on, until the next page (B4)", () => {
    const t = tab();
    const page = t.open({ page: "/groups" });
    expect(t.kept().words).toBe("");
    page.tap(false);
    expect(t.kept().words).toBe("");
    page.tap();
    expect(t.kept().words).toBe("The words of /groups\n");
    t.open({ page: "/problem" });
    t.open({ page: "/problem/:token" });
    expect(t.kept().words).toBe("The words of /groups\n");
    t.open({ page: "/" });
    expect(t.kept().words).toBe("");
    // A copy read offline may be another account's page.
    t.open({ page: "/", copy: true }).tap();
    expect(t.kept().words).toBe("");
  });

  it("forget the addresses and the words with the rest, by the same rule (B4)", () => {
    for (const next of ["-", "bob"]) {
      const t = tab();
      t.open({ page: "/groups", at: "/groups/ann-s" }).tap();
      t.open({ page: "/problem", who: "?" });
      expect(t.kept().words).not.toBe("");
      t.open({ page: "/problem", who: next });
      expect(t.kept()).toEqual({ who: next, steps: [], errors: [], where: [], words: "" });
    }
  });

  it("are not kept where the browser keeps nothing, and the page goes on", () => {
    const t = tab(true);
    t.open({ page: "/" }).fire("unhandledrejection", { reason: null });
    expect(t.raw()).toBe("");
  });
});

const TAB: Tab = {
  width: 390,
  height: 844,
  dark: true,
  text: 16,
  zone: "Europe/Prague",
  steps: [
    { page: "/events/:id", at: "2027-01-04T09:59:07Z", answered: 200 },
    { page: "/", at: "2027-01-04T09:59:30Z", answered: 0 },
    { page: "no page", at: "2027-01-04T09:59:58Z", answered: 404 },
  ],
  errors: [
    { page: "/", at: "2027-01-04T09:59:31Z", kind: "TypeError", line: 41, column: 7 },
    { page: "/", at: "2027-01-04T09:59:32Z", kind: "another error", line: 0, column: 0 },
  ],
};

it("the form's script says a tab in the same words as the report", () => {
  const sandbox: { WhenDoWeTab?: unknown } = {};
  runInNewContext(FORM, sandbox);
  const { lines } = z
    .object({ lines: z.custom<(t: unknown) => unknown>((v) => typeof v === "function") })
    .parse(sandbox.WhenDoWeTab);
  for (const t of [TAB, { ...TAB, dark: false, zone: null, steps: [], errors: [] }])
    expect(JSON.parse(JSON.stringify(lines(t)))).toEqual(tabLines(t));
  expect(tabLines(TAB)).toEqual({
    facts: [
      ["Window", "390 by 844"],
      ["Colours", "dark"],
      ["Text size", "16 px"],
      ["Time zone", "Europe/Prague"],
    ],
    steps: [
      "2027-01-04 09:59:07 UTC · /events/:id · answered 200",
      "2027-01-04 09:59:30 UTC · / · a copy kept on the device",
      "2027-01-04 09:59:58 UTC · no page · answered 404",
    ],
    errors: [
      "2027-01-04 09:59:31 UTC · / · TypeError, line 41, column 7",
      "2027-01-04 09:59:32 UTC · / · another error",
    ],
  });
});

it("takes nothing in a tab but kinds, times and sizes, and names no page the routes don't have", () => {
  const isPage = (page: string) => ["/", "/events/:id", "no page"].includes(page);
  expect(tabOf(JSON.stringify(TAB), isPage)).toEqual(TAB);
  const [step] = TAB.steps;
  const address = { ...TAB, steps: [{ ...step, page: "/events/ev-123?t=tok" }] };
  expect(tabOf(JSON.stringify(address), isPage)?.steps[0]?.page).toBe("another page");
  for (const wrong of [
    { ...TAB, title: "Dinner" },
    { ...TAB, zone: "Dinner with Kestrel" },
    { ...TAB, steps: Array.from({ length: 21 }, () => step) },
    { ...TAB, steps: [{ ...step, address: "/events/ev-123" }] },
    { ...TAB, steps: [{ ...step, at: "Dinner" }] },
    { ...TAB, errors: [{ ...TAB.errors[0], kind: "Dinner with Kestrel" }] },
  ])
    expect(tabOf(JSON.stringify(wrong), isPage)).toBeUndefined();
  for (const none of [undefined, "", "{", "null", " ".repeat(9000)])
    expect(tabOf(none, isPage)).toBeUndefined();
});

// --- Through the app ------------------------------------------------------------------------

const NOW = "2027-01-04T10:00:00.000Z";
const cipher = await createTokenCipher([{ id: 1, material: `${"A".repeat(43)}=` }], 1);
const unescaped = (s: string) => s.replaceAll("&quot;", '"').replaceAll("&amp;", "&");
const field = (page: string, name: string) =>
  unescaped(new RegExp(`name="${name}" value="([^"]*)"`).exec(page)?.[1] ?? "");

async function instance() {
  const clock = { now: NOW };
  const b = await browser({
    now: () => clock.now,
    feedCipher: cipher,
    capabilities: { default: "all", operators: ["op@example.org"] },
  });
  await addAccount(b, "ann@example.org");
  return { b, clock };
}
async function report(b: Browser, words: string, tabField?: string): Promise<string> {
  const form = await (await b.request("/problem?from=%2Fgroups")).text();
  const res = await b.request(
    "/problem",
    post({
      csrf: field(form, "csrf"),
      details: field(form, "details"),
      words,
      ...(tabField === undefined ? {} : { tab: tabField }),
    }),
  );
  expect(res.status).toBe(303);
  return res.headers.get("location") ?? "";
}

describe("every page", () => {
  const stepOf = (page: string) =>
    /data-wd-step="([^"]*)" data-answered="(\d+)" data-who="([^"]*)"/.exec(page)?.slice(1, 4);

  it("says its kind and how it was answered, never its address", async () => {
    const { b } = await instance();
    const [, , who = ""] = stepOf(await (await b.request("/")).text()) ?? [];
    expect(who).toMatch(/^.{8}$/);
    for (const [path, page, answered] of [
      ["/groups?t=tok-456", "/groups", "200"],
      ["/events/ev-123?t=tok-456", "/events/:id", "404"],
      ["/nothing/ev-123", "no page", "404"],
    ] as const) {
      const text = await (await b.request(path, { headers: { accept: "text/html" } })).text();
      expect(stepOf(text), path).toEqual([page, answered, who]);
      expect(text, path).not.toContain("tok-456");
      // A copy kept for reading offline says it is one ahead of the script, which looks for it.
      expect(text.indexOf("<!--wd:copy-->")).toBeLessThan(text.indexOf("data-wd-step"));
    }
    expect(stepOf(await (await b.another().request("/")).text())?.[2]).toBe("-");
    expect(stepOf(await (await b.request("/offline")).text())).toEqual(["/offline", "200", "?"]);
    // A page alone: not the worker, whose text has the same mark in it.
    expect(await (await b.request("/sw.js")).text()).not.toContain("data-wd-step");
  });

  it("says it is the same sign-in with a mark of its own, and holds nothing of the cookie", async () => {
    const { b } = await instance();
    const markOf = async () => stepOf(await (await b.request("/groups")).text())?.[2] ?? "";
    const anns = await markOf();
    expect(await markOf()).toBe(anns);
    await addAccount(b, "bob@example.org");
    const bobs = await markOf();
    // Signed in again as the same account: another sign-in, so another mark.
    await addAccount(b, "bob@example.org");
    const again = await markOf();
    expect(new Set([anns, bobs, again]).size).toBe(3);
    const sessions = await b.storage.query(stmt("SELECT id, token_hash FROM session"));
    expect(sessions).toHaveLength(3);
    for (const mark of [anns, bobs, again]) expect(JSON.stringify(sessions)).not.toContain(mark);

    const { csrf } = await home(b);
    const made = async (path: string, fields: Record<string, string>) =>
      (await b.request(path, post({ csrf, ...fields }))).headers.get("location") ?? "";
    const group = await made("/groups", { name: "Table" });
    const event = await made(`${group}/events`, {
      title: "Session 12",
      start: "2027-01-09T18:00",
      end: "2027-01-09T20:00",
      tzid: "Europe/Prague",
    });
    const link = await report(b, "It broke.");
    const tokens = tokensIn(b.cookie);
    expect(tokens).toHaveLength(2);
    // Eight characters in a row are never there by chance.
    const runs = tokens.flatMap((t) => Array.from({ length: 36 }, (_, i) => t.slice(i, i + 8)));
    const paths = ["/", "/groups", "/account", "/events/new", "/problem"];
    for (const path of [...paths, group, event, `${event}/settings`, link, "/events/ev-1", "/no"]) {
      const text = await (await b.request(path, { headers: { accept: "text/html" } })).text();
      expect(stepOf(text)?.[2], path).toBe(again);
      expect(
        runs.filter((run) => text.includes(run)),
        path,
      ).toEqual([]);
    }
  });

  it("that fails is a step answered 500", async () => {
    const { b } = await instance();
    await b.storage.batch([stmt("ALTER TABLE canonical_event RENAME TO broken_event")]);
    const quiet = console.error;
    console.error = () => {};
    const failed = await b.request("/", { headers: { accept: "text/html" } });
    console.error = quiet;
    expect(stepOf(await failed.text())?.slice(0, 2)).toEqual(["/", "500"]);
  });
});

describe("a report", () => {
  it("has the steps its form showed, on its page, as text and in the export", async () => {
    const { b } = await instance();
    const steps = [{ page: "/groups", at: "2027-01-04T09:59:07Z", answered: 200 }];
    const link = await report(b, "It broke.", JSON.stringify({ ...TAB, steps }));
    const page = await (await b.request(link)).text();
    const text = await (await b.request(`${link}.txt`)).text();
    expect(page).toContain("<li><strong>Window:</strong> 390 by 844</li>");
    expect(page).toContain("<li>2027-01-04 09:59:07 UTC · /groups · answered 200</li>");
    expect(page).toContain("TypeError, line 41, column 7");
    expect(page).not.toContain(NO_TAB);
    expect(text).toContain("Time zone: Europe/Prague\n");
    expect(text).toContain("Last steps:\n- 2027-01-04 09:59:07 UTC · /groups · answered 200\n");
    const [row] = await b.storage.query(stmt("SELECT person_id, facts FROM problem_report"));
    expect(JSON.parse(z.string().parse(row?.facts)).tab).toEqual({ ...TAB, steps });
    const mine = await exportPerson(b.storage, z.string().parse(row?.person_id), NOW);
    expect(mine.problems_you_reported).toMatchObject([{ from_your_browser: { ...TAB, steps } }]);
  });

  it("without scripts says there are no steps, and why: before it is sent, and after", async () => {
    const { b } = await instance();
    const form = await (await b.request("/problem")).text();
    expect(form).toContain(`<p data-tab-off>${NO_TAB}</p>`);
    expect(form).toContain("<div data-tab hidden>");
    // The field as the page has it when no script filled it in.
    const link = await report(b, "It broke.", "");
    expect(await (await b.request(link)).text()).toContain(NO_TAB);
    expect(await (await b.request(`${link}.txt`)).text()).toContain(NO_TAB);
  });
});

describe("the operators' list", () => {
  it("has each report's time, page, kind and code, and opens it; not who sent it", async () => {
    const { b, clock } = await instance();
    const op = b.another();
    await addAccount(op, "op@example.org");
    const list = async () => (await op.request(OPERATOR_PATH)).text();
    expect(await list()).toContain('<p class="muted">None.</p>');
    const link = await report(b, "My own words", JSON.stringify(TAB));
    await b.storage.batch([
      stmt(
        `INSERT INTO problem_report (id, token_hash, code, words, facts, created_at, expires_at)
         VALUES ('failed-1', 'h', 'K7QM-2XRD', 'Other words', ?, ?, ?)`,
        JSON.stringify({
          page: "/events/:id",
          at: NOW,
          code: "K7QM-2XRD",
          version: "v1",
          browser: "Firefox 146 on Android 16",
          calendar: null,
        }),
        "2027-01-04T11:00:00.000Z",
        "2027-02-03T11:00:00.000Z",
      ),
    ]);

    const page = await list();
    const rows = [
      ...page.matchAll(/<li><a href="(\/operator\/problems\/[^"]+)">([^<]+)<\/a>(.*?)<\/li>/g),
    ].map((m) => [m[2], (m[3] ?? "").replace(/<[^>]+>/g, "")]);
    expect(rows).toEqual([
      ["2027-01-04 11:00 UTC", " · /events/:id · a page that failed, K7QM-2XRD"],
      ["2027-01-04 10:00 UTC", " · /groups · from the menu"],
    ]);
    expect(page).not.toContain("My own words");
    expect(page).not.toContain("ann@example.org");
    expect(page).not.toContain(link);

    const own = /href="(\/operator\/problems\/(?!failed)[^"]+)"/.exec(page)?.[1] ?? "";
    const opened = await op.request(own);
    expect(opened.headers.get("cache-control")).toContain("no-store");
    const read = await opened.text();
    expect(read).toContain("My own words");
    expect(read).toContain("2027-01-04 09:59:07 UTC · /events/:id · answered 200");
    expect(read).not.toContain("ann@example.org");
    expect(read).not.toContain("Delete");

    // The reporter, someone else and someone signed out: there is no such page.
    expect((await b.request(own)).status).toBe(404);
    expect((await b.request(OPERATOR_PATH)).status).toBe(404);
    expect((await b.another().request(own)).status).toBe(303);

    // Deleted by its reporter, or past its days, it is in neither.
    const { csrf } = await home(b);
    expect((await b.request(`${link}/delete`, post({ csrf }))).status).toBe(200);
    expect((await op.request(own)).status).toBe(404);
    expect(await list()).not.toContain("from the menu");
    clock.now = "2027-02-03T11:00:00.000Z";
    await addAccount(op, "op@example.org");
    expect((await op.request(`${OPERATOR_PATH}/problems/failed-1`)).status).toBe(404);
    expect(await list()).toContain('<p class="muted">None.</p>');
  });
});
