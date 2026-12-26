// SPDX-License-Identifier: AGPL-3.0-or-later
import { tabOf } from "../../src/people/problem-tab.js";
import { expect, type Page, scrollIntoPlace, test } from "./fixtures.js";

// Report a problem (DESIGN §10, rc77 B2): the form with all that is sent, the report as its link
// opens it, and a page that failed. B3: the steps this tab kept on the way to the form, and the
// operators' list.

async function open(page: Page, name: string): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(new URL(`./.pages/${name}.html`, import.meta.url).href);
  await page.mouse.move(0, 0);
  return errors;
}

test("the form says everything that is sent with it", async ({ page }) => {
  // The way there, a few seconds a page, and a page's script failing on it.
  await page.clock.setFixedTime(new Date("2026-10-24T08:00:01Z"));
  await open(page, "home");
  await page.clock.setFixedTime(new Date("2026-10-24T08:00:09Z"));
  await open(page, "event-edit");
  await page.evaluate(`window.dispatchEvent(new ErrorEvent("error", {
    error: new TypeError("Session 12 is not a function"), filename: location.href, lineno: 41, colno: 7 }))`);
  await page.clock.setFixedTime(new Date("2026-10-24T08:00:15Z"));
  const errors = await open(page, "problem-form");
  await expect(page.getByLabel("What happened, and what did you expect?")).toBeVisible();
  await expect(page.getByText("Firefox 146 on Android 16")).toBeVisible();
  await expect(page.getByText("Page: /events/:id", { exact: true })).toBeVisible();
  const shown = page.locator("[data-tab]");
  await expect(shown.locator("[data-tab-steps] li")).toHaveText([
    "2026-10-24 08:00:01 UTC · / · answered 200",
    "2026-10-24 08:00:09 UTC · /events/:id/edit · answered 200",
  ]);
  await expect(shown.locator("[data-tab-errors] li")).toHaveText([
    "2026-10-24 08:00:09 UTC · /events/:id/edit · TypeError, line 41, column 7",
  ]);
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
  await expect(shown.getByText(`Window: ${width} by ${height}`)).toBeVisible();
  await expect(shown.getByText("Time zone: Europe/Prague")).toBeVisible();
  await expect(page.getByText("weren’t running")).toBeHidden();
  // What is sent is what is shown, and there is no address in it, nor the error's own words.
  const sent = await page.locator("input[name=tab]").inputValue();
  expect(tabOf(sent, () => true)?.steps).toHaveLength(2);
  expect(sent).not.toMatch(/Session 12|file:|html/);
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

test("the operators' list of reports", async ({ page }) => {
  const errors = await open(page, "operator-problems");
  const reports = page.locator("#problems");
  await expect(reports.getByRole("listitem")).toHaveCount(2);
  await scrollIntoPlace(page, "#problems");
  await expect(reports).toHaveScreenshot("operator-problems.png");
  expect(errors).toEqual([]);
});

test.describe("without scripts", () => {
  test.use({ javaScriptEnabled: false });
  test("the form says there are no steps, and why", async ({ page }) => {
    await page.goto(new URL("./.pages/problem-form.html", import.meta.url).href);
    await expect(page.getByText("the pages’ scripts weren’t running")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Last steps" })).toBeHidden();
    await expect(page.getByRole("button", { name: "Send the report" })).toBeVisible();
  });
});
