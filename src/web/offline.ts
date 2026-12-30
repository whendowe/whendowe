// SPDX-License-Identifier: AGPL-3.0-or-later

import { PICTURE_PATH } from "../people/picture.js";
import {
  APPLE_TOUCH_ICON,
  ICON_192,
  ICON_512,
  type IconFile,
  MASKABLE_ICON_512,
} from "./icons/icons.js";
import { SPACE_GROTESK_URL } from "./routes/fonts.js";
import type { WaitingMarkup } from "./routes/respond.js";

// Works offline (DESIGN §10, rc66). P1, installable: a manifest, the icon, and a service worker
// that changes nothing while the network answers. P2, reading offline: pages that opt in are kept
// as they were last opened, and offline are served as copies that say so. Any other page, offline,
// is one fixed page saying so, instead of the browser's own error. P3, answers wait for a
// connection: a tap on an answer, offline, is kept on the phone and sent when it is back online.
// The worker never logs, and never talks to anything but this instance.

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
 * rc72's `weeks` and `on`, where the options' calendar is, the older `saved`): the page with
 * them is the same page, kept as one copy.
 */
export const PASSING_FIELDS: readonly string[] = ["took", "view", "weeks", "on", "saved"];

/**
 * rc66 P3: the cache answers wait in. Not named for the release, so a new one doesn't drop
 * answers not sent yet; signing out clears it with the rest (Clear-Site-Data).
 */
export const QUEUE = "whendowe-queue";

/**
 * The fields an answer's form sends besides the answer, and which go with it when it waits:
 * the link (`t`), a held name's link (`c`, rc30), the account's CSRF token, the view (rc65) and
 * where its calendar is (rc72).
 */
export const ANSWER_FIELDS: readonly string[] = ["t", "c", "csrf", "view", "weeks", "on"];

/** rc66 P3: what the worker needs to know of the answer pages, from the pages themselves. */
export interface AnswerPages {
  /** Where an answer is posted: the mailed link's page and the shared link's. */
  readonly paths: readonly string[];
  readonly markup: WaitingMarkup;
}

/**
 * The service worker. `cache` names its one cache, and changes whenever this script or the
 * offline page does, so a new release replaces the copies and drops the old cache. Page loads
 * go to the network first; a page that opts in is kept as it came, and served from the copy only
 * when the network fails. The offline page, the font and the icons are kept on install. An answer
 * posted where `answers.paths` say goes to the network too, after anything waiting; offline, it
 * waits (DESIGN §10 *Answers wait for a connection*). rc68: the pictures a kept page shows are
 * kept with it, and dropped when no kept page shows them; a picture is asked of the network
 * first, so one removed is gone as soon as the instance says so. A POST to one of `leaving` moves
 * this browser away from the account the copies were made for: once the instance has done it, they
 * go, and the answers waiting are sent before it, while they still go as that account's. Anything
 * else, and every other POST, goes to the network as if the worker weren't here.
 */
export function serviceWorkerSource(
  cache: string,
  answers: AnswerPages,
  leaving: readonly string[] = [],
): string {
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
var PICTURES = ${JSON.stringify(`${PICTURE_PATH}/`)};
// A picture's address as the pages write it (layout.ts): the path and its 22-character id.
var PICTURE_SRC = new RegExp('src="(' + PICTURES + '[A-Za-z0-9_-]{22})"', "g");
var KEPT_AT = "whendowe-kept-at";
var OPENED_AT = "whendowe-opened-at";
var QUEUE = ${JSON.stringify(QUEUE)};
var ANSWER_PATHS = ${JSON.stringify(answers.paths)};
var LEAVING = ${JSON.stringify(leaving)};
var ANSWER_FIELDS = ${JSON.stringify(ANSWER_FIELDS)};
var ANSWERS = ["yes", "ifneedbe", "no", "none"];
var CELLS = ${JSON.stringify(answers.markup.cells)};
var LINES = ${JSON.stringify(answers.markup.lines)};
var TABLE_LINE = ${JSON.stringify(answers.markup.table)};
var NOTE_LINE = "<br />Your note needs a connection; your answer is waiting.";
// The queue's own entries, under addresses no page has: an answer waiting, what the instance
// said to one when it was sent, and a note that couldn't wait.
var WAITING = "/__wd/waiting";
var SAID = "/__wd/said";
var NOTE = "/__wd/note";
var ACTION = "whendowe-action";
var WAITING_AT = "whendowe-waiting-at";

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
          return name !== CACHE && name !== QUEUE && name.indexOf("whendowe-") === 0;
        }).map(function (name) { return caches.delete(name); }));
      })
      .then(prune)
      .then(function () { return self.clients.claim(); }),
  );
});

