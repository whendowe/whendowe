// SPDX-License-Identifier: AGPL-3.0-or-later
import { type ServerType, serve } from "@hono/node-server";
import { z } from "zod";
import { findOrCreatePerson } from "../../src/people/person.js";
import { acceptPlan, createPollThread } from "../../src/plans/plan.js";
import { findThreadForMember } from "../../src/plans/thread.js";
import { issueVoteLinks } from "../../src/plans/vote-link.js";
import { OFFLINE_PATH } from "../../src/web/offline.js";
import { VOTE_PATH } from "../../src/web/routes/respond.js";
import { addAccount, type Browser, browser } from "../property/one-browser.js";
import { expect, type Page, test } from "./fixtures.js";

// Works offline (DESIGN §10 rc66), P3 answers wait for a connection. The app is served from this
// machine, as in offline-copies.spec.ts, signed in as Mara; Lea answers by her mailed link.
// Offline is the browser's own network switch, never a mock of the worker.

let server: ServerType;
let origin = "";
let b: Browser;

/** A new question from Mara to Lea and Cat, for one test: Lea's link, and Mara deciding it. */
async function poll() {
  const now = new Date().toISOString();
  const mara = await findOrCreatePerson(b.storage, "mara@example.org", { now });
  const lea = await findOrCreatePerson(b.storage, "lea@example.org", { now });
  const cat = await findOrCreatePerson(b.storage, "cat@example.org", { now });
  const { threadId, planIds } = await createPollThread(b.storage, {
    creatorId: mara.id,
    group: null,
    fields: { title: "Pizza", location: null, description: null, allDay: false, tzid: "UTC" },
    candidates: [
      { startLocal: "2101-12-17T19:00", endLocal: "2101-12-17T21:00" },
      { startLocal: "2101-12-18T19:00", endLocal: "2101-12-18T21:00" },
    ],
    people: [lea.id, cat.id],
    now,
  });
  const access = await findThreadForMember(b.storage, threadId, mara.id);
  if (access === null) throw new Error("member");
  const issued = await issueVoteLinks(b.storage, access, { now });
  if (issued.kind !== "issued") throw new Error(issued.kind);
  const token = issued.links.find((l) => l.personId === lea.id)?.token ?? "";
  return {
    vote: `${VOTE_PATH}?t=${encodeURIComponent(token)}`,
    /** Mara chooses the second option, as the organizer, online. */
    decide: async () => {
      const decided = await acceptPlan(b.storage, access, {
        planId: planIds[1] ?? "",
        now: new Date().toISOString(),
      });
      if (decided.kind !== "accepted") throw new Error(decided.kind);
    },
  };
}

