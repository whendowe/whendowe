// SPDX-License-Identifier: AGPL-3.0-or-later
import { type ServerType, serve } from "@hono/node-server";
import { z } from "zod";
import { issueLoginToken } from "../../src/people/login.js";
import { CONFIRM_PATH } from "../../src/web/routes/auth.js";
import { browser } from "../property/one-browser.js";
import { expect, type Page, test } from "./fixtures.js";

// Signing in by a link (DESIGN §13) in a real browser, whose own cookies and headers decide
// whether the form came from the link's page (src/web/page-mark.ts): from there it signs in, and
// from another site's page it only leads to the link's page, which asks. No script is needed.

const EMAIL = "ann@example.org";

let server: ServerType;
let origin = "";
let link = "";
let token = "";

test.beforeEach(async () => {
  const b = await browser();
  // Each request with only the cookies the real browser sent: the helper's own jar starts empty.
  const fetch = async (req: Request) => {
    const url = new URL(req.url);
    if (url.hostname === "127.0.0.1") return new Response(elsewhere(), HTML);
    const body = req.method === "GET" ? null : await req.arrayBuffer();
    const init = { method: req.method, headers: req.headers, body };
    return b.another().request(url.pathname + url.search, init);
  };
  server = await new Promise<ServerType>((started) => {
    const s = serve({ fetch, port: 0, hostname: "127.0.0.1" }, () => started(s));
  });
  const { port } = z.object({ port: z.number() }).parse(server.address());
  origin = `http://localhost:${port}`;
  const issued = await issueLoginToken(b.storage, EMAIL, { now: new Date().toISOString() });
  if (!issued.ok) throw new Error("no link");
  token = issued.token;
  link = `${origin}${CONFIRM_PATH}?t=${encodeURIComponent(token)}`;
});
test.afterEach(() => new Promise<void>((closed) => server.close(() => closed())));

const HTML = { headers: { "content-type": "text/html" } };
/** Another site's page (127.0.0.1 is not localhost), with the same form and token. */
const elsewhere = () => `<form method="post" action="${origin}${CONFIRM_PATH}">
  <input type="hidden" name="t" value="${token}" /><button>Go</button></form>`;

const cont = (page: Page) => page.getByRole("button", { name: "Continue", exact: true });
async function signedIn(page: Page): Promise<boolean> {
  const cookies = await page.context().cookies(origin);
  return cookies.some((c) => c.name.includes("session"));
}

for (const javaScriptEnabled of [true, false]) {
  test.describe(javaScriptEnabled ? "with JavaScript" : "without JavaScript", () => {
    test.use({ javaScriptEnabled });

    test("a sign-in link's own page signs in", async ({ page }) => {
      await page.goto(link);
      expect(await signedIn(page)).toBe(false);
      await cont(page).click();
      await expect(cont(page)).toHaveCount(0);
      expect(await signedIn(page)).toBe(true);
    });

    test("the same form on another site's page leads to the link's page, which asks", async ({
      page,
    }) => {
      await page.goto(origin.replace("localhost", "127.0.0.1"));
      await page.getByRole("button", { name: "Go" }).click();
      await expect(page).toHaveURL(link);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Sign in as ${EMAIL}?`);
      expect(await signedIn(page)).toBe(false);
      // Nothing was used: the link still works, from its page.
      await cont(page).click();
      await expect(cont(page)).toHaveCount(0);
      expect(await signedIn(page)).toBe(true);
    });
  });
}
