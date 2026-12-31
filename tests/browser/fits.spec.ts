// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { type Busy, busyAccount } from "./busy-account.js";
import { expect, test } from "./fixtures.js";

// Every main page of a busy account is as wide as the screen and no wider: what is wider, such as
// the table of everyone's answers, scrolls in its own box (DESIGN §10 rc64). A page wider than a
// phone cuts off its buttons, and moves under the reader when the wide part arrives.

const sizes = z.tuple([z.number(), z.number()]);
const SIZES = "[document.documentElement.scrollWidth, document.documentElement.clientWidth]";

let a: Busy;
test.beforeAll(async () => {
  a = await busyAccount();
});
test.afterAll(() => a.close());

test("no page is wider than the screen", async ({ page, context }) => {
  await context.addCookies([{ ...a.cookie, url: a.origin }]);
  for (const [name, path] of Object.entries(a.pages)) {
    const answer = await page.goto(a.origin + path);
    expect(answer?.status(), name).toBe(200);
    // As text: the tests are typed without a page's globals.
    const [width, screen] = sizes.parse(await page.evaluate(SIZES));
    expect(width, name).toBe(screen);
  }
});
