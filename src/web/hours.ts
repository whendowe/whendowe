// SPDX-License-Identifier: AGPL-3.0-or-later

import { type Dated, type InstantOf, plusDays, wallMs } from "../events/day-list.js";
import { type Above, type Block, type Column, hourGrid, opensAt } from "../events/hour-grid.js";
import { inRange } from "../events/range.js";
import { dayLabel, weekStart } from "../plans/weeks.js";
import { type Html, html } from "./layout.js";
import { markOf } from "./mark.js";
import { DAY, shows, untilOn } from "./views.js";
import { type ListClock, placeApart, startTime } from "./whose-clock.js";

// Hours, beside the month (DESIGN §10 rc79): the calendar of Your events as an hour grid, its
// places worked out by events/hour-grid.ts. Drawn by the server, and right without a script: four
// days where there is little room and their whole week where there is (rc75), each drawn on its
// own, as only one thing and a number fit beside each other in a phone's day, and the page's style shows the one.
// An empty hour is a link to the page with that hour in the field above; add-typed.ts puts it
// there in place. Every time is drawn by the page's clock; one on another clock says its own.

/** Something in the grid: how it is drawn, and where its link goes. */
export interface HourItem {
  readonly when: Dated;
  readonly href: string;
  readonly name: string;
  /** Yours; one you may go to; an option of a question; something on, from a calendar. */
  readonly kind: "own" | "maybe" | "opt" | "on";
  /** Yours, and on: where not all fit beside each other, it comes before the others. */
  readonly first: boolean;
  readonly letter?: string;
  /** rc84: its mark's, before its name. */
  readonly emoji?: string | null;
  readonly colour?: string;
  /** Why it isn't on, "(cancelled)": its name is struck through. */
  readonly off?: string;
  /** What more its row says, for a screen reader: what it clashes with. */
  readonly more?: string;
  /** For something on: what the page's script compares with Google's busy times (rc58). */
  readonly on?: {
    readonly start: string;
    readonly end: string;
    readonly clash: boolean;
    readonly going: boolean;
  };
  /** "19:00–21:00", and with its dates, for one that is above the hours. */
  readonly times: string;
  readonly dates: string;
}

const PHONE = { days: 4, abreast: 1, unit: "days", at: "wd-narrow" } as const;
const WIDE = { days: 7, abreast: 3, unit: "week", at: "wd-wide" } as const;
type Width = typeof PHONE | typeof WIDE;

/** The day a link asks Hours for, or null when it asks for none that can be shown. */
export const hoursFrom = (asked: string | null | undefined): string | null =>
  asked != null && DAY.test(asked) && shows(asked) && inRange(asked) ? asked : null;

/** An hour's time, "14:00", from a link's `at`; anything else is null. */
export const hourAsked = (at: string | null | undefined): string | null =>
  at != null && /^([01]\d|2[0-3]):00$/.test(at) ? at : null;

/** The first and last day either width shows from `from`. */
export function hoursReach(from: string): { readonly first: string; readonly last: string } {
  const [monday, fourth] = [weekStart(from), plusDays(from, PHONE.days - 1)];
  const sunday = plusDays(monday, WIDE.days - 1);
  return { first: monday, last: fourth > sunday ? fourth : sunday };
}

/** Days or Hours: two links to the calendar (rc46's words). `hours` is without its day, which the script adds. */
export function daysOrHours(input: {
  readonly shown: "days" | "hours";
  readonly days: string;
  readonly hours: string;
  readonly from: string;
}): Html {
  const { shown, days, hours, from } = input;
  return html`<div class="dayhour" role="group" aria-label="Days or hours"><a href="${days}" aria-current="${String(shown === "days")}">Days</a><a href="${hours}${from}" data-hours="${hours}" aria-current="${String(shown === "hours")}">Hours</a></div>`;
}

const vh = (text: string) => html`<span class="vh">${text}</span>`;
const two = (n: number) => String(n).padStart(2, "0");
const clockAt = (local: string) => local.slice(11, 16);

/** When it starts, or ends if it began before `day`; on another clock, its own time and place. */
function timeOn(
  item: HourItem,
  shown: Dated,
  day: string,
  clock: ListClock,
  /** Above the hours its dates are said after its name, and its end with them. */
  above = false,
): Html | string {
  const { when } = item;
  const end = above ? "" : vh(item.times.slice(5));
  const place = placeApart(when, clock);
  const before = shown.startLocal.slice(0, 10) < day;
  if (place === null)
    return before ? html`${untilOn(when, day) ?? ""} ` : html`${startTime(when, clock.at)}${end} `;
  // The day it is there, where that isn't the day it is drawn on.
  const own = before ? when.endLocal : when.startLocal;
  const ownDay = dayLabel(own.slice(0, 10));
  const there = own.slice(0, 10) === day ? "" : html`${ownDay.slice(0, 3)}${vh(ownDay.slice(3))} `;
  const here = before ? `until ${clockAt(shown.endLocal)}` : clockAt(shown.startLocal);
  return html`${vh(`${here} here, `)}${before ? "until " : ""}${there}${clockAt(own)}${before ? "" : end} (${place}) `;
}

