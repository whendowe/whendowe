// SPDX-License-Identifier: AGPL-3.0-or-later
import { EVENTS_PATH, type Html, html } from "./layout.js";

// One field, two buttons (DESIGN §10 rc79, E1): Add puts what is typed in your calendar, on the
// day picked in the calendar under it; Ask when starts a question with it. The script says, while
// it is typed, what Add will save, and sends that along (`read`). The server reads the text
// itself (events/typed.ts) and saves only when it understood the same; without the script, on no
// day, or where it isn't sure, Add opens the New event form filled in, and nothing is saved.
//
// Like the other pages' scripts, a literal inside the html tag: no backtick, dollar-brace or
// backslash. Its reading is published as globalThis.WhenDoWeTyped, for the property that holds it
// to the server's.
const SCRIPT = html`<script>
(function () {
  "use strict";
  var AT = ["at", "@", "from", "v", "ve", "od"], FOR = ["for", "na"];
  var SAYS_WHEN = ("today tomorrow tonight noon midnight monday tuesday wednesday thursday friday saturday sunday " +
    "every daily weekly monthly yearly " +
    "dnes zítra zitra pozítří pozitri poledne půlnoci pulnoci pondělí pondeli úterý utery středa streda " +
    "středu stredu čtvrtek ctvrtek pátek patek sobota sobotu neděle nedele neděli nedeli " +
    "každý kazdy každé kazde každou kazdou denně denne týdně tydne měsíčně mesicne").split(" ");
  var MONTHS = ("january february march april may june july august september october november december " +
    "jan feb mar apr jun jul aug sep sept oct nov dec " +
    "leden únor březen duben květen červen červenec srpen září říjen listopad prosinec " +
    "ledna února března dubna května června července srpna října listopadu prosince").split(" ");
  function has(list, word) { return list.indexOf(word) >= 0; }
  function plain(word) { return (word || "").toLowerCase().replace(/[,;]+$/, ""); }

  function timeOf(word) {
    var m = /^([0-9]{1,2})(:[0-9]{2})?(am|pm)?$/.exec(word);
    if (!m || (!m[2] && !m[3])) return null;
    var hour = Number(m[1]), minute = Number((m[2] || ":00").slice(1));
    if (minute > 59) return -1;
    if (m[3]) return hour < 1 || hour > 12 ? -1 : (hour % 12 + (m[3] === "pm" ? 12 : 0)) * 60 + minute;
    if (hour > 23 || (m[1].length === 1 && hour >= 1 && hour <= 6)) return -1;
    return hour * 60 + minute;
  }
  function spanOf(word) {
    var parts = word.split(/[–-]/);
    if (parts.length !== 2) return null;
    var from = timeOf(parts[0]), to = timeOf(parts[1]);
    if (from === null || to === null) return null;
    var halves = parts.filter(function (t) { return t.slice(-1) === "m"; }).length;
    if (from < 0 || to < 0 || from === to || halves === 1) return -1;
    return { from: from, to: to < from ? to + 1440 : to };
  }
  function lengthOf(word) {
    var m = /^([0-9]{1,2})([.,]5)?h$/.exec(word);
    if (m) return { minutes: Number(m[1]) * 60 + (m[2] ? 30 : 0), whole: !m[2] };
    m = /^([0-9]{1,2})h([0-5][0-9])(min)?$/.exec(word);
    if (m) return { minutes: Number(m[1]) * 60 + Number(m[2]), whole: false };
    m = /^([0-9]{1,3})min$/.exec(word);
    return m ? { minutes: Number(m[1]), whole: false } : null;
  }
  /** What events/typed.ts readTyped answers, by the same rules. */
  function read(text) {
    var words = text.split(" ").filter(function (w) { return w !== ""; });
    var unclear = { title: words.join(" "), times: null, sure: false };
    var title = [], span = null, start = null, length = null, hoursJust = false, sure = true;
    function drop(before) { if (has(before, plain(title[title.length - 1]))) title.pop(); }
    for (var i = 0; i < words.length; i++) {
      var own = plain(words[i]), next = plain(words[i + 1]), then = plain(words[i + 2]);
      var apart = /^[0-9:.,]+$/.test(own) && /^(am|pm|h|min)$/.test(next);
      var word = apart ? own + next : own, used = apart ? 2 : 1;
      if ((next === "-" || next === "–") && timeOf(own) !== null && timeOf(then) !== null) {
        word = own + "-" + then;
        used = 3;
      }
      var minutes = lengthOf(word);
      if (minutes) {
        if (length === null) { drop(FOR); length = minutes.minutes; }
        else if (hoursJust && word.slice(-3) === "min" && minutes.minutes < 60) length += minutes.minutes;
        else return unclear;
        hoursJust = minutes.whole;
        i += used - 1;
        continue;
      }
      hoursJust = false;
      var time = timeOf(word), two = spanOf(word);
      if (time !== null || two !== null) {
        if (time === -1 || two === -1 || start !== null || span !== null) return unclear;
        drop(AT);
        start = time;
        span = two;
        i += used - 1;
        continue;
      }
      var before = plain(title[title.length - 1]);
      if (has(SAYS_WHEN, own) || /^[0-9]+([:.,/–-][0-9]|[.]$|h|min|am|pm)/.test(own) ||
        (/^[0-9]+$/.test(own) && has(AT, before)) ||
        (has(MONTHS, own) && (/^[0-9]/.test(before) || /^[0-9]/.test(next)))) sure = false;
      title.push(words[i]);
    }
    if (length !== null && (length === 0 || length > 1440 || start === null)) return unclear;
    if (start !== null) span = { from: start, to: start + (length === null ? 60 : length) };
    return { title: title.join(" "), times: span, sure: sure && title.length > 0 };
  }
  // Unicode's own list of emoji (src/emoji.ts). A browser without it takes the emoji as part of the
  // name, and says so: the line then reads the same, and the server takes it as the emoji.
  var ONE = null, SEGMENTS = null;
  try {
    ONE = new RegExp("^" + String.fromCharCode(92) + "p{RGI_Emoji}$", "v");
    SEGMENTS = new Intl.Segmenter("en", { granularity: "grapheme" });
  } catch (e) { ONE = null; }
  /** The emoji a text begins with, null for none, and the rest, as src/emoji.ts leadingEmoji. */
  function led(text) {
    var typed = text.trim(), first = "";
    if (ONE && typed !== "") first = SEGMENTS.segment(typed)[Symbol.iterator]().next().value.segment;
    var rest = typed.slice(first.length).trim();
    return first !== "" && rest !== "" && ONE.test(first) ? { emoji: first, rest: rest } : { emoji: null, rest: typed };
  }
  /** What events/typed.ts readTypedEvent answers: the emoji it begins with, and the rest read. */
  function readEvent(text) {
    var l = led(text), r = read(l.rest);
    r.emoji = l.emoji;
    return r;
  }
  function named(r) { return (r.emoji ? r.emoji + " " : "") + r.title; }
  /** What is typed, moved to the hour tapped, and as long as it was: "14:00 dentist 90min". */
  function movedTo(text, at) {
    var l = led(text), r = read(l.rest), first = (l.emoji ? l.emoji + " " : "") + at + " ";
    if (!r.times) return first + l.rest;
    var long = r.times.to - r.times.from;
    return first + r.title + (long === 60 ? "" : " " + (long < 1000 ? long + "min" : Math.floor(long / 60) + "h" + (long % 60 ? " " + long % 60 + "min" : "")));
  }
  function reading(r, day) {
    return day + "|" + (r.times ? r.times.from + "-" + r.times.to : "") + "|" + named(r);
  }

  var DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  var NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function dayText(day, year) {
    var d = new Date(day + "T00:00:00Z");
    return DAYS[d.getUTCDay()] + " " + d.getUTCDate() + " " + NAMES[d.getUTCMonth()] + (day.slice(0, 4) === year ? "" : " " + day.slice(0, 4));
  }
  function clock(minutes) {
    function two(n) { return (n < 10 ? "0" : "") + n; }
    return two(Math.floor(minutes / 60) % 24) + ":" + two(minutes % 60);
  }
  /** "dentist · Thu 29 Oct, 14:30–15:30": what Add will save. */
  function said(r, day, year) {
    var when = "all day";
    if (r.times) {
      var over = r.times.to > 1440 ? " – " + DAYS[(new Date(day + "T00:00:00Z").getUTCDay() + 1) % 7] + " " : "–";
      when = clock(r.times.from) + over + clock(r.times.to);
    }
    return named(r) + " · " + dayText(day, year) + ", " + when;
  }

  globalThis.WhenDoWeTyped = { read: read, readEvent: readEvent, reading: reading, said: said, movedTo: movedTo };
  if (typeof document === "undefined") return;

  var form = document.querySelector("[data-add] form");
  if (!form) return;
  var field = form.querySelector("input[name=title]"), day = form.querySelector("input[name=day]");
  var sent = form.querySelector("input[name=read]"), line = form.querySelector("[data-said]");
  var more = form.querySelector("[data-more]");
  form.querySelector("input[name=tzid]").value = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  function say() {
    // The day picked in the calendar, while it is the calendar that shows.
    var on = document.querySelector("[data-view~=calendar]:not([hidden]) [data-pick][aria-current=true]");
    var picked = on ? on.getAttribute("data-pick") : "", text = field.value.trim();
    var r = readEvent(text), year = String(new Date().getFullYear()), saves = picked !== "" && r.sure, words = "";
    day.value = picked;
    sent.value = saves ? reading(r, picked) : "";
    more.hidden = !saves;
    if (saves) words = "Add saves: " + said(r, picked, year);
    else if (picked !== "" && r.times && r.title === "") words = "On " + dayText(picked, year) + ", " + clock(r.times.from) + ".";
    else if (text !== "") words = picked === "" ? "Add opens a form, to choose the day." : "Add opens a form, to check the day and time.";
    else if (picked !== "") words = "On " + dayText(picked, year) + ".";
    if (line.textContent !== words) line.textContent = words;
    // Hours opens at the day picked in Days.
    var hours = document.querySelector("[data-hours]");
    if (hours && on && !on.hasAttribute("data-at")) hours.setAttribute("href", hours.getAttribute("data-hours") + picked);
  }
  field.addEventListener("input", say);
  // After the views' own script, which moves the day picked and the view shown.
  document.addEventListener("click", function (ev) {
    var hour = ev.target.closest("[data-at]");
    if (hour) { field.value = movedTo(field.value, hour.getAttribute("data-at")); field.focus(); }
    if (ev.target.closest("[data-pick], [data-show]")) say();
  });
  window.addEventListener("pageshow", say);
  // Where the style can't say where Hours opens (scroll-initial-target), this does.
  document.querySelectorAll("[data-opens]").forEach(function (el) {
    var box = el.closest(".scroll");
    if (box.scrollTop === 0) box.scrollTop = el.offsetTop;
  });
  say();
})();
</script>`;

