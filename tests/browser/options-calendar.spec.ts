// SPDX-License-Identifier: AGPL-3.0-or-later
import { type ServerType, serve } from "@hono/node-server";
import { z } from "zod";
import { findOrCreatePerson } from "../../src/people/person.js";
import { createPollThread, listPlans } from "../../src/plans/plan.js";
import { findThreadForMember } from "../../src/plans/thread.js";
import { issueVoteLinks } from "../../src/plans/vote-link.js";
import { PLANS_PATH } from "../../src/web/routes/plans.js";
import { VOTE_PATH } from "../../src/web/routes/respond.js";
import { addAccount, type Browser, browser } from "../property/one-browser.js";
import { expect, type Page, test } from "./fixtures.js";

// A calendar of a question's options (DESIGN §10 rc72, C4), in a real browser: how it looks on
// the thread page and an answer page, from the fixture pages; and, against the app itself, what
// a tap in each view really sends — every option is drawn several times on the page, and only
// the button tapped may answer — with and without JavaScript.

const NOW = "2026-10-24T08:00:00.000Z";

async function open(page: Page, name: string): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.clock.setFixedTime(new Date(NOW));
  await page.goto(new URL(`./.pages/${name}.html`, import.meta.url).href);
  await page.mouse.move(0, 0);
  return errors;
}

const views = (page: Page) => page.getByRole("group", { name: "View" });
const calendarOf = (page: Page) => page.locator("[data-view=calendar]");
/** What the picked day says: an option on several days is drawn, hidden, under the others too. */
const onDay = (page: Page, text: string) =>
  calendarOf(page).getByText(text).filter({ visible: true });

for (const [name, other] of [
  ["share-calendar", "List"],
  ["plan-thread-calendar", "Table"],
] as const) {
  test(`${name}: letters on the days, a day's options under them`, async ({ page }) => {
    const errors = await open(page, name);
    const calendar = calendarOf(page);
    await expect(calendar).toBeVisible();
    const icon = z
      .object({ width: z.number(), height: z.number() })
      .parse(await views(page).getByRole("link", { name: "Calendar" }).boundingBox());
    expect(icon.width).toBeGreaterThanOrEqual(44);
    expect(icon.height).toBeGreaterThanOrEqual(44);
    await expect(calendar.getByRole("link", { name: /^Thu 5 Nov: A.*, B/ })).toHaveAttribute(
      "aria-current",
      "true",
    );
    await expect(calendar.getByRole("group")).toHaveCount(2);
    // The thread page whole: its sticky heading would lie over the calendar scrolled into place.
    if (other === "Table") await expect(page).toHaveScreenshot(`${name}.png`, { fullPage: true });
    else await expect(calendar).toHaveScreenshot(`${name}.png`);
    // Another day, in place: A alone is on the 19th.
    await calendar.getByRole("link", { name: "Thu 19 Nov: A" }).click();
    await expect(calendar.getByRole("heading", { name: "Thu 19 Nov" })).toBeVisible();
    await expect(calendar.getByRole("group")).toHaveCount(1);
    await expect(page.locator("input[data-picked]")).toHaveValue("2026-11-19");
    await views(page).getByRole("link", { name: other }).click();
    await expect(calendar).toBeHidden();
    expect(errors).toEqual([]);
  });
}

// --- Against the app ------------------------------------------------------------------------

let b: Browser;
let server: ServerType;
let origin: string;

/** Mara, signed in, asks Lea and Cat: A over a weekend, B on its Sunday. Lea has a vote link. */
async function question() {
  const people: string[] = [];
  for (const n of ["mara", "lea", "cat"])
    people.push((await findOrCreatePerson(b.storage, `${n}@example.org`, { now: NOW })).id);
  const [mara = "", lea = "", cat = ""] = people;
  const { threadId } = await createPollThread(b.storage, {
    creatorId: mara,
    group: null,
    fields: { title: "Picnic", description: null, location: null, allDay: true, tzid: null },
    candidates: [
      { startLocal: "2026-11-06", endLocal: "2026-11-09" },
      { startLocal: "2026-11-08", endLocal: "2026-11-09" },
    ],
    people: [lea, cat],
    now: NOW,
  });
  const access = await findThreadForMember(b.storage, threadId, mara);
  if (access === null) throw new Error("no thread");
  const issued = await issueVoteLinks(b.storage, access, { now: NOW });
  if (issued.kind !== "issued") throw new Error(issued.kind);
  const token = issued.links.find((l) => l.personId === lea)?.token ?? "";
  const answers = async (personId: string) =>
    (await listPlans(b.storage, access)).map(
      (p) => p.votes.find((v) => v.personId === personId)?.answer ?? null,
    );
  return {
    vote: `${VOTE_PATH}?t=${encodeURIComponent(token)}`,
    thread: `${PLANS_PATH}/${threadId}`,
    lea: () => answers(lea),
    mara: () => answers(mara),
  };
}

let received: string[][] = [];