test.beforeAll(async () => {
  b = await browser();
  await addAccount(b, "mara@example.org");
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

let f: Awaited<ReturnType<typeof poll>>;

test.beforeEach(async () => {
  f = await poll();
});

/** Opens a page of the app online and waits until its service worker controls it. */
async function installed(page: Page): Promise<void> {
  await page.goto(`${origin}${OFFLINE_PATH}`);
  await page.evaluate("navigator.serviceWorker.ready.then(() => true)");
  await expect.poll(() => page.evaluate("navigator.serviceWorker.controller !== null")).toBe(true);
}

const COPY_LINE = /^Offline — a copy from /;

/** What the instance has of Lea's answers, asked directly, past the phone. */
async function onInstance(): Promise<string> {
  return (await b.request(f.vote)).text();
}

test("tapped offline, an answer waits on its page, the last tap counts, and it is sent online", async ({
  page,
  context,
}) => {
  await installed(page);
  await page.goto(`${origin}${f.vote}`);
  await context.setOffline(true);
  const list = page.locator("[data-view=list]");
  await list.getByRole("button", { name: "Yes" }).first().click();
  await expect(page.getByRole("status")).toHaveText(COPY_LINE);
  await expect(list.getByRole("button", { name: "Yes" }).first()).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(list.getByText("Waiting to send: yes.").first()).toBeVisible();
  // Tapped again, the newer tap is the one that waits.
  await list.getByRole("button", { name: "No" }).first().click();
  await expect(list.getByRole("button", { name: "No" }).first()).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(list.getByRole("button", { name: "Yes" }).first()).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await expect(list.getByText("Waiting to send: no.").first()).toBeVisible();
  expect(await onInstance()).not.toContain("Saved: no.");
  // Online again, the next page opened sends it, and says so, once.
  await context.setOffline(false);
  await page.goto(`${origin}/`);
  expect(await onInstance()).toContain("Saved: no.");
  await page.goto(`${origin}${f.vote}`);
  await expect(page.getByText("Thanks — your answer is saved.")).toBeVisible();
  await expect(list.getByText("Saved: no.").first()).toBeVisible();
  await page.goto(`${origin}${f.vote}`);
  await expect(list.getByText("Saved: no.").first()).toBeVisible();
  await expect(page.getByText("Thanks — your answer is saved.")).toHaveCount(0);
  await expect(page.getByText("Waiting to send")).toHaveCount(0);
});

test("in the table, a tap offline moves your answer on and waits", async ({ page, context }) => {
  await installed(page);
  await page.goto(`${origin}${f.vote}&view=table`);
  await context.setOffline(true);
  const table = page.locator("[data-view=table]");
  await table.getByRole("button", { name: "A: not answered yet, tap for yes" }).click();
  await expect(page.getByRole("status")).toHaveText(COPY_LINE);
  await expect(table.getByRole("button", { name: "A: yes, tap for if need be" })).toBeVisible();
  await expect(table.getByText("Waiting to send.")).toBeVisible();
  await context.setOffline(false);
  await page.goto(`${origin}${f.vote}`);
  await expect(page.getByText("Thanks — your answer is saved.")).toBeVisible();
  expect(await onInstance()).toContain("Saved: yes.");
});

test("in the calendar, a tap offline waits under every day its option is on (rc72)", async ({
  page,
  context,
}) => {
  await installed(page);
  await page.goto(`${origin}${f.vote}&view=calendar`);
  const calendar = page.locator("[data-view=calendar]");
  const option = calendar.locator("a[data-pick]").first();
  await option.click();
  await context.setOffline(true);
  await calendar.getByRole("button", { name: "Yes" }).first().click();
  await expect(page.getByRole("status")).toHaveText(COPY_LINE);
  await option.click();
  await expect(calendar.getByText("Waiting to send: yes.").first()).toBeVisible();
  await expect(calendar.getByRole("button", { name: "Yes" }).first()).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await context.setOffline(false);
  await page.goto(`${origin}/`);
  expect(await onInstance()).toContain("Saved: yes.");
});

test("an answer to a question decided meanwhile says it wasn't saved, once", async ({
  page,
  context,
}) => {
  await installed(page);
  await page.goto(`${origin}${f.vote}`);
  await context.setOffline(true);
  await page.locator("[data-view=list]").getByRole("button", { name: "Yes" }).first().click();
  await expect(page.getByText("Waiting to send: yes.").first()).toBeVisible();
  await f.decide();
  await context.setOffline(false);
  await page.goto(`${origin}${f.vote}`);
  await expect(page.getByText(/decided meanwhile/)).toBeVisible();
  await page.goto(`${origin}${f.vote}`);
  await expect(page.getByText(/decided meanwhile/)).toHaveCount(0);
  await expect(page.getByText("Waiting to send")).toHaveCount(0);
});

test("a note can't wait: the answer waits without it; a note alone needs a connection", async ({
  page,
  context,
}) => {
  await installed(page);
  await page.goto(`${origin}${f.vote}`);
  await context.setOffline(true);
  await page.getByRole("textbox").fill("Bring the oven");
  await page.locator("[data-view=list]").getByRole("button", { name: "Yes" }).first().click();
  await expect(page.getByRole("status")).toContainText(
    "Your note needs a connection; your answer is waiting.",
  );
  await expect(page.getByText("Waiting to send: yes.").first()).toBeVisible();
  await page.getByRole("textbox").fill("Bring the oven");
  await page.getByRole("button", { name: "Add the note" }).click();
  await expect(page.getByRole("heading", { name: "You're offline" })).toBeVisible();
  await context.setOffline(false);
  await page.goto(`${origin}${f.vote}`);
  const sent = await onInstance();
  expect(sent).toContain("Saved: yes.");
  expect(sent).not.toContain("Bring the oven");
});