const nameOf = ({ name, letter, emoji, colour, off, kind, more }: HourItem) =>
  html`${letter === undefined ? "" : html`<i class="lt">${letter}</i> `}${emoji == null ? "" : markOf({ emoji, colour: colour ?? null, off: off !== undefined })}${off === undefined ? html`<span class="nm">${name}</span>` : html`<s class="nm">${name}</s>${vh(` ${off}`)}`}${kind === "maybe" ? " · maybe" : ""}${more === undefined ? "" : vh(` · ${more}`)}`;

/** Its box, a list's item: where it is, `style`, and what is in its link. */
function box(item: HourItem, cls: string, style: string, body: Html): Html {
  const { kind, colour, on, off } = item;
  const look = `${cls} ${kind}${colour === undefined ? "" : ` fc-${colour}`}${on?.clash === true ? " clash" : ""}${off === undefined ? "" : " off"}`;
  return html`<li class="${look}" style="${style}"${on === undefined ? "" : html`${on.going ? " data-going" : ""} data-start="${on.start}" data-end="${on.end}"`}><a href="${item.href}">${body}</a></li>`;
}

type Row = HourItem;
const spot = (b: { from: number; to: number; lane: number; lanes: number }) =>
  `--a:${b.from};--z:${b.to};--l:${b.lane};--n:${b.lanes}`;

interface Input {
  /** The first of four days; its week, where there is room. */
  readonly from: string;
  readonly today: string;
  readonly items: readonly HourItem[];
  readonly clock: ListClock;
  /** The empty hour picked. */
  readonly picked: { readonly day: string; readonly at: string } | null;
  /** The page from a day, with an hour picked in it; and a day in Days. */
  readonly href: (from: string, picked: { day: string; at: string } | null) => string;
  readonly dayHref: (day: string) => string;
}

/** The names above the hours, each once, from the first of its days shown to the last. */
function aboveRow(columns: readonly Column<Row>[], input: Input): Html | "" {
  if (columns.every((c) => c.above.length === 0)) return "";
  const lines: Html[] = [];
  columns.forEach((c, i) => {
    for (const a of c.above) {
      const on = (b: Above<Row>) => b.row === a.row;
      if (columns[i - 1]?.above.some(on) === true) continue;
      const long = columns.filter((d) => d.above.some(on)).length;
      const { row, shown } = a;
      const place = placeApart(row.when, input.clock);
      const time = row.when.allDay || a.before ? "" : timeOn(row, shown, c.day, input.clock, true);
      lines.push(
        box(
          row,
          "bar",
          `grid-column:${i + 1}/span ${long};grid-row:${a.line + 1}`,
          html`${time}${nameOf(row)}${vh(` · ${row.dates}${place === null ? "" : ` (${place})`}`)}`,
        ),
      );
    }
    if (c.aboveMore > 0)
      lines.push(
        html`<li class="bar" style="grid-column:${i + 1}">${moreLink(c.aboveMore, c.day, input)}</li>`,
      );
  });
  return html`<div class="hgrow"><span class="hr">all day</span><ul class="above">${lines}</ul></div>`;
}

const moreLink = (n: number, day: string, input: Input) =>
  html`<a class="more" href="${input.dayHref(day)}">+${n}${vh(` more on ${dayLabel(day)}`)}</a>`;

/** A day's column: what is in it, then its empty hours, each a link. */
function column(c: Column<Row>, from: string, input: Input): Html {
  const { clock, picked } = input;
  const taken = (h: number) => c.blocks.some((b) => b.from < (h + 1) * 60 && b.to > h * 60);
  const blocks = c.blocks.map((b) =>
    "more" in b
      ? html`<li class="blk rest" style="${spot(b)}">${moreLink(b.more, c.day, input)}</li>`
      : blockOf(b, c.day, clock),
  );
  const empty = Array.from({ length: 24 }, (_, h) => h)
    .filter((h) => !taken(h))
    .map((h) => {
      const at = `${two(h)}:00`;
      const current = picked?.day === c.day && picked.at === at;
      return html`<a class="h" style="--h:${h}" href="${input.href(from, { day: c.day, at })}" data-pick="${c.day}" data-at="${at}"${current ? html` aria-current="true"` : ""} aria-label="Add on ${dayLabel(c.day)}, ${at}"></a>`;
    });
  return html`<div class="hcol${c.day < input.today ? " out" : ""}">${blocks.length === 0 ? "" : html`<ul class="in" aria-label="${dayLabel(c.day)}">${blocks}</ul>`}${empty}</div>`;
}

