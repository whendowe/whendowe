// SPDX-License-Identifier: AGPL-3.0-or-later
import { type InstantOf, instants, wallMs } from "../events/day-list.js";
import { readable } from "../events/range.js";
import { whenText } from "../plans/weeks.js";
import { type Html, html } from "./layout.js";

// Whose clock (DESIGN §10 rc73). Times are written on the event's own clock, and a page of them
// names its zone once: "Times are in Prague". Each timed one also carries its instants with the
// offset its clock has then, worked out here, on the server. The page's script compares those
// with this device's clock, instant by instant, never by a zone's name: where they agree at every
// time shown, the line goes; where any differs, the reader's own time is written beside each.
// The reader's zone is only read in the page. Nothing here sends or stores it.
//
// A list of events in several zones is on the clock most of yours are on (listClock): the line
// names that one, and a time on another clock names its own beside it (data-apart). Each of those
// is compared by itself, so a meeting in New York puts nothing beside a dinner in Prague.
//
// The script needs nothing but the page, so a copy kept for reading offline (offline.ts) does the
// same. It only adds words after a time, never inside a button.
//
// Like the other pages' scripts, a literal inside the html tag: no backtick, dollar-brace or
// backslash. Its pure logic is published as globalThis.WhenDoWeClock for unit tests.
const SCRIPT = html`<script>
(function () {
  "use strict";
  var DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  /** "2026-12-29T19:00+01:00": the instant, and its clock's minutes ahead of UTC; or null. */
  function read(text) {
    var ms = Date.parse(text), at = /([+-])([0-9]{2}):([0-9]{2})$/.exec(text);
    if (isNaN(ms) || !at) return null;
    var minutes = Number(at[2]) * 60 + Number(at[3]);
    return { ms: ms, ahead: at[1] === "-" ? -minutes : minutes };
  }
  /** Whether the reader's clock, ahead(ms) minutes ahead of UTC, shows the same at both ends. */
  function agrees(a, z, ahead) {
    return ahead(a.ms) === a.ahead && ahead(z.ms) === z.ahead;
  }
  function wall(ms, minutes) {
    var d = new Date(ms + minutes * 60000), iso = d.toISOString();
    return { day: DAYS[d.getUTCDay()] + " " + d.getUTCDate() + " " + MONTHS[d.getUTCMonth()], date: iso.slice(0, 10), time: iso.slice(11, 16) };
  }
  /** The same span on the reader's clock, as the pages write one; its day only when it differs. */
  function yours(a, z, ahead) {
    var s = wall(a.ms, ahead(a.ms)), e = wall(z.ms, ahead(z.ms));
    if (s.date !== e.date) return s.day + " " + s.time + " – " + e.day + " " + e.time;
    var times = s.time + "–" + e.time;
    var same = wall(a.ms, a.ahead).date === s.date && wall(z.ms, z.ahead).date === s.date;
    return same ? times : s.day + ", " + times;
  }

  globalThis.WhenDoWeClock = { read: read, agrees: agrees, yours: yours };
  if (typeof document === "undefined") return;

  function ahead(ms) { return -new Date(ms).getTimezoneOffset(); }
  function say() {
    var times = [];
    document.querySelectorAll("time[data-until]").forEach(function (el) {
      var a = read(el.getAttribute("datetime")), z = read(el.getAttribute("data-until"));
      if (a && z) times.push({ el: el, a: a, z: z });
    });
    function apart(t) { return t.el.hasAttribute("data-apart"); }
    var same = times.every(function (t) { return apart(t) || agrees(t.a, t.z, ahead); });
    var line = document.querySelector("[data-clock]");
    if (same && line) line.hidden = true;
    times.forEach(function (t) {
      if (t.el.hasAttribute("data-start-only")) return;
      if (apart(t) ? agrees(t.a, t.z, ahead) : same) return;
      var own = document.createElement("span");
      own.className = "wd-yours";
      own.textContent = " · " + yours(t.a, t.z, ahead) + " for you";
      t.el.after(own);
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", say);
  else say();
})();
</script>`;

/** The script alone, for the CSP's list of hashes. */
export function clockAssets() {
  return SCRIPT;
}

const STYLE = html`<style>.wd-yours { color: var(--muted); font-weight: 400; }</style>`;

/** A time as its page writes it, and the zone it is written in; an all-day one has none. */
export interface Zoned {
  readonly allDay: boolean;
  readonly startLocal: string;
  readonly endLocal: string;
  readonly tzid: string | null;
}

/** The zones a page's times are in: none when every one is all-day. */
export function zonesOf(times: readonly Zoned[]): string[] {
  return [...new Set(times.flatMap((e) => (e.allDay || e.tzid === null ? [] : [e.tzid])))];
}

