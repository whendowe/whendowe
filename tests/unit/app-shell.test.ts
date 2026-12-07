// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { z } from "zod";
import { createApp } from "../../src/web/app.js";
import { CONTENT_SECURITY_POLICY } from "../../src/web/csp.js";
import { APPLE_TOUCH_ICON, ICON_192, ICON_512 } from "../../src/web/icons/icons.js";
import { REGISTER_WORKER } from "../../src/web/layout.js";
import {
  iconUrl,
  MANIFEST_PATH,
  OFFLINE_PATH,
  SERVICE_WORKER_PATH,
} from "../../src/web/offline.js";
import { SIGN_OUT_ALL_PATH, SIGN_OUT_PATH } from "../../src/web/routes/auth.js";
import { VOTE_PATH } from "../../src/web/routes/respond.js";
import { SHARE_PATH } from "../../src/web/routes/share.js";
import { addAccount, browser, home, post } from "../property/one-browser.js";

// Works offline (DESIGN §10 rc66), P1 installable: the manifest, the icons, the service worker
// and its offline page, on every page's head, and cleared from the device on signing out.

const manifestSchema = z.object({
  id: z.string(),
  name: z.string(),
  start_url: z.string(),
  scope: z.string(),
  display: z.string(),
  background_color: z.string(),
  theme_color: z.string(),
  icons: z.array(
    z.object({ src: z.string(), sizes: z.string(), type: z.string(), purpose: z.string() }),
  ),
});

it("the manifest opens home in its own window, in the page's colours, with its icons", async () => {
  const b = await browser();
  const res = await b.request(MANIFEST_PATH);
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("application/manifest+json");
  const m = manifestSchema.parse(await res.json());
  expect(m).toMatchObject({
    id: "/",
    name: "WhenDoWe",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#f3f0e8",
    theme_color: "#f3f0e8",
  });
  expect(m.icons.map((i) => [i.sizes, i.purpose])).toEqual([
    ["192x192", "any"],
    ["512x512", "any"],
    ["512x512", "maskable"],
  ]);
  // The maskable icon is its own drawing, the face smaller for a phone's own shape.
  expect(m.icons[2]?.src).toMatch(/^\/icons\/icon-maskable-512-[0-9a-f]{12}\.png$/);
  // Every icon it names is served, as a PNG of that size, cached for good: a new icon is a new name.
  for (const icon of m.icons) {
    const png = await b.request(icon.src);
    expect(png.status).toBe(200);
    expect(png.headers.get("content-type")).toBe("image/png");
    expect(png.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    const bytes = new Uint8Array(await png.arrayBuffer());
    const side = new DataView(bytes.buffer).getUint32(16);
    expect(`${side}x${side}`).toBe(icon.sizes);
  }
  expect((await b.request(iconUrl(APPLE_TOUCH_ICON))).status).toBe(200);
  expect((await b.request("/icons/icon-192-000000000000.png")).status).toBe(404);
  expect(iconUrl(ICON_192)).toMatch(/^\/icons\/icon-192-[0-9a-f]{12}\.png$/);
  expect(iconUrl(ICON_512)).toMatch(/^\/icons\/icon-512-[0-9a-f]{12}\.png$/);
});

it("the service worker is checked on every visit, touches no POST but an answer's, and never logs", async () => {
  const b = await browser();
  const res = await b.request(SERVICE_WORKER_PATH);
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
  expect(res.headers.get("cache-control")).toBe("no-cache");
  const source = await res.text();
  // One cache, named for this release; the same name every time it is asked for.
  const cache = /var CACHE = "(whendowe-[0-9a-f]{12})";/.exec(source)?.[1];
  expect(cache).toBeDefined();
  expect(await (await b.request(SERVICE_WORKER_PATH)).text()).toContain(`"${cache}"`);
  expect(source).toContain(`var OFFLINE = "${OFFLINE_PATH}";`);
  // No POST but an answer to the mailed or the shared link (rc66 P3, which waits offline:
  // tests/unit/offline-queue.test.ts); nothing logs. (Since rc66 P2 it serves the font and icons
  // it keeps, too, not only page loads: tests/unit/offline-copies.test.ts.)
  expect(source).toContain(`var ANSWER_PATHS = ${JSON.stringify([VOTE_PATH, SHARE_PATH])};`);
  expect(source).toContain(
    'if (request.method === "POST" && request.mode === "navigate" && ANSWER_PATHS.indexOf(url.pathname) !== -1) {',
  );
  expect(source).toContain('if (request.method !== "GET") return;');
  expect(source).not.toContain("console.");
});

it("the offline page is everyone's: it says so, and holds nothing of whoever asks", async () => {
  const b = await browser();
  await addAccount(b, "ann@example.org");
  const res = await b.request(OFFLINE_PATH);
  expect(res.status).toBe(200);
  const text = await res.text();
  expect(text).toContain("<h1>You're offline</h1>");
  expect(text).toContain('<a href="">Try again</a>');
  expect(text).not.toContain("ann@example.org");
  // It reads no cookie: it is registered ahead of the session, as the font is.
  expect(res.headers.get("set-cookie")).toBeNull();
});

it("every page links the manifest and the icon, and registers the worker", async () => {
  const b = await browser();
  await addAccount(b, "ann@example.org");
  for (const path of ["/", OFFLINE_PATH]) {
    const text = await (await b.request(path)).text();
    expect(text).toContain(`<link rel="manifest" href="${MANIFEST_PATH}" />`);
    expect(text).toContain(`<link rel="apple-touch-icon" href="${iconUrl(APPLE_TOUCH_ICON)}" />`);
    expect(text).toContain(
      '<meta name="theme-color" content="#22201d" media="(prefers-color-scheme: dark)" />',
    );
    expect(text).toContain(REGISTER_WORKER.value);
  }
  expect(REGISTER_WORKER.value).toContain(`register("${SERVICE_WORKER_PATH}")`);
});

it("the policy lets the worker and the manifest come from this instance only", async () => {
  expect(CONTENT_SECURITY_POLICY).toContain("worker-src 'self'");
  expect(CONTENT_SECURITY_POLICY).toContain("manifest-src 'self'");
  const res = await createApp().request(MANIFEST_PATH);
  expect(res.headers.get("content-security-policy")).toBe(CONTENT_SECURITY_POLICY);
});

it("signing out, of one account or all, clears what the app kept on this device", async () => {
  const b = await browser();
  await addAccount(b, "ann@example.org");
  await addAccount(b, "bob@example.org");
  const one = await b.request(SIGN_OUT_PATH, post({ csrf: (await home(b)).csrf }));
  expect(one.status).toBe(303);
  expect(one.headers.get("clear-site-data")).toBe('"cache", "storage"');
  const all = await b.request(SIGN_OUT_ALL_PATH, post({ csrf: (await home(b)).csrf }));
  expect(all.status).toBe(303);
  expect(all.headers.get("clear-site-data")).toBe('"cache", "storage"');
  // A sign-out refused (no CSRF) changes nothing, here either.
  await addAccount(b, "cat@example.org");
  const refused = await b.request(SIGN_OUT_PATH, post({}));
  expect(refused.headers.get("clear-site-data")).toBeNull();
});