function blockOf(b: Block<Row>, day: string, clock: ListClock): Html {
  const time = timeOn(b.row, b.shown, day, clock);
  // By another clock its time is long, so its name is first. Too short for two lines, it has its
  // name alone: where it is says when.
  const body =
    placeApart(b.row.when, clock) !== null
      ? html`${nameOf(b.row)} · <span class="t">${time}</span>`
      : html`<span class="${b.to - b.from < 45 ? "vh" : "t"}">${time}</span>${nameOf(b.row)}`;
  return box(b.row, b.lanes === 1 ? "blk" : "blk beside", spot(b), body);
}

/** "Mon 26 Oct – Sun 1 Nov", and the year when it isn't this one. */
function daysText(first: string, last: string, today: string): string {
  const year = last.slice(0, 4) === today.slice(0, 4) ? "" : ` ${last.slice(0, 4)}`;
  return `${dayLabel(first)} – ${dayLabel(last)}${year}`;
}

/** "There is more before 09:00 on Thu and Sat.": what is out of sight above where it opens. */
function earlierLine(columns: readonly Column<Row>[], opens: number): Html | "" {
  const days = columns
    .filter((c) => c.blocks.some((b) => b.from < opens * 60))
    .map((c) => dayLabel(c.day).slice(0, 3));
  const last = days.pop();
  if (last === undefined) return "";
  const names = days.length === 0 ? last : `${days.join(", ")} and ${last}`;
  return html`<p class="muted earlier">There is more before ${two(opens)}:00 on ${names}.</p>`;
}

function grid(input: Input, width: Width, at: InstantOf): Html {
  const first = width === WIDE ? weekStart(input.from) : input.from;
  const days = Array.from({ length: width.days }, (_, i) => plusDays(first, i));
  const columns = hourGrid(input.items, days, input.clock.zone, at, width.abreast);
  const last = days.at(-1) ?? first;
  const opens = opensAt(columns);
  const nav = (by: number, name: string, sign: string) =>
    html`<a href="${input.href(plusDays(first, by), null)}" aria-label="${name} ${width.unit}">${sign}</a>`;
  return html`<div class="cal hg ${width.at}"><p class="calnav">${nav(-width.days, "Earlier", "‹")}<strong>${daysText(first, last, input.today)}</strong>${nav(width.days, "Later", "›")}</p>
<div class="top"><div class="hgrow"><span></span>${days.map(
    (d) =>
      html`<a class="dy${d === input.today ? " today" : d < input.today ? " out" : ""}" href="${input.dayHref(d)}">${dayLabel(d)}</a>`,
  )}</div>${aboveRow(columns, input)}</div>${earlierLine(columns, opens)}
<div class="scroll"><div class="hgrow"><div class="hrs" aria-hidden="true">${Array.from({ length: 24 }, (_, h) => html`<span>${two(h)}</span>`)}</div>${columns.map((c) => column(c, input.from, input))}<i class="opens" data-opens style="--h:${opens}"></i></div></div></div>`;
}

/** The grid for both widths; what was asked about `from` is two days either side of hoursReach. */
export function hoursCalendar(input: Input): Html {
  const { at } = input.clock;
  return html`${HOURS_STYLE}<div class="hours">${grid(input, PHONE, at)}${grid(input, WIDE, at)}<p class="muted">Tap an empty hour to add something.</p></div>`;
}

/** Whether something may be in the days from `first` to `last` by some clock: near enough to ask. */
export const near = (d: Dated, first: string, last: string): boolean =>
  wallMs(d.startLocal) < wallMs(plusDays(last, 3)) &&
  wallMs(d.endLocal) >= wallMs(plusDays(first, -2));

/** The two links, on the calendar in either view. */
export const DAYS_OR_HOURS_STYLE = html`<style>
  .dayhour { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 4px; max-width: 16rem; margin: 8px 0 0; padding: 3px;
    border: 1px solid var(--line); border-radius: 999px; }
  .dayhour a { display: grid; place-items: center; min-height: 44px; border-radius: 999px; color: var(--fg); font-size: .9rem; text-decoration: none; }
  .dayhour a[aria-current=true] { background: var(--accent); color: var(--on); font-weight: 700; }
</style>`;

/**
 * The grid's look: the Ask page's tiles (rc46), an hour 48 px. Yours is solid, a maybe is hatched,
 * an option dashed with its letter, and something on has its calendar's colour down its side: never
 * a colour alone. Everything is at a whole pixel, so that its edges are sharp.
 * It opens at its first event by `scroll-initial-target`; where a browser has none, the script does it.
 */
