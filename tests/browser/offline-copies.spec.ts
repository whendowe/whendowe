// SPDX-License-Identifier: AGPL-3.0-or-later
import { type ServerType, serve } from "@hono/node-server";
import { z } from "zod";
import { findOrCreatePerson } from "../../src/people/person.js";
import { keepAccountPicture, removeAccountPicture } from "../../src/people/picture.js";
import { createPollThread } from "../../src/plans/plan.js";
import { findThreadForMember } from "../../src/plans/thread.js";
import { issueVoteLinks } from "../../src/plans/vote-link.js";
import { OFFLINE_PATH } from "../../src/web/offline.js";
import { PLANS_PATH } from "../../src/web/routes/plans.js";
import { VOTE_PATH } from "../../src/web/routes/respond.js";
import { addAccount, type Browser, browser } from "../property/one-browser.js";
import { expect, type Page, test } from "./fixtures.js";

// Works offline (DESIGN §10 rc66), P2 reading offline. The app is served from this machine, as
// in offline.spec.ts, signed in as Mara: the instance answers each request as it would her
// browser. Offline is the browser's own network switch, never a mock of the worker.

let server: ServerType;
let origin = "";
let b: Browser;
/** When set, the instance answers Lea's link as a link that no longer works. */
let dead = false;

/** A new question from Mara to Lea and Cat, for one test: Lea's mailed link and the thread. */
async function poll(): Promise<{ vote: string; thread: string }> {
  const now = new Date().toISOString();
  const mara = await findOrCreatePerson(b.storage, "mara@example.org", { now });
  const lea = await findOrCreatePerson(b.storage, "lea@example.org", { now });
  const cat = await findOrCreatePerson(b.storage, "cat@example.org", { now });
  const { threadId } = await createPollThread(b.storage, {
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
    thread: `${PLANS_PATH}/${threadId}`,
  };
}

test.beforeAll(async () => {
  b = await browser();
  await addAccount(b, "mara@example.org");
  const app = async (req: Request) => {
    const url = new URL(req.url);
    const asked =
      dead && url.pathname === VOTE_PATH ? `${VOTE_PATH}?t=gone` : url.pathname + url.search;
    const body = req.method === "GET" ? null : await req.arrayBuffer();
    return b.request(asked, { method: req.method, headers: req.headers, body });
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

/** Lea's mailed link and Mara's thread page, for this test. */
let f = { vote: "", thread: "" };

test.beforeEach(async () => {
  dead = false;
  f = await poll();
});

/** Opens a page of the app online and waits until its service worker controls it. */
async function installed(page: Page): Promise<void> {
  await page.goto(`${origin}${OFFLINE_PATH}`);
  await page.evaluate("navigator.serviceWorker.ready.then(() => true)");
  await expect.poll(() => page.evaluate("navigator.serviceWorker.controller !== null")).toBe(true);
}

const COPY_LINE = /^Offline — a copy from [A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2}, \d{2}:\d{2}$/;

test("pages opened online open offline as copies that say so; others say offline", async ({
  page,
  context,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await installed(page);
  const pages = [
    { path: "/", title: "Your events · WhenDoWe" },
    { path: f.vote, title: "Your answer · WhenDoWe" },
    { path: f.thread, title: "Pizza · WhenDoWe" },
  ];
  for (const { path, title } of pages) {
    await page.goto(`${origin}${path}`);
    await expect(page).toHaveTitle(title);
    await expect(page.locator(".wd-copy")).toHaveCount(0);
  }
  await context.setOffline(true);
  for (const { path, title } of pages) {
    await page.goto(`${origin}${path}`);
    await expect(page.getByRole("status")).toHaveText(COPY_LINE);
    await expect(page).toHaveTitle(title);
    // The font was kept too: the copy is drawn as it was online.
    const font = await page.evaluate(`document.fonts.load('700 16px "Space Grotesk"')
      .then(() => [...document.fonts].find((f) => f.family.includes("Space Grotesk")).status)`);
    expect(font).toBe("loaded");
  }
  // A page that was never kept says it needs a connection, and links home, which is kept.
  await page.goto(`${origin}/groups`);
  await expect(page.getByRole("heading", { name: "You're offline" })).toBeVisible();
  await page.getByRole("link", { name: "Home" }).click();
  await expect(page.getByRole("status")).toHaveText(COPY_LINE);
  expect(errors).toEqual([]);
});

test("an answer's page, as the answer left it, is the copy of the link", async ({
  page,
  context,
}) => {
  await installed(page);
  await page.goto(`${origin}${f.vote}`);
  const yes = page.locator("[data-view=list] button[data-answer=yes]").first();
  await expect(yes).toHaveAttribute("aria-pressed", "false");
  await yes.click();
  await expect(page).toHaveURL(/saved=1/);
  await expect(yes).toHaveAttribute("aria-pressed", "true");
  // Offline, the link as it was mailed opens as the page the answer left.
  await context.setOffline(true);
  await page.goto(`${origin}${f.vote}`);
  await expect(page.getByRole("status")).toHaveText(COPY_LINE);
  await expect(yes).toHaveAttribute("aria-pressed", "true");
});

test("a link that no longer works is dropped, and so is a copy unopened for 14 days", async ({
  page,
  context,
}) => {
  await installed(page);
  await page.goto(`${origin}${f.vote}`);
  await page.goto(`${origin}/`);
  // Online, the instance says Lea's link no longer works.
  dead = true;
  expect((await page.goto(`${origin}${f.vote}`))?.status()).toBe(404);
  // Home was last opened 15 days ago, as far as the phone knows.
  await page.evaluate(`caches.keys().then((names) => caches.open(names.find((n) => n.startsWith("whendowe-"))))
    .then((cache) => cache.match(location.origin + "/").then((kept) => kept.text().then((body) => {
      const headers = new Headers(kept.headers);
      headers.set("whendowe-opened-at", String(Date.now() - 15 * 24 * 60 * 60 * 1000));
      return cache.put(location.origin + "/", new Response(body, { headers }));
    })))`);
  await context.setOffline(true);
  for (const path of [f.vote, "/"]) {
    await page.goto(`${origin}${path}`);
    await expect(page.getByRole("heading", { name: "You're offline" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Home" })).toHaveCount(0);
  }
});

/** The pictures this phone keeps for reading offline: their paths, from the worker's cache. */
async function keptPictures(page: Page): Promise<string[]> {
  return z.array(z.string()).parse(
    await page.evaluate(`caches.keys()
      .then((names) => caches.open(names.find((n) => n.startsWith("whendowe-") && n !== "whendowe-queue")))
      .then((cache) => cache.keys())
      .then((requests) => requests.map((r) => new URL(r.url).pathname).filter((p) => p.startsWith("/picture/")).sort())`),
  );
}

test("the pictures a kept page shows are kept with it, and go when no kept page shows them (rc68)", async ({
  page,
  context,
}) => {
  await installed(page);
  // A small photo each for Mara, signed in here, and Lea, whose link this is.
  const png = Uint8Array.from(
    Buffer.from(
      z.string().parse(
        await page.evaluate(`(() => {
          const c = document.createElement("canvas");
          c.width = 64; c.height = 64;
          const g = c.getContext("2d");
          g.fillStyle = "#2f6b4a"; g.fillRect(0, 0, 64, 64);
          return c.toDataURL("image/png").split(",")[1];
        })()`),
      ),
      "base64",
    ),
  );
  const now = new Date().toISOString();
  const mara = await findOrCreatePerson(b.storage, "mara@example.org", { now });
  const lea = await findOrCreatePerson(b.storage, "lea@example.org", { now });
  const ids: string[] = [];
  for (const person of [mara, lea]) {
    const kept = await keepAccountPicture(
      b.storage,
      person.id,
      { type: "image/png", bytes: png },
      { now, limit: 20 },
    );
    if (kept.kind !== "kept") throw new Error(kept.kind);
    ids.push(`/picture/${kept.id}`);
  }
  const [maras, leas] = ids;
  try {
    // Lea's answer page: Mara's picture in the header, and both beside the names under each option.
    await page.goto(`${origin}${f.vote}`);
    await expect.poll(() => keptPictures(page)).toEqual([...ids].sort());

    await context.setOffline(true);
    await page.goto(`${origin}${f.vote}`);
    await expect(page.getByRole("status")).toHaveText(COPY_LINE);
    for (const path of ids) {
      const drawn = page.locator(`img[src="${path}"]`).first();
      await expect(drawn).toHaveJSProperty("complete", true);
      await expect(drawn).toHaveJSProperty("naturalWidth", 64);
    }

    // Lea removes hers. Opened online again, her page no longer shows it, and the phone drops it.
    await context.setOffline(false);
    await removeAccountPicture(b.storage, lea.id);
    await page.goto(`${origin}${f.vote}`);
    await expect(page.locator(`img[src="${leas}"]`)).toHaveCount(0);
    await expect.poll(() => keptPictures(page)).toEqual([maras]);
  } finally {
    await removeAccountPicture(b.storage, mara.id);
    await removeAccountPicture(b.storage, lea.id);
  }
});

test("switching account drops the copies made for the one before", async ({ page, context }) => {
  // Nina signs in beside Mara, and is the one in use; switching back leaves Mara in use, as before.
  await addAccount(b, "nina@example.org");
  await installed(page);
  await page.goto(`${origin}${f.vote}`);
  await page.goto(`${origin}/`);
  await page.evaluate(
    `[...document.querySelectorAll('form[action="/auth/switch"]')][0].requestSubmit()`,
  );
  await expect(page.locator(".wd-who summary")).toContainText("mara@example.org");
  await context.setOffline(true);
  // Home was opened again by the switch: it is Mara's. The link's page was only Nina's copy.
  await page.goto(`${origin}/`);
  await expect(page.getByRole("status")).toHaveText(COPY_LINE);
  await expect(page.locator(".wd-who summary")).toContainText("mara@example.org");
  await page.goto(`${origin}${f.vote}`);
  await expect(page.getByRole("heading", { name: "You're offline" })).toBeVisible();
});
