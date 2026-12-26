// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { answerBusy, asked } from "./busy.js";
import { expect, type Page, scrollIntoPlace, test } from "./fixtures.js";

// The plan pages (DESIGN §10 rc19) in a real browser. pages.ts renders a game table of
// three where Lea's plan answers the DM's, and a pair drawing week-long stretches.
// Screenshots are of the viewport: the header and the sheet are sticky, so what a phone
// shows at the top of the page is what is compared.

const FROZEN = new Date("2026-10-24T10:00:00+02:00");

async function open(page: Page, name: string): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.clock.setFixedTime(FROZEN);
  await page.goto(new URL(`./.pages/${name}.html`, import.meta.url).href);
  await page.mouse.move(0, 0);
  return errors;
}

test("a plan that answers another says what it changes, in words", async ({ page }) => {
  const errors = await open(page, "plan-answer");
  const head = page.locator(".head");
  await expect(head).toContainText("answers A");
  await expect(head).toContainText("asking");
  await head.getByText("2 changes from A").click();
  await expect(head.locator(".wl li")).toHaveText([
    "Session 16 moved Thu 19 Nov → Thu 26 Nov",
    "New: Session 18, Sat 12 Dec, 15:00–21:00",
  ]);
  // The week it left keeps a ghost of it; the week it went to marks it moved.
  await expect(page.locator("#w-2026-11-16 .rib.ghost")).toContainText("Session 16");
  await expect(page.locator("#w-2026-11-23 .rib.plan .badge")).toHaveText("moved");
  await expect(page.locator("#w-2026-11-02 .st")).toHaveText("same as A");
  // The organizer of a group of three accepts; the vote is three buttons.
  await expect(page.getByRole("group", { name: "Your answer" }).getByRole("button")).toHaveText([
    "Yes",
    "If need be",
    "No",
  ]);
  await expect(page.getByRole("link", { name: "Choose…" })).toBeVisible();
  await head.getByText("2 changes from A").click();
  await expect(page).toHaveScreenshot("plan-answer.png");
  expect(errors).toEqual([]);
});