const HOURS_STYLE = html`<style>
  .hg .hgrow { display: grid; grid-template-columns: 2.6rem repeat(4, minmax(0, 1fr)); column-gap: 3px; }
  .hg .top, .hg .scroll { scrollbar-gutter: stable; }
  .hg .top { overflow: hidden; }
  .hg .scroll { position: relative; height: min(70vh, 40rem); overflow-y: auto; border-top: 1px solid var(--rule); border-bottom: 1px solid var(--line); }
  .hg .earlier { margin: 0; padding: 2px 0 4px; font-size: .75rem; line-height: 16px; text-align: center; }
  .hg .dy { display: grid; place-items: center; min-height: 44px; font-size: .75rem; line-height: 16px; text-align: center; color: var(--fg);
    text-decoration: none; }
  .hg .dy.today { font-weight: 700; text-decoration: underline 2px; text-underline-offset: 4px; }
  .hg .dy.out { color: var(--muted); }
  .hg .hr, .hg .hrs { font-size: .7rem; line-height: 16px; color: var(--muted); font-variant-numeric: tabular-nums; }
  .hg .hrs span { display: block; height: 48px; }
  .hg ul { list-style: none; margin: 0; padding: 0; }
  .hg .above { display: grid; grid-column: 2 / -1; grid-template-columns: subgrid; grid-auto-rows: 28px; gap: 3px; margin-bottom: 3px; }
  .hg .above .bar { margin-left: 0; }
  .hg .hcol { position: relative; height: 1152px; background: repeating-linear-gradient(var(--tile) 0 45px, transparent 45px 48px); }
  .hg .h { position: absolute; inset: calc(var(--h) * 48px) 0 auto; height: 45px; border-radius: 6px; }
  .hg .h:hover { background: color-mix(in srgb, var(--accent) 16%, transparent); }
  .hg .h[aria-current=true] { box-sizing: border-box; border: 2px solid var(--accent); background: color-mix(in srgb, var(--accent) 16%, transparent); }
  .hg .opens { position: absolute; top: calc(var(--h) * 48px); height: 48px; width: 1px; scroll-initial-target: nearest; }
  .hg .blk { position: absolute; top: round(calc(var(--a) * .8px), 1px); height: calc(round(calc((var(--z) - var(--a)) * .8px), 1px) - 3px);
    left: round(calc(100% * var(--l) / var(--n)), 1px); width: calc(round(down, calc(100% / var(--n)), 1px) - 1px); }
  .hg.wd-narrow .beside { left: 0; width: calc(100% - 25px); }
  .hg.wd-narrow .rest { left: auto; right: 0; width: 24px; }
  .hg.wd-narrow .t { display: block; }
  .hg li > a { position: relative; display: block; box-sizing: border-box; height: 100%; padding: 1px 4px; overflow: hidden; border: 1px solid var(--edge);
    border-radius: 6px; background: var(--paper); color: var(--fg); font-size: 12px; line-height: 15px; text-decoration: none; overflow-wrap: anywhere; }
  .hg .beside > a { padding: 1px 2px; }
  .hg .bar > a { padding: 5px 4px; white-space: nowrap; text-overflow: ellipsis; }
  .hg .nm { display: inline; font-weight: 600; }
  /* The block has its calendar's colour, and a phone's no room for a ring. */
  .hg .mk { width: 18px; height: 18px; margin-right: 3px; font-size: 10px; vertical-align: -4px; }
  .hg.wd-narrow .mk { width: 15px; height: 15px; border: 0; background: none; font-size: 12px; vertical-align: -2px; }
  .hg .own > a { background: color-mix(in srgb, var(--fg) 16%, var(--paper)); }
  .hg .maybe > a { background: repeating-linear-gradient(135deg, var(--paper) 0 6px, color-mix(in srgb, var(--fg) 9%, var(--paper)) 6px 9px); }
  .hg .opt > a { border-style: dashed; }
  .hg .on > a { border-color: var(--line); border-left: 4px solid var(--fc); }
  .hg .on.clash > a, .hg .off > a { color: var(--muted); }
  .hg .off > a { border-color: var(--line); background: var(--paper); }
  .hg li > a.more { display: grid; padding: 0; place-items: center; font-weight: 700; color: var(--fg); }
  .hg a:focus-visible { outline: 2px solid var(--fg); outline-offset: -2px; }
  @media (width >= 60rem) {
    .hg .hgrow { grid-template-columns: 2.6rem repeat(7, minmax(0, 1fr)); }
    .hours { margin: 16px calc((100% - min(68rem, 100vw - 2.5rem)) / 2); }
  }
</style>`;
