// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Context, Hono } from "hono";
import { base64ToBytes } from "../../crypto/base64.js";
import { html, renderPage } from "../layout.js";
import {
  type AnswerPages,
  ICONS,
  ICONS_PATH,
  KEEP_HEADER,
  MANIFEST_PATH,
  manifest,
  OFFLINE_PATH,
  SERVICE_WORKER_PATH,
  serviceWorkerSource,
} from "../offline.js";
import type { AppEnv } from "../session.js";

// Works offline (DESIGN §10, rc66), P1: the manifest, the icons, the service worker and the page
// it shows when a page can't be fetched. Registered before the session middleware (app.ts), as
// the font is: none of these reads a cookie or touches storage, and none says who is signed in.

/**
 * rc66: this browser drops what the service worker keeps for the app — its copies of pages and
 * what is waiting to be sent — and the worker itself, which the next page registers again.
 * Cookies are not touched: signing out has its own cookie, and the rest is others' accounts.
 * Switching account and asking for a deletion drop the copies but not what is waiting, which no
 * header can say: the worker does that itself (offline.ts `leaving`).
 */
export function clearThisDevice(c: Context<AppEnv>): void {
  c.header("Clear-Site-Data", '"cache", "storage"');
}

/**
 * rc66 P2: this page is kept on the phone that opens it, for reading offline, and dropped once
 * the instance stops saying so (a dead link, signed out). Only a page's GET says it.
 */
export function keepCopy(c: Context<AppEnv>): void {
  c.header(KEEP_HEADER, "copy");
}

/**
 * The page shown offline: the same for everyone, so it holds nothing of anyone's. The service
 * worker links home at the mark (offline.ts HOME_MARK) when home is kept on that device.
 */
export function offlinePage(): string {
  return renderPage(
    "Offline",
    html`<main><h1>You're offline</h1>
<p>This page needs a connection. It will open again once you're back online.</p>
<!--wd:home-->
<p><a href="">Try again</a></p></main>`,
    null,
  );
}

/** The worker's cache, named for this release's worker and offline page together. */
let worker: Promise<string> | null = null;
function workerScript(answers: AnswerPages, leaving: readonly string[]): Promise<string> {
  worker ??= (async () => {
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(serviceWorkerSource("", answers, leaving) + offlinePage()),
    );
    const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
    return serviceWorkerSource(`whendowe-${hex.slice(0, 12)}`, answers, leaving);
  })();
  return worker;
}

const iconBytes = new Map<string, Uint8Array<ArrayBuffer>>();
function iconFile(file: string): Uint8Array<ArrayBuffer> | null {
  const icon = ICONS.find((i) => i.file === file);
  if (icon === undefined) return null;
  const cached = iconBytes.get(file);
  if (cached !== undefined) return cached;
  const bytes = new Uint8Array(base64ToBytes(icon.base64));
  iconBytes.set(file, bytes);
  return bytes;
}

/**
 * `answers` is what the worker needs of the answer pages (rc66 P3), handed in by the app, which
 * has both: the pages' own routes register after the session. `leaving` is where a form moves the
 * browser away from an account.
 */
export function registerAppShellRoutes(
  app: Hono<AppEnv>,
  answers: AnswerPages,
  leaving: readonly string[],
): void {
  app.get(MANIFEST_PATH, (c) =>
    c.body(manifest(), 200, {
      "Content-Type": "application/manifest+json",
      "Cache-Control": "no-cache",
    }),
  );
  // Checked again on every visit, so a new release reaches phones the next time they open it.
  app.get(SERVICE_WORKER_PATH, async (c) =>
    c.body(await workerScript(answers, leaving), 200, {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": "no-cache",
    }),
  );
  app.get(OFFLINE_PATH, (c) => c.html(offlinePage(), 200, { "Cache-Control": "no-cache" }));
  app.get(`${ICONS_PATH}/:file`, (c) => {
    const bytes = iconFile(c.req.param("file"));
    if (bytes === null) return c.notFound();
    return c.body(bytes, 200, {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=31536000, immutable",
    });
  });
}
