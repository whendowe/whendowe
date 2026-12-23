// SPDX-License-Identifier: AGPL-3.0-or-later
import { answerBusy, asked } from "./busy.js";
import { expect, type Page, test } from "./fixtures.js";

// What's on when you're free (DESIGN §10 rc58), a filter of home since rc62, in a real browser:
// the next two weeks of what is followed, by day, each in its calendar's colour; what clashes
// left out, and shown dimmed by a link, saying what with; a followed event's sheet with Invite
// people — links and a form, which work with JavaScript off as they do with it on (rc15).

const FROZEN = new Date("2026-10-24T10:00:00+02:00");

async function open(page: Page, name: string): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.clock.setFixedTime(FROZEN);
  await page.goto(new URL(`./.pages/${name}.html`, import.meta.url).href);
  await page.mouse.move(0, 0);
  return errors;
}

test("what's on when you're free, and what clashes, dimmed", async ({ page }) => {
  const errors = await open(page, "whats-on");
  await expect(page.getByRole("heading", { name: "What's on", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Thursday 29 October" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Game night" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Beginners' class" })).toBeVisible();
  // The social overlaps the DM's own Friday: left out, and said so.
  await expect(page.getByRole("link", { name: "Friday social" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Show what clashes" })).toBeVisible();
  await expect(page).toHaveScreenshot("whats-on.png", { fullPage: true });

  await open(page, "whats-on-clashes");
  // rc72: the list's rows; the calendar beside it lists them again, by day.
  const social = page.locator("[data-view=list] li.on.clash");
  await expect(social).toHaveCount(1);
  await expect(social).toContainText("Friday social");
  await expect(social).toContainText("Clashes with Session 14");
  await expect(page).toHaveScreenshot("whats-on-clashes.png", { fullPage: true });
  expect(errors).toEqual([]);
});

// F2b: the page's script asks for Google's busy times (rc41) and takes out what overlaps them.
// The beginners' class, Tuesday 19:00–20:30 in Prague, meets a Google busy hour from 18:00 UTC.
const GOOGLE = [{ allDay: false, start: "2026-11-03T18:00", end: "2026-11-03T19:00" }];

test("Google's busy times take out what overlaps them, or dim it when clashes are shown", async ({
  page,
}) => {
  await answerBusy(page, { status: 200, busy: GOOGLE, google: "shown" });
  const errors = await open(page, "whats-on");
  await expect(page.locator(".busynote")).toHaveText("Your Google busy times are counted too.");
  await expect(page.getByRole("link", { name: "Beginners' class" })).toBeHidden();
  // Its day had nothing else: the heading goes too.
  await expect(page.getByRole("heading", { name: "Tuesday 3 November" })).toBeHidden();
  await expect(page.getByRole("link", { name: "Game night" })).toBeVisible();
  // One left out by the server, one by Google.
  await expect(page.locator("[data-clash-toggle]")).toContainText(
    "(2 events overlap something of yours)",
  );
  // The same days the server counted, in UTC.
  expect(await asked(page)).toEqual(["/busy?from=2026-10-23&to=2026-12-01&tz=UTC"]);
  await expect(page).toHaveScreenshot("whats-on-google.png", { fullPage: true });

  await open(page, "whats-on-clashes");
  const clash = page.locator("[data-view=list] li.on.clash");
  await expect(clash).toHaveCount(2);
  // Google's mark says where it comes from (rc62); the server's names what of yours.
  await expect(clash.filter({ hasText: "Beginners' class" })).toContainText("Busy in Google");
  await expect(clash.filter({ hasText: "Friday social" })).toContainText("Clashes with Session 14");
  expect(errors).toEqual([]);
});

test("home's list keeps what's on: what clashes named, what Google says is busy marked (rc62)", async ({
  page,
}) => {
  await answerBusy(page, { status: 200, busy: GOOGLE, google: "shown" });
  const errors = await open(page, "home");
  // The social clashes with the DM's session: it stays, dimmed, and says what with.
  // rc72: the list's rows; the calendar beside it lists them again, by day.
  const social = page.locator("[data-view=list] ul.one > li.on", { hasText: "Friday social" });
  await expect(social).toHaveClass(/clash/);
  await expect(social).toContainText("Clashes with Session 14");
  // Google's busy hour marks the class, and takes nothing out of the list.
  const lesson = page.locator("[data-view=list] ul.one > li.on", { hasText: "Beginners' class" });
  await expect(lesson).toBeVisible();
  await expect(lesson).toHaveClass(/clash/);
  await expect(lesson).toContainText("Busy in Google");
  await expect(page.getByRole("heading", { name: "Tuesday 3 November" })).toBeVisible();
  await expect(
    page.locator("[data-view=list] ul.one > li.on", { hasText: "Game night" }),
  ).not.toHaveClass(/clash/);
  expect(await asked(page)).toEqual(["/busy?from=2026-10-23&to=2026-11-08&tz=UTC"]);
  // rc64 L4: home's list as lines, a day as its numeral, what needs you as a sun sticker.
  await expect(page).toHaveScreenshot("home.png", { fullPage: true });
  expect(errors).toEqual([]);
});

test("says when Google's busy times couldn't be loaded, and takes nothing out", async ({
  page,
}) => {
  await answerBusy(page, { status: 200, busy: [], google: "failed" });
  const errors = await open(page, "whats-on");
  await expect(page.locator(".busynote")).toHaveText("Couldn't load your Google busy times.");
  await expect(page.getByRole("link", { name: "Beginners' class" })).toBeVisible();
  await expect(page.locator("[data-clash-toggle]")).toContainText(
    "(1 event overlaps something of yours)",
  );
  expect(errors).toEqual([]);
});

test("an answer that isn't one changes nothing", async ({ page }) => {
  await answerBusy(page, { status: 500, busy: GOOGLE, google: "shown" });
  const errors = await open(page, "whats-on");
  await expect(page.getByRole("link", { name: "Beginners' class" })).toBeVisible();
  await expect(page.locator(".busynote")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a followed event's sheet, with Going and Invite people", async ({ page }) => {
  const errors = await open(page, "whats-on-sheet");
  await expect(page.getByRole("button", { name: "Going" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Friday social" })).toBeVisible();
  await expect(page.getByText("From Lindy Hop.")).toBeVisible();
  await expect(page.getByText("Clashes with Session 14.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Invite people" })).toBeVisible();
  await expect(page).toHaveScreenshot("whats-on-sheet.png", { fullPage: true });
  expect(errors).toEqual([]);
});

// Going (rc59): the DM went to the beginners' class. What's on lists it as going and links to
// the event; the page's script leaves it alone though Google is busy then, as the Google copy
// of it is.
test("what you're going to is listed as going, and Google's busy times leave it alone", async ({
  page,
}) => {
  await answerBusy(page, { status: 200, busy: GOOGLE, google: "shown" });
  const errors = await open(page, "whats-on-going");
  await expect(page.locator(".busynote")).toHaveText("Your Google busy times are counted too.");
  const going = page.locator("[data-view=list] li.on[data-going]");
  await expect(going).toHaveCount(1);
  await expect(going).toContainText("Beginners' class");
  await expect(going.getByRole("link", { name: "You're going" })).toHaveAttribute(
    "href",
    /^\/events\//,
  );
  await expect(going).not.toHaveClass(/clash/);
  // Gone to from its row (rc62): the row says so, with Undo.
  await expect(going.locator("#went")).toHaveText(/^You're going to Beginners' class · Undo$/);
  await expect(going.getByRole("button", { name: "Undo" })).toBeVisible();
  await expect(going.getByRole("button", { name: "Going" })).toHaveCount(0);
  await expect(page.locator("[data-clash-toggle]")).toContainText(
    "(1 event overlaps something of yours)",
  );
  await expect(page).toHaveScreenshot("whats-on-going.png", { fullPage: true });

  await open(page, "whats-on-going-sheet");
  await expect(page.getByText("You're going.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Going" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Invite people" })).toBeVisible();
  await expect(page).toHaveScreenshot("whats-on-going-sheet.png", { fullPage: true });
  expect(errors).toEqual([]);
});

// Invite (rc62): "Who's coming?", from a row of What's on: the event, who to ask, three ways on.
test("Invite on a row opens Who's coming?, with the event and who to ask", async ({ page }) => {
  // It clashes, so it's in the list with what clashes shown.
  const errors = await open(page, "whats-on-clashes");
  const row = page.locator("[data-view=list] li.on", { hasText: "Friday social" });
  await expect(row.getByRole("button", { name: "Invite" })).toBeVisible();
  await open(page, "whos-coming");
  await expect(page.getByRole("heading", { name: "Who's coming?" })).toBeVisible();
  await expect(page.locator(".sheet")).toContainText("Friday social");
  await expect(page.getByRole("button", { name: "Ask them" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Share in a group chat" })).toBeVisible();
  await expect(page.getByRole("button", { name: "More options…" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Back" })).toHaveAttribute("href", "/?show=on");
  await expect(page).toHaveScreenshot("whos-coming.png", { fullPage: true });
  expect(errors).toEqual([]);
});

test("Show what's around here adds a listed calendar you don't follow, by its listing's name (rc71)", async ({
  page,
}) => {
  const errors = await open(page, "whats-on");
  await expect(page.getByRole("link", { name: "Saturday meet" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Show what's around here" })).toBeVisible();

  await open(page, "whats-on-around");
  const meet = page.locator("[data-view=list] li.on").filter({ hasText: "Saturday meet" });
  await expect(meet).toContainText("Boulder hall · around here");
  await expect(meet.getByRole("button", { name: "Going" })).toBeVisible();
  // What the DM follows is still there, once.
  await expect(page.getByRole("link", { name: "Beginners' class" })).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Hide what's around here" })).toBeVisible();
  await expect(page).toHaveScreenshot("whats-on-around.png", { fullPage: true });

  await open(page, "whats-on-around-sheet");
  await expect(
    page.getByText("From Boulder hall, around here: a calendar you don't follow."),
  ).toBeVisible();
  for (const name of ["Going", "Follow this calendar", "Not for this calendar"])
    await expect(page.getByRole("button", { name })).toBeVisible();
  await expect(page).toHaveScreenshot("whats-on-around-sheet.png", { fullPage: true });
  expect(errors).toEqual([]);
});

test.describe("without JavaScript (DESIGN rc15: every form works without it)", () => {
  test.use({ javaScriptEnabled: false });

  test("Going on a row, and Undo, are forms back to the list (rc62)", async ({ page }) => {
    await open(page, "home");
    const go = page
      .locator("li.on", { hasText: "Game night" })
      .locator("form.go", { has: page.getByRole("button", { name: "Going" }) });
    await expect(go).toHaveAttribute("method", "post");
    await expect(go.locator('input[name="csrf"]')).toHaveCount(1);
    await expect(go.locator('input[name="e"]')).toHaveValue("night");
    await expect(go.locator('input[name="from"]')).toHaveValue("all");
    await expect(go.getByRole("button", { name: "Going" })).toBeVisible();
    await open(page, "whats-on-going");
    const undo = page.locator("#went form");
    await expect(undo).toHaveAttribute("method", "post");
    await expect(undo).toHaveAttribute("action", /\/undo$/);
    await expect(undo.locator('input[name="csrf"]')).toHaveCount(1);
    await expect(undo.locator('input[name="e"]')).toHaveValue("class");
    await expect(undo.locator('input[name="from"]')).toHaveValue("on");
  });

  test("Invite on a row is a GET; Who's coming? is a POST form, its picker in it", async ({
    page,
  }) => {
    await open(page, "whats-on-clashes");
    const invite = page
      .locator("[data-view=list] li.on", { hasText: "Friday social" })
      .locator("form", { has: page.getByRole("button", { name: "Invite" }) });
    await expect(invite).toHaveAttribute("method", "get");
    await expect(invite.locator('input[name="e"]')).toHaveValue("social");
    await expect(invite.locator('input[name="from"]')).toHaveValue("clashes");
    await open(page, "whos-coming");
    const form = page.locator("form", { has: page.getByRole("button", { name: "Ask them" }) });
    await expect(form).toHaveAttribute("method", "post");
    await expect(form.locator('input[name="csrf"]')).toHaveCount(1);
    await expect(form.locator('input[name="e"]')).toHaveValue("social");
    // The picker's Add is one of its submit buttons: the server draws the step again.
    await expect(form.getByRole("button", { name: "Add", exact: true })).toHaveAttribute(
      "name",
      "pp",
    );
    await expect(form.getByLabel(/Add by email/)).toBeVisible();
  });

  test("what's around here is a link; its sheet's choices are forms (rc71)", async ({ page }) => {
    await open(page, "whats-on");
    await expect(page.getByRole("link", { name: "Show what's around here" })).toBeVisible();
    await open(page, "whats-on-around-sheet");
    for (const name of ["Going", "Follow this calendar", "Not for this calendar"])
      await expect(page.getByRole("button", { name })).toBeVisible();
  });

  test("clashes are a link, and Invite people a GET form to its step (rc62)", async ({ page }) => {
    await open(page, "whats-on");
    await expect(page.getByRole("link", { name: "Show what clashes" })).toHaveAttribute(
      "href",
      "/?show=on&clashes=1",
    );
    await open(page, "whats-on-sheet");
    const invite = page.locator("form", {
      has: page.getByRole("button", { name: "Invite people" }),
    });
    await expect(invite).toHaveAttribute("method", "get");
    await expect(invite).toHaveAttribute("action", /\/invite$/);
    await expect(invite.locator('input[name="e"]')).toHaveValue("social");
    const going = page.locator("form", { has: page.getByRole("button", { name: "Going" }) });
    await expect(going).toHaveAttribute("method", "post");
    await expect(going.locator('input[name="csrf"]')).toHaveCount(1);
    await expect(going.locator('input[name="e"]')).toHaveValue("social");
  });
});
