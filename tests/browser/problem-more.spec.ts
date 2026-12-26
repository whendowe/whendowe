// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { issueToken } from "../../src/people/tokens.js";
import { expect, type Page, test } from "./fixtures.js";

// Add more to a problem report (DESIGN §10, rc77 B4): what the tab kept on the way to the form is
// shown there, off until ticked, and not even posted until then.

// A link's token as the app makes them, a new one each run.
const { token: TOKEN } = await issueToken();

const open = async (page: Page, name: string) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(new URL(`./.pages/${name}.html`, import.meta.url).href);
  await page.mouse.move(0, 0);
  return errors;
};
/** Taps Report a problem on this page, staying on it: a file has no form to go to. */
async function tapReport(page: Page): Promise<void> {
  await page.evaluate(`document.addEventListener("click", (e) => e.preventDefault())`);
  await page.evaluate(`document.querySelector(".wd-menu a[href^='/problem']").click()`);
}
/** What the form would post, by name. */
const posted = async (page: Page) =>
  z
    .record(z.string(), z.string())
    .parse(
      await page.evaluate(
        `Object.fromEntries([...new FormData(document.querySelector("form[action='/problem']"))].map(([k, v]) => [k, typeof v === "string" ? v : v.name]))`,
      ),
    );

test("what the tab kept is shown, and is posted only once ticked", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-10-24T07:58:00Z"));
  await open(page, "home");
  await page.evaluate(`(() => {
    const add = (html) => document.body.insertAdjacentHTML("beforeend", html);
    add("<p>A link: https://whendowe.example/vote?t=${TOKEN} and ${TOKEN}</p>");
    add("<details><summary>Folded</summary><p>Inside the fold</p></details>");
    add("<p hidden>Hidden words</p><textarea>Typed words</textarea><input value='Typed too'>");
  })()`);
  await tapReport(page);
  const errors = await open(page, "problem-form");

  const words = page.locator('[data-add="page"]');
  const where = page.locator('[data-add="where"]');
  for (const tick of await page.locator("[data-add] input[type=checkbox]").all())
    await expect(tick).not.toBeChecked();
  const before = await posted(page);
  for (const name of ["page", "where", "add_page", "add_about", "add_where"])
    expect(before[name]).toBeUndefined();

  await words.getByRole("checkbox").check();
  const shown = await words.locator("textarea").inputValue();
  await expect(words.locator("textarea")).toBeVisible();
  expect(shown).toContain("Your events");
  expect(shown).toContain("A link: https://whendowe.example/vote?[removed] and [removed]");
  expect(shown).toContain("Folded");
  expect(shown).not.toMatch(/Inside the fold|Hidden words|Typed|Signed in as|@example|function/);
  // Nor the page's own mark of the sign-in, nor in what the steps send.
  const mark = z
    .string()
    .min(8)
    .parse(await page.locator("[data-wd-step]").getAttribute("data-who"));
  expect(shown).not.toContain(mark);
  expect((await posted(page)).tab).not.toMatch(/where|words|Your events|removed/);
  expect(await posted(page)).toMatchObject({ add_page: "1" });
  expect((await posted(page)).where).toBeUndefined();
  await words.getByRole("checkbox").uncheck();
  expect((await posted(page)).page).toBeUndefined();

  // Everything, each opened to what it adds.
  await page.getByRole("button", { name: "Add everything" }).click();
  await expect(where.locator("textarea")).toHaveValue(/^2026-10-24 07:58 \/\S*$/);
  const all = await posted(page);
  expect(all).toMatchObject({ add_page: "1", add_about: "1", add_where: "1" });
  await expect(page.locator('[data-add="about"] pre')).toBeVisible();
  expect(errors).toEqual([]);
});

test("nothing kept with another account in use is offered", async ({ page }) => {
  await open(page, "event-guest");
  await tapReport(page);
  await open(page, "problem-form");
  await expect(page.locator('[data-add="about"]')).toBeVisible();
  await expect(page.locator('[data-add="page"]')).toBeHidden();
  await expect(page.locator('[data-add="where"]')).toBeHidden();
});

test("the words of a page left since are not offered", async ({ page }) => {
  await open(page, "home");
  await tapReport(page);
  await open(page, "event-edit");
  await open(page, "problem-form");
  await expect(page.locator('[data-add="page"]')).toBeHidden();
  await expect(page.locator('[data-add="where"]')).toBeVisible();
});

test("the report with more in it", async ({ page }) => {
  const errors = await open(page, "problem-report-more");
  await expect(page.getByText("This has names of events and people in it.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Take it out" })).toHaveCount(3);
  await expect(page).toHaveScreenshot("problem-report-more.png", {
    fullPage: true,
    // Its token, and the event's id, are new ones each time.
    mask: [page.getByLabel("Link to this report"), page.locator("pre", { hasText: "Id: " })],
  });
  expect(errors).toEqual([]);
});

test.describe("without scripts", () => {
  test.use({ javaScriptEnabled: false });
  test("the event is offered, the tab's own aren't", async ({ page }) => {
    await page.goto(new URL("./.pages/problem-form.html", import.meta.url).href);
    await expect(page.locator('[data-add="about"]')).toBeVisible();
    for (const kind of ["page", "where"])
      await expect(page.locator(`[data-add="${kind}"]`)).toBeHidden();
    await expect(page.getByRole("button", { name: "Add everything" })).toBeHidden();
    await page.locator('[data-add="about"] summary').click();
    await expect(page.locator('[data-add="about"] pre')).toBeVisible();
  });
});
