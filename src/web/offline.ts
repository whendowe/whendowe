// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  APPLE_TOUCH_ICON,
  ICON_192,
  ICON_512,
  type IconFile,
  MASKABLE_ICON_512,
} from "./icons/icons.js";
import { SPACE_GROTESK_URL } from "./routes/fonts.js";

// Works offline (DESIGN §10, rc66). P1, installable: a manifest, the icon, and a service worker
// that changes nothing while the network answers. P2, reading offline: pages that opt in are kept
// as they were last opened, and offline are served as copies that say so. Any other page, offline,
// is one fixed page saying so, instead of the browser's own error. The worker never logs, and
// never talks to anything but this instance.

export const MANIFEST_PATH = "/app.webmanifest";
export const SERVICE_WORKER_PATH = "/sw.js";
export const OFFLINE_PATH = "/offline";
export const ICONS_PATH = "/icons";

/** Where an icon is served: an address named by a hash of its bytes, so it never goes stale. */
export function iconUrl(icon: IconFile): string {
  return `${ICONS_PATH}/${icon.file}`;
}

/** The icons the instance serves, by file name. */
export const ICONS: readonly IconFile[] = [ICON_192, ICON_512, APPLE_TOUCH_ICON, MASKABLE_ICON_512];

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
      // Its own drawing, the face smaller, inside the safe zone: a phone may cut any shape from it.
      { src: iconUrl(MASKABLE_ICON_512), sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  });
}

/**
 * rc66 P2: the response header a page opts in with, to be kept on the phone for reading offline.
 * Pages that don't send it are never kept, and a page that stops sending it is dropped.
 */
export const KEEP_HEADER = "WhenDoWe-Keep";

/** Where a kept copy says it is one: every page carries this, right after `<body>` (layout.ts). */
export const COPY_MARK = "<!--wd:copy-->";

/** Where the offline page links home, when home is kept (routes/app-shell.ts). */
export const HOME_MARK = "<!--wd:home-->";

/** A copy not opened for this many days is dropped (DESIGN §10 *Reading offline*). */
export const KEEP_DAYS = 14;

/**
 * Query fields that say what just happened, not which page it is (rc46's `took`, rc65's `view`,
 * the older `saved`): the page with them is the same page, kept as one copy.
 */
export const PASSING_FIELDS: readonly string[] = ["took", "view", "saved"];

/**
 * The service worker. `cache` names its one cache, and changes whenever this script or the
 * offline page does, so a new release replaces the copies and drops the old cache. Page loads
 * go to the network first; a page that opts in is kept as it came, and served from the copy only
 * when the network fails. The offline page, the font and the icons are kept on install. Anything
 * else, and every POST, goes to the network as if the worker weren't here.
 */
export function serviceWorkerSource(cache: string): string {
  return `"use strict";
// WhenDoWe's service worker (DESIGN §10 Works offline, rc66). Nothing here logs.
var CACHE = ${JSON.stringify(cache)};
var OFFLINE = ${JSON.stringify(OFFLINE_PATH)};
var ASSETS = ${JSON.stringify([OFFLINE_PATH, SPACE_GROTESK_URL, ...ICONS.map(iconUrl)])};
var KEEP = ${JSON.stringify(KEEP_HEADER.toLowerCase())};
var PASSING = ${JSON.stringify(PASSING_FIELDS)};
var COPY_MARK = ${JSON.stringify(COPY_MARK)};
var HOME_MARK = ${JSON.stringify(HOME_MARK)};
var KEEP_MS = ${KEEP_DAYS} * 24 * 60 * 60 * 1000;
var KEPT_AT = "whendowe-kept-at";
var OPENED_AT = "whendowe-opened-at";

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE)
      .then(function (cache) {
        return cache.addAll(ASSETS.map(function (path) { return new Request(path, { cache: "reload" }); }));
      })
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
      .then(prune)
      .then(function () { return self.clients.claim(); }),
  );
});

self.addEventListener("fetch", function (event) {
  var request = event.request;
  if (request.method !== "GET") return;
  var url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    event.respondWith(page(request, event));
    return;
  }
  if (ASSETS.indexOf(url.pathname) === -1 || url.search !== "") return;
  event.respondWith(caches.match(url.pathname, { cacheName: CACHE }).then(function (kept) {
    return kept || fetch(request);
  }));
});

/** The address a page is kept under: its own, without what just happened. */
function keyOf(address) {
  var url = new URL(address);
  PASSING.forEach(function (field) { url.searchParams.delete(field); });
  url.hash = "";
  return url.href;
}

function stale(kept) {
  return !(Date.now() - Number(kept.headers.get(OPENED_AT)) <= KEEP_MS);
}

function page(request, event) {
  var key = keyOf(request.url);
  return fetch(request).then(function (response) {
    event.waitUntil(remember(key, response.clone()).then(prune));
    return response;
  }, function () {
    return copyOf(key);
  });
}

/** Keeps a page that opts in, as it came; drops the copy of one that no longer does. */
function remember(key, response) {
  return caches.open(CACHE).then(function (cache) {
    if (response.headers.get(KEEP) !== "copy") {
      // The instance answered, and not with a page to keep: a dead link, signed out, a redirect.
      // A server error says nothing about the page, so its copy stays.
      return response.status >= 500 ? null : cache.delete(key);
    }
    return response.text().then(function (body) {
      var headers = new Headers(response.headers);
      var now = String(Date.now());
      headers.set(KEPT_AT, now);
      headers.set(OPENED_AT, now);
      return cache.put(key, new Response(body, { status: 200, headers: headers }));
    });
  });
}

/** Offline: the page's copy, saying when it is from; the offline page if there is none. */
function copyOf(key) {
  return caches.open(CACHE).then(function (cache) {
    return cache.match(key).then(function (kept) {
      // The offline page, the font and the icons are kept too, but they aren't copies of a page.
      if (!kept || !kept.headers.has(KEPT_AT)) return offline(cache);
      if (stale(kept)) return cache.delete(key).then(function () { return offline(cache); });
      return kept.text().then(function (body) {
        var headers = new Headers(kept.headers);
        headers.set(OPENED_AT, String(Date.now()));
        return cache.put(key, new Response(body, { status: 200, headers: headers })).then(function () {
          var line = '<p class="wd-copy" role="status">Offline — a copy from ' +
            when(Number(kept.headers.get(KEPT_AT))) + "</p>";
          return new Response(body.replace(COPY_MARK, line), { status: 200, headers: kept.headers });
        });
      });
    });
  });
}

/** "Sat 6 Dec, 14:05", in the phone's own time. */
function when(ms) {
  var at = new Date(ms);
  return at.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) +
    ", " + at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

function offline(cache) {
  return Promise.all([cache.match(OFFLINE), cache.match(keyOf(self.location.origin + "/"))])
    .then(function (found) {
      var shown = found[0];
      if (!shown) return Response.error();
      var home = found[1] && !stale(found[1]);
      return shown.text().then(function (body) {
        var link = '<p><a href="/">Home</a> is kept on this device, as you last saw it.</p>';
        return new Response(home ? body.replace(HOME_MARK, link) : body, { headers: shown.headers });
      });
    });
}

/** Drops every copy not opened for KEEP_DAYS. */
function prune() {
  return caches.open(CACHE).then(function (cache) {
    return cache.keys().then(function (requests) {
      return Promise.all(requests.map(function (request) {
        return cache.match(request).then(function (kept) {
          if (kept && kept.headers.has(KEPT_AT) && stale(kept)) return cache.delete(request);
          return null;
        });
      }));
    });
  });
}
`;
}
