// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, type Page, test } from "./fixtures.js";

// The instance's directory (DESIGN §10 rc71 *Around here*), in a real browser: what is listed,
// with Follow or that you follow it; suggesting; your waiting suggestion with Withdraw. Plain
// forms, which work with JavaScript off as they do with it on (rc15).

const FROZEN = new Date("2026-10-24T10:00:00+02:00");

async function open(page: Page, file = "directory"): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.clock.setFixedTime(FROZEN);
  await page.goto(new URL(`./.pages/${file}.html`, import.meta.url).href);
  await page.mouse.move(0, 0);
  return errors;
}

const listing = (page: Page, name: string) =>
  page.locator(".listings > li").filter({ has: page.getByText(name, { exact: true }) });

test("what is listed, each with Follow or that you follow it; your suggestion waiting", async ({
  page,
}) => {
  const errors = await open(page);
  await expect(page.getByRole("heading", { name: "Around here", level: 1 })).toBeVisible();
  const hall = listing(page, "Boulder hall");
  await expect(hall).toContainText("Brno · climbing");
  await expect(hall).toContainText("Suggested by a member");
  await expect(hall.getByRole("button", { name: "Follow" })).toBeVisible();
  const lindy = listing(page, "Lindy Hop Club");
  await expect(lindy).toContainText("You follow this.");
  await expect(lindy.getByRole("button", { name: "Follow" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Your suggestions" })).toBeVisible();
  await expect(
    listing(page, "Salsa nights").getByRole("button", { name: "Withdraw" }),
  ).toBeVisible();
  await expect(page).toHaveScreenshot("directory.png", { fullPage: true });
  expect(errors).toEqual([]);
});

test("the curators' page: what waits, with Approve and Decline; every listing, with Remove; the log", async ({
  page,
}) => {
  const errors = await open(page, "directory-curate");
  await expect(page.getByRole("heading", { name: "Curating the directory" })).toBeVisible();
  const salsa = listing(page, "Salsa nights");
  await expect(salsa).toContainText("Suggested by dm@example.org");
  await expect(salsa).toContainText("Couldn't read this calendar.");
  for (const name of ["Approve", "Decline"])
    await expect(salsa.getByRole("button", { name })).toBeVisible();
  await expect(listing(page, "Boulder hall").getByRole("button", { name: "Remove" })).toBeVisible();
  await expect(page.getByText("operator@example.org approved")).toHaveCount(2);
  await expect(page).toHaveScreenshot("directory-curate.png", { fullPage: true });
  expect(errors).toEqual([]);
});

test("an organizer's page: their listing with Change and Remove; a code waiting, with Withdraw", async ({
  page,
}) => {
  const errors = await open(page, "directory-organize");
  await expect(
    page.getByRole("heading", { name: "Your calendars in the directory" }),
  ).toBeVisible();
  const swing = listing(page, "Swing school");
  await expect(swing).toContainText("Brno · dance, swing");
  await expect(swing.getByRole("button", { name: "Remove from the directory" })).toBeVisible();
  await swing.getByText("Change").click();
  await expect(swing.getByRole("textbox", { name: "Name" })).toHaveValue("Swing school");
  const tango = listing(page, "Tango milonga");
  await expect(tango.locator("code")).toHaveText(/^whendowe-[2-9A-Z]{4}-[2-9A-Z]{4}$/);
  await expect(tango.getByRole("button", { name: "Withdraw" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Get a code" })).toBeVisible();
  // The code is new on every render; mask it, not the item.
  await expect(page).toHaveScreenshot("directory-organize.png", {
    fullPage: true,
    mask: [page.locator("code.code")],
  });
  expect(errors).toEqual([]);
});

test.describe("without JavaScript (DESIGN rc15: every form works without it)", () => {
  test.use({ javaScriptEnabled: false });

  test("following, suggesting and withdrawing are forms", async ({ page }) => {
    await open(page);
    await expect(
      listing(page, "Boulder hall").getByRole("button", { name: "Follow" }),
    ).toBeVisible();
    for (const name of ["Calendar link", "Name", "Area", "Topics"])
      await expect(page.getByRole("textbox", { name })).toBeVisible();
    await expect(page.getByRole("button", { name: "Suggest" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Withdraw" })).toBeVisible();
  });

  test("adding, changing, removing and withdrawing are forms", async ({ page }) => {
    await open(page, "directory-organize");
    for (const name of ["Get a code", "Remove from the directory", "Withdraw"])
      await expect(page.getByRole("button", { name })).toBeVisible();
    await listing(page, "Swing school").getByText("Change").click();
    await expect(page.getByRole("button", { name: "Save" })).toBeVisible();
  });

  test("curating is forms", async ({ page }) => {
    await open(page, "directory-curate");
    for (const name of ["Approve", "Decline"])
      await expect(page.getByRole("button", { name })).toBeVisible();
    await expect(page.getByRole("button", { name: "Remove" })).toHaveCount(2);
  });
});