test("a stretch across a week boundary is one event, and its ends carry grips", async ({
  page,
}) => {
  const errors = await open(page, "plan-draft");
  const scout = page.locator(".rib", { hasText: "Scout trip" });
  await expect(scout).toHaveCount(2);
  await expect(scout.nth(0)).toContainText("Scout trip: dm on standby ›");
  await expect(scout.nth(1)).toContainText("‹ Scout trip: dm on standby");

  await open(page, "plan-draft-editing");
  const sel = page.locator(".rib.sel");
  await expect(sel).toHaveCount(1);
  await expect(sel.locator(".grip")).toHaveCount(2);
  // Each grip sits over its day: Monday's left edge, Sunday's right edge.
  const box = async (sel: string) =>
    (await page.locator(sel).boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
  const mon = await box('#w-2026-11-09 .dh[data-k="2026-11-09"]');
  const sun = await box('#w-2026-11-09 .dh[data-k="2026-11-15"]');
  const s = await box(".rib.sel .grip.s");
  const e = await box(".rib.sel .grip.e");
  expect(Math.abs(s.x - mon.x)).toBeLessThan(6);
  expect(Math.abs(e.x + e.width - (sun.x + sun.width))).toBeLessThan(6);
  await expect(page.getByLabel("What is it")).toHaveValue("With lea");
  await expect(page.locator('[name="from"]')).toHaveValue("2026-11-09");
  await expect(page.locator('[name="to"]')).toHaveValue("2026-11-15");
  await expect(page).toHaveScreenshot("plan-draft-editing.png");
  expect(errors).toEqual([]);
});

test("the thread: what waits for you, the plans, and their history", async ({ page }) => {
  const errors = await open(page, "plan-thread");
  await expect(page.getByRole("heading", { name: "Which of these work for you?" })).toBeVisible();
  await expect(page.locator(".msg")).toHaveCount(2);
  // Both were sent at the pages' one fixed moment, so their order is a tie: check each.
  await expect(
    page.locator(".list li", { hasText: "lea suggested “lea's changes to A”" }),
  ).toHaveCount(1);
  await expect(
    page.locator(".list li", { hasText: "dm asked about “Every other Thursday”" }),
  ).toHaveCount(1);
  await expect(page).toHaveScreenshot("plan-thread.png");
  expect(errors).toEqual([]);
});

test("once chosen, the question leads with what was decided, its words on whole lines (rc73)", async ({
  page,
}) => {
  // One line of words takes the width there is, not the column of an option's letter.
  const wide = async (what: ReturnType<Page["locator"]>) => {
    const box = await what.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(200);
    expect(box?.height ?? 999).toBeLessThan(60);
  };
  const errors = await open(page, "plan-choosing");
  const held = page.locator(".held li");
  await expect(held).toContainText("Choosing A · Tue 10 Nov, 19:00–21:00 — in about a minute");
  await wide(held.locator("> span"));
  await expect(held.getByRole("button", { name: "Undo" })).toBeVisible();

  errors.push(...(await open(page, "plan-decided")));
  await expect(page.locator(".decided")).toHaveText(
    "Decided: Tue 10 Nov, 19:00–21:00 · Boulder hall",
  );
  const event = page.locator(".decided").getByRole("link", { name: "Tue 10 Nov, 19:00–21:00" });
  await expect(event).toHaveAttribute("href", /^\/events\//);
  await wide(page.getByRole("button", { name: "Plan the rest of “January climb”" }));
  await expect(held).toContainText("Chosen. Emailed 3 people the result.");
  await wide(held.locator("> span"));
  await expect(page).toHaveScreenshot("plan-decided.png");
  expect(errors).toEqual([]);
});

test("the shared link, on a phone with no account: a name and the votes, one form", async ({
  page,
}) => {
  const errors = await open(page, "share-guest");
  await expect(page.getByLabel("Your name")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Which of these work for you?" })).toBeVisible();
  // rc46: every plan has its own buttons, each tap saved; a note alone has its own.
  await expect(page.getByRole("group", { name: "Your answer" })).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Send my answer" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add the note" })).toBeVisible();
  await expect(page.getByText("Signed in as")).toHaveCount(0);
  // The card a chat draws (rc25): a plan of several events is its count and span, never
  // its name, which here names Lea.
  const card = await page.locator('meta[property="og:description"]').getAttribute("content");
  expect(card).toMatch(/^Which of these work for you\? .*4 events, Thu 5 Nov/);
  expect(card).not.toContain("lea");
  await expect(page).toHaveScreenshot("share-guest.png");
  expect(errors).toEqual([]);
});

