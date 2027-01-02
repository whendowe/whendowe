// SPDX-License-Identifier: AGPL-3.0-or-later

import { Temporal } from "temporal-polyfill";
import { inRange } from "../events/range.js";
import { type Html, html } from "./layout.js";
import { type Marked, markOf, onPhone } from "./mark.js";

// Views of a page (DESIGN §10 rc65, rc72): a small toggle of icons beside a page's heading,
// plain links to the page in each view, switched in place by a script that keeps the choice on
// this device, per page; and the calendar beside a list of days — a month of weeks drawn by the
// server, whose days, tapped, list their rows under it. And a year of small months (rc76), each
// one link to its month in that calendar.

export const LIST_ICON = html`<svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M7 5h10M7 10h10M7 15h10M3 5h0M3 10h0M3 15h0"/></svg>`;
export const TABLE_ICON = html`<svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><rect x="2.5" y="3.5" width="15" height="13" rx="2"/><path d="M2.5 8.5h15M8 8.5v8M12.5 8.5v8"/></svg>`;
export const CALENDAR_ICON = html`<svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="2.5" y="4" width="15" height="13" rx="2"/><path d="M2.5 8.5h15M6.5 2v4M13.5 2v4"/></svg>`;
export const YEAR_ICON = html`<svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="5.5" height="5.5" rx="1"/><rect x="11.5" y="3" width="5.5" height="5.5" rx="1"/><rect x="3" y="11.5" width="5.5" height="5.5" rx="1"/><rect x="11.5" y="11.5" width="5.5" height="5.5" rx="1"/></svg>`;

/** One icon of a toggle: the view's name, its link, and whether it is the one shown. */
export interface ViewLink {
  readonly view: string;
  readonly name: string;
  readonly icon: Html;
  readonly href: string;
  readonly current: boolean;
}

/** rc65: icons beside the heading, plain links to the page in each view. */
export function viewSwitch(links: readonly ViewLink[]): Html {
  return html`<div class="views" role="group" aria-label="View">${links.map(
    (l) =>
      html`<a href="${l.href}" data-show="${l.view}" aria-current="${String(l.current)}">${l.icon}<span class="vh">${l.name}</span></a>`,
  )}</div>`;
}

/** The toggle's look beside a heading, outside the plan pages (which have their own, rc65). */
export const VIEWS_STYLE = html`<style>
  .titled { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .views { display: flex; flex: 0 0 auto; }
  .views a { display: inline-grid; place-items: center; width: 44px; height: 44px; color: var(--fg); }
  .views svg { box-sizing: border-box; width: 32px; height: 32px; padding: 4px; border: 2px solid var(--edge); border-radius: 8px; }
  .views a[aria-current=true] svg { background: var(--accent); color: var(--on); border-color: var(--fill-edge); }
  .vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
</style>`;

