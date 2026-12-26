// SPDX-License-Identifier: AGPL-3.0-or-later
import { type ServerType, serve } from "@hono/node-server";
import { z } from "zod";
import { createEvent } from "../../src/events/event.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { createPollThread } from "../../src/plans/plan.js";
import { findThreadForMember } from "../../src/plans/thread.js";
import { issueVoteLinks } from "../../src/plans/vote-link.js";
import { OFFLINE_PATH } from "../../src/web/offline.js";
import { VOTE_PATH } from "../../src/web/routes/respond.js";
import { addAccount, type Browser, browser } from "../property/one-browser.js";
import { expect, type Page, test } from "./fixtures.js";

// Whose clock (DESIGN §10 rc73) in a real browser, whose zone the browser itself has: a friend in
// New York reads their own time beside Prague's, one in Prague sees neither that nor the line.
// The app is served from this machine, as in coming.spec.ts; nobody is signed in.

let server: ServerType;
let origin = "";
let b: Browser;
let vote = "";

/** Lea's mailed link to a question of two evenings in Prague, either side of America's change. */
async function question(): Promise<string> {
  const now = new Date().toISOString();
  const person = (n: string) => findOrCreatePerson(b.storage, `${n}@example.org`, { now });
  // Three, so Mara decides: in a pair her yes would make Lea's button "Yes, and agree it".
  const [mara, lea, cat] = [await person("mara"), await person("lea"), await person("cat")];
  const { threadId } = await createPollThread(b.storage, {
    creatorId: mara.id,
    group: null,
    fields: {
      title: "Pizza",
      location: null,
      description: null,
      allDay: false,
      tzid: "Europe/Prague",
    },
    candidates: [
      { startLocal: "2101-11-02T19:00", endLocal: "2101-11-02T21:00" },
      { startLocal: "2101-12-17T02:00", endLocal: "2101-12-17T04:00" },
    ],
    people: [lea.id, cat.id],
    now,
  });
  const access = await findThreadForMember(b.storage, threadId, mara.id);
  if (access === null) throw new Error("member");
  const issued = await issueVoteLinks(b.storage, access, { now });
  if (issued.kind !== "issued") throw new Error(issued.kind);
  const token = issued.links.find((l) => l.personId === lea.id)?.token ?? "";
  return `${VOTE_PATH}?t=${encodeURIComponent(token)}`;
}

test.beforeAll(async () => {
  b = await browser();
  const app = async (req: Request) => {
    const url = new URL(req.url);
    const body = req.method === "GET" ? null : await req.arrayBuffer();
    return b.request(url.pathname + url.search, { method: req.method, headers: req.headers, body });
  };
  server = await new Promise<ServerType>((started) => {
    const s = serve({ fetch: app, port: 0, hostname: "127.0.0.1" }, () => started(s));
  });
  const { port } = z.object({ port: z.number() }).parse(server.address());
  origin = `http://localhost:${port}`;
});

test.afterAll(async () => {
  await new Promise<void>((closed) => server.close(() => closed()));
});

test.beforeEach(async () => {
  vote = await question();
});

const LINE = "Times are in Prague.";
const FIRST = "Wed 2 Nov 2101, 19:00–21:00 · 14:00–16:00 for you";
const SECOND = "Sat 17 Dec 2101, 02:00–04:00 · Fri 16 Dec, 20:00–22:00 for you";
const list = (page: Page) => page.locator('[data-view="list"]');
const own = (page: Page) => page.locator(".wd-yours");

test.describe("in New York", () => {
  test.use({ timezoneId: "America/New_York" });

  test("their own time stands beside each, in every view, and answering is as it was", async ({
    page,
  }) => {
    await page.goto(origin + vote);
    await expect(page.getByText(LINE)).toBeVisible();
    await expect(list(page).getByText(FIRST)).toBeVisible();
    await expect(list(page).getByText(SECOND)).toBeVisible();
    await expect(list(page).locator(".wd-yours")).toHaveCount(2);
    await expect(page.locator("button .wd-yours")).toHaveCount(0);

    await list(page).getByRole("button", { name: "Yes", exact: true }).first().click();
    await expect(list(page).getByText("Saved: yes.")).toBeVisible();
    await expect(list(page).getByText(FIRST)).toBeVisible();

    await page.getByRole("link", { name: "Calendar", exact: true }).click();
    const calendar = page.locator('[data-view="calendar"]');
    await calendar.locator('[data-pick="2101-11-02"]').click();
    await expect(calendar.getByText(FIRST)).toBeVisible();
    await expect(calendar.locator("section:not([hidden]) .wd-yours")).toHaveCount(1);
  });

  test("a copy kept for reading offline says it too, once", async ({ page, context }) => {
    await page.goto(origin + OFFLINE_PATH);
    await page.evaluate("navigator.serviceWorker.ready.then(() => true)");
    await expect
      .poll(() => page.evaluate("navigator.serviceWorker.controller !== null"))
      .toBe(true);
    await page.goto(origin + vote);
    await context.setOffline(true);
    await page.goto(origin + vote);
    await expect(page.getByText(/^Offline — a copy from/)).toBeVisible();
    await expect(list(page).getByText(FIRST)).toBeVisible();
    await expect(list(page).locator(".wd-yours")).toHaveCount(2);
    await context.setOffline(false);
  });

  test.describe("without a script", () => {
    test.use({ javaScriptEnabled: false });
    test("the page's one line says whose clock it is", async ({ page }) => {
      await page.goto(origin + vote);
      await expect(page.getByText(LINE)).toBeVisible();
      await expect(own(page)).toHaveCount(0);
    });
  });
});

