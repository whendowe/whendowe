// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from "node:fs";
import { CONTENT_SECURITY_POLICY } from "../../src/web/csp.js";
import { expect, type Page, test } from "./fixtures.js";

// Add to WhenDoWe (DESIGN §10 rc61) in a real browser: the link as What's on draws it, pressed on
// pages shaped as sites', and what GET /save is asked for. Every page here is one of ours
// (event-pages/), answered for the address it stands for; nothing reaches the network, and it is
// never run against Facebook itself.

const FROZEN = new Date("2026-10-24T10:00:00+02:00");
const WHATS_ON = new URL("./.pages/whats-on.html", import.meta.url).href;

test.use({ timezoneId: "Europe/Prague" });

/** The bookmark's script, as the browser keeps it when the link is dragged. */
async function bookmark(page: Page): Promise<string> {
  await page.goto(WHATS_ON);
  const href = await page.getByRole("link", { name: "Add to WhenDoWe" }).getAttribute("href");
  expect(href).toMatch(/^javascript:/);
  return decodeURIComponent((href ?? "").slice("javascript:".length));
}

/** Press it on an event page at `address`: the query GET /save was opened with. */
async function press(page: Page, address: string, file: string) {
  await page.clock.setFixedTime(FROZEN);
  const script = await bookmark(page);
  await page.context().route(/^https?:/, (route) => {
    const url = route.request().url();
    if (url === address.split("#")[0])
      return route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: readFileSync(new URL(`./event-pages/${file}.html`, import.meta.url)),
      });
    if (new URL(url).pathname === "/save")
      return route.fulfill({ contentType: "text/html", body: "<title>Save</title>" });
    return route.abort();
  });
  await page.goto(address);
  const opened = page.context().waitForEvent("page");
  await page.evaluate(script);
  const tab = await opened;
  await tab.waitForURL("**/save?*");
  const to = new URL(tab.url());
  // A new tab, which can't reach back; the event's page stays as it was.
  expect(await tab.evaluate("window.opener")).toBeNull();
  expect(page.url()).toBe(address);
  return { origin: to.origin, query: Object.fromEntries(to.searchParams) };
}

test("on a page with schema.org data: this page's event, of the two it lists", async ({ page }) => {
  const { query, origin } = await press(
    page,
    "https://oldmill.example/events/jam?fbclid=1",
    "schema",
  );
  expect(origin).toBe("https://whendowe.example");
  expect(query).toEqual({
    title: "Autumn jam",
    start: "2026-10-27T18:00Z",
    end: "2026-10-27T21:00Z",
    tz: "Europe/Prague",
    place: "Old Mill, River 1, Brno",
    about: "Bring an instrument,\nor come & listen.",
    url: "https://oldmill.example/events/jam",
  });
});

test("on a page shaped like Facebook's: the event, not the one suggested beside it", async ({
  page,
}) => {
  const { query } = await press(
    page,
    "https://www.facebook.com/events/1234567890123456/?acontext=x",
    "facebook",
  );
  expect(query).toEqual({
    title: "Autumn jam",
    start: "2026-10-27T18:00:00.000Z",
    end: "2026-10-27T21:00:00.000Z",
    tz: "Europe/Prague",
    place: "Old Mill, River 1, Brno",
    about: "Bring an instrument.\nOr come and listen.",
    url: "https://www.facebook.com/events/1234567890123456/",
  });
});

test("on a page with Open Graph tags only: no time, for the person to fill in", async ({
  page,
}) => {
  const { query } = await press(page, "https://oldmill.example/jam", "opengraph");
  expect(query).toEqual({
    title: "Autumn jam & soup",
    tz: "Europe/Prague",
    about: "Bring an instrument.",
    url: "https://oldmill.example/jam",
  });
});

test("on a page that says nothing: its title and address", async ({ page }) => {
  const { query } = await press(page, "https://oldmill.example/a?id=1#b", "nothing");
  expect(query).toEqual({
    title: "A page",
    tz: "Europe/Prague",
    url: "https://oldmill.example/a?id=1",
  });
});

test("pressed on What's on itself, nothing runs, and the page says why", async ({ page }) => {
  await page.clock.setFixedTime(FROZEN);
  await page.goto(WHATS_ON);
  // The page's policy is the one served, in its meta tag; it isn't loosened for this link.
  expect(CONTENT_SECURITY_POLICY).not.toContain("unsafe-hashes");
  let opened = false;
  page.context().on("page", () => {
    opened = true;
  });
  await page.evaluate(
    "window.blocked = 0; document.addEventListener('securitypolicyviolation', () => { window.blocked += 1; })",
  );
  const why = page.getByText("Pressing it here does nothing.");
  await expect(why).toBeHidden();
  await page.getByRole("link", { name: "Add to WhenDoWe" }).click();
  await expect(why).toBeVisible();
  await expect.poll(() => page.evaluate("window.blocked")).toBe(1);
  expect(page.url()).toBe(WHATS_ON);
  expect(opened).toBe(false);
});

test("the intro's link jumps to it, clear of the header, in the list and the calendar", async ({
  page,
}) => {
  await page.clock.setFixedTime(FROZEN);
  for (const name of ["whats-on", "whats-on-calendar"]) {
    await page.goto(new URL(`./.pages/${name}.html`, import.meta.url).href);
    await page.getByRole("link", { name: "Add an event from a page" }).click();
    const link = page.getByRole("link", { name: "Add to WhenDoWe" });
    await expect(link).toBeInViewport({ ratio: 1 });
    // Nothing lies over it: the header stays at the top of the page.
    await link.click({ trial: true });
  }
});