test.beforeAll(async () => {
  b = await browser({ now: () => NOW });
  await addAccount(b, "mara@example.org");
  // Every request is Mara's browser; Lea's link answers as Lea all the same.
  const app = async (req: Request) => {
    const url = new URL(req.url);
    const body = req.method === "GET" ? null : await req.arrayBuffer();
    if (body !== null) {
      const fields = new URLSearchParams(new TextDecoder().decode(body));
      received.push([...fields].filter(([k]) => k.startsWith("plan_")).map(([, v]) => v));
    }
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

/**
 * The answers (`plan_…` fields) of each form that reaches the server from now on. Read there and
 * not from the page: on an answer page the service worker sends the form (rc66), unseen by it.
 */
function answersSent(): string[][] {
  received = [];
  return received;
}

test("a tap in each view sends that answer alone; the note typed survives switching", async ({
  page,
}) => {
  const q = await question();
  const sent = answersSent();
  await page.goto(`${origin}${q.vote}`);
  const calendar = calendarOf(page);
  const list = page.locator("[data-view=list]");
  await page.getByRole("textbox").fill("I'll bring cake");
  await views(page).getByRole("link", { name: "Calendar" }).click();
  await calendar.getByRole("link", { name: "Sun 8 Nov: A, B" }).click();
  await views(page).getByRole("link", { name: "Table" }).click();
  await views(page).getByRole("link", { name: "Calendar" }).click();
  await expect(page.getByRole("textbox")).toHaveValue("I'll bring cake");
  const a = calendar.getByRole("group", { name: "Your answer" }).nth(0);
  await a.getByRole("button", { name: "Yes" }).click();
  // Back on the day it was tapped on, saved, with the note sent along.
  await expect(calendar.getByRole("heading", { name: "Sun 8 Nov" })).toBeVisible();
  await expect(onDay(page, "Saved: yes.")).toBeVisible();
  await expect(page.getByText("I'll bring cake")).toBeVisible();
  expect(await q.lea()).toEqual(["yes", null]);

  // By keyboard: a day, then an answer.
  await calendar.getByRole("link", { name: "Fri 6 Nov: A" }).focus();
  await page.keyboard.press("Enter");
  await a.getByRole("button", { name: "If need be" }).focus();
  await page.keyboard.press("Space");
  await expect(onDay(page, "Saved: if need be.")).toBeVisible();
  await expect(calendar.getByRole("heading", { name: "Fri 6 Nov" })).toBeVisible();
  expect(await q.lea()).toEqual(["ifneedbe", null]);

  await views(page).getByRole("link", { name: "List" }).click();
  await list.getByRole("button", { name: "No", exact: true }).nth(1).click();
  await expect(list.getByText("Saved: no.")).toBeVisible();
  expect(await q.lea()).toEqual(["ifneedbe", "no"]);
  expect(sent).toEqual([["yes"], ["ifneedbe"], ["no"]]);
});

test("on the thread page, a tap in the calendar answers and stays there", async ({ page }) => {
  const q = await question();
  const sent = answersSent();
  await page.goto(`${origin}${q.thread}`);
  const calendar = calendarOf(page);
  await expect(page.getByRole("table")).toBeVisible();
  await views(page).getByRole("link", { name: "Calendar" }).click();
  await expect(page.getByRole("table")).toBeHidden();
  await calendar.getByRole("link", { name: "Sun 8 Nov: A all day, B all day" }).click();
  await calendar
    .getByRole("group", { name: "Your answer" })
    .nth(1)
    .getByRole("button", { name: "No", exact: true })
    .click();
  await expect(onDay(page, "Saved: no.")).toBeVisible();
  // Mara's yes to both came with the poll; only B changed.
  expect(await q.mara()).toEqual(["yes", "no"]);
  expect(sent).toEqual([["no"]]);
});

test.describe("without JavaScript (DESIGN rc15)", () => {
  test.use({ javaScriptEnabled: false });

  test("the icon, the weeks and the days are links, and a tap answers there", async ({ page }) => {
    const q = await question();
    const sent = answersSent();
    await page.goto(`${origin}${q.vote}`);
    const calendar = calendarOf(page);
    await expect(calendar).toBeHidden();
    await views(page).getByRole("link", { name: "Calendar" }).click();
    await expect(calendar).toBeVisible();
    await expect(page.locator("[data-view=list]")).toBeHidden();
    await calendar.getByRole("link", { name: "Later weeks" }).click();
    await expect(calendar.getByRole("link", { name: "Sun 8 Nov: A, B" })).toHaveCount(0);
    await calendar.getByRole("link", { name: "Earlier weeks" }).click();
    await calendar.getByRole("link", { name: "Sun 8 Nov: A, B" }).click();
    await expect(calendar.getByRole("group")).toHaveCount(2);
    await calendar
      .getByRole("group", { name: "Your answer" })
      .nth(1)
      .getByRole("button", { name: "Yes" })
      .click();
    await expect(calendar.getByRole("heading", { name: "Sun 8 Nov" })).toBeVisible();
    await expect(onDay(page, "Saved: yes.")).toBeVisible();
    expect(await q.lea()).toEqual([null, "yes"]);
    expect(sent).toEqual([["yes"]]);
  });
});
