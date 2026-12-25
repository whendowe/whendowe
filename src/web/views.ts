// SPDX-License-Identifier: AGPL-3.0-or-later
import { Temporal } from "temporal-polyfill";
import { type Html, html } from "./layout.js";

// Views of a page (DESIGN §10 rc65, rc72): a small toggle of icons beside a page's heading,
// plain links to the page in each view, switched in place by a script that keeps the choice on
// this device, per page; and the calendar beside a list of days — a month of weeks drawn by the
// server, whose days, tapped, list their rows under it.

export const LIST_ICON = html`<svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M7 5h10M7 10h10M7 15h10M3 5h0M3 10h0M3 15h0"/></svg>`;
export const TABLE_ICON = html`<svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><rect x="2.5" y="3.5" width="15" height="13" rx="2"/><path d="M2.5 8.5h15M8 8.5v8M12.5 8.5v8"/></svg>`;
export const CALENDAR_ICON = html`<svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="2.5" y="4" width="15" height="13" rx="2"/><path d="M2.5 8.5h15M6.5 2v4M13.5 2v4"/></svg>`;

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
// names both). A day of a calendar, tapped, lists its
// rows under it in place, and a form around it sends which (data-picked). A literal inside the
// html tag, like the plan pages' scripts: no backtick, dollar-brace or backslash.
const VIEW_SCRIPT = html`<script>
(function () {
  "use strict";
  document.querySelectorAll("[data-views]").forEach(function (box) {
    var key = "whendowe." + (box.getAttribute("data-views") || "answerView");
    var field = box.querySelector("input[name=view]");
    var links = box.querySelectorAll("[data-show]");
    var names = [];
    links.forEach(function (a) { names.push(a.getAttribute("data-show")); });
    function show(view) {
      box.querySelectorAll("[data-view]").forEach(function (el) {
        el.hidden = el.getAttribute("data-view").split(" ").indexOf(view) < 0;
      });
      links.forEach(function (a) {
        a.setAttribute("aria-current", String(a.getAttribute("data-show") === view));
      });
      if (field) field.value = view;
    }
    links.forEach(function (a) {
      a.addEventListener("click", function (ev) {
        var view = a.getAttribute("data-show");
        ev.preventDefault();
        show(view);
        try { localStorage.setItem(key, view); } catch (e) { return; }
      });
    });
    box.querySelectorAll("[data-pick]").forEach(function (a) {
      a.addEventListener("click", function (ev) {
        var day = a.getAttribute("data-pick");
        var picked = box.querySelector("input[data-picked]");
        ev.preventDefault();
        if (picked) picked.value = day;
        box.querySelectorAll("[data-rows]").forEach(function (el) {
          el.hidden = el.getAttribute("data-rows") !== day;
        });
        box.querySelectorAll("[data-pick]").forEach(function (b) {
          b.setAttribute("aria-current", String(b === a));
        });
      });
    });
    var kept = null;
    try { kept = localStorage.getItem(key); } catch (e) { kept = null; }
    if (!box.hasAttribute("data-chosen") && kept !== null && names.indexOf(kept) >= 0) show(kept);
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
 * name, shown beside it where there is room (rc75).
 */
export type Mark = { readonly name?: string } & (
  | { readonly kind: "dot"; readonly colour: string | null; readonly dim?: boolean }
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

function mark(m: Mark): Html {
  const name = m.name === undefined ? "" : html`<span class="nm">${m.name}</span>`;
  return m.kind === "dot"
    ? html`<i class="dot${m.colour === null ? "" : ` fc-${m.colour}`}${m.dim === true ? " dim" : ""}"></i>${name}`
    : html`<i class="lt">${m.letter}</i>${name}`;
}

/**
 * A name as a day has it (rc75): "19:00 Game night", its start on its own clock, as on its row.
 * All day has no time, and a time of several days has it on its first.
 */
export function timedName(
  when: { readonly allDay: boolean; readonly startLocal: string },
  day: string,
  name: string,
): string {
  if (when.allDay || when.startLocal.slice(0, 10) !== day) return name;
  return `${when.startLocal.slice(11, 16)} ${name}`;
}

/**
 * What a day is called with its names (rc75), at every width: "Friday 30 October: 19:00 Tea,
 * 20:00 Social and 2 more" — those its marks show. What's on's script writes it again the same way.
 */
export function dayCalled(date: string, marks: readonly Mark[]): string {
  const names = marks.slice(0, MAX_MARKS).flatMap((m) => (m.name === undefined ? [] : [m.name]));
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
      if (on === undefined) {
        cells.push(html`<span class="${cls}"><b>${String(d.day)}</b></span>`);
        continue;
      }
      const more = on.marks.length - MAX_MARKS;
      cells.push(
        html`<a class="${cls}" href="${input.href(input.m, key)}#cal-day" data-pick="${key}" aria-current="${String(key === input.picked)}" aria-label="${on.label}"><b>${String(d.day)}</b><span class="marks">${on.marks.slice(0, MAX_MARKS).map(mark)}${more > 0 ? html`<span class="more">+${String(more)}</span>` : ""}</span></a>`,
      );
      listed.push(
        html`<section data-rows="${key}"${key === input.picked ? "" : html` hidden`}><h2 class="day">${on.heading}</h2><ul class="one">${on.rows}</ul></section>`,
      );
    }
    weeks.push(html`<div class="wkrow">${cells}</div>`);
  }
  const picked = input.picked !== null && input.days.has(input.picked);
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
<div id="cal-day"><p class="muted" data-rows=""${picked ? html` hidden` : ""}>Tap a day to see what's on it.</p>${listed}</div>`;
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
  .cal .d.out { border-bottom-style: dashed; color: var(--muted); }
  .cal .d.today b { outline: 2px solid var(--fg); outline-offset: 1px; border-radius: 4px; padding: 0 3px; }
  .cal a.d[aria-current=true] { background: color-mix(in srgb, var(--accent) 16%, transparent); border-radius: 6px; }
  .cal .marks { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 2px; line-height: 14px; }
  .cal .dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: var(--fc, var(--fg)); }
  .cal .dot.dim { opacity: .5; }
  .cal .lt { display: inline-grid; place-items: center; box-sizing: border-box; width: 14px; height: 14px; border: 1.5px solid var(--fg);
    border-radius: 4px; font-family: var(--display); font-style: normal; font-weight: 700; font-size: 9px; line-height: 1; }
  .cal .more { font-size: 10px; color: var(--muted); }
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
    .calbox .nm { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden;
      overflow-wrap: break-word; font-size: 12px; }
    .calbox .dot.dim + .nm { color: var(--muted); }
    .calbox .more { grid-column: 1 / -1; font-size: 12px; }
    /* The question's page has a heading that stays at the top: nothing shows past its sides. */
    .pl:has(.calbox) > .head::before { content: ""; position: absolute; inset: 0; pointer-events: none;
      box-shadow: 0 0 0 100vmax var(--paper); clip-path: inset(0 -100vmax); }
  }
</style>`;