self.addEventListener("fetch", function (event) {
  var request = event.request;
  var url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.method === "POST" && request.mode === "navigate" && ANSWER_PATHS.indexOf(url.pathname) !== -1) {
    event.respondWith(answer(request, url));
    return;
  }
  if (request.method === "POST" && request.mode === "navigate" && LEAVING.indexOf(url.pathname) !== -1) {
    event.respondWith(leave(request));
    return;
  }
  if (request.method !== "GET") return;
  if (request.mode === "navigate") {
    event.respondWith(page(request, event));
    return;
  }
  if (url.pathname.indexOf(PICTURES) === 0 && url.search === "") {
    event.respondWith(fetch(request).catch(function () {
      return caches.match(url.pathname, { cacheName: CACHE }).then(function (kept) {
        return kept || Response.error();
      });
    }));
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
  // Anything waiting goes first, so the page shows it; what the instance said to it shows once.
  return send().then(function () { return said(key); }).then(function (once) {
    if (once) return once;
    return fetch(request).then(function (response) {
      event.waitUntil(remember(key, response.clone()).then(prune));
      return response;
    }, function () {
      return copyOf(key);
    });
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
      return cache.put(key, new Response(body, { status: 200, headers: headers })).then(function () {
        return keepPictures(cache, body);
      });
    });
  });
}

/** The picture addresses a page shows: its header's, its menu's and those beside names. */
function picturesIn(body) {
  var found = [];
  var match;
  PICTURE_SRC.lastIndex = 0;
  while ((match = PICTURE_SRC.exec(body)) !== null) {
    if (found.indexOf(match[1]) === -1) found.push(match[1]);
  }
  return found;
}

/**
 * Keeps each picture a kept page shows and isn't kept yet. Its id never changes what it draws,
 * so one kept is kept as it is. One the instance doesn't give (removed since) is not kept.
 */