test("every date of an option, with its time and place, is above its buttons (rc78)", async ({
  page,
}) => {
  const errors = await open(page, "share-dates");
  const list = page.locator("[data-view=list]");
  const course = list.locator("ul.stack > li").first();
  await expect(course.locator(".letter")).toHaveText("A");
  const dates = course.locator(".dates > li").filter({ visible: true });
  await expect(dates).toHaveCount(6);
  await expect(dates.first()).toHaveText("Thu 19 Nov, 19:00–20:30 · Welcome evening");
  await expect(dates.last()).toHaveText("Thu 7 Jan 2027, 19:00–20:30");
  await expect(course.getByText("📍 Dance hall, Long Street 4")).toBeVisible();
  await expect(list).toHaveScreenshot("share-dates.png");
  // The rest are a tap away, under a line at least 44 px tall that says which days they are.
  const more = course.locator("summary");
  await expect(more).toHaveText("2 more, Thu 14 Jan 2027 – Thu 21 Jan 2027");
  const box = z.object({ y: z.number(), height: z.number() });
  expect(box.parse(await more.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await more.click();
  await expect(dates).toHaveCount(8);
  await expect(dates.last()).toHaveText("Thu 21 Jan 2027, 19:00–20:30 · Practice with a band");
  const last = box.parse(await dates.last().boundingBox());
  const answer = course.getByRole("group", { name: "Your answer" });
  const buttons = box.parse(await answer.boundingBox());
  expect(last.y + last.height).toBeLessThanOrEqual(buttons.y);
  expect(errors).toEqual([]);
});

test("one time on the shared page: each answer is a button; Enter in the name picks none", async ({
  page,
}) => {
  const errors = await open(page, "share-one-time");
  await expect(page.getByRole("heading", { name: "Does this work for you?" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Send my answer" })).toHaveCount(0);
  await expect(page.getByRole("radio")).toHaveCount(0);
  for (const name of ["Yes", "If need be", "No"])
    await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
  await expect(page).toHaveScreenshot("share-one-time.png");
  // Enter after typing a name ("Go" on a phone) must not vote. Then a tap on "If need be".
  // Every submit is recorded (and stopped) in the page: the one there is is the tap's.
  await page.evaluate(`window.submits = [];
    document.querySelector('form[action="/s"]').addEventListener("submit", (e) => {
      e.preventDefault();
      window.submits.push(e.submitter ? e.submitter.value : "implicit");
    });`);
  await page.getByLabel("Your name").fill("Kestrel");
  await page.getByLabel("Your name").press("Enter");
  await page.getByRole("button", { name: "If need be" }).click();
  expect(z.array(z.string()).parse(await page.evaluate("window.submits"))).toEqual(["ifneedbe"]);
  expect(errors).toEqual([]);
});

test("a pressed answer's word stays readable on its fill, whichever answer it is", async ({
  page,
}) => {
  const errors = await open(page, "share-one-time");
  // Press each answer in turn, as the page renders a saved one, and read the colours the
  // browser paints: the word against the fill, as WCAG measures contrast.
  const painted = z.array(z.object({ answer: z.string(), fg: z.string(), bg: z.string() }));
  const colours = painted.parse(
    await page.evaluate(`[...document.querySelectorAll(".seg.answer button")].map((b, _, all) => {
      for (const o of all) o.setAttribute("aria-pressed", String(o === b));
      const s = getComputedStyle(b);
      return { answer: b.dataset.answer, fg: s.color, bg: s.backgroundColor };
    })`),
  );
  expect(colours.map((c) => c.answer)).toEqual(["yes", "ifneedbe", "no"]);
  const rgb = (c: string) =>
    z
      .tuple([z.coerce.number(), z.coerce.number(), z.coerce.number()])
      .parse(/rgb\((\d+), (\d+), (\d+)\)/.exec(c)?.slice(1));
  const lum = (c: string) => {
    const [r, g, b] = rgb(c).map((v) => {
      const x = v / 255;
      return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
  };
  for (const { answer, fg, bg } of colours) {
    const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a);
    expect(((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05), answer).toBeGreaterThanOrEqual(4.5);
  }
  expect(errors).toEqual([]);
});

test("under each option, who can come by name; a long name shows whole (rc65)", async ({
  page,
}) => {
  const errors = await open(page, "share-long-name");
  const option = page.locator("ul.stack > li").first();
  const said = option.locator(".said");
  await expect(said.getByText(/^\d+ of \d+ can come$/)).toBeVisible();
  // The long name is one sticker holding the whole name, inside the screen.
  const sticker = said.locator("li", { hasText: "Maximilian Alexander Hohenberg-Lindqvist" });
  await expect(sticker).toHaveText("Maximilian Alexander Hohenberg-Lindqvist: if need be");
  await expect(sticker).toHaveClass("a-ifneedbe");
  const box = z.object({ x: z.number(), width: z.number() }).parse(await sticker.boundingBox());
  const width = z.number().parse(await page.evaluate("document.documentElement.clientWidth"));
  expect(box.x + box.width).toBeLessThanOrEqual(width);
  // Each sticker says its answer to a screen reader; on screen it is the name alone.
  await expect(said.locator("li .vh")).toHaveCount(await said.locator("li").count());
  expect(await scrollIntoPlace(page, "ul.stack > li:first-child")).toBe(true);
  await expect(option).toHaveScreenshot("share-long-name.png");
  expect(errors).toEqual([]);
});

test("the table: your row is your answer; the toggle switches and this device remembers (rc65)", async ({
  page,
}) => {
  const errors = await open(page, "share-long-name");
  const list = page.locator("[data-view=list]");
  const table = page.locator("[data-view=table]");
  await expect(list).toBeVisible();
  await expect(table).toBeHidden();
  // Two icons, each named and each a 44 px target.
  const views = page.getByRole("group", { name: "View" });
  for (const name of ["List", "Table"]) {
    const icon = views.getByRole("link", { name });
    await expect(icon).toHaveAttribute("href", new RegExp(`view=${name.toLowerCase()}$`));
    const box = z.object({ width: z.number(), height: z.number() }).parse(await icon.boundingBox());
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  await expect(views.getByRole("link", { name: "List" })).toHaveAttribute("aria-current", "true");

  await views.getByRole("link", { name: "Table" }).click();
  await expect(table).toBeVisible();
  await expect(list).toBeHidden();
  await expect(views.getByRole("link", { name: "Table" })).toHaveAttribute("aria-current", "true");
  // A tap from here comes back as the table.
  await expect(page.locator("input[name=view]")).toHaveValue("table");

  // Your row: a button per option, at least 44 px, saying what a tap does.
  const mine = table.locator("td.mine button");
  const options = await table.locator(".opts > li").count();
  await expect(mine).toHaveCount(options);
  await expect(mine.first()).toHaveAccessibleName("A: yes, tap for if need be");
  for (const cell of await mine.all()) {
    const box = z.object({ width: z.number(), height: z.number() }).parse(await cell.boundingBox());
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  // The long name is whole in its row, and the names hold while the table scrolls sideways.
  const name = table.getByRole("rowheader", { name: "Maximilian Alexander Hohenberg-Lindqvist" });
  await expect(name).toBeVisible();
  const width = z.number().parse(await page.evaluate("document.documentElement.clientWidth"));
  const x = () => name.boundingBox().then((b) => z.object({ x: z.number() }).parse(b).x);
  const before = await x();
  await page.evaluate('document.querySelector(".said-scroll").scrollLeft = 10000');
  expect(await x()).toBe(before);
  await page.evaluate('document.querySelector(".said-scroll").scrollLeft = 0');
  expect(
    z.number().parse(await page.evaluate("document.documentElement.scrollWidth")),
  ).toBeLessThanOrEqual(width);
  expect(await scrollIntoPlace(page, "[data-view=table]")).toBe(true);
  await expect(table).toHaveScreenshot("share-table.png");

  // This device remembers: the table again after a reload, until the list is chosen.
  await page.reload();
  await expect(table).toBeVisible();
  await views.getByRole("link", { name: "List" }).click();
  await page.reload();
  await expect(list).toBeVisible();
  await expect(table).toBeHidden();
  expect(errors).toEqual([]);
});

test("a decided question's shared link leads with what was decided (rc62)", async ({ page }) => {
  const errors = await open(page, "share-decided");
  await expect(page.getByText("Decided: Thu 5 Nov, 19:00–22:00")).toBeVisible();
  const add = page.getByRole("link", { name: "Add to your calendar" });
  await expect(add).toHaveAttribute("href", /^\/s\/event\.ics\?t=/);
  await expect(add).toHaveAttribute("download", "event.ics");
  await expect(page.getByLabel("Your name")).toHaveCount(0);
  // The link's token is in the href only, so nothing on screen changes between runs.
  await expect(page).toHaveScreenshot("share-decided.png");
  expect(errors).toEqual([]);
});

test("a decided question says you're going to whoever said yes, with buttons to change it (rc73)", async ({
  page,
}) => {
  const errors = await open(page, "share-coming");
  await expect(page.getByText("Decided: Thu 5 Nov, 19:00–22:00")).toBeVisible();
  await expect(page.getByText("You're Robin.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "You're going" })).toBeVisible();
  const mine = page.getByRole("group", { name: "Are you coming?" });
  await expect(mine.getByRole("button")).toHaveText(["Going", "Maybe", "Can't make it"]);
  await expect(mine.getByRole("button", { name: "Going" })).toHaveAttribute("aria-pressed", "true");
  for (const button of await mine.getByRole("button").all()) {
    const box = z.object({ height: z.number() }).parse(await button.boundingBox());
    expect(box.height).toBeGreaterThanOrEqual(48);
  }
  await expect(page.getByText("2 going")).toBeVisible();
  await expect(page).toHaveScreenshot("share-coming.png");
  expect(errors).toEqual([]);
});

test("just claimed a name: the claim link, once, and confirming by email", async ({ page }) => {
  const errors = await open(page, "share-claimed");
  await expect(page.getByText("your answer is saved")).toBeVisible();
  await expect(page.getByLabel(/keep this link/)).toHaveValue(/&c=/);
  await expect(page.getByRole("button", { name: "Confirm with email" })).toBeVisible();
  await expect(page.getByLabel("Your name")).toHaveCount(0);
  // The link carries a fresh random token on every render; mask it, not the page.
  await expect(page).toHaveScreenshot("share-claimed.png", {
    mask: [page.getByLabel(/keep this link/)],
  });
  expect(errors).toEqual([]);
});

test("signed in over a claim: the page offers to move the name's answers", async ({ page }) => {
  const errors = await open(page, "share-over-claim");
  await expect(page.getByText("Signed in as")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Move Kestrel's answers to your account" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirm with email" })).toHaveCount(0);
  await expect(page).toHaveScreenshot("share-over-claim.png");
  expect(errors).toEqual([]);
});

test("the organizer sees a guest as not confirmed, with Remove", async ({ page }) => {
  const errors = await open(page, "plan-thread-guest");
  await expect(page.getByText("· not confirmed")).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove Kestrel" })).toBeVisible();
  await expect(page.locator("#guests")).toHaveScreenshot("plan-thread-guest.png");
  expect(errors).toEqual([]);
});

test("a new shared link is a message to paste, with Copy where the browser can", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const errors = await open(page, "plan-thread-shared");
  const box = page.getByRole("textbox", { name: "Message to paste" });
  await expect(box).toHaveValue(/^Thursday Table: which of these work for you\? https:\/\/\S+$/);
  // Share… is the phone's share sheet: shown only where the browser has one.
  const hasSheet = await page.evaluate(() => "share" in navigator);
  await expect(page.getByRole("button", { name: "Share…" })).toBeVisible({ visible: hasSheet });
  const copy = page.locator("[data-copy]");
  await expect(copy).toHaveText("Copy");
  // The link's token is new on every render; mask it, not the page.
  await expect(page.locator("#share")).toHaveScreenshot("plan-thread-shared.png", {
    mask: [box],
  });
  await copy.click();
  await expect(copy).toHaveText("Copied");
  const copied = z.string().parse(await page.evaluate("navigator.clipboard.readText()"));
  expect(copied).toBe(await box.inputValue());
  expect(errors).toEqual([]);
});

// Busy times while you choose (DESIGN §10 rc41, B1b): the plan's week rows, its sheet, and
// the options of a vote. The fixture pages are files, so the request is answered here.
test.describe("busy times while you choose (rc41)", () => {
  const BUSY = [
    { allDay: false, start: "2026-11-26T20:00", end: "2026-11-26T22:00" },
    { allDay: true, from: "2026-11-09", to: "2026-11-10" },
  ];
  const cell = (page: Page, key: string) => page.locator(`.weeks .dh[data-k="${key}"]`).first();

  test("a plan's days are marked, and the sheet says how many of its events clash", async ({
    page,
  }) => {
    await answerBusy(page, { status: 200, busy: BUSY });
    const errors = await open(page, "plan-answer");
    await expect(cell(page, "2026-11-26")).toHaveClass(/busy/);
    await expect(cell(page, "2026-11-26")).toHaveAttribute("aria-label", /, busy 20:00–22:00$/);
    await expect(cell(page, "2026-11-10")).toHaveAttribute("aria-label", /, busy all day$/);
    await expect(cell(page, "2026-11-12")).not.toHaveClass(/busy/);
    await expect(page.locator(".sheet .clash")).toHaveText("You're busy during 1 of these events");
    // The days on screen, in one request, in the thread's zone.
    expect(await asked(page)).toEqual(["/busy?from=2026-11-02&to=2026-12-13&tz=Europe%2FPrague"]);
    // The header is plan-answer.png's; masked here, as its dotted underline once rendered
    // a few pixels differently under a full parallel run.
    await expect(page).toHaveScreenshot("plan-busy.png", { mask: [page.locator(".head")] });
    expect(errors).toEqual([]);
  });

  test("a plan says, above its rows, when Google's busy times are missing", async ({ page }) => {
    await answerBusy(page, { status: 200, busy: BUSY, google: "unavailable" });
    const errors = await open(page, "plan-answer");
    await expect(cell(page, "2026-11-26")).toHaveClass(/busy/);
    const line = page.locator(".pl .busynote");
    await expect(line).toHaveText("Showing Google busy times isn't available to this account.");
    expect(errors).toEqual([]);
  });

  test("voting signed in: each option says whether it clashes", async ({ page }) => {
    await answerBusy(page, { status: 200, busy: BUSY });
    const errors = await open(page, "share-over-claim");
    // rc65: the list and the table each say it under their own copy of the option.
    for (const view of ["list", "table"]) {
      const clash = page.locator(`[data-view=${view}] .clash`);
      await expect(clash).toHaveText(["", "You're busy during 1 of these events"]);
    }
    await expect(page.locator("[data-view=list] .clash").first()).toBeHidden();
    expect(await asked(page)).toEqual(["/busy?from=2026-11-05&to=2026-12-12&tz=Europe%2FPrague"]);
    expect(errors).toEqual([]);
  });

  test("a guest's page never asks", async ({ page }) => {
    await answerBusy(page, { status: 200, busy: BUSY });
    const errors = await open(page, "share-guest");
    await expect(page.getByRole("button", { name: "Add the note" })).toBeVisible();
    expect(await asked(page)).toEqual([]);
    await expect(page.locator(".clash:visible")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  for (const status of [500, 0]) {
    test(`no answer (${status === 0 ? "offline" : status}): nothing marked, nothing broken`, async ({
      page,
    }) => {
      await answerBusy(page, { status, busy: BUSY });
      const errors = await open(page, "plan-answer");
      await expect.poll(async () => (await asked(page)).length).toBe(1);
      await expect(page.locator(".dh.busy")).toHaveCount(0);
      await expect(page.locator(".sheet .clash")).toBeHidden();
      await expect(page.locator(".pl .busynote")).toHaveCount(0);
      expect(errors).toEqual([]);
    });
  }
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("a new shared link is still there to select, with no buttons that can't work", async ({
    page,
  }) => {
    await open(page, "plan-thread-shared");
    await expect(page.getByRole("textbox", { name: "Message to paste" })).toBeVisible();
    // Exactly "Copy": the organizer's "Copy lea's link" buttons (rc36) are forms, and work.
    await expect(page.getByRole("button", { name: "Copy", exact: true })).toBeHidden();
    await expect(page.getByRole("button", { name: "Share…" })).toBeHidden();
  });

  test("the editor shows only the fields for its kind, and every action is a form", async ({
    page,
  }) => {
    await open(page, "plan-draft-editing");
    await expect(page.locator(".ed .stretch").first()).toBeVisible();
    await expect(page.locator(".ed .timed")).toBeHidden();
    await page.getByLabel("A time on a day").check();
    await expect(page.locator(".ed .timed")).toBeVisible();
    await expect(page.locator(".ed .stretch").first()).toBeHidden();
    await expect(page.locator('form[method="post"] button[name="shift"]')).toHaveCount(4);
    // Days and ribbons are links: tapping one is a GET of the same page.
    await expect(page.locator('.dh[href*="day=2026-11-11"]')).toHaveCount(1);
  });
});

// The week-row editor (slice P4). The pages are files here, so instead of navigating,
// sending the form records the fields it would have sent: the only output the script has.
async function recordSends(page: Page): Promise<void> {
  // A string, run in the page: this file is typed without the DOM.
  await page.evaluate(`(() => {
    window.sent = [];
    HTMLFormElement.prototype.requestSubmit = function () {
      var out = {};
      new FormData(this).forEach(function (v, k) { out[k] = String(v); });
      window.sent.push(out);
    };
  })()`);
}
const sentSchema = z.array(z.record(z.string(), z.string()));
const sent = async (page: Page) => sentSchema.parse(await page.evaluate("window.sent"));
const cell = (page: Page, k: string) => page.locator(`[data-plan-editor] .dh[data-k="${k}"]`);
async function centre(page: Page, selector: string) {
  const b = await page.locator(selector).first().boundingBox();
  if (b === null) throw new Error(`${selector} is not on screen`);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

test.describe("the week-row editor", () => {
  test("tap an end to pick it up, then a day in the next week to put it down", async ({ page }) => {
    const errors = await open(page, "plan-draft-editing");
    await recordSends(page);
    await cell(page, "2026-11-12").click(); // a middle day: nothing happens
    await expect(page.locator(".dh.grab")).toHaveCount(0);
    await cell(page, "2026-11-15").click();
    await expect(cell(page, "2026-11-15")).toHaveClass(/grab/);
    await expect(page.locator(".rib.sel .grip.e")).toHaveClass(/on/);
    await expect(page.locator("[data-hint]")).toContainText("Picked up its last day");
    // The held end pulses; reduced motion stops it (by the page's own CSS), and the tapped
    // day's focus and the pointer leave, so the image never depends on timing.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.evaluate("document.activeElement && document.activeElement.blur()");
    await page.mouse.move(0, 0);
    await expect(page).toHaveScreenshot("plan-draft-held.png");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await cell(page, "2026-11-15").click(); // put back
    await expect(page.locator(".dh.grab")).toHaveCount(0);
    expect(await sent(page)).toEqual([]);

    await cell(page, "2026-11-15").click();
    await cell(page, "2026-11-18").click();
    const [form] = await sent(page);
    expect(form?.from).toBe("2026-11-09");
    expect(form?.to).toBe("2026-11-18");
    expect(form?.title).toBe("With lea");
    expect(errors).toEqual([]);
  });

  test("drag the last day's grip across the week boundary", async ({ page }) => {
    const errors = await open(page, "plan-draft-editing");
    await recordSends(page);
    // The next week's Wednesday is brought just above the editor's sheet first, with the grip
    // still in view, so the drag crosses the boundary without waiting on the edge scroll
    // (rc64 L6: 44 px days and bars put it further under the sheet than the scroll covers
    // before the class is checked).
    const placed = z.boolean().parse(
      await page.evaluate(`(() => {
        const day = document.querySelector('[data-plan-editor] .dh[data-k="2026-11-18"]');
        const sheet = document.querySelector(".sheet").getBoundingClientRect().top;
        window.scrollBy(0, Math.ceil(day.getBoundingClientRect().top - (sheet - 24)));
        const grip = document.querySelector(".rib.sel .grip.e").getBoundingClientRect();
        const head = document.querySelector(".head").getBoundingClientRect().bottom;
        return grip.top >= head && day.getBoundingClientRect().top < sheet - 4;
      })()`),
    );
    expect(placed).toBe(true);
    const from = await centre(page, ".rib.sel .grip.e");
    const to = await centre(page, '[data-plan-editor] .dh[data-k="2026-11-18"]');
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++)
      await page.mouse.move(
        from.x + ((to.x - from.x) * i) / 10,
        from.y + ((to.y - from.y) * i) / 10,
      );
    await expect(cell(page, "2026-11-18")).toHaveClass(/sel-end/);
    await page.mouse.up();
    const [form] = await sent(page);
    expect([form?.from, form?.to]).toEqual(["2026-11-09", "2026-11-18"]);
    expect(errors).toEqual([]);
  });

  test.describe("on a touch screen", () => {
    test.use({ hasTouch: true });

    test("dragging the whole stretch a week later, with a finger", async ({ page }) => {
      const errors = await open(page, "plan-draft-editing");
      await recordSends(page);
      const from = await centre(page, ".rib.sel");
      const to = await centre(page, '[data-plan-editor] .dh[data-k="2026-11-19"]');
      const cdp = await page.context().newCDPSession(page);
      const touch = (type: "touchStart" | "touchMove" | "touchEnd", x: number, y: number) =>
        cdp.send("Input.dispatchTouchEvent", {
          type,
          touchPoints: type === "touchEnd" ? [] : [{ x: Math.round(x), y: Math.round(y) }],
        });
      // The ribbon's centre is Thursday 12th; Thursday 19th is a week later.
      await touch("touchStart", from.x, from.y);
      for (let i = 1; i <= 12; i++)
        await touch(
          "touchMove",
          from.x + ((to.x - from.x) * i) / 12,
          from.y + ((to.y - from.y) * i) / 12,
        );
      await touch("touchEnd", to.x, to.y);
      const [form] = await sent(page);
      expect([form?.from, form?.to]).toEqual(["2026-11-16", "2026-11-22"]);
      expect(errors).toEqual([]);
    });
  });
});