/** The script alone, after the views' (views.ts), and for the CSP's list of hashes. */
export function addTypedAssets() {
  return SCRIPT;
}

/** Where Add posts: it saves what the page showed, or answers with the New event form filled in. */
export const ADD_PATH = `${EVENTS_PATH}/new`;

export const ADD_STYLE = html`<style>
  /* rc72 P2, rc79: what it's for, and its two buttons: beside it, or under it on a phone. */
  .start label { display: block; margin-bottom: 4px; }
  .start .pair { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .start input { flex: 1 1 15rem; min-width: 0; font: inherit; padding: .5rem; box-sizing: border-box; }
  .start .two { display: flex; flex: none; gap: 8px; }
  /* A line of it is there before anything is typed, so that what is under it moves little. */
  .start .said { display: flex; flex-wrap: wrap; align-items: center; gap: 0 12px; min-height: 24px; margin: 8px 0 0; color: var(--muted);
    overflow-wrap: anywhere; }
  .start .said button { border: 0; padding: 0; background: none; box-shadow: none; color: var(--fg); font-weight: 400;
    text-decoration: underline; }
  .start .said button[hidden] { display: none; }
</style>`;

/** The field and its buttons. `day`, `m`: the calendar's day picked and its weeks, when it shows. */
export function startForm(input: {
  readonly csrf: string;
  /** Where Ask when posts. */
  readonly ask: string;
  readonly mine: boolean;
  readonly day: string | null;
  readonly m: string | null;
  /** An empty hour tapped in Hours, "14:00": it starts what is typed. */
  readonly at?: string | null;
  /** The day Hours is from, when it is what shows: Add comes back to it. */
  readonly hours?: string | null;
}): Html {
  const { csrf, ask, mine, day, m, at = null, hours = null } = input;
  return html`<div class="start" data-add><form method="post" action="${ask}"><input type="hidden" name="csrf" value="${csrf}" /><input type="hidden" name="day" value="${day ?? ""}" /><input type="hidden" name="m" value="${m ?? ""}" /><input type="hidden" name="read" value="" /><input type="hidden" name="tzid" value="" />${
    mine ? html`<input type="hidden" name="show" value="mine" />` : ""
  }${
    hours === null ? "" : html`<input type="hidden" name="hours" value="${hours}" />`
  }<label for="start-title">What are you planning? <span class="muted">(optional)</span></label><span class="pair"><input id="start-title" name="title" maxlength="200" autocomplete="off"${at === null ? "" : html` value="${at} "`} /><span class="two"><button class="primary" type="submit" formaction="${ADD_PATH}">Add</button><button class="primary" type="submit">Ask when</button></span></span><p class="said"><span aria-live="polite" data-said></span><button type="submit" formaction="${ADD_PATH}" name="more" value="1" data-more hidden>People, repeating and more</button></p></form></div>`;
}
