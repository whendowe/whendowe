// SPDX-License-Identifier: AGPL-3.0-or-later
import { type Html, html } from "./layout.js";

// Add to WhenDoWe (DESIGN §10 *Saving an event from a page*, rc61): a bookmarklet, pressed on an
// event's page. It reads that page as the person has it open, in their own browser, and opens
// GET /save (routes/save.ts, which says what each parameter is) with what it read, for them to
// check. The server never fetches the page, and nothing is saved by the press.
//
// It runs among a stranger's scripts, so it trusts nothing there: the page's data is parsed as
// JSON and never evaluated, no markup is made from it, and all that leaves is text, cut to size,
// in the query string. It keeps nothing on that page and names nothing there.
//
// The readers, in order; the first that finds a start wins, and what it doesn't say is filled in
// by the last:
//   1. schema.org events in application/ld+json;
//   2. Facebook's own page data, which changes without notice: when this finds nothing, the
//      title and the link are still filled in;
//   3. Open Graph tags, or the page's title and address. No time.
//
// It is a string and not a function's source, which a bundler rewrites. READERS is pure, on what
// PRESS took from the document, so the unit tests run exactly what browsers get. A line that is
// only a comment is left out of the link; no backtick or dollar-brace.

/** What of a page the readers are given: its address, title, metas, and data scripts' text. */
const READERS = String.raw`
  var CAPS = { title: 200, place: 500, about: 1000, url: 2000 };
  // The whole address, as encoded: servers and proxies refuse one much over this.
  var MAX_ADDRESS = 7000;
  var ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };

  function isObject(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }

  // Text out of whatever a field holds: a string, a list's first, or an object's name.
  function text(v) {
    if (typeof v === "string") return plain(v);
    if (typeof v === "number") return String(v);
    if (Array.isArray(v)) {
      for (var i = 0; i < v.length; i++) { var t = text(v[i]); if (t !== "") return t; }
      return "";
    }
    if (isObject(v)) return text(v["@value"] !== undefined ? v["@value"] : v.name);
    return "";
  }

  // Markup and entities a site left in its text, as text: only ever shown as text again.
  function plain(s) {
    return s.slice(0, 20000)
      .replace(/<(?:br|\/p|\/div|\/li)\b[^>]*>/gi, "\n")
      .replace(/<\/?[a-z!][^>]*>/gi, "")
      .replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,6}));/gi, function (all, dec, hex, name) {
        if (name) return Object.prototype.hasOwnProperty.call(ENTITIES, name.toLowerCase()) ? ENTITIES[name.toLowerCase()] : all;
        var code = dec ? parseInt(dec, 10) : parseInt(hex, 16);
        return code > 31 && code < 1114112 ? String.fromCodePoint(code) : " ";
      })
      .replace(/[^\S\n]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  }

  // An http: or https: address, as seen from the page; anything else is "".
  function address(v, base) {
    if (typeof v !== "string" || v.trim() === "") return "";
    try {
      var u = new URL(v.trim(), base);
      if (u.protocol !== "https:" && u.protocol !== "http:") return "";
      // What only says how someone got here, so the same page is the same link.
      Array.from(u.searchParams.keys()).forEach(function (k) {
        if (/^(utm_|fbclid$|gclid$|mc_[ce]id$|igshid$|__)/.test(k)) u.searchParams.delete(k);
      });
      u.hash = "";
      return u.href;
    } catch (e) { return ""; }
  }

  // A date as GET /save takes it: a day, a wall clock, or an instant; "" when it can't be read.
  function moment(v) {
    if (Array.isArray(v)) return v.length === 0 ? "" : moment(v[0]);
    if (isObject(v)) return moment(v["@value"]);
    if (typeof v !== "string") return "";
    var s = v.trim();
    var m = /^(\d{4}-\d{2}-\d{2})(?:[T ]\s*(\d{1,2}):(\d{2})(?::\d{2}(?:[.,]\d+)?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?)?$/i.exec(s);
    if (m) {
      if (m[2] === undefined) return m[1];
      return m[1] + "T" + (m[2].length === 1 ? "0" : "") + m[2] + ":" + m[3] + (m[4] || "").toUpperCase();
    }
    // Words, as "Thu, 26 Nov 2026 19:00:00 +0100": only with a year and a time, never a guess.
    if (s.length > 60 || !/\b\d{4}\b/.test(s) || !/\d:\d{2}/.test(s) || /^\d{4}-/.test(s)) return "";
    var at = Date.parse(s);
    return isNaN(at) ? "" : new Date(at).toISOString();
  }

  // Whole days written as times, midnight to a minute before midnight, are whole days.
  function times(start, end) {
    if (/T00:00/.test(start) && /T23:59/.test(end)) return { start: start.slice(0, 10), end: end.slice(0, 10) };
    return { start: start, end: end };
  }

  // Every object under v, outermost first, as far as see lets it go: a page can hold anything.
  function walk(v, see, budget, depth) {
    if (v === null || typeof v !== "object" || depth > 60 || budget.left-- <= 0) return;
    if (!Array.isArray(v) && see(v) === false) return;
    Object.keys(v).forEach(function (k) { walk(v[k], see, budget, depth + 1); });
  }

  // A script's JSON. Sites wrap it in comments and leave line breaks inside its strings, so
  // those are taken out for a second try; what still isn't JSON is skipped.
  function json(source) {
    if (source.length > 5000000) return null;
    try { return JSON.parse(source); } catch (e) {}
    try {
      return JSON.parse(source.replace(/^\s*(?:<!--|\/\*\s*<!\[CDATA\[\s*\*\/|<!\[CDATA\[)/, "")
        .replace(/(?:-->|\/\*\s*\]\]>\s*\*\/|\]\]>)\s*$/, "")
        .replace(/[\u0000-\u001f]+/g, " ").replace(/,\s*([}\]])/g, "$1").replace(/;\s*$/, ""));
    } catch (e) { return null; }
  }

  function isEvent(o) {
    var types = Array.isArray(o["@type"]) ? o["@type"] : [o["@type"]];
    return types.some(function (t) {
      var name = typeof t === "string" ? t.replace(/^.*[\/:#]/, "") : "";
      return /(?:Event|EventSeries|Festival|Hackathon|CourseInstance)$/.test(name) && !/^(?:Publication|Broadcast|OnDemand|Delivery)Event$/.test(name);
    });
  }

  function joined(parts) {
    var out = [];
    parts.map(text).forEach(function (p) {
      if (p === "" || out.some(function (o) { return o.indexOf(p) >= 0; })) return;
      out = out.filter(function (o) { return p.indexOf(o) < 0; });
      out.push(p);
    });
    return out.join(", ").replace(/\n+/g, ", ");
  }

  // A Place, an address, a line of text or a list of them: somewhere to go before a link online.
  function place(v) {
    if (Array.isArray(v)) {
      var all = v.map(place).filter(function (p) { return p !== ""; });
      var real = v.filter(function (p) { return !(isObject(p) && /VirtualLocation$/.test(String(p["@type"]))); }).map(place);
      return real.filter(function (p) { return p !== ""; })[0] || all[0] || "";
    }
    if (!isObject(v)) return joined([v]);
    var a = v.address;
    return joined(isObject(a) ? [v.name, a.streetAddress, a.addressLocality] : [v.name, a, v.streetAddress, v.addressLocality]);
  }

  // 1. schema.org. Of several on the page: the one whose link is this page, or whose name is the
  // page's title; else the next one still to come, for the person to check.
  function schema(page) {
    var found = [], here = address(page.canonical, page.href) || address(page.href);
    page.ld.forEach(function (source) {
      walk(json(source), function (o) { if (isEvent(o)) found.push(o); }, { left: 20000 }, 0);
    });
    var titles = (page.meta["og:title"] || "") + " | " + page.title;
    var events = found.map(function (o) {
      var t = times(moment(o.startDate), moment(o.endDate));
      var url = address(typeof o.url === "string" ? o.url : text(o["@id"]).indexOf("http") === 0 ? text(o["@id"]) : "", page.href);
      var name = text(o.name);
      var own = url !== "" && (url === here || url === address(page.href));
      return { event: o, name: name, start: t.start, end: t.end, url: url, rank: own ? 0 : name !== "" && plain(titles).indexOf(name) >= 0 ? 1 : 2, at: Date.parse(t.end || t.start) };
    }).filter(function (e) { return e.start !== ""; });
    if (events.length === 0) return null;
    // One day's margin: a day, or a time with no zone, isn't an instant.
    var over = function (e) { return e.at < page.now - 86400000 ? 1 : 0; };
    events.sort(function (a, b) { return a.rank - b.rank || over(a) - over(b) || Date.parse(a.start) - Date.parse(b.start) || 0; });
    var e = events[0];
    var same = e.url !== "" && new URL(e.url).host === new URL(page.href).host;
    return { title: e.name, start: e.start, end: e.end, place: place(e.event.location), about: text(e.event.description), url: same ? e.url : "" };
  }

  function isFacebook(page) { return /(^|\.)facebook\.com$/.test(new URL(page.href).hostname); }

  // The ids of the event a Facebook address names: its one date, if it is of several, then itself.
  function facebookIds(page) {
    var u = new URL(page.href), id = /\/events\/(?:[^\/]+\/)*?(\d{6,})(?:\/|$)/.exec(u.pathname);
    var date = u.searchParams.get("event_time_id") || "";
    return (/^\d{6,}$/.test(date) ? [date] : []).concat(id ? [id[1]] : []);
  }

  // 2. Facebook. Its scripts' JSON holds the event in pieces, some under its id and some under
  // none, beside other events it suggests. Moving about in it leaves the last page's data here,
  // so only a script that names this event is read, and nothing under another event's id.
  function facebook(page) {
    if (!isFacebook(page)) return null;
    var ids = facebookIds(page);
    if (ids.length === 0) return null;
    var own = [], loose = [];
    page.data.forEach(function (source) {
      if (!ids.some(function (id) { return source.indexOf('"' + id + '"') >= 0; })) return;
      walk(json(source), function (o) {
        var id = o.id === undefined ? "" : String(o.id);
        if (ids.indexOf(id) >= 0) own.push(o);
        else if (id !== "" && (o.__typename === "Event" || o.start_timestamp !== undefined)) return false;
        else loose.push(o);
      }, { left: 300000 }, 0);
    });
    own.sort(function (a, b) { return ids.indexOf(String(a.id)) - ids.indexOf(String(b.id)); });
    function first(objects, get) {
      for (var i = 0; i < objects.length; i++) { var v = get(objects[i]); if (v) return v; }
      return "";
    }
    function seconds(k) {
      return function (o) { var n = Number(o[k]); return n > 0 && n < 1e11 ? n : 0; };
    }
    var start = first(own, seconds("start_timestamp")) || first(loose, seconds("start_timestamp"));
    if (!start) return null;
    var end = first(own.concat(loose), function (o) {
      return seconds("start_timestamp")(o) === start && seconds("end_timestamp")(o) > start ? seconds("end_timestamp")(o) : 0;
    });
    var all = own.concat(loose);
    var spot = first(all, function (o) { return isObject(o.event_place) ? o.event_place : null; });
    return {
      title: first(own, function (o) { return text(o.name); }),
      start: new Date(start * 1000).toISOString(),
      end: end ? new Date(end * 1000).toISOString() : "",
      place: joined([spot ? spot.contextual_name || spot.name : "", first(all, function (o) { return typeof o.one_line_address === "string" ? o.one_line_address : ""; })]),
      about: first(all, function (o) { return text(isObject(o.event_description) ? o.event_description.text : ""); }),
      url: ""
    };
  }

  // 3. What any page says of itself. On Facebook its tags may be the last page's, so its title
  // and address are read instead, and the event's address is written one way however it was opened.
  function anything(page) {
    if (isFacebook(page)) {
      var ids = facebookIds(page), id = ids[ids.length - 1];
      return {
        title: plain(page.title).replace(/^\(\d+\+?\)\s*/, "").replace(/\s*\|\s*Facebook$/, "").replace(/^Facebook$/, ""),
        start: "", end: "", place: "", about: "",
        url: id === undefined ? address(page.href) : "https://www.facebook.com/events/" + id + "/" + (ids.length > 1 ? "?event_time_id=" + ids[0] : "")
      };
    }
    return {
      title: text(page.meta["og:title"]) || plain(page.title),
      start: "", end: "", place: "",
      about: text(page.meta["og:description"]) || text(page.meta.description),
      url: address(page.meta["og:url"], page.href) || address(page.href)
    };
  }

  function read(page) {
    var said = null;
    [schema, facebook].forEach(function (reader) {
      // A reader that a page trips up is one that found nothing.
      if (said === null) try { said = reader(page); } catch (e) { said = null; }
    });
    var other = anything(page);
    if (said === null) return other;
    return { title: said.title || other.title, start: said.start, end: said.end, place: said.place, about: said.about || other.about, url: said.url || other.url };
  }

  // GET /save's address: each field cut to its cap, then the longest let go until it all fits.
  function saveAddress(to, e, zone) {
    var f = { title: e.title, start: e.start, end: e.end, tz: zone, place: e.place, about: e.about, url: e.url };
    // Never half of a character that takes two.
    function cut(s, n) { return s.slice(0, n - 1).replace(/[\ud800-\udbff]$/, "").trim() + "…"; }
    Object.keys(CAPS).forEach(function (k) {
      if (f[k].length > CAPS[k]) f[k] = k === "url" ? "" : cut(f[k], CAPS[k]);
    });
    function made() {
      var q = new URLSearchParams();
      Object.keys(f).forEach(function (k) { if (f[k] !== "") q.set(k, f[k]); });
      return to + "?" + q.toString();
    }
    ["about", "place", "url"].forEach(function (k) {
      while (made().length > MAX_ADDRESS && f[k] !== "") f[k] = k === "url" || f[k].length < 80 ? "" : cut(f[k], Math.floor(f[k].length / 2));
    });
    return made();
  }
`;

