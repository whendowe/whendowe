// SPDX-License-Identifier: AGPL-3.0-or-later
import { html } from "./layout.js";

// What's on's script (DESIGN §10 rc58, F2b), on home's list (rc62). The list is drawn with
// your WhenDoWe events counted, and never waits for Google (rc41). This then asks GET /busy for the same days in
// UTC and takes out what overlaps Google's busy times — or, when clashes are shown, dims it and
// says "Busy in Google" (rc62) — and a line says whether Google's busy times were counted. All
// of home's list has it in that second way: what's on there is marked, never taken out.
//
// An event you're going to (rc59) is skipped: your Google copy of it is one of Google's busy
// times, and it would clash with itself.
//
// rc72: the page holds each event more than once, in the list and on each of its days in the
// calendar beside it. Every row is hidden or marked, the event counted once; and What's on's
// calendar days (data-dots) have their dots drawn again from the rows left: a day with none
// left is a day with nothing on it. The settings' links also keep the view shown.
//
// rc76: what you saved (data-keep) is never taken out: it is marked, whatever is shown. And an
// event only on the calendar, on a day beside the month listed, is hidden but not counted.
// While the year is shown nothing is asked, as it doesn't count Google's: the first time one of
// the others is shown, it is. The view switch's script (views.ts) runs before this one, so a view
// this device kept is the one shown by now.
//
// Only timed busy times are used. Google's are always timed (busyFromSpans); whole days are
// your own WhenDoWe events, which the server counted already, so an all-day event — which
// clashes only with whole days (rc58) — is never touched here.
//
// Like the plan pages' scripts, it is a literal inside the html tag: no backtick, dollar-brace
// or backslash. Its pure logic is published as globalThis.WhenDoWeWhatsOnBusy for unit tests.
const SCRIPT = html`<script>
(function () {
  "use strict";
  var MINUTE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$/;

  /** The answer's timed busy items, in UTC, as [a, z) milliseconds; anything else is skipped. */
  function spans(items) {
    var out = [];
    (Array.isArray(items) ? items : []).forEach(function (b) {
      if (!b || typeof b !== "object" || b.allDay !== false) return;
      if (typeof b.start !== "string" || typeof b.end !== "string") return;
      if (!MINUTE.test(b.start) || !MINUTE.test(b.end)) return;
      var a = Date.parse(b.start + ":00Z"), z = Date.parse(b.end + ":00Z");
      if (!isNaN(a) && !isNaN(z) && z > a) out.push({ a: a, z: z });
    });
    return out;
  }
  /**
   * Whether an event from start to end (instants, as data-start and data-end hold them) meets
   * any of list. Touching ends don't overlap; a moment with no length meets what is going on
   * then. An event with no instants (all day) meets nothing here.
   */
  function clashes(list, start, end) {
    var s = Date.parse(String(start)), e = Date.parse(String(end));
    if (isNaN(s) || isNaN(e) || e < s) return false;
    return list.some(function (b) { return s === e ? b.a <= s && s < b.z : b.a < e && s < b.z; });
  }
  /** "(2 events overlap something of yours)". */
  function countText(n) {
    return "(" + (n === 1 ? "1 event overlaps" : n + " events overlap") + " something of yours)";
  }
  /** The line under the heading, from the answer's google field; "" when there's no Google. */
  function googleLine(state) {
    if (state === "shown") return "Your Google busy times are counted too.";
    if (state === "failed") return "Couldn't load your Google busy times.";
    if (state === "unavailable") return "Showing Google busy times isn't available to this account.";
    return "";
  }
  /** A calendar day's dots from its rows: up to three (views.ts MAX_MARKS), and how many more. */
  function dots(rows) {
    var left = rows.filter(function (r) { return !r.hidden; });
    return { left: left, shown: left.slice(0, 3), more: Math.max(0, left.length - 3) };
  }
  /** Which of them a phone's day has, by whether each of the day's is an emoji (mark.ts onPhone). */
  function onPhone(emoji) {
    var first = emoji.indexOf(true), wide = emoji.reduce(function (sum, e) { return sum + (e ? 20 : 8) + 2; }, -2);
    if (first < 0 || (emoji.length <= 3 && wide <= 42)) return emoji.slice(0, 3).map(function (e, i) { return i; });
    return [first];
  }
  /**
   * A settings link in the view shown now: as the server wrote it when it asks for that one, or
   * with it asked for; the list's without, since a view asked for wins over the one kept.
   */
  function inView(href, view) {
    var at = href.indexOf("&view="), plain = at < 0 ? href : href.slice(0, at);
    if (view === "list") return plain;
    return at >= 0 && href.indexOf("&view=" + view) === at ? href : plain + "&view=" + view;
  }

  globalThis.WhenDoWeWhatsOnBusy = { spans: spans, clashes: clashes, countText: countText, googleLine: googleLine, dots: dots, onPhone: onPhone, inView: inView };
  if (typeof document === "undefined") return;

  var box = document.querySelector("[data-whats-on]");
  if (!box) return;
  var calendar = box.querySelector("[data-dots]"), year = document.querySelector("[data-view=year]");
  function yearShown() { return year !== null && !year.hidden; }
  if (calendar) box.addEventListener("click", function (ev) {
    var a = ev.target.closest("a[href^='/?show=on']");
    if (a && !a.closest("[data-view]")) a.setAttribute("href", inView(a.getAttribute("href"), yearShown() ? "year" : calendar.hidden ? "list" : "calendar"));
  });
  /** A calendar day's marks, drawn again from its rows, their names beside them (rc75). */
  function redraw(a) {
    var rows = calendar.querySelector("[data-rows='" + a.getAttribute("data-pick") + "']");
    var d = dots(Array.from(rows.querySelectorAll("ul.one > li")).map(function (li) {
      var colour = Array.from(li.classList).filter(function (c) { return c.indexOf("fc-") === 0; })[0] || "";
      return { hidden: li.hidden, look: "dot " + colour, emoji: li.querySelector(".when > .mk"), dim: li.classList.contains("clash"), name: li.getAttribute("data-on") || "" };
    }));
    if (d.shown.length === 0) {
      var plain = document.createElement("span");
      plain.className = a.className;
      plain.append(a.querySelector("b"));
      a.replaceWith(plain);
      if (!rows.hidden) calendar.querySelector("[data-rows='']").hidden = false;
      rows.hidden = true;
      return;
    }
    var marks = a.querySelector(".marks");
    marks.replaceChildren();
    var names = [], phone = onPhone(d.left.map(function (r) { return r.emoji !== null; }));
    d.left.forEach(function (r, i) {
      var narrow = phone.indexOf(i) >= 0;
      if (i >= 3 && !narrow) return;
      var dot = r.emoji ? r.emoji.cloneNode(true) : document.createElement("i"), name = document.createElement("span");
      if (!r.emoji) dot.className = r.look;
      if (r.dim) dot.classList.add("dim");
      if (!narrow) dot.classList.add("wd-wide");
      if (i >= 3) { dot.classList.add("wd-narrow"); marks.append(dot); return; }
      name.className = "nm";
      name.textContent = r.name;
      marks.append(dot, name);
      names.push(r.name);
    });
    /* The day's date, which has no ": " of its own, and its names again (views.ts dayCalled). */
    a.setAttribute("aria-label", a.getAttribute("aria-label").split(": ")[0] + ": " + names.join(", ") + (d.more > 0 ? " and " + d.more + " more" : ""));
    function more(n, look) {
      if (n === 0) return;
      var el = document.createElement("span");
      el.className = "more" + look;
      el.textContent = "+" + n;
      marks.append(el);
    }
    if (phone.length === d.shown.length) more(d.more, "");
    else { more(d.left.length - phone.length, " wd-narrow"); more(d.more, " wd-wide"); }
  }
  if (typeof fetch !== "function") return;
  var showing = box.getAttribute("data-clashes") === "1";
  var q = "?from=" + box.getAttribute("data-from") + "&to=" + box.getAttribute("data-to") + "&tz=UTC";
  new Promise(function (go) {
    if (!yearShown()) { go(); return; }
    document.addEventListener("click", function () { if (!yearShown()) go(); });
  })
    .then(function () { return fetch(box.getAttribute("data-whats-on") + q, { credentials: "same-origin", headers: { Accept: "application/json" } }); })
    .then(function (res) { return res.ok ? res.json() : null; })
    .catch(function () { return null; })
    .then(function (data) {
      if (!data || typeof data !== "object") return;
      var said = googleLine(data.google);
      if (said !== "") {
        var line = document.createElement("p");
        line.className = "small muted busynote";
        line.textContent = said;
        // Not of the year, which doesn't count them.
        line.setAttribute("data-view", "list calendar");
        line.hidden = yearShown();
        // Under the list's own line, which says what is left out.
        var intro = box.querySelector(".intro");
        if (intro) intro.after(line); else box.prepend(line);
      }
      var list = spans(data.busy);
      if (list.length === 0) return;
      var items = box.querySelectorAll("li[data-start]:not(.clash):not([data-going])"), met = [], marked = false;
      for (var i = 0; i < items.length; i++) {
        var li = items[i];
        if (!clashes(list, li.getAttribute("data-start"), li.getAttribute("data-end"))) continue;
        marked = true;
        li.classList.add("clash");
        if (showing || li.hasAttribute("data-keep")) {
          var note = document.createElement("span");
          note.className = "muted";
          note.textContent = "· Busy in Google";
          // rc72 P1: on the row's text line, before its buttons' own line.
          var acts = li.querySelector(".acts");
          if (acts) acts.before(" ", note); else li.append(" ", note);
          continue;
        }
        li.hidden = true;
        if (!li.closest("[data-view=list]")) continue;
        // The event's own link says which it is.
        var link = li.querySelector("a"), which = link ? link.getAttribute("href") : "";
        if (met.indexOf(which) < 0) met.push(which);
      }
      if (!marked) return;
      if (calendar) calendar.querySelectorAll("[data-pick]").forEach(redraw);
      if (showing) return;
      var left = 0, days = box.querySelectorAll("ul.one");
      for (var d = 0; d < days.length; d++) {
        var open = days[d].querySelectorAll("li:not([hidden])").length;
        if (days[d].closest("[data-view=list]")) left += open;
        if (open > 0) continue;
        days[d].hidden = true;
        var h = days[d].previousElementSibling;
        if (h && h.tagName === "H2") h.hidden = true;
      }
      var toggle = box.querySelector("[data-clash-toggle]");
      if (toggle && met.length > 0) {
        toggle.querySelector("[data-clash-count]").textContent =
          countText(Number(toggle.getAttribute("data-clash-toggle")) + met.length);
        toggle.hidden = false;
      }
      var none = box.querySelector("[data-none]");
      if (none && left === 0) none.hidden = false;
    });
})();
</script>`;

/** What's on's script, after the page (rc58). */
export function whatsOnBusyAssets() {
  return SCRIPT;
}