// rc65, rc72: with the script, the icons switch the view in place and this device remembers the
// choice, per page (data-views names it; the answer page's is answerView); a view asked for by
// the link (data-chosen) wins over what is remembered. A part may be in two views (data-view
// names both). A view this page hasn't got (rc76: the year, on one month's page) is remembered
// when its icon is pressed, whose link then leads to it. A day of a calendar, tapped, lists its
// rows under it in place, and a form around it sends which (data-picked). Its rows come into
// view, scrolled only as far as they need and with the day still on the screen where both fit. The
// address then says the view and the day, as their links do, so Back and a reload come to them; not
// without a connection, when only the address the page came from has a copy to come back to. A
// literal inside the html tag, like the plan pages' scripts: no backtick, dollar-brace or backslash.
const VIEW_SCRIPT = html`<script>
(function () {
  "use strict";
  document.querySelectorAll("[data-views]").forEach(function (box) {
    var key = "whendowe." + (box.getAttribute("data-views") || "answerView");
    var field = box.querySelector("input[name=view]");
    var links = box.querySelectorAll("[data-show]");
    var names = [];
    links.forEach(function (a) { names.push(a.getAttribute("data-show")); });
    function has(view) { return box.querySelector("[data-view~='" + view + "']") !== null; }
    function show(view) {
      box.querySelectorAll("[data-view]").forEach(function (el) {
        el.hidden = el.getAttribute("data-view").split(" ").indexOf(view) < 0;
      });
      links.forEach(function (a) {
        a.setAttribute("aria-current", String(a.getAttribute("data-show") === view));
      });
      if (field) field.value = view;
    }
    var tapped = null;
    function say(a) {
      if (navigator.onLine === false) return;
      try { history.replaceState(history.state, "", a.getAttribute("href")); } catch (e) { return; }
    }
    function reveal(a, rows) {
      var at = rows.getBoundingClientRect(), top = 64, low = window.innerHeight - 16, by;
      if (at.top < top) by = at.top - top;
      else {
        by = Math.min(at.bottom - low, a.getBoundingClientRect().top - top);
        by = Math.max(0, by, Math.min(at.bottom, at.top + 120) - low);
      }
      var still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (by !== 0) window.scrollBy({ top: Math.ceil(by), behavior: still ? "auto" : "smooth" });
    }
    links.forEach(function (a) {
      a.addEventListener("click", function (ev) {
        var view = a.getAttribute("data-show");
        if (has(view)) { ev.preventDefault(); show(view); say(view === "calendar" && tapped || a); }
        try { localStorage.setItem(key, view); } catch (e) { return; }
      });
    });
    box.querySelectorAll("[data-pick]").forEach(function (a) {
      a.addEventListener("click", function (ev) {
        var day = a.getAttribute("data-pick");
        var picked = box.querySelector("input[data-picked]");
        ev.preventDefault();
        if (picked) picked.value = day;
        var rows = null;
        box.querySelectorAll("[data-rows]").forEach(function (el) {
          el.hidden = el.getAttribute("data-rows") !== day;
          if (!el.hidden) rows = el;
        });
        box.querySelectorAll("[data-pick]").forEach(function (b) {
          b.setAttribute("aria-current", String(b === a));
        });
        tapped = a;
        say(a);
        if (rows) reveal(a, rows);
      });
    });
    var kept = null;
    try { kept = localStorage.getItem(key); } catch (e) { kept = null; }
    if (!box.hasAttribute("data-chosen") && kept !== null && names.indexOf(kept) >= 0 && has(kept)) show(kept);
  });
})();
</script>`;

/** The view toggles' script, for the pages that have one and the CSP's list of hashes. */
export function viewAssets() {
  return VIEW_SCRIPT;
}

export const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;