/** "Prague" for Europe/Prague, "Buenos Aires"; Etc/GMT-2, whose sign is the wrong way round, "UTC+2". */
export function zonePlace(tzid: string): string {
  const fixed = /^Etc\/GMT([+-])(\d+)$/.exec(tzid);
  if (fixed !== null) return `UTC${fixed[1] === "-" ? "+" : "-"}${fixed[2] ?? ""}`;
  return (tzid.split("/").at(-1) ?? tzid).replaceAll("_", " ");
}

/**
 * Null for a time no clock can show, as one stored before events/range.ts refused such years: its
 * page still opens, so that it can be corrected, and the time stands as it is written.
 */
function instant(local: string, tzid: string, at: InstantOf = instants()): string | null {
  try {
    const minutes = Math.round((wallMs(local) - at(local, tzid)) / 60_000);
    if (Number.isNaN(minutes)) return null;
    const two = (n: number) => String(n).padStart(2, "0");
    const ahead = Math.abs(minutes);
    return `${local.slice(0, 16)}${minutes < 0 ? "-" : "+"}${two(Math.floor(ahead / 60))}:${two(ahead % 60)}`;
  } catch {
    return null;
  }
}

/**
 * When, as whenText writes it, with its instants for the script. `named`: the page's times are
 * in several zones, so no one line would be true and each time says its own. Given `today`, a day
 * of another year says it (rc78).
 */
export function whenTime(e: Zoned, named = false, today?: string): Html | string {
  const text = whenText(e, today);
  if (e.allDay || e.tzid === null) return text;
  const start = instant(e.startLocal, e.tzid);
  const end = instant(e.endLocal, e.tzid);
  if (start === null || end === null) return text;
  return html`<time datetime="${start}" data-until="${end}">${text}</time>${named ? ` (${zonePlace(e.tzid)} time)` : ""}`;
}

/** Its start alone, where there is room for no more: it counts for the line, and stays as it is. */
export function startTime(e: Zoned, clock?: InstantOf): Html | string {
  if (e.allDay || e.tzid === null) return "";
  const at = instant(e.startLocal, e.tzid, clock);
  if (at === null) return e.startLocal.slice(11, 16);
  return html`<time datetime="${at}" data-until="${at}" data-start-only>${e.startLocal.slice(11, 16)}</time>`;
}

/** The page's one line and its script, once; nothing on a page whose times are all all-day. */
export function clockLine(times: readonly Zoned[]): Html | "" {
  const [zone, ...more] = zonesOf(times);
  if (zone === undefined) return "";
  return html`${STYLE}${more.length > 0 ? "" : html`<p class="small muted" data-clock>Times are in ${zonePlace(zone)}.</p>`}${SCRIPT}`;
}

/** The clock a list of events is on, and whether any of its times is on another. */
export interface ListClock {
  readonly zone: string | null;
  readonly mixed: boolean;
  readonly at: InstantOf;
}

/**
 * The zone most of the times in the first of `lists` are in, or if none of those has a zone, in
 * the next: yours before what you follow, so that every view of a page is on the same clock.
 */
export function listClock(at: InstantOf, ...lists: readonly (readonly Zoned[])[]): ListClock {
  const zones = lists.map((times) => {
    const count = new Map<string, number>();
    for (const e of times)
      if (!e.allDay && e.tzid !== null) count.set(e.tzid, (count.get(e.tzid) ?? 0) + 1);
    return [...count].sort(([, a], [, b]) => b - a)[0]?.[0] ?? null;
  });
  const zone = zones.find((z) => z !== null) ?? null;
  const clock = { zone, mixed: false, at };
  const mixed = lists.some((l) => l.some((e) => readable(e) && placeApart(e, clock) !== null));
  return { ...clock, mixed };
}

/** Where a time's clock is, "New York", when it doesn't show what the list's does then; or null. */
export function placeApart(e: Zoned, clock: ListClock): string | null {
  const { zone, at } = clock;
  if (e.allDay || e.tzid === null || zone === null || e.tzid === zone) return null;
  const { tzid } = e;
  const same = (local: string) => instant(local, tzid, at) === instant(local, zone, at);
  return same(e.startLocal) && same(e.endLocal) ? null : zonePlace(tzid);
}

/** A time in a list, in the list's words, with its instants; on another clock, it names its own. */
export function timeIn(e: Zoned, text: string, clock: ListClock): Html | string {
  if (e.allDay || e.tzid === null) return text;
  const start = instant(e.startLocal, e.tzid, clock.at);
  const end = instant(e.endLocal, e.tzid, clock.at);
  if (start === null || end === null) return text;
  const place = placeApart(e, clock);
  return html`<time datetime="${start}" data-until="${end}"${place === null ? "" : " data-apart"}>${text}${place === null ? "" : ` (${place} time)`}</time>`;
}

/** The list's one line and the script, once; nothing for a list whose times have no zone. */
export function listClockLine(clock: ListClock): Html | "" {
  if (clock.zone === null) return "";
  return html`${STYLE}<p class="small muted" data-clock>Times are in ${zonePlace(clock.zone)}${clock.mixed ? ", unless one says otherwise" : ""}.</p>${SCRIPT}`;
}
