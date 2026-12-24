// SPDX-License-Identifier: AGPL-3.0-or-later
import { type ServerType, serve } from "@hono/node-server";
import { z } from "zod";
import { SIGNED_IN } from "../../src/events/response.js";
import { HOLD_MS } from "../../src/held.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { castVote, createPollThread, listPlans } from "../../src/plans/plan.js";
import { issueShareLink } from "../../src/plans/share.js";
import { findThreadForMember } from "../../src/plans/thread.js";
import { PLANS_PATH } from "../../src/web/routes/plans.js";
import { SHARE_PATH } from "../../src/web/routes/share.js";
import { addAccount, type Browser, browser } from "../property/one-browser.js";
import { expect, type Page, test } from "./fixtures.js";

// After asking (DESIGN §10 rc73) in a real browser, against the app itself: the question's page
// shows itself anew once a waiting choice has happened, never over something changed on it; and a
// guest's tap before their name waits for the name.

let now = "";
let b: Browser;
let server: ServerType;
let origin: string;

/** Mara asks Lea, who has said yes to A; or, shared, nobody yet. */
async function question(shared: boolean) {
  now = "2026-10-24T08:00:00.000Z";
  const id = async (n: string) =>
    (await findOrCreatePerson(b.storage, `${n}@example.org`, { now })).id;
  const mara = await id("mara");
  const lea = await id("lea");
  const cat = await id("cat");
  const { threadId, planIds } = await createPollThread(b.storage, {
    creatorId: mara,
    group: null,
    fields: { title: "Picnic", description: null, location: null, allDay: true, tzid: null },
    candidates: [
      { startLocal: "2026-11-06", endLocal: "2026-11-07" },
      { startLocal: "2026-11-08", endLocal: "2026-11-09" },
    ],
    people: shared ? [] : [lea, cat],
    now,
  });
  const as = async (who: string) => {
    const access = await findThreadForMember(b.storage, threadId, who);
    if (access === null) throw new Error("no thread");
    return access;
  };
  const planId = planIds[0] ?? "";
  if (!shared)
    await castVote(b.storage, await as(lea), { planId, answer: "yes", now, arrival: SIGNED_IN });
  const made = shared ? await issueShareLink(b.storage, await as(mara), { now }) : null;
  return {
    thread: `${origin}${PLANS_PATH}/${threadId}`,
    link:
      made?.kind === "issued" ? `${origin}${SHARE_PATH}?t=${encodeURIComponent(made.token)}` : "",
    answersOf: async (name: string) => {
      const access = await as(mara);
      const who = access.members.find((m) => m.shown.name === name)?.personId;
      return (await listPlans(b.storage, access)).map(
        (p) => p.votes.find((v) => v.personId === who)?.answer ?? null,
      );
    },
  };
}

test.beforeAll(async () => {
  now = "2026-10-24T08:00:00.000Z";
  b = await browser({ now: () => now });
  await addAccount(b, "mara@example.org");
  // The question's page is asked for as Mara, a shared link as a phone nobody is signed in on.
  let phone = b.another();
  const app = async (req: Request) => {
    const url = new URL(req.url);
    const body = req.method === "GET" ? null : await req.arrayBuffer();
    if (url.pathname === "/new-phone") {
      phone = b.another();
      return new Response("ok");
    }
    const who = url.pathname === SHARE_PATH ? phone : b;
    return who.request(url.pathname + url.search, {
      method: req.method,
      headers: { "content-type": req.headers.get("content-type") ?? "" },
      body,
    });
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

/** Chooses A, and lets its minute pass and the pass run, with the page still open. */
async function choose(page: Page, thread: string): Promise<void> {
  await page.clock.install({ time: new Date(now) });
  await page.goto(thread);
  await page.getByRole("button", { name: /^Choose A/ }).click();
  await expect(page.getByText("in about a minute")).toBeVisible();
}
async function happen(): Promise<void> {
  now = new Date(Date.parse(now) + HOLD_MS + 500).toISOString();
  expect(await b.pass(now)).toBeGreaterThan(0);
}

test("the question's page shows itself anew once the choice has happened, once", async ({
  page,
}) => {
  const q = await question(false);
  await choose(page, q.thread);
  await happen();
  const loads: string[] = [];
  page.on("load", () => loads.push(page.url()));
  await page.clock.runFor(HOLD_MS + 2000);
  await expect(page.locator(".decided")).toContainText("Fri 6 Nov");
  await page.clock.runFor(5 * HOLD_MS);
  await expect(page.locator(".decided")).toBeVisible();
  expect(loads).toHaveLength(1);
});

test("with something changed and not sent, it says so and waits to be asked", async ({ page }) => {
  const q = await question(false);
  await choose(page, q.thread);
  const own = page.getByRole("checkbox", { name: /Only my own email/ });
  await own.check();
  await happen();
  await page.clock.runFor(HOLD_MS + 2000);
  await expect(page.getByText("That has happened now.")).toBeVisible();
  await expect(own).toBeChecked();
  await page.getByRole("link", { name: "Show it" }).click();
  await expect(page.locator(".decided")).toContainText("Fri 6 Nov");
});

for (const javaScriptEnabled of [true, false])
  test.describe(javaScriptEnabled ? "with a script" : "without a script", () => {
    test.use({ javaScriptEnabled });

    test("a guest's tap before their name waits for it, and both are sent", async ({ page }) => {
      await page.request.get(`${origin}/new-phone`);
      const q = await question(true);
      await page.goto(q.link);
      const list = page.locator("[data-view=list]");
      await list.getByRole("button", { name: "If need be" }).nth(1).click();
      await expect(page.getByRole("heading", { name: "What's your name?" })).toBeVisible();
      await expect(page.getByRole("listitem")).toHaveText("if need be to Sun 8 Nov, all day");
      await page.getByLabel("Your name").fill("Kestrel");
      await page.getByRole("button", { name: "Send my answer" }).click();
      await expect(page.getByText("Thanks — your answer is saved.")).toBeVisible();
      await expect(page.getByText(/ decides\. This link will show the time\./)).toBeVisible();
      expect(await q.answersOf("Kestrel")).toEqual([null, "ifneedbe"]);
    });
  });