export const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** Whether `m` is a month or a day that exists: a link can carry anything. */
export function shows(m: string): boolean {
  try {
    if (MONTH.test(m)) Temporal.PlainDate.from(`${m}-01`, { overflow: "reject" });
    else if (DAY.test(m)) Temporal.PlainDate.from(m, { overflow: "reject" });
    else return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * The page at `path`, in the calendar on the day its reader came from (`referer`, which says it as
 * the calendar's own links do), for a link back to it, or in its hours (rc79); from anywhere else,
 * the page itself.
 */
export function backTo(path: string, referer: string | undefined): string {
  let from: URL;
  try {
    from = new URL(referer ?? "");
  } catch {
    return path;
  }
  const asked = (name: string) => from.searchParams.get(name);
  const [show, m, day] = [asked("show"), asked("m"), asked("day")];
  if (from.pathname !== path || asked("view") !== "calendar") return path;
  // What's on is another page, at home's address (rc62).
  if (show !== null && show !== "mine") return path;
  const to = new URLSearchParams();
  if (show !== null) to.set("show", show);
  to.set("view", "calendar");
  const hours = asked("hours");
  if (hours !== null && DAY.test(hours) && shows(hours) && inRange(hours)) {
    to.set("hours", hours);
    return `${path}?${to.toString()}`;
  }
  if (m !== null && shows(m)) to.set("m", m);
  if (day === null || !DAY.test(day) || !shows(day)) return `${path}?${to.toString()}`;
  to.set("day", day);
  return `${path}?${to.toString()}#cal-day`;
}

/** rc62: how many weeks a calendar shows from a day's week, and how far ‹ and › move. */
const WINDOW_WEEKS = 5;
const STEP_WEEKS = 4;

export interface Shown {
  readonly start: Temporal.PlainDate;
  readonly end: Temporal.PlainDate;
  /** The month drawn, whose other days are dimmed; null for weeks, where none is. */
  readonly month: Temporal.PlainDate | null;
  readonly title: string;
  readonly prev: string;
  readonly next: string;
}

/** The days `m` shows: a month in whole weeks, or WINDOW_WEEKS from a day's Monday (rc62). */
export function shownOf(m: string): Shown {
  if (MONTH.test(m)) {
    const first = Temporal.PlainDate.from(`${m}-01`);
    const last = first.add({ months: 1 }).subtract({ days: 1 });
    return {
      start: first.subtract({ days: first.dayOfWeek - 1 }),
      end: last.add({ days: 7 - last.dayOfWeek }),
      month: first,
      title: `${MONTHS[first.month - 1] ?? ""} ${String(first.year)}`,
      prev: first.subtract({ months: 1 }).toString().slice(0, 7),
      next: first.add({ months: 1 }).toString().slice(0, 7),
    };
  }
  const day = Temporal.PlainDate.from(m);
  const start = day.subtract({ days: day.dayOfWeek - 1 });
  const end = start.add({ days: WINDOW_WEEKS * 7 - 1 });
  const name = (d: Temporal.PlainDate) => MONTHS[d.month - 1] ?? "";
  return {
    start,
    end,
    month: null,
    title:
      start.month === end.month
        ? `${name(start)} ${String(start.year)}`
        : start.year === end.year
          ? `${name(start)} – ${name(end)} ${String(end.year)}`
          : `${name(start)} ${String(start.year)} – ${name(end)} ${String(end.year)}`,
    prev: start.subtract({ weeks: STEP_WEEKS }).toString(),
    next: start.add({ weeks: STEP_WEEKS }).toString(),
  };
}

/**
 * What a day of a calendar carries (rc72): a dot in a colour, or an option's letter; and its
 * name, shown beside it where there is room (rc75). With `off`, it isn't on: its name is struck
 * through, its dot is an outline, and `off` says why, "(cancelled)", in what the day is called.
 */
export type Mark = { readonly name?: string; readonly off?: string } & (
  | {
      readonly kind: "dot";
      readonly colour: string | null;
      readonly dim?: boolean;
      /** rc84: in a ring, in the dot's place. */
      readonly emoji?: string | null;
    }
  | { readonly kind: "letter"; readonly letter: string }
);

/** A day with something on it: its marks, its heading and what it is called, and its rows. */
export interface CalendarDay {
  readonly marks: readonly Mark[];
  readonly label: string;
  readonly heading: Html;
  readonly rows: readonly Html[];
}

/** Marks drawn on a day before "+2" says how many more (rc72). */
const MAX_MARKS = 3;

const kindOf = (m: Mark) => (m.kind === "letter" ? "letter" : m.emoji == null ? "dot" : "emoji");

function mark(m: Mark, only: Marked["only"]): Html {
  // A phone has no names on its days.
  const name =
    m.name === undefined || only === "wd-narrow"
      ? ""
      : m.off === undefined
        ? html`<span class="nm">${m.name}</span>`
        : html`<s class="nm">${m.name}</s>`;
  return m.kind === "dot"
    ? html`${markOf({ emoji: m.emoji ?? null, colour: m.colour, dim: m.dim === true, off: m.off !== undefined, only })}${name}`
    : html`<i class="lt${only === undefined ? "" : ` ${only}`}">${m.letter}</i>${name}`;
}

/** A day's marks, and how many more there are: fewer on a phone, where they don't all fit (rc84). */
function marksOf(marks: readonly Mark[]): Html {
  const phone = onPhone(marks.map(kindOf), MAX_MARKS);
  const wide = Math.min(marks.length, MAX_MARKS);
  const more = (n: number, cls: string) =>
    n === 0 ? "" : html`<span class="more${cls}">+${String(n)}</span>`;
  return html`${marks.map((m, i) =>
    i < MAX_MARKS
      ? mark(m, phone.includes(i) ? undefined : "wd-wide")
      : phone.includes(i)
        ? mark(m, "wd-narrow")
        : "",
  )}${
    phone.length === wide
      ? more(marks.length - wide, "")
      : html`${more(marks.length - phone.length, " wd-narrow")}${more(marks.length - wide, " wd-wide")}`
  }`;
}

/** When something is, as far as a day of a calendar says it. */
interface OnDay {
  readonly allDay: boolean;
  readonly startLocal: string;
  readonly endLocal: string;
}

/** "until 00:30": what began before `day` and ends on it. Null on any other day, and all day. */
export function untilOn(when: OnDay, day: string): string | null {
  const ends = when.startLocal.slice(0, 10) < day && when.endLocal.slice(0, 10) === day;
  return when.allDay || !ends ? null : `until ${when.endLocal.slice(11, 16)}`;
}

/**
 * A name as a day has it (rc75): "19:00 Game night", its start on its own clock, as on its row.
 * All day has no time, and a time of several days has its start on its first and its end on its
 * last: "until 00:30 Game night". One on another clock than the page's says where that is (rc73):
 * "10:00 (New York) Call".
 */
export function timedName(
  when: OnDay,
  day: string,
  name: string,
  place: string | null = null,
): string {
  const at =
    when.allDay || when.startLocal.slice(0, 10) !== day
      ? untilOn(when, day)
      : when.startLocal.slice(11, 16);
  return at === null ? name : `${at}${place === null ? "" : ` (${place})`} ${name}`;
}

/**
 * What a day is called with its names (rc75), at every width: "Friday 30 October: 19:00 Tea,
 * 20:00 Social and 2 more" — those its marks show. What's on's script writes it again the same way.
 */
export function dayCalled(date: string, marks: readonly Mark[]): string {
  const names = marks
    .slice(0, MAX_MARKS)
    .flatMap((m) => (m.name === undefined ? [] : [`${m.name} ${m.off ?? ""}`.trim()]));
  const more = marks.length - MAX_MARKS;
  if (names.length === 0) return date;
  return `${date}: ${names.join(", ")}${more > 0 ? ` and ${String(more)} more` : ""}`;
}

/**
 * A calendar beside a list (rc72): a month of weeks, Monday first, as `m` says (shownOf), with
 * ‹ › as links. A day with something on it is a link to the page with that day picked, whose
 * rows are listed under the calendar; the script lists them in place. Days gone are muted.
 * With `reach`, the first and last day the page can show, ‹ › go no further than those.
 * With `byMonth`, ‹ › go to a whole month, from weeks too: those before and after what is shown.
 * With `roomy`, a wide screen has names on the days and the day picked beside the month (rc75).
 * With `empty`, what a day is called and headed with nothing on it, such a day can be picked too
 * (rc79): what is typed above goes on it.
 */
export function monthCalendar(input: {
  readonly m: string;
  readonly today: string;
  readonly days: ReadonlyMap<string, CalendarDay>;
  readonly picked: string | null;
  readonly href: (m: string, day: string | null) => string;
  readonly reach?: { readonly first: string; readonly last: string };
  readonly byMonth?: boolean;
  readonly roomy?: boolean;
  readonly empty?: (day: string) => { readonly label: string; readonly heading: Html };
}): Html {
  const shown = shownOf(input.m);
  const { reach } = input;
  const before = reach === undefined || shown.start.toString() > reach.first;
  const after = reach === undefined || shown.end.toString() < reach.last;
  const weeks: Html[] = [];
  const listed: Html[] = [];
  for (let w = shown.start; Temporal.PlainDate.compare(w, shown.end) <= 0; w = w.add({ days: 7 })) {
    const cells: Html[] = [];
    for (let k = 0; k < 7; k++) {
      const d = w.add({ days: k });
      const key = d.toString();
      const out =
        key < input.today || (shown.month !== null && d.month !== shown.month.month) ? " out" : "";
      const cls = `d${out}${key === input.today ? " today" : ""}`;
      const on = input.days.get(key);
      const link = html`href="${input.href(input.m, key)}#cal-day" data-pick="${key}" aria-current="${String(key === input.picked)}"`;
      const hidden = key === input.picked ? "" : html` hidden`;
      if (on === undefined && input.empty !== undefined) {
        const { label, heading } = input.empty(key);
        cells.push(
          html`<a class="${cls}" ${link} aria-label="${label}"><b>${String(d.day)}</b></a>`,
        );
        listed.push(
          html`<section data-rows="${key}"${hidden}><h2 class="day">${heading}</h2><p class="muted">Nothing on this day. Type above to add something.</p></section>`,
        );
        continue;
      }
      if (on === undefined) {
        cells.push(html`<span class="${cls}"><b>${String(d.day)}</b></span>`);
        continue;
      }
      cells.push(
        html`<a class="${cls}" ${link} aria-label="${on.label}"><b>${String(d.day)}</b><span class="marks">${marksOf(on.marks)}</span></a>`,
      );
      listed.push(
        html`<section data-rows="${key}"${hidden}><h2 class="day">${on.heading}</h2><ul class="one">${on.rows}</ul></section>`,
      );
    }
    weeks.push(html`<div class="wkrow">${cells}</div>`);
  }
  const picked =
    input.picked !== null &&
    (input.days.has(input.picked) ||
      (input.empty !== undefined &&
        input.picked >= shown.start.toString() &&
        input.picked <= shown.end.toString()));
  const weekly = shown.month === null && input.byMonth !== true;
  const later = weekly ? "Later weeks" : "Later month";
  const earlier = weekly ? "Earlier weeks" : "Earlier month";
  // From weeks to the month the day beside them is in: the first with days not shown yet.
  const byMonth = shown.month === null && input.byMonth === true;
  const monthOf = (d: Temporal.PlainDate) => d.toString().slice(0, 7);
  const prev = byMonth ? monthOf(shown.start.subtract({ days: 1 })) : shown.prev;
  const next = byMonth ? monthOf(shown.end.add({ days: 1 })) : shown.next;
  const drawn = html`<div class="cal"><p class="calnav">${before ? html`<a href="${input.href(prev, null)}" aria-label="${earlier}">‹</a>` : html`<span></span>`}<strong>${shown.title}</strong>${after ? html`<a href="${input.href(next, null)}" aria-label="${later}">›</a>` : html`<span></span>`}</p>
<div class="wkrow head">${["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((x) => html`<span>${x}</span>`)}</div>
${weeks}</div>
<div id="cal-day"><p class="muted" data-rows=""${picked ? html` hidden` : ""}>Tap a day to see what's on it${input.empty === undefined ? "" : ", or to add something"}.</p>${listed}</div>`;
  return input.roomy === true ? html`<div class="calbox">${drawn}</div>` : drawn;
}

/** The calendar's look (rc72): the Ask calendar's grid (rc46), its days as links. */
export const CALENDAR_STYLE = html`<style>
  .cal { display: grid; gap: 4px; margin: 8px 0 0; }
  .cal .calnav { display: flex; justify-content: space-between; align-items: center; margin: 0; }
  .cal .calnav a { display: inline-grid; place-items: center; min-width: 44px; min-height: 44px; font-size: 1.25rem; color: var(--fg); text-decoration: none; }
  .cal .calnav span { width: 44px; height: 44px; }
  .cal .wkrow { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 4px; }
  .cal .wkrow.head span { font-size: 10px; font-weight: 600; letter-spacing: .12em; text-transform: uppercase; line-height: 16px;
    color: var(--muted); text-align: center; }
  .cal .d { display: flex; flex-direction: column; align-items: center; gap: 2px; box-sizing: border-box; min-height: 48px; padding: 4px 0;
    border-bottom: 1px solid var(--line); color: inherit; text-decoration: none; }
  .cal .d b { font-weight: 400; font-size: 14px; line-height: 18px; font-variant-numeric: tabular-nums; }
  .cal a.d b { font-weight: 700; }
  .cal a.d:not(:has(.marks)) b { font-weight: 400; }
  .cal .d.out { border-bottom-style: dashed; color: var(--muted); }
  .cal .d.today b { outline: 2px solid var(--fg); outline-offset: 1px; border-radius: 4px; padding: 0 3px; }
  .cal a.d[aria-current=true] { background: color-mix(in srgb, var(--accent) 16%, transparent); border-radius: 6px; }
  .cal .marks { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 2px; line-height: 14px; }
  .cal .dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: var(--fc, var(--fg)); }
  .cal .dot.dim { opacity: .5; }
  .cal .dot.off { box-sizing: border-box; border: 1.5px solid var(--fc, var(--fg)); background: none; }
  .cal .lt { display: inline-grid; place-items: center; box-sizing: border-box; width: 14px; height: 14px; border: 1.5px solid var(--fg);
    border-radius: 4px; font-family: var(--display); font-style: normal; font-weight: 700; font-size: 9px; line-height: 1; }
  .cal .more { font-size: 10px; color: var(--muted); }
  /* rc84: an emoji in its ring (mark.ts): two fit on a phone's day, whatever its width. */
  .cal .d { container-type: inline-size; }
  .cal .marks .mk { width: min(22px, round(down, 50cqi - 1px, 1px)); height: min(22px, round(down, 50cqi - 1px, 1px)); margin: 0; vertical-align: 0; }
  .cal .more.wd-narrow { font-size: 12px; font-weight: 600; }
  @media (width < 60rem) { .cal:has(.marks .mk) .d { min-height: 52px; } }
  #cal-day { scroll-margin-top: 4rem; }
  #cal-day > p { margin: 16px 0 0; }
  .cal .nm { display: none; }
  /* rc75 (DESIGN §10 *Room on a wide screen*): the calendar grows out of its page's column, the
     same to both sides, so nothing else on the page moves; the day picked, a column as wide as a
     phone's page, is beside the month; and a day's marks have their names. */
  @media (width >= 60rem) {
    .calbox { display: grid; grid-template-columns: minmax(0, 1fr) 22rem; gap: 32px; align-items: start;
      margin: 16px calc((100% - min(68rem, 100vw - 2.5rem)) / 2); }
    .calbox #cal-day { overflow-wrap: anywhere; }
    .calbox #cal-day h2.day { margin-top: 12px; }
    .calbox .wkrow.head span { text-align: left; padding-left: 6px; }
    .calbox .d { align-items: stretch; min-height: 92px; padding: 6px; }
    .calbox .d b { align-self: flex-start; }
    .calbox .marks { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: start; gap: 2px 4px; line-height: 16px; }
    .calbox .marks .dot { margin-top: 4px; }
    .calbox .marks .lt { margin-top: 1px; }
    .calbox .marks .mk { width: 18px; height: 18px; font-size: 10px; }
    .calbox .marks:has(.mk:not(.wd-narrow)) { line-height: 18px; }
    .calbox .marks:has(.mk:not(.wd-narrow)) .dot { justify-self: center; margin-top: 5px; }
    .calbox .marks:has(.mk:not(.wd-narrow)) .lt { justify-self: center; margin-top: 2px; }
    .calbox .nm { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden;
      overflow-wrap: break-word; font-size: 12px; }
    .calbox .dot.dim + .nm { color: var(--muted); }
    .calbox .more { grid-column: 1 / -1; font-size: 12px; }
    /* The question's page has a heading that stays at the top: nothing shows past its sides. */
    .pl:has(.calbox) > .head::before { content: ""; position: absolute; inset: 0; pointer-events: none;
      box-shadow: 0 0 0 100vmax var(--paper); clip-path: inset(0 -100vmax); }
  }
</style>`;

/**
 * Twelve small months from this one (rc76), for a calendar's page: the days with something on
 * filled in, those before today muted. A month is one link, to itself in Calendar. It says its
 * name and how many days are marked; the days themselves are a picture of that, too small to tap,
 * and are not read out.
 */
export function yearCalendar(input: {
  readonly today: string;
  /** Whether each day has something on it, from the first of this month. */
  readonly marked: readonly boolean[];
  readonly href: (month: string) => string;
  /** This instance has a Google client: say that its busy times aren't in this view. */
  readonly google: boolean;
}): Html {
  const first = Temporal.PlainDate.from(`${input.today.slice(0, 7)}-01`);
  const months: Html[] = [];
  let before = 0;
  for (let n = 0; n < 12; n++) {
    const month = first.add({ months: n });
    const key = month.toString().slice(0, 7);
    const on = input.marked.slice(before, before + month.daysInMonth);
    before += month.daysInMonth;
    const count = on.filter((x) => x).length;
    const days = on.map((x, i) => {
      const day = `${key}-${String(i + 1).padStart(2, "0")}`;
      const cls = `${x ? " on" : ""}${day < input.today ? " gone" : day === input.today ? " now" : ""}`;
      // The first is under its weekday, Monday first, and the rest follow it.
      const start = i === 0 ? html` style="grid-column:${month.dayOfWeek}"` : "";
      return html`<i${cls === "" ? "" : html` class="${cls.trim()}"`}${start}>${i + 1}</i>`;
    });
    months.push(
      html`<li><a href="${input.href(key)}"><strong>${MONTHS[month.month - 1] ?? ""} ${month.year}<span class="vh">,</span></strong> <span class="many">${
        count === 0
          ? "nothing on"
          : html`${count === 1 ? "1 day" : `${count} days`}<span class="vh"> with something on</span>`
      }</span><span class="ds" aria-hidden="true">${days}</span></a></li>`,
    );
  }
  return html`<p class="muted">The days with something on are filled in. Tap a month to open it.${
    input.google ? html` Your Google busy times aren't counted here.` : ""
  }</p><ul class="year">${months}</ul>`;
}

/**
 * The year's look (rc76): two months abreast, and four from where wide starts, out of the page's
 * column as its calendar is (rc75). Letters grow with the reader's own size, but never past what
 * the month's width holds (cqi), so there are two abreast on a phone at any size of text. A day
 * with something on is a filled box, and one gone by an outlined one: never a colour alone.
 */
export const YEAR_STYLE = html`<style>
  .year { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; list-style: none; margin: 16px 0; padding: 0; }
  .year li { container-type: inline-size; }
  .year a { display: block; box-sizing: border-box; height: 100%; padding: 8px; border: 1px solid var(--line); border-radius: 12px;
    text-decoration: none; }
  .year a:hover { border-color: var(--edge); }
  .year strong { display: block; font-family: var(--display); font-size: min(1rem, 14cqi); line-height: 1.25; text-decoration: underline 1px;
    text-underline-offset: 3px; }
  .year .many { display: block; font-size: min(.875rem, 14cqi); line-height: 1.5; color: var(--muted); }
  /* Days a whole number of pixels wide, so their boxes are sharp: the width less its padding, border and gaps. */
  .year .ds { display: grid; grid-template-columns: repeat(7, round(down, (100cqi - 24px) / 7, 1px)); gap: 2px 1px; margin-top: 4px; }
  .year i { box-sizing: border-box; border: 1px solid transparent; border-radius: 5px; font-style: normal; font-size: min(.75rem, 6.5cqi);
    line-height: 20px; text-align: center; font-variant-numeric: tabular-nums; }
  .year .on { background: var(--fg); color: var(--paper); font-weight: 700; }
  .year .gone { color: var(--muted); }
  .year .on.gone { background: none; border-color: var(--muted); }
  .year .now { outline: 2px solid var(--fg); outline-offset: 1px; }
  @media (width >= 60rem) {
    .year { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 20px; margin: 16px calc((100% - min(68rem, 100vw - 2.5rem)) / 2); }
  }
</style>`;