/** Takes what the readers need from the document, and opens the form in a new tab. */
const PRESS = String.raw`
  // On WhenDoWe itself there is no event to read.
  if (location.origin === new URL(TO).origin) {
    alert("Press Add to WhenDoWe on an event's own page, not here.");
    return;
  }
  function all(selector) { return Array.prototype.slice.call(document.querySelectorAll(selector)); }
  var meta = {};
  all("meta[content]").forEach(function (m) {
    var k = (m.getAttribute("property") || m.getAttribute("name") || "").toLowerCase();
    if (/^(og:(title|description|url)|description)$/.test(k) && meta[k] === undefined) meta[k] = m.getAttribute("content");
  });
  var link = document.querySelector("link[rel=canonical]");
  var zone = "";
  try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch (e) {}
  var texts = function (list) { return list.map(function (s) { return s.textContent || ""; }); };
  var to = saveAddress(TO, read({
    href: location.href,
    canonical: link ? link.getAttribute("href") : "",
    title: document.title || "",
    meta: meta,
    ld: texts(all("script[type*='ld+json' i]")),
    data: /(^|\.)facebook\.com$/.test(location.hostname) ? texts(all("script[type='application/json']")) : [],
    now: Date.now()
  }), zone);
  var tab = window.open(to, "_blank");
  // A tab the browser wouldn't open: the form comes here instead, and Back returns.
  if (tab) tab.opener = null; else location.href = to;
`;