function keepPictures(cache, body) {
  return Promise.all(picturesIn(body).map(function (path) {
    return cache.match(path).then(function (kept) {
      if (kept) return null;
      return fetch(path, { credentials: "omit" }).then(function (response) {
        var type = response.headers.get("content-type") || "";
        if (!response.ok || type.indexOf("image/") !== 0) return null;
        return cache.put(path, response);
      }, function () { return null; });
    });
  }));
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
          return waitingOn(key, body, line).then(function (shown) {
            return new Response(shown, { status: 200, headers: kept.headers });
          });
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

/** Drops every copy not opened for KEEP_DAYS, then every picture no copy left shows. */
function prune() {
  return caches.open(CACHE).then(function (cache) {
    return cache.keys().then(function (requests) {
      return Promise.all(requests.map(function (request) {
        return cache.match(request).then(function (kept) {
          if (kept && kept.headers.has(KEPT_AT) && stale(kept)) return cache.delete(request);
          return null;
        });
      }));
    }).then(function () { return prunePictures(cache); });
  });
}

function prunePictures(cache) {
  return cache.keys().then(function (requests) {
    var copies = [];
    var pictures = [];
    return Promise.all(requests.map(function (request) {
      if (new URL(request.url).pathname.indexOf(PICTURES) === 0) {
        pictures.push(request);
        return null;
      }
      return cache.match(request).then(function (kept) {
        if (kept && kept.headers.has(KEPT_AT)) return kept.text().then(function (body) { copies.push(body); });
        return null;
      });
    })).then(function () {
      var shown = [];
      copies.forEach(function (body) { shown = shown.concat(picturesIn(body)); });
      return Promise.all(pictures.map(function (request) {
        return shown.indexOf(new URL(request.url).pathname) === -1 ? cache.delete(request) : null;
      }));
    });
  });
}

/**
 * Switching account, or asking for one to be deleted. What waits is sent first; what can't go yet
 * stays. The copies go once the instance has answered, before the page it leads to is kept. A
 * redirect's status reads as 0 here; one refused left nothing, so its copies stay.
 */
function leave(request) {
  return send().then(function () { return fetch(request); }).then(function (response) {
    if (response.status >= 400) return response;
    return forget().then(function () { return response; });
  }, function () { return caches.open(CACHE).then(offline); });
}

/**
 * Drops every copy with its pictures, and the pages answers were saved on that nobody has seen
 * yet. Answers waiting, and what was refused, stay. Never fails.
 */
function forget() {
  return Promise.all([caches.open(CACHE), caches.open(QUEUE)]).then(function (both) {
    return Promise.all(both.map(function (cache) {
      return cache.keys().then(function (requests) {
        return Promise.all(requests.map(function (request) {
          var path = new URL(request.url).pathname;
          if (path === WAITING || path === NOTE) return null;
          return cache.match(request).then(function (kept) {
            var goes = path === SAID ? kept && kept.ok : path.indexOf(PICTURES) === 0 || (kept && kept.headers.has(KEPT_AT));
            return goes ? cache.delete(request) : null;
          });
        }));
      });
    }));
  }).catch(function () { return null; });
}

// --- Answers wait for a connection (rc66 P3) ----------------------------------------------

self.addEventListener("sync", function (event) {
  if (event.tag === QUEUE) event.waitUntil(send());
});

function queueAddress(path, fields) {
  return self.location.origin + path + "?" + new URLSearchParams(fields).toString();
}

/** An answer posted: sent after anything waiting; if the network fails, it waits. */
function answer(request, url) {
  var form = request.clone();
  return send().then(function () {
    return fetch(request).catch(function () {
      return form.formData().then(function (fields) { return wait(url, fields); }, function () {
        return caches.open(CACHE).then(offline);
      });
    });
  });
}

/**
 * Keeps a tap on one answer, with the link's own fields, for the page it was tapped on, and
 * shows that page's copy with it waiting. A note can't wait: the answer waits without it. Anything
 * else a form carries — a name being claimed, a second answer — needs a connection.
 */
function wait(url, fields) {
  var plan = null;
  var ok = true;
  var note = false;
  fields.forEach(function (value, name) {
    var text = String(value);
    if (plan === null && /^plan_[0-9a-f-]{1,64}$/.test(name) && ANSWERS.indexOf(text) !== -1) plan = name;
    else if (ANSWER_FIELDS.indexOf(name) !== -1) return;
    else if (name === "note") note = note || text.trim() !== "";
    else ok = false;
  });
  return caches.open(CACHE).then(function (cache) {
    if (!ok || plan === null) return offline(cache);
    var body = new URLSearchParams();
    fields.forEach(function (value, name) {
      if (name === plan || ANSWER_FIELDS.indexOf(name) !== -1) body.append(name, String(value));
    });
    // The page it was tapped on: the link, with a held name's link when the page had one.
    var link = { t: String(fields.get("t") || "") };
    var keys = [keyOf(queueAddress(url.pathname, link))];
    if (fields.get("c")) keys.unshift(keyOf(queueAddress(url.pathname, { t: link.t, c: String(fields.get("c")) })));
    return Promise.all(keys.map(function (key) { return cache.match(key); })).then(function (found) {
      var at = found.findIndex(function (kept) { return kept && kept.headers.has(KEPT_AT) && !stale(kept); });
      if (at === -1) return offline(cache);
      var key = keys[at];
      var headers = {};
      headers[ACTION] = url.pathname;
      headers[WAITING_AT] = String(Date.now());
      return caches.open(QUEUE).then(function (queue) {
        return Promise.all([
          queue.put(queueAddress(WAITING, { page: key, plan: plan }), new Response(body.toString(), { headers: headers })),
          note ? queue.put(queueAddress(NOTE, { page: key }), new Response("")) : null,
        ]);
      }).then(function () {
        if (self.registration.sync) return self.registration.sync.register(QUEUE).catch(function () { return null; });
        return null;
      }).then(function () { return Response.redirect(key, 303); });
    });
  });
}

var sending = null;

/**
 * Sends what waits, oldest first, one request each, as the taps would have gone. It stops at the
 * first that can't go — no network, a server error — and those stay. Anything the instance
 * answers comes off the queue: a page to keep, or a refusal, to show once. Never fails.
 */
function send() {
  if (sending) return sending;
  sending = caches.open(QUEUE).then(function (queue) {
    return queue.keys().then(function (requests) {
      return Promise.all(requests.filter(function (request) {
        return new URL(request.url).pathname === WAITING;
      }).map(function (request) {
        return queue.match(request).then(function (waiting) { return { request: request, waiting: waiting }; });
      }));
    }).then(function (entries) {
      entries.sort(function (a, b) {
        return Number(a.waiting.headers.get(WAITING_AT)) - Number(b.waiting.headers.get(WAITING_AT));
      });
      return entries.reduce(function (going, entry) {
        return going.then(function (on) { return on && sendOne(queue, entry); });
      }, Promise.resolve(true));
    });
  }).catch(function () { return false; }).then(function () { sending = null; });
  return sending;
}

function sendOne(queue, entry) {
  var at = entry.waiting.headers.get(WAITING_AT);
  var key = new URL(entry.request.url).searchParams.get("page");
  return entry.waiting.clone().text().then(function (body) {
    return fetch(entry.waiting.headers.get(ACTION), { method: "POST", body: new URLSearchParams(body), credentials: "same-origin" });
  }).then(function (response) {
    if (response.status >= 500) return false;
    // Tapped again meanwhile: the newer tap still waits.
    return queue.match(entry.request).then(function (still) {
      return still && still.headers.get(WAITING_AT) === at ? queue.delete(entry.request) : null;
    }).then(function () {
      return Promise.all([response.ok ? remember(key, response.clone()) : null, tell(queue, key, response)]);
    }).then(function () { return true; });
  }, function () { return false; });
}

/** What the instance said to an answer sent for this page; a refusal is never overwritten. */
function tell(queue, key, response) {
  var address = queueAddress(SAID, { page: key });
  return queue.match(address).then(function (before) {
    if (response.ok && before && !before.ok) return null;
    return response.text().then(function (body) {
      return queue.put(address, new Response(body, { status: response.status, headers: response.headers }));
    });
  });
}

/** What the instance said to this page's answers, once, or nothing. */
function said(key) {
  return caches.open(QUEUE).then(function (queue) {
    var address = queueAddress(SAID, { page: key });
    return queue.match(address).then(function (once) {
      return once ? queue.delete(address).then(function () { return once; }) : null;
    });
  }).catch(function () { return null; });
}

/**
 * A copy's body with the line saying it is one, and the answers waiting for it drawn in, the
 * way the page draws its own.
 */
function waitingOn(key, body, line) {
  return caches.open(QUEUE).then(function (queue) {
    var note = queueAddress(NOTE, { page: key });
    return Promise.all([queue.keys(), queue.match(note)]).then(function (found) {
      var mine = found[0].filter(function (request) {
        var url = new URL(request.url);
        return url.pathname === WAITING && url.searchParams.get("page") === key;
      });
      return Promise.all(mine.map(function (request) {
        return queue.match(request).then(function (waiting) { return waiting.text(); }).then(function (text) {
          var plan = new URL(request.url).searchParams.get("plan");
          return { plan: plan, answer: new URLSearchParams(text).get(plan) };
        });
      })).then(function (taps) {
        if (taps.length === 0) return body.replace(COPY_MARK, line);
        // What was said before the tap no longer is: "Thanks — your answer is saved".
        var shown = body.replace(new RegExp("<!--wd:said-->[^]*?<!--/wd:said-->", "g"), "");
        taps.forEach(function (tap) { shown = draw(shown, tap.plan, tap.answer); });
        shown = shown.replace("<!--wd:waiting-->", TABLE_LINE);
        if (!found[1]) return shown.replace(COPY_MARK, line);
        return queue.delete(note).then(function () { return shown.replace(COPY_MARK, line.replace("</p>", NOTE_LINE + "</p>")); });
      });
    });
  });
}

/** One answer waiting, drawn: the list's buttons pressed as tapped, "Waiting to send", the cell. */
function draw(body, plan, answer) {
  var id = plan.slice("plan_".length);
  return body
    .replace(new RegExp('<button type="submit" data-answer="(yes|ifneedbe|no)" name="' + plan + '" value="[a-z]*" aria-pressed="(true|false)">', "g"), function (_, a) {
      return '<button type="submit" data-answer="' + a + '" name="' + plan + '" value="' + (answer === a ? "none" : a) + '" aria-pressed="' + String(answer === a) + '">';
    })
    .replace(new RegExp("<!--wd:state " + id + "-->[^]*?<!--/wd:state-->", "g"), function () {
      return "<!--wd:state " + id + "-->" + LINES[answer] + "<!--/wd:state-->";
    })
    .replace(new RegExp('<td class="mine"><button type="submit" class="a-[a-z]+" name="' + plan + '" value="[a-z]+" aria-label="([^":]+): [^"]*">[^]*?</button></td>'), function (_, letter) {
      return CELLS[answer].split("@L@").join(letter).split("@P@").join(id);
    });
}
`;
}
