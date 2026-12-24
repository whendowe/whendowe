// SPDX-License-Identifier: AGPL-3.0-or-later
import { type ServerType, serve } from "@hono/node-server";
import { z } from "zod";
import { MAILED_LINK } from "../../src/events/response.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { acceptPlan, castVote, createPollThread } from "../../src/plans/plan.js";
import { findThreadForMember } from "../../src/plans/thread.js";
import { issueVoteLinks } from "../../src/plans/vote-link.js";
import { OFFLINE_PATH } from "../../src/web/offline.js";
import { VOTE_PATH } from "../../src/web/routes/respond.js";
import { type Browser, browser } from "../property/one-browser.js";
import { expect, type Page, test } from "./fixtures.js";

// A guest who said yes changes their mind from the link they have (DESIGN §10 rc73), on a phone.
// The app is served from this machine, as in offline-queue.spec.ts; nobody is signed in.

let server: ServerType;
let origin = "";
let b: Browser;
let vote = "";

/** Mara asked Lea and Cat; Lea said yes by her mailed link; Mara chose it. Lea's link. */
async function decided(): Promise<string> {
  const now = new Date().toISOString();
  const person = (n: string) => findOrCreatePerson(b.storage, `${n}@example.org`, { now });
  const [mara, lea, cat] = [await person("mara"), await person("lea"), await person("cat")];
  const { threadId, planIds } = await createPollThread(b.storage, {
    creatorId: mara.id,
    group: null,
    fields: { title: "Pizza", location: null, description: null, allDay: false, tzid: "UTC" },
    candidates: [{ startLocal: "2101-12-17T19:00", endLocal: "2101-12-17T21:00" }],
    people: [lea.id, cat.id],
    now,
  });
  const as = async (id: string) => {
    const access = await findThreadForMember(b.storage, threadId, id);
    if (access === null) throw new Error("member");
    return access;
  };
  const issued = await issueVoteLinks(b.storage, await as(mara.id), { now });
  if (issued.kind !== "issued") throw new Error(issued.kind);
  const planId = planIds[0] ?? "";
  await castVote(b.storage, await as(lea.id), {
    planId,
    answer: "yes",
    now,
    arrival: MAILED_LINK,
  });
  const chosen = await acceptPlan(b.storage, await as(mara.id), { planId, now });
  if (chosen.kind !== "accepted") throw new Error(chosen.kind);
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
  vote = await decided();
});

async function changesTheirMind(page: Page): Promise<void> {
  await page.goto(`${origin}${vote}`);
  await expect(page.getByRole("heading", { name: "You're going" })).toBeVisible();
  await expect(page.getByText("2 going")).toBeVisible();
  await page.getByRole("button", { name: "Can't make it" }).click();
  await expect(page.getByRole("heading", { name: "You can't make it" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Can't make it" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByText("1 going · 1 can't make it")).toBeVisible();
  // Opened again, from the same link, it is still so.
  await page.goto(`${origin}${vote}`);
  await expect(page.getByRole("heading", { name: "You can't make it" })).toBeVisible();
}

test("a guest who said yes is going without being asked again, and changes it in a tap", async ({
  page,
}) => {
  await changesTheirMind(page);
});

test.describe("with no script", () => {
  test.use({ javaScriptEnabled: false });
  test("the same buttons, the same answers", async ({ page }) => {
    await changesTheirMind(page);
  });
});

test("offline, the page is a copy, and a change needs a connection", async ({ page, context }) => {
  await page.goto(`${origin}${OFFLINE_PATH}`);
  await page.evaluate("navigator.serviceWorker.ready.then(() => true)");
  await expect.poll(() => page.evaluate("navigator.serviceWorker.controller !== null")).toBe(true);
  await page.goto(`${origin}${vote}`);
  await context.setOffline(true);
  await page.goto(`${origin}${vote}`);
  await expect(page.getByRole("status")).toHaveText(/^Offline — a copy from /);
  await expect(page.getByRole("heading", { name: "You're going" })).toBeVisible();
  await page.getByRole("button", { name: "Maybe" }).click();
  await expect(page.getByRole("heading", { name: "You're offline" })).toBeVisible();
  await context.setOffline(false);
  // It wasn't kept to send later, so nothing changes behind anyone's back.
  await page.goto(`${origin}${vote}`);
  await expect(page.getByRole("heading", { name: "You're going" })).toBeVisible();
});