/** Without its comments and indents: a bookmark keeps the whole of it. */
const small = (source: string) =>
  source
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("//"))
    .join("\n");

/** The readers alone, for the unit tests: the same text the bookmarklet runs. */
export const READERS_SOURCE = small(READERS);

/** The bookmarklet for the instance at `publicBaseUrl`, never the request's Host (§13). */
export function bookmarkletSource(publicBaseUrl: string): string {
  const to = new URL("/save", publicBaseUrl).href;
  return `(function(){"use strict";\nvar TO=${JSON.stringify(to)};\n${READERS_SOURCE}\n${small(PRESS)}\n})();`;
}

/** The section the link is in, on What's on. */
export const ADD_ANCHOR = "add";

/**
 * The link to drag to the bookmarks bar, and one line on how. Pressed here, it does nothing: the
 * page's own policy (csp.ts) runs no javascript: link, and isn't loosened for this one. So it
 * says that when it is pressed, by its focus, which needs no script.
 */
export function addToWhenDoWe(publicBaseUrl: string): Html {
  return html`<style>
  .add-bm { margin: 32px 0 0; scroll-margin-top: 4rem; }
  .add-bm a { display: inline-flex; align-items: center; min-height: 40px; padding: 0 16px; border: 2px dashed var(--fg); border-radius: 12px;
    color: var(--fg); font-weight: 600; text-decoration: none; cursor: grab; }
  .add-bm .pressed { display: none; }
  .add-bm a:focus ~ .pressed { display: block; }
</style><div class="add-bm" id="${ADD_ANCHOR}"><a href="javascript:${encodeURIComponent(bookmarkletSource(publicBaseUrl))}">Add to WhenDoWe</a>
<p class="muted">On a computer, drag this to your bookmarks bar. Then press it there on any event's page, on Facebook or a venue's site, to save the event here.</p>
<p class="pressed"><strong>Pressing it here does nothing.</strong> Drag it to your bookmarks bar, then press it on an event's page.</p></div>`;
}
