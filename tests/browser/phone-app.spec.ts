// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { CONNECT_CONTENT_SECURITY_POLICY, CONTENT_SECURITY_POLICY } from "../../src/web/csp.js";
import { expect, type Page, test } from "./fixtures.js";

// The phone app's pages (DESIGN §10 rc74) in a real browser: Connect this phone, Continue in the
// app, and the account page's list. And the one thing only a browser can say: that a page's
// policy lets its form be answered with a redirect into the app.

const file = (name: string) => new URL(`./.pages/${name}.html`, import.meta.url);

async function open(page: Page, name: string): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(file(name).href);
  await page.mouse.move(0, 0);
  return errors;
}

test("Connect this phone: what it will be able to do, and its name", async ({ page }) => {
  const errors = await open(page, "app-connect");
  await expect(page.getByLabel("Phone")).toHaveValue("Pixel 9");
  await expect(page.getByRole("button", { name: "Connect" })).toBeVisible();
  await expect(page).toHaveScreenshot("app-connect.png", { fullPage: true });
  expect(errors).toEqual([]);
});

test("Continue in the app: whose account, and all of it", async ({ page }) => {
  const errors = await open(page, "app-continue");
  await expect(page.getByText("signed in to your whole account")).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue in the app" })).toBeVisible();
  await expect(page).toHaveScreenshot("app-continue.png", { fullPage: true });
  expect(errors).toEqual([]);
});

test("the account page's connected phones, with Disconnect", async ({ page }) => {
  await open(page, "account-phones");
  const list = page.locator("#phones ~ ul").first();
  await expect(list.getByRole("button", { name: "Disconnect Pixel 9" })).toBeVisible();
  await expect(list).toHaveScreenshot("account-phones.png");
});

test("the policy lets the form's answer lead into the app, which the ordinary one stops", async ({
  page,
}) => {
  const html = readFileSync(file("app-connect"), "utf8");
  // The page as it is, and as it would be under every other page's policy.
  const kinds = {
    app: { html, policy: CONNECT_CONTENT_SECURITY_POLICY },
    other: { html: html.replace(" whendowe: whendowe-dev:", ""), policy: CONTENT_SECURITY_POLICY },
  };
  expect(kinds.other.html).not.toBe(html);
  let kind: keyof typeof kinds = "other";
  let posts = 0;
  const server = createServer((req, res) => {
    if (req.method === "POST") {
      posts += 1;
      res.writeHead(303, { location: "whendowe://connected?code=x" }).end();
      return;
    }
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": kinds[kind].policy,
    });
    res.end(kinds[kind].html);
  });
  const port = await new Promise<number>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const at = server.address();
      resolve(at !== null && typeof at === "object" ? at.port : 0);
    });
  });
  const stopped: string[] = [];
  page.on("console", (m) => {
    if (m.text().includes("form-action")) stopped.push(m.text());
  });
  const press = async () => {
    await page.goto(`http://127.0.0.1:${port}/app/connect`);
    await page.getByRole("button", { name: "Connect" }).click({ noWaitAfter: true });
  };
  try {
    await press();
    await expect.poll(() => stopped.length).toBeGreaterThan(0);
    const before = stopped.length;
    kind = "app";
    await press();
    await expect.poll(() => posts).toBe(2);
    await page.waitForTimeout(1000);
    expect(stopped.slice(before)).toEqual([]);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
