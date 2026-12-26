// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from "node:fs";
import { z } from "zod";
import { checkPicture, PICTURE_MAX_BYTES } from "../../src/people/picture-file.js";
import { issueToken } from "../../src/people/tokens.js";
import { expect, type Page, test } from "./fixtures.js";

// Add more to a problem report (DESIGN §10, rc77 B4): what the tab kept on the way to the form is
// shown there, off until ticked, and not even posted until then; pictures are made to fit whole.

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
  for (const name of ["page", "where", "add_page", "add_about", "add_where", "add_pictures"])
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

  // Everything but the pictures, each opened to what it adds.
  await page.getByRole("button", { name: "Add everything" }).click();
  await expect(where.locator("textarea")).toHaveValue(/^2026-10-24 07:58 \/\S*$/);
  const all = await posted(page);
  expect(all).toMatchObject({ add_page: "1", add_about: "1", add_where: "1" });
  expect(all.add_pictures).toBeUndefined();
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

test("a picture too large is made smaller, whole, and shown as it will be sent", async ({
  page,
}) => {
  const errors = await open(page, "problem-form");
  const base64 = z.string().parse(
    await page.evaluate(`(async () => {
      const c = document.createElement("canvas");
      c.width = 1600; c.height = 4800;
      const g = c.getContext("2d");
      const d = g.createImageData(c.width, c.height);
      let n = 7;
      for (let i = 0; i < d.data.length; i += 4) {
        n = (n * 1103515245 + 12345) % 2147483648;
        d.data[i] = n % 256; d.data[i + 1] = (n >> 8) % 256; d.data[i + 2] = (n >> 16) % 256; d.data[i + 3] = 255;
      }
      g.putImageData(d, 0, 0);
      return c.toDataURL("image/jpeg", 0.8).split(",")[1];
    })()`),
  );
  const large = Buffer.from(base64, "base64");
  expect(large.length).toBeGreaterThan(PICTURE_MAX_BYTES);
  const small = readFileSync(new URL("./.pages/problem-picture.png", import.meta.url));
  const item = page.locator('[data-add="pictures"]');
  await item.locator("summary").click();
  await item.locator("input[type=file]").setInputFiles([
    { name: "phone.jpg", mimeType: "image/jpeg", buffer: large },
    { name: "small.png", mimeType: "image/png", buffer: small },
  ]);
  await expect(item.locator("[data-shown] img")).toHaveCount(2);
  await expect(item.getByRole("checkbox")).toBeChecked();
  await expect(page.getByRole("button", { name: "Send the report" })).toBeEnabled();
  const files = z.array(z.object({ type: z.string(), base64: z.string() })).parse(
    await page.evaluate(`Promise.all([...document.querySelector("input[type=file]").files].map(async (f) => {
      let s = "";
      for (const b of new Uint8Array(await f.arrayBuffer())) s += String.fromCharCode(b);
      return { type: f.type, base64: btoa(s) };
    }))`),
  );
  const [first, second] = files.map((f) => Buffer.from(f.base64, "base64"));
  const checked = checkPicture(new Uint8Array(first ?? []));
  if (!checked.ok) throw new Error(checked.reason);
  // A third as wide as it is high still: nothing is cut off.
  expect(checked.height / checked.width).toBeCloseTo(3, 1);
  expect(second?.equals(small)).toBe(true);
  expect(errors).toEqual([]);
});

test("the report with more in it", async ({ page }) => {
  await page.route("file:///problem/**", (route) =>
    route.fulfill({
      headers: { "content-type": "image/png" },
      body: readFileSync(new URL("./.pages/problem-picture.png", import.meta.url)),
    }),
  );
  const errors = await open(page, "problem-report-more");
  await expect(page.getByText("This has names of events and people in it.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Take it out" })).toHaveCount(4);
  await expect(page).toHaveScreenshot("problem-report-more.png", {
    fullPage: true,
    // Its token, and the event's id, are new ones each time.
    mask: [page.getByLabel("Link to this report"), page.locator("pre", { hasText: "Id: " })],
  });
  expect(errors).toEqual([]);
});

test.describe("without scripts", () => {
  test.use({ javaScriptEnabled: false });
  test("the event and the pictures are offered, the tab's own aren't", async ({ page }) => {
    await page.goto(new URL("./.pages/problem-form.html", import.meta.url).href);
    await expect(page.locator('[data-add="about"]')).toBeVisible();
    await expect(page.locator('[data-add="pictures"]')).toBeVisible();
    for (const kind of ["page", "where"])
      await expect(page.locator(`[data-add="${kind}"]`)).toBeHidden();
    await expect(page.getByRole("button", { name: "Add everything" })).toBeHidden();
    await page.locator('[data-add="about"] summary').click();
    await expect(page.locator('[data-add="about"] pre')).toBeVisible();
  });
});