test.describe("in Prague", () => {
  test.use({ timezoneId: "Europe/Prague" });

  test("neither the line nor a second time is shown", async ({ page }) => {
    await page.goto(origin + vote);
    await expect(list(page).getByText("Wed 2 Nov 2101, 19:00–21:00")).toBeVisible();
    await expect(page.getByText(LINE)).toBeHidden();
    await expect(own(page)).toHaveCount(0);
  });

  test.describe("without a script", () => {
    test.use({ javaScriptEnabled: false });
    test("the line stays", async ({ page }) => {
      await page.goto(origin + vote);
      await expect(page.getByText(LINE)).toBeVisible();
      await expect(own(page)).toHaveCount(0);
    });
  });
});

// A list whose times are in two zones: home, by someone signed in. Its dates are this week's, so
// what is looked for is the time alone.
test.describe("home, with a meeting in New York among Prague's", () => {
  const PLACED = "10:00–11:00 (New York time)";

  async function open(page: Page): Promise<void> {
    const now = new Date();
    const day = (n: number) =>
      new Date(now.getTime() + n * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const signed = await browser();
    await addAccount(signed, "ann@example.org");
    const { id } = await findOrCreatePerson(signed.storage, "ann@example.org", {
      now: now.toISOString(),
    });
    for (const [title, on, from, to, tzid] of [
      ["Dinner", day(2), "19:00", "21:00", "Europe/Prague"],
      ["Lunch", day(3), "12:00", "13:00", "Europe/Prague"],
      ["Board", day(4), "10:00", "11:00", "America/New_York"],
    ] as const)
      await createEvent(signed.storage, {
        creatorId: id,
        group: null,
        fields: {
          title,
          description: null,
          location: null,
          allDay: false,
          startLocal: `${on}T${from}`,
          endLocal: `${on}T${to}`,
          tzid,
        },
        now: now.toISOString(),
      });
    const home = await (await signed.request("/")).text();
    await page.route(`${origin}/`, (route) =>
      route.fulfill({ body: home, contentType: "text/html; charset=utf-8" }),
    );
    await page.goto(`${origin}/`);
  }
  const rowOf = (page: Page, title: string) =>
    list(page).locator("li").filter({ hasText: title }).locator(".when");

  test.describe("read in Prague", () => {
    test.use({ timezoneId: "Europe/Prague" });
    test("only the meeting has a second time", async ({ page }) => {
      await open(page);
      await expect(rowOf(page, "Board")).toHaveText(
        /^10:00–11:00 \(New York time\) · 1[56]:00–1[67]:00 for you$/,
      );
      await expect(rowOf(page, "Dinner")).toHaveText("19:00–21:00");
      await expect(page.getByText(/^Times are in/)).toBeHidden();
    });
  });

  test.describe("read in New York", () => {
    test.use({ timezoneId: "America/New_York" });
    test("the others have, and the meeting is as it was", async ({ page }) => {
      await open(page);
      await expect(rowOf(page, "Board")).toHaveText(PLACED);
      await expect(rowOf(page, "Dinner")).toHaveText(/^19:00–21:00 · 1[34]:00–1[56]:00 for you$/);
      await expect(page.getByText("Times are in Prague, unless one says otherwise.")).toBeVisible();
    });
  });

  test.describe("without a script", () => {
    test.use({ javaScriptEnabled: false });
    test("the line and the meeting's own place say whose clock each is on", async ({ page }) => {
      await open(page);
      await expect(rowOf(page, "Board")).toHaveText(PLACED);
      await expect(page.getByText("Times are in Prague, unless one says otherwise.")).toBeVisible();
      await expect(own(page)).toHaveCount(0);
    });
  });
});
