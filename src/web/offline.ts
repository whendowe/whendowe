// SPDX-License-Identifier: AGPL-3.0-or-later
import { APPLE_TOUCH_ICON, ICON_192, ICON_512, type IconFile } from "./icons/icons.js";

// Works offline (DESIGN §10, rc66). P1, installable: a manifest, the icon, and a service worker
// that changes nothing while the network answers. When a page can't be fetched at all, it shows
// one fixed page saying so, instead of the browser's own error. It keeps nothing else yet, and
// it never logs or talks to anything but this instance.

export const MANIFEST_PATH = "/app.webmanifest";
export const SERVICE_WORKER_PATH = "/sw.js";
export const OFFLINE_PATH = "/offline";
export const ICONS_PATH = "/icons";

/** Where an icon is served: an address named by a hash of its bytes, so it never goes stale. */
export function iconUrl(icon: IconFile): string {
  return `${ICONS_PATH}/${icon.file}`;
}

/** The icons the instance serves, by file name. */
export const ICONS: readonly IconFile[] = [ICON_192, ICON_512, APPLE_TOUCH_ICON];

/** The app's colours as a phone shows them around it: the page's paper (rc64). */
export const PAPER = { light: "#f3f0e8", dark: "#22201d" } as const;

/** The manifest: installable, opening home in its own window, in the page's own colours. */
export function manifest(): string {
  return JSON.stringify({
    id: "/",
    name: "WhenDoWe",
    short_name: "WhenDoWe",
    description: "Agree on a time, together.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: PAPER.light,
    theme_color: PAPER.light,
    icons: [
      { src: iconUrl(ICON_192), sizes: "192x192", type: "image/png", purpose: "any" },
      { src: iconUrl(ICON_512), sizes: "512x512", type: "image/png", purpose: "any" },
      // Full bleed, the W inside the safe zone: a phone may cut any shape from it.
      { src: iconUrl(ICON_512), sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  });
}

/**
 * The service worker. `cache` names its one cache, and changes whenever this script or the
 * offline page does, so a new release replaces the copy and drops the old cache. Only page
 * loads are touched: anything else, and every POST, goes to the network as if it weren't here.
 */
export function serviceWorkerSource(cache: string): string {
  return `"use strict";
// WhenDoWe's service worker (DESIGN §10 Works offline, rc66). Nothing here logs.
var CACHE = ${JSON.stringify(cache)};
var OFFLINE = ${JSON.stringify(OFFLINE_PATH)};

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE)
      .then(function (cache) { return cache.add(new Request(OFFLINE, { cache: "reload" })); })
      .then(function () { return self.skipWaiting(); }),
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys()
      .then(function (names) {
        return Promise.all(names.filter(function (name) {
          return name !== CACHE && name.indexOf("whendowe-") === 0;
        }).map(function (name) { return caches.delete(name); }));
      })
      .then(function () { return self.clients.claim(); }),
  );
});

self.addEventListener("fetch", function (event) {
  var request = event.request;
  if (request.mode !== "navigate" || request.method !== "GET") return;
  event.respondWith(
    fetch(request).catch(function () {
      return caches.match(OFFLINE, { cacheName: CACHE }).then(function (page) {
        return page || Response.error();
      });
    }),
  );
});
`;
}
