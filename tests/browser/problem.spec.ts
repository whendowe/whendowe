// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, type Page, test } from "./fixtures.js";

// Report a problem (DESIGN §10, rc77 B2): the form with all that is sent, the report as its link
// opens it, and a page that failed.

async function open(page: Page, name: string): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(new URL(`./.pages/${name}.html`, import.meta.url).href);
  await page.mouse.move(0, 0);
  return errors;
}

test("the form says everything that is sent with it", async ({ page }) => {
  const errors = await open(page, "problem-form");
  await expect(page.getByLabel("What happened, and what did you expect?")).toBeVisible();
  await expect(page.getByText("Firefox 146 on Android 16")).toBeVisible();
  await expect(page.getByText("/events/:id")).toBeVisible();
  await expect(page).toHaveScreenshot("problem-form.png", { fullPage: true });
  expect(errors).toEqual([]);
});

test("the report, with its link to copy", async ({ page }) => {
  const errors = await open(page, "problem-report");
  await expect(page.getByText("I tapped Going")).toBeVisible();
  await expect(page.getByRole("button", { name: "Delete this report" })).toBeVisible();
  await expect(page).toHaveScreenshot("problem-report.png", {
    fullPage: true,
    // Its token is a new one each time.
    mask: [page.getByLabel("Link to this report")],
  });
  expect(errors).toEqual([]);
});

test("a page that failed, with its code and a way to report it", async ({ page }) => {
  const errors = await open(page, "page-failed");
  await expect(page.getByRole("button", { name: "Report this problem" })).toBeVisible();
  await expect(page.getByText("K7QM-2XRD")).toBeVisible();
  await expect(page).toHaveScreenshot("page-failed.png", { fullPage: true });
  expect(errors).toEqual([]);
});
