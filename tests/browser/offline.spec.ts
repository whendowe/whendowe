// SPDX-License-Identifier: AGPL-3.0-or-later
import { type ServerType, serve } from "@hono/node-server";
import { z } from "zod";
import { createApp } from "../../src/web/app.js";
import { MANIFEST_PATH, OFFLINE_PATH } from "../../src/web/offline.js";
import { expect, type Page, test } from "./fixtures.js";

// Works offline (DESIGN §10 rc66), P1 installable. A service worker runs only on a page served
// over http(s), never on one opened from a file as the other fixtures are, so these tests serve
// the app itself from this machine. Offline is the browser's own network switch, never a mock
// of the worker.

let server: ServerType;
let origin = "";

test.beforeAll(async () => {
  const app = createApp();
  server = await new Promise<ServerType>((started) => {
    const s = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, () => started(s));
  });
  const { port } = z.object({ port: z.number() }).parse(server.address());
  origin = `http://localhost:${port}`;
});

test.afterAll(async () => {
  await new Promise<void>((closed) => server.close(() => closed()));
});

/** Opens a page of the app online and waits until its service worker controls it. */
async function installed(page: Page): Promise<void> {
  await page.goto(`${origin}${OFFLINE_PATH}`);
  await page.evaluate("navigator.serviceWorker.ready.then(() => true)");
  await expect.poll(() => page.evaluate("navigator.serviceWorker.controller !== null")).toBe(true);
}

test("the page links its manifest, and the worker takes over", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await installed(page);
  await expect(page.locator(`link[rel=manifest]`)).toHaveAttribute("href", MANIFEST_PATH);
  const manifest = await page.request.get(`${origin}${MANIFEST_PATH}`);
  expect(manifest.ok()).toBe(true);
  expect(errors).toEqual([]);
});

test("offline, a page that can't be fetched says so, at its own address", async ({
  page,
  context,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await installed(page);
  await context.setOffline(true);
  await page.goto(`${origin}/groups`);
  await expect(page.getByRole("heading", { name: "You're offline" })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/groups");
  await expect(page).toHaveScreenshot("offline.png");
  // Back online, Try again asks the instance itself, and its own answer comes back.
  await context.setOffline(false);
  await page.getByRole("link", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "You're offline" })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("online, the worker changes nothing: a missing page is the instance's own answer", async ({
  page,
}) => {
  await installed(page);
  const res = await page.goto(`${origin}/no-such-page`);
  expect(res?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "You're offline" })).toHaveCount(0);
});
