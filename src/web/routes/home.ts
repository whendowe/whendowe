// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Hono } from "hono";
import { Temporal } from "temporal-polyfill";
import type { StoragePort } from "../../db/port.js";
import { marked, oneEmoji } from "../../emoji.js";
import {
  byDay,
  byMonth,
  clockOf,
  type Dated,
  dayOf,
  daysMarked,
  daysOf,
  type EventNeed,
  eventNeed,
  eventsAhead,
  eventsBetween,
  type InstantOf,
  inDayOrder,
  instants,
  LIST_DAYS,
  listUntil,
  MAX_YEAR,
  placeOf,
  plusDays,
  splitEvents,
  threadNeed,
  todayIn,
  yearUntil,
} from "../../events/day-list.js";
import { type EventAccess, listEventsFor } from "../../events/event.js";
import { canSee, ownersOn } from "../../events/participation.js";
import type { Answer } from "../../events/poll.js";
import { readable } from "../../events/range.js";
import { goingFields, undoable } from "../../following/going.js";
import { SAVED } from "../../following/saved.js";
import {
  busyRange,
  type LaterOn,
  markedOn,
  type OnEvent,
  savedAhead,
  whatsOn,
  whatsOnLater,
  whatsOnUntil,
} from "../../following/whats-on.js";
import { type HeldAction, heldOnAny } from "../../held.js";
import { listGroupsFor } from "../../people/group.js";
import { type AskDraft, listAskDrafts } from "../../plans/ask.js";
import { listPlansOf, type Plan, timesWord } from "../../plans/plan.js";
import { decidesByConsensus, findThreadsForMember, listThreadsFor } from "../../plans/thread.js";
import { dayLabel } from "../../plans/weeks.js";
import { justDeleted } from "../../privacy/deleting.js";
import { ADD_STYLE, addTypedAssets, startForm } from "../add-typed.js";
import { ADD_ANCHOR, addToWhenDoWe } from "../bookmarklet.js";
import {
  DAYS_OR_HOURS_STYLE,
  daysOrHours,
  type HourItem,
  hourAsked,
  hoursCalendar,
  hoursFrom,
  hoursReach,
  near,
} from "../hours.js";
import { BUSY_PATH, DIRECTORY_PATH, EVENTS_PATH, type Html, html } from "../layout.js";
import { MARK_CSS, markOf } from "../mark.js";
import type { AppEnv, SignedIn } from "../session.js";
import {
  CALENDAR_ICON,
  CALENDAR_STYLE,
  type CalendarDay,
  DAY,
  dayCalled,
  LIST_ICON,
  type Mark,
  MONTHS,
  monthCalendar,
  shownOf,
  shows,
  timedName,
  untilOn,
  VIEWS_STYLE,
  type ViewLink,
  viewAssets,
  viewSwitch,
  YEAR_ICON,
  YEAR_STYLE,
  yearCalendar,
} from "../views.js";
import { whatsOnBusyAssets } from "../whats-on-busy.js";
import { type ListClock, listClock, listClockLine, placeApart, timeIn } from "../whose-clock.js";
import { ASK_PATH } from "./ask.js";
import {
  clashNames,
  clashText,
  describeRRule,
  eventMark,
  eventSummary,
  isOff,
  lineMark,
  markedAt,
  type NamedBusy,
  namedBusy,
  namesNear,
  titleAt,
  titleLink,
} from "./events.js";
import { FOLLOW_STYLE, FOLLOWING_PATH } from "./following.js";
import { chosenPlan, PLANS_PATH } from "./plans.js";
import {
  calendarQuery,
  dayHeading,
  type From,
  invitePath,
  monthQuery,
  sheetPath,
  toldGoingText,
  WHATS_ON_PATH,
  WHATS_ON_VIEW,
} from "./whats-on.js";
// Home is one list (DESIGN §10 rc62): what needs you, then the next 14 days by day — your
// events solid, the options of open questions you're in dashed on each of their days — then by
// month for a year, with what you saved (rc76), then what is after it and the past, folded.
// What's on is in the days too, muted, and what of it
// clashes with something of yours says what with. Mine leaves What's on out; What's on is only
// what you follow, when you're free (rc58), with what clashes shown on asking, by day to the end
// of next month and by a line for each month of the year after it, which opens it (rc76). Beside the
// list and its calendar, the year: twelve small months, each opening in the calendar (rc76). Drawn
// on the server; GETs write nothing.

/** rc62: the old Plans page is home, showing what's yours. */
export const MINE = "/?show=mine";

/** Which of the list: all of it, yours alone, or what's on alone (rc62). */
export type Show = "all" | "mine" | "on";

export function showOf(query: string | undefined): Show {
  return query === "mine" || query === "on" ? query : "all";
}

export interface HomeDeps {
  readonly storage: StoragePort;
  readonly now: () => string;
  /** rc61: the instance's own address, which Add to WhenDoWe opens. */
  readonly publicBaseUrl: string;
}

/** Home's look; a group's page takes its headings and rows from it (rc72 C3, rc78). */
export const STYLE = html`<style>
  /* rc64 L4 (DESIGN §10 *One look*): a list of lines. A day is its numeral, big, over a firm
     rule; each row is a line with a hairline under it; a followed calendar's colour is a dot;
     an open question's option is dashed, with its letter as a sticker. Whole pixels throughout. */
  .filters { display: flex; flex-wrap: wrap; align-items: center; gap: 0 6px; color: var(--muted); margin: 8px 0 16px; }
  .filters a, .filters strong { display: inline-flex; align-items: center; min-height: 44px; }
  .filters a { color: var(--muted); text-decoration: none; }
  .filters strong { color: var(--fg); font-weight: 600; text-decoration: underline 2px; text-underline-offset: 6px; }
  h2.day, .needs h2 { display: flex; align-items: baseline; gap: 10px; margin: 24px 0 0; padding-bottom: 6px;
    border-bottom: 1px solid var(--rule); font-family: inherit; font-size: .75rem; font-weight: 600; line-height: 16px;
    letter-spacing: .14em; text-transform: uppercase; color: var(--muted); }
  /* The page's script hides a day whose rows Google's busy times all took out (rc58). */
  h2.day[hidden] { display: none; }
  h2.day .n { order: -1; font-family: var(--display); font-size: 36px; font-weight: 700; line-height: 36px; letter-spacing: -.04em;
    text-transform: none; color: var(--fg); }
  /* rc76: a month after What's on's days: one line, all of it the link that opens the month. */
  h2.day.later { margin-top: 8px; padding-bottom: 0; }
  h2.day.later a { display: flex; flex: 1; align-items: center; min-height: 44px; color: var(--fg); }
  .one, .needs ul { list-style: none; padding: 0; margin: 0; }
  .one > li, .needs li { padding: 10px 0; border-bottom: 1px solid var(--line); line-height: 24px; }
  .one > li.opt { border-bottom-style: dashed; }
  /* Dimmed by its colours, not faded: what it clashes with is said here, and still has to be read. */
  .one > li.on.clash, .one > li.on.clash a, .one > li.on.clash button { color: var(--muted); }
  .one > li.on.clash button { border-color: var(--line); }
  .one > li.on.clash .when { font-weight: 400; }
  .one > li.on .when:not(:has(.mk))::before { content: ""; display: inline-block; width: 9px; height: 9px; border-radius: 50%; background: var(--fc);
    margin-right: 6px; vertical-align: 1px; }
  .one > li.on.clash .when::before { opacity: .5; }
${MARK_CSS}
  .next .what .mk { width: 32px; height: 32px; margin-right: 8px; font-size: 18px; vertical-align: -6px; }
  .one .when { font-variant-numeric: tabular-nums; font-weight: 600; margin-right: .5rem; }
  .one .letter { display: inline-grid; place-items: center; box-sizing: border-box; width: 24px; height: 24px; margin-right: 8px;
    border: 2px solid var(--fg); border-radius: 7px; background: color-mix(in srgb, var(--fg) 16%, var(--paper));
    box-shadow: 2px 2px 0 var(--shadow); transform: rotate(-5deg); font-family: var(--display); font-weight: 700; font-size: 13px;
    line-height: 1; vertical-align: middle; }
  /* rc72 P1: a row's buttons together on a line of their own, in the same place on every row. */
  .one .acts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
  .one form.go, .undo form { display: inline; }
  .undo { margin: 0 0 1rem; }
  .one form.go button, .undo button { padding: 0 .75rem; font-size: .9rem; }
  .one .went { margin: .25rem 0 0; scroll-margin-top: 4rem; }
  /* What needs you: the one attention colour, as a sticker (rc50, rc64). */
  .needs strong.attn { display: inline-block; padding: 0 10px; border: 2px solid var(--fill-edge); border-radius: 999px;
    background: var(--sun); color: var(--on-sun); font-size: .8rem; line-height: 20px; transform: rotate(-3deg); }
  .needs strong.attn::before { content: none; }
  /* rc67 H3 (DESIGN §10 *The header and home*): what waits for you is a box tinted sun, the
     colour that means "waits for you", its heading inside; what waits for others stays a folded
     line under it. (No heading's words here: this style ships in every home page.) */
  .needs .sun { margin: 24px 0 0; padding: 2px 16px 4px; border-radius: 12px; background: var(--hi); }
  .needs .sun h2 { margin-top: 12px; border-bottom-color: var(--attn); color: var(--fg); }
  .needs .sun li:last-child { border-bottom: 0; }
  .needs .sun li { border-bottom-color: color-mix(in srgb, var(--attn) 45%, var(--hi)); }
  .needs details { margin: 8px 0 0; }
  .needs details > summary { padding: 10px 0; line-height: 24px; cursor: pointer; }
</style>`;

/** "19:00–21:00", "20:00 – Sat 01:00", or "All day". */
export function timeOf(d: Dated): string {
  if (d.allDay) return "All day";
  const from = d.startLocal.slice(11, 16);
  const to = d.endLocal.slice(11, 16);
  if (d.endLocal.slice(0, 10) === d.startLocal.slice(0, 10))
    return from === to ? from : `${from}–${to}`;
  return `${from} – ${dayLabel(d.endLocal.slice(0, 10)).split(" ")[0]} ${to}`;
}

/**
 * A day's heading (rc64 L4): its words as dayHeading has them, with the day of the month in a
 * span the page draws as a big numeral. The text, and so what a screen reader says, is unchanged.
 */
export function dayTitle(day: string, zone: string | null, now: string): Html {
  const text = dayHeading(day, zone, now);
  const n = String(Number(day.slice(8, 10)));
  const at = text.lastIndexOf(` ${n} `);
  if (at < 0) return html`${text}`;
  return html`${text.slice(0, at)} <span class="n">${n}</span> ${text.slice(at + n.length + 2)}`;
}

const ANSWER: Record<Answer, string> = { yes: "yes", ifneedbe: "if need be", no: "no" };

/** One option of an open question, on one of its days. */
interface OptionRow {
  readonly kind: "option";
  readonly when: Dated;
  readonly threadId: string;
  readonly name: string;
  readonly letter: string;
  readonly answer: Answer | null;
}

interface EventRow {
  readonly kind: "event";
  readonly when: Dated;
  readonly access: EventAccess;
}

/** Something on, from a calendar you or a group follow (rc58), that isn't yours. */
interface OnRow {
  readonly kind: "on";
  readonly when: Dated;
  readonly on: OnEvent;
  /** What of yours it clashes with, by name; empty when it doesn't. */
  readonly with: readonly string[];
  /** It can be an event of yours: worked out once, as a row is drawn in the list and on each day. */
  readonly canGo: boolean;
}

type Row = OptionRow | EventRow | OnRow;

function onRow(e: OnEvent, yours: readonly NamedBusy[]): OnRow {
  return {
    kind: "on",
    when: { allDay: e.allDay, startLocal: e.startLocal, endLocal: e.endLocal, tzid: e.tzid },
    on: e,
    with: e.clashes ? clashNames(e, yours) : [],
    canGo: e.going === null && goingFields(e) !== null,
  };
}

/** You're going to it (rc59), and haven't cancelled your event. */
const goes = (e: OnEvent) => e.going !== null && !e.going.cancelled;

/** What a row needs from its list: who is looking, which list, and what Going just made. */
interface RowContext {
  readonly csrf: string;
  readonly from: From;
  /** The event Going just made, from `went` (rc62), and whether it can still be undone. */
  readonly went: string | null;
  readonly undo: { readonly calendarId: string; readonly uid: string } | null;
  /** rc71 D4: What's on shows what's around here, to come back to after Going or Undo. */
  readonly around: boolean;
  /** Whose an event is (whoseOf), said on its row. */
  readonly whose?: ReadonlyMap<string, string>;
  /** rc72: the day of the calendar a row is under, and its weeks, to come back to. */
  readonly calendar?: { readonly m: string; readonly day: string };
  /** rc72: false where the row is drawn again, out of view: a page has one #went. */
  readonly anchor?: boolean;
  /** Whose clock its times are on (rc73): one on another names its own. */
  readonly clock: ListClock;
  /** rc76: the month of What's on's page a row is listed in, to come back to. */
  readonly listed?: string;
  /** rc76: under its month: it says its date, and how many it has there, a series being once. */
  readonly month?: { readonly name: string; readonly dates: number };
}

/** The row Going just made (rc62), which says so. */
const isWent = (ctx: RowContext) => (r: Row) =>
  (r.kind === "event" && r.access.event.id === ctx.went) ||
  (r.kind === "on" && goes(r.on) && r.on.going?.eventId === ctx.went);

/** What a row's Going and Undo come back to, beside its list. */
const backFields = (ctx: RowContext) =>
  html`${ctx.around ? html`<input type="hidden" name="around" value="1" />` : ""}${
    ctx.calendar === undefined
      ? ctx.listed === undefined
        ? ""
        : html`<input type="hidden" name="m" value="${ctx.listed}" />`
      : html`<input type="hidden" name="m" value="${ctx.calendar.m}" /><input type="hidden" name="day" value="${ctx.calendar.day}" />`
  }`;

/** Going, posted from a row (rc62): the sheet's Going, coming back to this list. */
function goingForm({ on: e, canGo }: OnRow, ctx: RowContext): Html | string {
  if (!canGo) return "";
  return html` <form class="go" method="post" action="${WHATS_ON_PATH}/${encodeURIComponent(e.calendarId)}/going"><input type="hidden" name="csrf" value="${ctx.csrf}" /><input type="hidden" name="e" value="${e.uid}" /><input type="hidden" name="from" value="${ctx.from}" />${backFields(ctx)}<button type="submit">Going</button></form>`;
}

/** Invite, on a row (rc62): "Who's coming?", a GET that makes nothing until asked. */
function inviteForm(e: OnEvent, ctx: RowContext): Html {
  return html` <form class="go" method="get" action="${invitePath(e)}"><input type="hidden" name="e" value="${e.uid}" /><input type="hidden" name="from" value="${ctx.from}" /><button type="submit">Invite</button></form>`;
}

/** Under the row of what Going just made: "You're going to X · Undo" (rc62). */
function wentLine(eventId: string, title: string, ctx: RowContext): Html | string {
  if (eventId !== ctx.went) return "";
  const undo = ctx.undo;
  // A div, not a p: a form may not be inside a p, and a parser would close it before.
  return html`<div class="went"${ctx.anchor === false ? "" : html` id="went"`}>You're going to ${title}${
    undo === null
      ? "."
      : html` · <form class="go" method="post" action="${WHATS_ON_PATH}/${encodeURIComponent(undo.calendarId)}/undo"><input type="hidden" name="csrf" value="${ctx.csrf}" /><input type="hidden" name="e" value="${undo.uid}" /><input type="hidden" name="from" value="${ctx.from}" />${backFields(ctx)}<button type="submit">Undo</button></form>`
  }</div>`;
}

/** rc79 E2: "Deleted X · Undo", for ten minutes after it was deleted. */
async function deletedLine(
  deps: HomeDeps,
  me: SignedIn,
  id: string | null,
): Promise<Html | string> {
  const title = id === null ? null : await justDeleted(deps.storage, id, me.personId, deps.now());
  if (id === null || title === null) return "";
  return html`
<div class="undo">Deleted ${title} · <form method="post" action="${EVENTS_PATH}/${id}/delete/undo"><input type="hidden" name="csrf" value="${me.csrfToken}" /><button type="submit">Undo</button></form></div>`;
}

/** "Thursday 4 March", and its year when that isn't this one. */
function dateText(when: Dated, now: string): string {
  const day = when.startLocal.slice(0, 10);
  const year = day.slice(0, 4);
  return `${dayHeading(day, when.tzid, now)}${year === now.slice(0, 4) ? "" : ` ${year}`}`;
}

/** Under its month (rc76): "Fri 2 Jul · 19:00–21:00", "Fri 2 Jul · All day", "Fri 2 Jul – Sun 4 Jul". */
export function datedTime(d: Dated): string {
  const first = d.startLocal.slice(0, 10);
  const last = daysOf(d, first, d.endLocal.slice(0, 10)).at(-1) ?? first;
  return d.allDay && last > first
    ? `${dayLabel(first)} – ${dayLabel(last)}`
    : `${dayLabel(first)} · ${timeOf(d)}`;
}

function whenOf(d: Dated, ctx: RowContext): Html | string {
  const { month, clock } = ctx;
  const until = ctx.calendar === undefined ? null : untilOn(d, ctx.calendar.day);
  if (month === undefined) return timeIn(d, until ?? timeOf(d), clock);
  return html`${month.dates > 1 ? "from " : ""}${timeIn(d, datedTime(d), clock)}`;
}

function row(r: Row, ctx: RowContext): Html {
  const time = whenOf(r.when, ctx);
  const when = (mark: Html | "" = "") => html`<span class="when">${mark}${time}</span>`;
  if (r.kind === "on") {
    const e = r.on;
    const { emoji, name } = markedOn(e);
    // data-start and data-end are for the page's script, which marks what Google says is busy.
    // data-on is its name on the calendar's day, for the script to draw the day again (rc75).
    // data-keep is one you saved, which it never takes out (rc76).
    // One you're going to is left alone by it: your Google copy is one of Google's busy times.
    return html`<li class="on fc-${e.colour}${e.clashes ? " clash" : ""}"${goes(e) ? " data-going" : ""}${isSaved(e) ? " data-keep" : ""} data-start="${e.startUtc ?? ""}" data-end="${e.endUtc ?? ""}"${ctx.calendar === undefined ? "" : html` data-on="${timedName(r.when, ctx.calendar.day, name, placeApart(r.when, ctx.clock))}"`}>${when(inRing(emoji, e.colour))}<a href="${sheetPath(e)}">${name}</a> <span class="muted">· ${e.calendarName}${e.aroundHere ? " · around here" : e.toldOnly && e.calendarUrl !== null ? " (not followed)" : ""}${
      e.clashes ? ` · ${clashText(r.with)}` : ""
    }</span>${e.toldGoing.length === 0 ? "" : html` · <strong class="told">${toldGoingText(e.toldGoing)}</strong>`}${
      // rc72 P1: what the row says stays on its text's line; its buttons go on one of their own.
      goes(e) && e.going !== null
        ? html` · <a href="${EVENTS_PATH}/${e.going.eventId}">You're going</a><div class="acts">${inviteForm(e, ctx)}</div>${wentLine(e.going.eventId, e.title, ctx)}`
        : html`<div class="acts">${goingForm(r, ctx)}${inviteForm(e, ctx)}</div>`
    }</li>`;
  }
  if (r.kind === "option")
    return html`<li class="opt">${when()}<span class="letter">${r.letter}</span><a href="${PLANS_PATH}/${r.threadId}">${r.name}</a> <span class="muted">· ${
      r.answer === null ? "not answered" : `you: ${ANSWER[r.answer]}`
    }</span></li>`;
  const e = r.access.event;
  const maybe = e.status === "scheduled" && r.access.participation.attendance === "maybe";
  const whose = ctx.whose?.get(e.id);
  const said = [
    ...(whose === undefined ? [] : [whose]),
    ...(maybe ? ["you: maybe"] : []),
    ...(e.rrule === null ? [] : [`↻ ${describeRRule(e.rrule)}`]),
    ...(ctx.month === undefined || ctx.month.dates < 2
      ? []
      : [`${ctx.month.dates} dates in ${ctx.month.name}`]),
  ];
  return html`<li>${when(lineMark(r.access))}${titleLink(r.access, true)}${
    said.length === 0 ? "" : html` <span class="muted">· ${said.join(" · ")}</span>`
  }${wentLine(e.id, titleAt(r.access), ctx)}</li>`;
}

/** An emoji in its ring before a line; nothing without one: a followed calendar's dot is style's. */
const inRing = (emoji: string | null, colour: string | null = null) =>
  emoji === null ? "" : markOf({ emoji, colour });

const NEED: Record<EventNeed, string> = {
  agree: "asks you to agree",
  seen: "asks you to say you've seen it",
  "look again": "changed: look again",
};

/** A draft has something in it: a title, a day, or someone to ask. */
export function started(d: AskDraft): boolean {
  const b = d.body;
  return (
    b.title.trim() !== "" ||
    d.groupId !== null ||
    b.emails.length > 0 ||
    (b.people ?? []).length > 0 ||
    b.options.some((o) => o.some((e) => e.startLocal !== ""))
  );
}

/** rc73: a question shared by a link, once all who are in it have answered, you included. */
const soFarText = (answered: number) =>
  answered < 2 ? "only you have answered so far" : `${answered} answered so far: choose`;

/** rc73: the organizer's choice while it waits its minute, in place of "choose". */
function choosingText(h: HeldAction, onTable: readonly Plan[]): string {
  const letter = onTable.find((p) => p.id === chosenPlan(h))?.letter ?? "";
  // Once a pass has taken it, Undo is gone.
  return `Choosing ${letter}`.trim() + (h.takenAt === null ? " · Undo is on its page" : "");
}

/** Its title, else its first option's day as a question: "Fri 4 Dec?". */
export function draftName(d: AskDraft): string {
  if (d.body.title.trim() !== "") return d.body.title;
  const day = d.body.options
    .flat()
    .find((e) => e.startLocal !== "")
    ?.startLocal.slice(0, 10);
  return day === undefined ? "Untitled question" : `${dayLabel(day)}?`;
}

/** The most lines drawn under one heading, or on one day, until the rest is asked for (rc81). */
export const LINES = 20;

/**
 * The first LINES of a heading's lines, then a link to the page with all of them (rc81): whoever
 * is on hundreds of events has a page that still opens. `rest` is null where they were asked for.
 * What `keep` says is drawn, wherever it comes: what was just done, for one.
 */
export function firstLines<T>(
  rows: readonly T[],
  draw: (row: T) => Html,
  rest: string | null,
  keep: (row: T) => boolean = () => false,
): Html[] {
  const shown = rest === null ? rows : rows.filter((row, i) => i < LINES || keep(row));
  const more = rows.length - shown.length;
  const lines = shown.map(draw);
  return more === 0 ? lines : [...lines, html`<li><a href="${rest}">and ${more} more</a></li>`];
}

const whens = (rows: readonly Row[]) => rows.map((r) => r.when);

const items = (lines: readonly Html[], rest: string | null = null) =>
  html`<ul>${firstLines(lines, (l) => html`<li>${l}</li>`, rest)}</ul>`;

/** The top of home: its heading, Add and Ask when, and the filters (rc62, rc79). */
function head(
  me: SignedIn,
  show: Show,
  views: Html | null = null,
  month: string | null = null,
  /** rc79: the calendar's weeks and the day picked in it, when it is the view asked for. */
  at: {
    readonly m: string;
    readonly day: string | null;
    readonly at?: string | null;
    readonly hours?: string;
  } | null = null,
  /** rc79: what was just done, under the heading. */
  said: Html | string = "",
): Html {
  const filter = (which: Show, href: string, name: Html) =>
    show === which ? html`<strong>${name}</strong>` : html`<a href="${href}">${name}</a>`;
  const h1 = html`<h1>${show === "on" ? html`What's on${month === null ? "" : ` in ${month}`}` : "Your events"}</h1>`;
  return html`${views === null ? h1 : html`<div class="titled">${h1}${views}</div>`}${said}
${ADD_STYLE}${startForm({ csrf: me.csrfToken, ask: ASK_PATH, mine: show === "mine", day: at?.day ?? null, m: at?.m ?? null, at: at?.at ?? null, hours: at?.hours ?? null })}
<p class="filters">${filter("all", "/", html`All`)} · ${filter("mine", MINE, html`Mine`)} · ${filter("on", WHATS_ON_VIEW, html`What's on`)}</p>`;
}

/** What one page of What's on lists by day, and what its calendar shows beside that (rc76). */
export interface OnDays {
  /** The month listed, "2027-03"; null for the days from now to the end of next month. */
  readonly month: string | null;
  /** What the calendar shows: that month, or weeks (views.ts shownOf). */
  readonly m: string;
  /** The last day listed, and the last of the year. */
  readonly last: string;
  readonly yearLast: string;
  /** The instants both are between: what is asked for, of Google too. */
  readonly since: string;
  readonly until: string;
}

/**
 * The page a link asks for (rc76): a month of the year, listed and drawn; or, with none asked
 * for, the days from now, whose calendar shows weeks. Weeks past those days are read as their
 * month, so the days asked of Google are never more than one GET /busy takes. `today` is the reader's.
 */
export function onDaysOf(
  view: Pick<HomeView, "m" | "day">,
  now: string,
  today: string = now.slice(0, 10),
): OnDays {
  const lastBefore = (until: string) => plusDays(until.slice(0, 10), -1);
  const last = lastBefore(whatsOnUntil(midnight(today)));
  const yearLast = lastBefore(yearUntil(midnight(today)));
  const asked = askedOf(view);
  const m = asked.m ?? asked.day ?? today;
  const { start, end } = shownOf(m);
  const inDays =
    m.length > 7 &&
    end.toString() >= today &&
    (start.toString() <= today || end.toString() <= last);
  const month = m.slice(0, 7);
  // Yesterday's, too: a calendar's own zone may still be in it.
  const inYear = month >= plusDays(today, -1).slice(0, 7) && month <= yearLast.slice(0, 7);
  if (!inDays && inYear) {
    const shown = shownOf(month);
    return {
      month,
      m: month,
      last,
      yearLast,
      since: midnight(shown.start.toString()),
      until: midnight(plusDays(shown.end.toString(), 1)),
    };
  }
  const weeks = inDays ? m : today;
  const shownLast = shownOf(weeks).end.toString();
  const until = midnight(plusDays(shownLast > last ? shownLast : last, 1));
  const since = today > now.slice(0, 10) ? midnight(today) : now;
  return { month: null, m: weeks, last, yearLast, since, until };
}

/** A day's midnight in UTC, for what counts in UTC days. */
const midnight = (day: string) => `${day}T00:00:00Z`;

/** Whole days over where their reader is, though not yet in UTC, by which whatsOn has them. */
const dayOver = (e: OnEvent, now: string, zone: string | null) =>
  e.allDay && placeOf(e, now, undefined, zone) === "past";

/** You saved it from a page (rc61): never left out for clashing (rc76). One told to you isn't. */
const isSaved = (e: OnEvent) => e.calendarId === SAVED && !e.toldOnly;

/** "March", and its year when that isn't this one. */
export function monthName(month: string, now: string): string {
  const name = MONTHS[Number(month.slice(5)) - 1] ?? "";
  const year = month.slice(0, 4);
  return `${name}${year === now.slice(0, 4) ? "" : ` ${year}`}`;
}

/** A row under its month's heading (rc76), which says its date itself. */
const inMonthOf = (ctx: RowContext, month: string, dates = 1): RowContext => ({
  ...ctx,
  month: { name: MONTHS[Number(month.slice(5)) - 1] ?? "", dates },
});

/** What you saved for after the year, on a line, folded (rc76). */
const savedLine = (r: OnRow, now: string) => {
  const { emoji, name } = markedOn(r.on);
  return html`${inRing(emoji, r.on.colour)}<a href="${sheetPath(r.on)}">${name}</a> <span class="muted">· ${dateText(r.when, now)} · ${r.on.calendarName}</span>`;
};

/**
 * What's on's months after its days (rc76): one line each with how much is on, a link to that
 * month under the same settings, and what you saved in it listed under the line. After the
 * year, what you saved is folded. Out of the page's script's way, which counts and hides only
 * the days it asks Google about.
 */
function monthLines(input: {
  readonly later: readonly LaterOn[];
  readonly saved: readonly OnRow[];
  readonly yearLast: string;
  readonly here: string;
  readonly google: boolean;
  readonly now: string;
  readonly ctx: RowContext;
}): Html | "" {
  const { now, ctx } = input;
  if (input.later.length === 0 && input.saved.length === 0) return "";
  const counts = new Map<string, number>();
  for (const l of input.later) counts.set(l.month, (counts.get(l.month) ?? 0) + 1);
  const inYear = input.saved.filter((r) => r.when.startLocal.slice(0, 10) <= input.yearLast);
  const after = input.saved.filter((r) => !inYear.includes(r));
  const savedIn = new Map(byMonth(inYear).map((m) => [m.month, m.rows]));
  const lines = [...counts]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, n]) => {
      const rows = savedIn.get(month) ?? [];
      return html`<h2 class="day later"><a href="${input.here}${monthQuery(month)}">${monthName(month, now)} · ${n === 1 ? "1 event" : `${n} events`}</a></h2>${
        rows.length === 0
          ? ""
          : html`<ul class="one">${rows.map((r) => row(r, inMonthOf(ctx, month)))}</ul>`
      }`;
    });
  return html`${lines}${
    lines.length === 0 || !input.google
      ? ""
      : html`<p class="small muted">Your Google busy times are counted in a month once you open it.</p>`
  }${
    after.length === 0
      ? ""
      : html`<details><summary>Later (${after.length})</summary>${items(after.map((r) => savedLine(r, now)))}</details>`
  }`;
}

/**
 * What's on, as a filter of home (rc62; rc58's page): what you and your groups follow, when
 * you're free. What clashes is left out, and Show what clashes — a link, so it works without
 * JavaScript — shows it dimmed, saying what with. It lists the days to the end of next month
 * (rc72) and then a line for each month of the year, or one month by day (rc76).
 */
async function whatsOnList(deps: HomeDeps, me: SignedIn, view: HomeView): Promise<Html> {
  const showClashes = view.clashes;
  const google = view.google;
  const now = deps.now();
  // The year is the page of the days from now: it has no month of its own.
  const events = await listEventsFor(deps.storage, me.personId);
  const zone = clockOf(events);
  const today = todayIn(now, zone);
  const span = onDaysOf(view.view === "year" ? {} : view, now, today);
  const { month } = span;
  const grid = shownOf(span.m);
  const first = grid.start.toString();
  const end = grid.end.toString();
  const reach = reachText(whatsOnUntil(midnight(today)));
  const monthTitle = month === null ? null : longMonth(month);
  const [on, later, ahead] = await Promise.all([
    whatsOn(deps.storage, me.personId, now, {
      around: view.around,
      // A day more each way: a day in a zone ahead of UTC, or behind it, is partly the next to it.
      since: Temporal.Instant.from(span.since).subtract({ hours: 24 }).toString(),
      until: Temporal.Instant.from(span.until).add({ hours: 24 }).toString(),
    }),
    month === null
      ? whatsOnLater(deps.storage, me.personId, now, {
          around: view.around,
          first: plusDays(span.last, 1),
          before: plusDays(span.yearLast, 1),
        })
      : Promise.resolve([]),
    // Nobody told you about what you saved: With people I know leaves it out here too.
    month !== null || view.known
      ? Promise.resolve([])
      : savedAhead(deps.storage, me.personId, `${span.last}T00:00:00Z`),
  ]);
  const found = on.filter((e) => !dayOver(e, now, zone));
  const at = instants();
  const yours = yoursNamed(
    events,
    found,
    { first: plusDays(span.since.slice(0, 10), -1), last: plusDays(span.until.slice(0, 10), 1) },
    at,
  );
  const clock = listClock(
    at,
    events.map((a) => a.event),
    [...found, ...ahead],
  );
  const from = showClashes ? "clashes" : "on";
  const ctx = await rowContext(deps, me, from, view.went, clock, view.around);
  // rc76: by its own day, each is in these days, or counted in one month after them.
  const listed = (e: OnEvent) => {
    const day = dayOf(e, now, zone);
    return month === null ? day <= span.last : day.slice(0, 7) === month;
  };
  const all = found.filter(listed);
  // rc70: With people I know — rows where someone whose answer you may read is going. A lever,
  // not a ranking: the list stays in order of time.
  const base = view.known ? found.filter((e) => e.toldGoing.length > 0) : found;
  const laterBase = view.known ? later.filter((l) => l.told) : later;
  // rc76: what you saved stays, dimmed, though it clashes.
  const keeps = (e: OnEvent) => showClashes || !e.clashes || isSaved(e);
  const laterShown = laterBase.filter((l) => showClashes || !l.clashes || l.saved);
  const hidden =
    base.filter((e) => listed(e) && !keeps(e)).length + laterBase.length - laterShown.length;
  const drawn = base.filter(keeps).map((e) => onRow(e, yours));
  const rows = drawn.filter((r) => listed(r.on));
  const days = byDay(rows, now, at, zone);
  // Without clashes shown, the toggle is there even with none, hidden: the script shows it
  // when Google's busy times take some out (F2b), adding to the count it holds.
  // Each link keeps the page's other settings (rc70's known, rc71's around), its month (rc76),
  // and the calendar or the year when it's the view asked for (rc72): last, so the page's script
  // can take it off.
  const known = view.known ? "&known=1" : "";
  const seen: HomeViews = view.view ?? "list";
  const inCalendar = seen === "calendar" ? "&view=calendar" : "";
  const { day } = askedOf(view);
  const picked = day !== null && day >= first && day <= end ? day : null;
  const keep =
    month === null
      ? seen === "calendar"
        ? calendarQuery(view.m, view.day)
        : seen === "year"
          ? YEAR_QUERY
          : ""
      : `${monthQuery(month)}${inCalendar}${inCalendar === "" || picked === null ? "" : `&day=${picked}`}`;
  const aroundQ = `${view.around ? "&around=1" : ""}${keep}`;
  const toggle = showClashes
    ? html`<p><a href="${WHATS_ON_VIEW}${known}${aroundQ}">Hide what clashes</a></p>`
    : html`<p data-clash-toggle="${hidden}"${hidden === 0 ? " hidden" : ""}><a href="${WHATS_ON_VIEW}&amp;clashes=1${known}${aroundQ}">Show what clashes</a> <span class="muted" data-clash-count>(${
        hidden === 1 ? "1 event overlaps" : `${hidden} events overlap`
      } something of yours)</span></p>`;
  // rc61: under the list, for the events no calendar has.
  const add = addToWhenDoWe(deps.publicBaseUrl);
  // Said only to who has saved something (rc61): the page is true either way.
  const saved = ahead.length > 0 || all.some((e) => e.calendarId === SAVED);
  const yearEnd = `to the end of ${longMonth(span.yearLast.slice(0, 7))}`;
  const lead =
    monthTitle ??
    html`<span${inView("list calendar", seen)}>From now to ${reach}</span><span${inView("year", seen)}>From now ${yearEnd}</span>`;
  const intro = html`<p class="muted intro">${lead}, from the calendars you and your groups follow${saved ? " and the events you saved" : ""}, when you're free: what overlaps something of yours is left out. <a href="${FOLLOWING_PATH}">Calendars you follow</a> · <a href="#${ADD_ANCHOR}">Add an event from a page</a></p>`;
  // The year says so itself, script or none.
  const noscript =
    google && seen !== "year"
      ? html`<noscript><p class="small muted">Without JavaScript, your Google busy times aren't counted.</p></noscript>`
      : "";
  const clashes = showClashes ? "&clashes=1" : "";
  const people = view.known
    ? html`<p class="filters"><a href="${WHATS_ON_VIEW}${clashes}${aroundQ}">Everything</a> · <strong>With people I know</strong></p>`
    : html`<p class="filters"><strong>Everything</strong> · <a href="${WHATS_ON_VIEW}${clashes}&amp;known=1${aroundQ}">With people I know</a></p>`;
  // rc71 D4: like Show what clashes, a link that adds rows — the listed calendars you don't follow.
  const around = view.around
    ? html`<p class="around"><a href="${WHATS_ON_VIEW}${clashes}${known}${keep}">Hide what's around here</a> <span class="muted">· from <a href="${DIRECTORY_PATH}">the instance's directory</a></span></p>`
    : html`<p class="around"><a href="${WHATS_ON_VIEW}${clashes}${known}&amp;around=1${keep}">Show what's around here</a> <span class="muted">· public calendars this instance lists, that you don't follow</span></p>`;
  if (month === null && base.length === 0 && laterBase.length === 0 && ahead.length === 0) {
    // rc76: nothing in the days nor in any month after them.
    return found.length === 0 && later.length === 0
      ? html`${STYLE}${head(me, "on")}${intro}${noscript}${around}<p class="muted">Nothing on from now ${yearEnd} from the calendars you follow${view.around ? " or around here" : ""}.</p>${add}${addTypedAssets()}`
      : html`${STYLE}${head(me, "on")}${intro}${people}${around}<p class="muted">Nobody whose answer you may read is going to anything from now ${yearEnd}.</p>${add}${addTypedAssets()}`;
  }
  const range = busyRange(
    Temporal.Instant.compare(span.since, now) < 0 ? now : span.since,
    span.until,
  );
  // rc72: the list, or the same rows as a calendar, under the same settings.
  const settings = `${WHATS_ON_VIEW}${clashes}${known}${view.around ? "&around=1" : ""}`;
  const here = `${settings}${monthQuery(month)}`;
  const views = viewSwitch([
    { view: "list", name: "List", icon: LIST_ICON, href: here, current: seen === "list" },
    {
      view: "calendar",
      name: "Calendar",
      icon: CALENDAR_ICON,
      href: `${here}&view=calendar`,
      current: seen === "calendar",
    },
    // On one month's page there is no year: the link goes to the page that has it.
    yearLink(`${settings}${YEAR_QUERY}`, seen),
  ]);
  const listCtx = {
    ...ctx,
    anchor: seen === "list",
    ...(month === null ? {} : { listed: month }),
  };
  // On each of the days shown, from the day the list has it under.
  const placed = drawn.map((r) => {
    const from = dayOf(r.when, now, zone);
    return { row: r, from, days: daysOf(r.when, from < first ? first : from, end) };
  });
  const none = html`Nothing on when you're free ${monthTitle === null ? `from now to ${reach}` : `in ${monthTitle}`}.`;
  const lines = monthLines({
    later: laterShown,
    saved: savedRowsOf(
      ahead.filter((e) => dayOf(e, now, zone) > span.last),
      events,
      now,
    ),
    yearLast: span.yearLast,
    here: settings,
    google,
    now,
    ctx,
  });
  // The days' own rows and those counted in the months after them, as the calendar has each.
  const year =
    month === null
      ? yearOf({
          today,
          times: [...placed.map((p) => ({ when: p.row.when, from: p.from })), ...laterShown],
          href: (to) => `${settings}${calendarQuery(to, null)}`,
          google,
        })
      : null;
  return html`${FOLLOW_STYLE}${STYLE}${VIEWS_STYLE}${CALENDAR_STYLE}${year === null ? "" : YEAR_STYLE}<div data-views="whatsOnView"${view.view ? html` data-chosen` : ""}>${head(me, "on", views, monthTitle, seen === "calendar" ? { m: span.m, day: picked } : null)}
<div data-whats-on="${BUSY_PATH}" data-from="${range.from}" data-to="${range.to}" data-clashes="${showClashes ? "1" : "0"}">${intro}
${noscript}
${month === null ? "" : html`<p><a href="${settings}${inCalendar}">What's on from now</a></p>`}
${people}
${toggle}
${around}
<div${inView("list calendar", seen)}>${listClockLine(clock)}<p class="muted" data-none${rows.length === 0 ? "" : " hidden"}>${none}</p></div><div${inView("list", seen)}>${days.map(
    (d) =>
      html`<h2 class="day">${dayTitle(d.day, d.rows[0]?.when.tzid ?? zone, now)}</h2><ul class="one">${d.rows.map((r) => row(r, listCtx))}</ul>`,
  )}</div><div data-view="calendar" data-dots${seen === "calendar" ? "" : " hidden"}>${onCalendar({
    m: span.m,
    picked: picked ?? (span.m === today ? today : null),
    active: view.view === "calendar",
    now,
    zone,
    // A calendar whose own zone is still in yesterday has rows there.
    first: drawn.map((r) => dayOf(r.when, now, zone)).reduce((a, b) => (b < a ? b : a), today),
    last: span.yearLast,
    placed,
    ctx,
    settings,
    at,
  })}</div>${year === null ? "" : html`<div${inView("year", seen)}>${year}</div>`}</div>${
    lines === "" ? "" : html`<div${inView("list", seen)}>${lines}</div>`
  }</div>${add}${viewAssets()}${addTypedAssets()}${whatsOnBusyAssets()}`;
}

/**
 * What's on as a calendar (DESIGN §10 rc72): the list's rows on each of their days, and those of
 * the days beside its month. ‹ › turn month by month through the year (rc76), and no further.
 */
function onCalendar(input: {
  readonly m: string;
  readonly picked: string | null;
  /** The calendar is the view asked for: what Going made is said in it. */
  readonly active: boolean;
  readonly now: string;
  readonly zone: string | null;
  readonly first: string;
  readonly last: string;
  readonly placed: readonly { readonly row: OnRow; readonly days: readonly string[] }[];
  readonly ctx: RowContext;
  /** The page with its settings, which every link keeps. */
  readonly settings: string;
  readonly at: InstantOf;
}): Html {
  const { m, now, picked } = input;
  return monthCalendar({
    m,
    today: todayIn(now, input.zone),
    days: calendarDays(input.placed, now, {
      clock: input.ctx.clock,
      mark: (r) => ({ ...onMark(r.on), dim: r.on.clashes }),
      draw: (r, d) =>
        row(r, { ...input.ctx, calendar: { m, day: d }, anchor: input.active && d === picked }),
      at: input.at,
      zone: input.zone,
    }),
    picked,
    href: (to, on) => `${input.settings}${calendarQuery(to, on)}`,
    reach: { first: input.first, last: input.last },
    byMonth: true,
    roomy: true,
  });
}

/** "March 2027". */
const longMonth = (month: string) =>
  `${MONTHS[Number(month.slice(5)) - 1] ?? ""} ${month.slice(0, 4)}`;

const MONTH = new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: "UTC" });

/** "the end of January": the month whose last day is the last before `until` (rc72). */
export function reachText(until: string): string {
  const last = Temporal.Instant.from(until).subtract({ nanoseconds: 1 });
  return `the end of ${MONTH.format(new Date(last.epochMilliseconds))}`;
}

/** Which of home's list, and for What's on, whether to show what clashes (rc62). */
export interface HomeView {
  readonly show: Show;
  readonly clashes: boolean;
  /** rc70: only what someone whose answer you may read is going to. */
  readonly known: boolean;
  /** rc71 D4: with what's on around here — listed calendars you don't follow. */
  readonly around: boolean;
  /** This instance has a Google client, so Google's busy times may count (rc41). */
  readonly google: boolean;
  /** The event a row's Going just made, to say so on its row (rc62); from the query. */
  readonly went: string | null;
  /** The event just deleted, to say so with Undo (rc79 E2); from the query. */
  readonly deleted?: string | null;
  /** rc72: the view asked for by a link (`view`), or null when none was, and the list shows. */
  readonly view?: HomeViews | null;
  /**
   * rc72: what the calendar shows (`m`, a month or a day's weeks) and the day picked. In What's on
   * a month is the page's (rc76): its list has it too.
   */
  readonly m?: string | null;
  readonly day?: string | null;
  /** rc79: Your events' calendar in hours, from this day; and the empty hour tapped on `day`. */
  readonly hours?: string | null;
  readonly at?: string | null;
  /** rc81: the heading whose lines are all drawn: a day, a month, "needs", "others", "later", "past". */
  readonly more?: string | null;
}

/** rc72: the two views of its days, home's and a group's page's. */
export type HomeShows = "list" | "calendar";
/** rc76: and the year, on home's lists alone. */
export type HomeViews = HomeShows | "year";

/** A `view` from the query: only "list" or "calendar" mean anything. */
export function homeShowsOf(value: string | undefined): HomeShows | null {
  return value === "list" || value === "calendar" ? value : null;
}

/** The same on home, where "year" is one too (rc76). */
export function homeViewOf(value: string | undefined): HomeViews | null {
  return value === "year" ? value : homeShowsOf(value);
}

/** The year in a link to home (rc76). */
const YEAR_QUERY = "&view=year";

/** Its icon, beside the list's and the calendar's. */
const yearLink = (href: string, shown: HomeViews): ViewLink => ({
  view: "year",
  name: "Year",
  icon: YEAR_ICON,
  href,
  current: shown === "year",
});

/** The attributes of a part of the page in one view, or in those named: hidden in any other. */
const inView = (views: string, shown: HomeViews) =>
  html` data-view="${views}"${views.split(" ").includes(shown) ? "" : html` hidden`}`;

/** The year of small months (rc76), from what the page's calendar has in each of them. */
function yearOf(input: {
  readonly today: string;
  readonly times: readonly { readonly when: Dated; readonly from?: string }[];
  readonly href: (month: string) => string;
  readonly google: boolean;
}): Html {
  const { today, times, href, google } = input;
  const { first, last } = yearDays(today);
  return yearCalendar({
    today,
    marked: daysMarked(times, first, last),
    href,
    google,
  });
}

/** The first and last day of the year (rc76): this month and the eleven after it. */
const yearDays = (today: string) => ({
  first: `${today.slice(0, 7)}-01`,
  last: plusDays(yearUntil(midnight(today)).slice(0, 10), -1),
});

/** What is on, marked on its days: its emoji or its dot, in its calendar's colour (rc84). */
const onMark = (e: OnEvent) => ({ kind: "dot", colour: e.colour, ...markedOn(e) }) as const;

/** The marks a row puts on its days (rc72): your event a dot or its emoji, an option its letter. */
function dayMark(r: Row): Mark {
  if (r.kind === "option") return { kind: "letter", letter: r.letter, name: r.name };
  if (r.kind === "on") return onMark(r.on);
  return eventMark(r.access);
}

/** The month or weeks and the day a calendar's link asks for (rc72); nonsense is null. */
export function askedOf(view: Pick<HomeView, "m" | "day">): {
  readonly m: string | null;
  readonly day: string | null;
} {
  const { m = null, day = null } = view;
  return {
    m: m !== null && shows(m) ? m : null,
    day: day !== null && DAY.test(day) && shows(day) ? day : null,
  };
}

/**
 * Rows on their days, as a calendar draws them (rc72): each day's in order, with its marks,
 * whose names have the time there (rc75).
 */
export function calendarDays<R extends { readonly when: Dated }>(
  placed: readonly { readonly row: R; readonly days: readonly string[] }[],
  now: string,
  as: {
    readonly mark: (r: R) => Mark;
    readonly draw: (r: R, day: string) => Html;
    readonly at?: InstantOf;
    /** Whose clock says which day is today (clockOf). */
    readonly zone?: string | null;
    readonly clock: ListClock;
    /** The page with all of a day's lines (rc81), null on it; without this, all are drawn. */
    readonly rest?: (day: string) => string | null;
    readonly keep?: (r: R) => boolean;
  },
): Map<string, CalendarDay> {
  const onDays = new Map<string, R[]>();
  for (const { row: r, days } of placed)
    for (const d of days) {
      const on = onDays.get(d);
      if (on === undefined) onDays.set(d, [r]);
      else on.push(r);
    }
  const at = as.at ?? instants();
  const zone = as.zone ?? null;
  const days = new Map<string, CalendarDay>();
  for (const [d, rs] of onDays) {
    const ordered = inDayOrder(rs, at);
    const marks = ordered.map((r): Mark => {
      const mark = as.mark(r);
      if (mark.name === undefined) return mark;
      return { ...mark, name: timedName(r.when, d, mark.name, placeApart(r.when, as.clock)) };
    });
    days.set(d, {
      marks,
      label: dayCalled(dayHeading(d, zone, now), marks),
      heading: dayTitle(d, zone, now),
      rows: firstLines(ordered, (r) => as.draw(r, d), as.rest?.(d) ?? null, as.keep),
    });
  }
  return days;
}

/**
 * The weeks or month Your events' calendar shows, and the day picked in it: today, unasked. In its
 * hours (rc79), the day they are from, and the empty hour picked, if one is.
 */
function homeDays(view: Pick<HomeView, "m" | "day" | "hours" | "at">, today: string) {
  const { m, day } = askedOf(view);
  const hours = hoursFrom(view.hours);
  if (hours !== null) {
    const at = day === null ? null : hourAsked(view.at);
    return { m: hours, day: at === null ? null : day, at, hours };
  }
  return { m: m ?? day ?? today, day: day ?? (m === null ? today : null) };
}

/**
 * Your events as a calendar (DESIGN §10 rc72): what the list holds, by month — your events
 * (past ones too, muted), the options on the table, and under All what's on, which reaches
 * only its 14 days, and what you saved, however far (rc76). Each day's rows are the list's rows.
 */
function calendarOf(input: {
  readonly view: HomeView;
  readonly now: string;
  readonly zone: string | null;
  readonly events: readonly EventAccess[];
  readonly options: readonly OptionRow[];
  readonly on: readonly OnRow[];
  readonly ctx: RowContext;
}): Html {
  const { view, now, zone } = input;
  const today = todayIn(now, zone);
  if (hoursFrom(view.hours) !== null) return hoursOf(input, today);
  const { m, day: picked } = homeDays(view, today);
  const { start, end } = shownOf(m);
  const first = start.toString();
  const last = end.toString();
  const base = view.show === "mine" ? `${MINE}&` : "/?";
  const href = (to: string, on: string | null) =>
    `${base}view=calendar&m=${to}${on === null ? "" : `&day=${on}`}`;
  const rows: Row[] = [
    ...eventsBetween(input.events, first, last).map((s): Row => ({ kind: "event", ...s })),
    ...input.options,
    ...input.on,
  ];
  const days = calendarDays(
    rows.map((r) => ({ row: r, days: daysOf(r.when, first, last) })),
    now,
    {
      clock: input.ctx.clock,
      mark: dayMark,
      draw: (r, d) =>
        row(r, {
          ...input.ctx,
          calendar: { m, day: d },
          anchor: view.view === "calendar" && d === picked,
        }),
      zone,
      rest: (d) => (d === view.more ? null : `${href(m, d)}&more=${d}#cal-day`),
      keep: isWent(input.ctx),
    },
  );
  // Hours opens at the day picked, else at the first shown, or today when that is among them.
  const from = picked ?? (today >= first && today <= last ? today : m.length === 7 ? `${m}-01` : m);
  const toggle = daysOrHours({
    shown: "days",
    days: `${base}view=calendar`,
    hours: `${base}view=calendar&hours=`,
    from,
  });
  return html`${DAYS_OR_HOURS_STYLE}${toggle}${monthCalendar({
    m,
    today,
    days,
    picked,
    href,
    roomy: true,
    empty: (d) => ({ label: dayHeading(d, zone, now), heading: dayTitle(d, zone, now) }),
  })}`;
}

/** Your events' calendar in hours (rc79): what its days have, by the clock. */
function hoursOf(input: Parameters<typeof calendarOf>[0], today: string): Html {
  const { view, ctx } = input;
  const { m: from, day, at } = homeDays(view, today);
  const { first, last } = hoursReach(from);
  // By another clock than its own, something is at most two days off its date.
  const rows: Row[] = [
    ...eventsBetween(input.events, plusDays(first, -2), plusDays(last, 2)).map(
      (s): Row => ({ kind: "event", ...s }),
    ),
    ...[...input.options, ...input.on].filter((r) => readable(r.when) && near(r.when, first, last)),
  ];
  const base = `${view.show === "mine" ? `${MINE}&` : "/?"}view=calendar`;
  const shown = day ?? from;
  return html`${DAYS_OR_HOURS_STYLE}${daysOrHours({
    shown: "hours",
    days: shown === today ? base : `${base}&m=${shown}&day=${shown}`,
    hours: `${base}&hours=`,
    from,
  })}${hoursCalendar({
    from,
    today,
    items: inDayOrder(rows, ctx.clock.at).map(hourItem),
    clock: ctx.clock,
    picked: day === null || at == null ? null : { day, at },
    href: (to, on) =>
      `${base}&hours=${to}${on === null ? "" : `&day=${on.day}&at=${on.at}#start-title`}`,
    dayHref: (d) => `${base}&m=${d}&day=${d}#cal-day`,
  })}`;
}

/** A row as the hours draw it: with its row's words, and what the month marks it with. */
function hourItem(r: Row): HourItem {
  const { when } = r;
  const base = { when, first: false, times: timeOf(when), dates: datedTime(when) };
  if (r.kind === "option")
    return {
      ...base,
      kind: "opt",
      href: `${PLANS_PATH}/${r.threadId}`,
      name: r.name,
      letter: r.letter,
      more: r.answer === null ? "not answered" : `you: ${ANSWER[r.answer]}`,
    };
  if (r.kind === "on") {
    const e = r.on;
    return {
      ...base,
      ...markedOn(e),
      kind: "on",
      href: sheetPath(e),
      colour: e.colour,
      more: `${e.calendarName}${e.clashes ? ` · ${clashText(r.with)}` : ""}`,
      on: { start: e.startUtc ?? "", end: e.endUtc ?? "", clash: e.clashes, going: goes(e) },
    };
  }
  const { event, participation } = r.access;
  const mark = eventMark(r.access);
  const { emoji } = markedAt(r.access);
  const maybe = event.status === "scheduled" && participation.attendance === "maybe";
  return {
    ...base,
    kind: maybe ? "maybe" : "own",
    first: !maybe && mark.off === undefined,
    href: `${EVENTS_PATH}/${event.id}`,
    name: mark.name ?? "",
    emoji,
    ...(mark.off === undefined ? {} : { off: mark.off }),
  };
}

/**
 * Whose each event is, as a followed calendar's name is on its rows: the group it is from, to who
 * is in that group, else the person who made it, when that isn't you and you may see its people
 * (rc69). Two reads at most, however many events.
 */
async function whoseOf(
  storage: StoragePort,
  personId: string,
  events: readonly EventAccess[],
): Promise<ReadonlyMap<string, string>> {
  const groups = events.some((a) => a.event.groupId !== null)
    ? new Map((await listGroupsFor(storage, personId)).map((g) => [g.id, g.name]))
    : new Map<string, string>();
  const whose = new Map<string, string>();
  const theirs: string[] = [];
  for (const { event, participation } of events) {
    const group = event.groupId === null ? undefined : groups.get(event.groupId);
    if (group !== undefined) whose.set(event.id, group);
    else if (event.ownerId !== personId && canSee(participation.visibility, "participants"))
      theirs.push(event.id);
  }
  for (const [id, name] of await ownersOn(storage, theirs, personId)) whose.set(id, name);
  return whose;
}

async function rowContext(
  deps: HomeDeps,
  me: SignedIn,
  from: From,
  went: string | null,
  clock: ListClock,
  around = false,
): Promise<RowContext> {
  return {
    clock,
    csrf: me.csrfToken,
    from,
    went,
    around,
    undo: went === null ? null : await undoable(deps.storage, me.personId, went),
  };
}

/** "1 time", "3 times", or "2 options" when one of them has several events (rc73). */
function offered(onTable: readonly Plan[]): string {
  const word = timesWord(onTable.map((p) => p.events));
  return `${onTable.length} ${onTable.length === 1 ? word.slice(0, -1) : word}`;
}

/**
 * Yours, by name, on the days `on` and for as long as anything `found` that clashes goes on: it
 * clashes with what is on in its last week too (rc76).
 */
function yoursNamed(
  events: readonly EventAccess[],
  found: readonly OnEvent[],
  on: { readonly first: string; readonly last: string },
  at: InstantOf,
): NamedBusy[] {
  const last = found
    .filter((e) => e.clashes)
    .map((e) => plusDays(e.endLocal.slice(0, 10), 1))
    .reduce((a, b) => (b > a ? b : a), on.last);
  return namedBusy(eventsBetween(events, on.first, last), at);
}

/** What you saved past the days, as rows (rc76), saying what of yours each clashes with. */
function savedRowsOf(
  ahead: readonly OnEvent[],
  events: readonly EventAccess[],
  now: string,
): OnRow[] {
  return ahead.map((e) => {
    const names = namesNear(e, events, now);
    return { ...onRow({ ...e, clashes: names.length > 0 }, []), with: names };
  });
}

/** Home's list for a signed-in person (rc62). Reads only. */
export async function homeList(deps: HomeDeps, me: SignedIn, view: HomeView): Promise<Html> {
  const show = view.show;
  if (show === "on") return whatsOnList(deps, me, view);
  const now = deps.now();
  const [events, threads, drafts, followed, ahead] = await Promise.all([
    listEventsFor(deps.storage, me.personId),
    listThreadsFor(deps.storage, me.personId),
    listAskDrafts(deps.storage, me.personId),
    show === "all" ? whatsOn(deps.storage, me.personId, now) : Promise.resolve([]),
    // rc76: what you saved past the days. Mine is without it, as its days are.
    show === "all" ? savedAhead(deps.storage, me.personId, listUntil(now)) : Promise.resolve([]),
  ]);
  const needs: Html[] = [];
  const others: Html[] = [];
  const options: OptionRow[] = [];
  // Every open question at once: one by one, each more made the page wait longer.
  const asking = threads.filter((t) => t.onTable > 0);
  const [accesses, held] = await Promise.all([
    findThreadsForMember(
      deps.storage,
      asking.map((t) => t.id),
      me.personId,
    ),
    heldOnAny(deps.storage, {
      actorId: me.personId,
      threadIds: asking.filter((t) => t.organizerId === me.personId).map((t) => t.id),
      now,
    }),
  ]);
  const plans = await listPlansOf(deps.storage, accesses);
  for (const t of asking) {
    const access = accesses.find((a) => a.thread.id === t.id);
    if (access === undefined) continue;
    const onTable = (plans.get(t.id) ?? []).filter((p) => p.status === "on_table");
    const need = threadNeed({
      personId: me.personId,
      organizerId: t.organizerId,
      consensus: decidesByConsensus(access),
      shared: access.thread.sharedAt !== null,
      memberIds: access.members.map((m) => m.personId),
      onTable: onTable.map((p) => ({ voterIds: p.votes.map((v) => v.personId) })),
    });
    const { emoji, name } = marked({
      name: t.name,
      own: t.emoji,
      sourced: false,
      inherited: t.inheritedEmoji ?? null,
    });
    const link = html`${inRing(emoji)}<a href="${PLANS_PATH}/${t.id}">${name}</a>`;
    const choosing =
      t.organizerId === me.personId
        ? held.find((h) => h.threadId === t.id && h.kind === "choose" && h.outcome === null)
        : undefined;
    if (choosing !== undefined)
      needs.push(html`${link} <span class="muted">· ${choosingText(choosing, onTable)}</span>`);
    else if (need === "vote")
      needs.push(
        html`${link} · <strong class="attn">${t.waiting} waiting for your answer</strong>`,
      );
    else if (need === "choose")
      needs.push(html`${link} · <strong class="attn">everyone answered: choose</strong>`);
    else if (need === "so far")
      needs.push(html`${link} · <strong class="attn">${soFarText(access.members.length)}</strong>`);
    else if (need === "others")
      others.push(html`${link} <span class="muted">· asking about ${offered(onTable)}</span>`);
    for (const p of onTable)
      for (const e of p.events)
        options.push({
          kind: "option",
          when: {
            allDay: e.allDay,
            startLocal: e.startLocal,
            endLocal: e.endLocal,
            tzid: e.allDay ? null : t.tzid,
          },
          threadId: t.id,
          name: t.name,
          letter: p.letter ?? "",
          answer: p.votes.find((v) => v.personId === me.personId)?.answer ?? null,
        });
  }
  for (const a of events) {
    const need = eventNeed(a);
    if (need !== null)
      needs.push(
        html`${lineMark(a)}<a href="${EVENTS_PATH}/${a.event.id}">${markedAt(a).name}</a> · <strong class="attn">${NEED[need]}</strong>`,
      );
  }
  for (const d of drafts.filter(started))
    needs.push(
      html`${inRing(oneEmoji(d.body.emoji ?? ""))}<a href="${ASK_PATH}/${d.id}">${draftName(d)}</a> <span class="muted">· not asked yet</span>`,
    );

  const whose = await whoseOf(deps.storage, me.personId, events);
  const summary = (a: EventAccess) => {
    const name = whose.get(a.event.id);
    return html`${eventSummary(a, clock, now)}${name === undefined ? "" : html` <span class="muted">· ${name}</span>`}`;
  };
  const zone = clockOf(events);
  const split = splitEvents(events, now, undefined, zone);
  // Your scheduled events in the days, as busy times, to name what something on clashes with.
  const at = instants();
  const today = todayIn(now, zone);
  const listDays = { first: plusDays(today, -1), last: plusDays(listUntil(now).slice(0, 10), 1) };
  const yours = yoursNamed(events, followed, listDays, at);
  const on = followed
    // One you're going to is your event now, listed as one: never twice (rc62).
    .filter((e) => !goes(e) && !dayOver(e, now, zone))
    .map((e) => onRow(e, yours));
  const saved = savedRowsOf(ahead, events, now);
  const clock = listClock(
    at,
    [...events.map((a) => a.event), ...whens(options)],
    whens([...on, ...saved]),
  );
  const soon: Row[] = [
    ...split.soon.map((s): Row => ({ kind: "event", ...s })),
    ...options.filter((o) => readable(o.when) && placeOf(o.when, now, undefined, zone) === "soon"),
    ...on,
  ];
  const days = byDay(soon, now, at, zone);
  // rc76: then by month for a year, a series once in each.
  const { months: inMonths, after } = eventsAhead(events, now, zone);
  const yearEnd = yearUntil(now);
  const inYear = (r: Row) => placeOf(r.when, now, yearEnd, zone) === "soon";
  const later: (Row & { readonly dates?: number })[] = [
    ...inMonths.map((m) => ({ kind: "event" as const, ...m })),
    // rc73: an option that waits for you shows however far it is.
    ...options.filter(
      (o) =>
        readable(o.when) &&
        placeOf(o.when, now, undefined, zone) === "later" &&
        (o.answer === null || inYear(o)),
    ),
    ...saved.filter(inYear),
  ];
  const months = byMonth(later);
  // After the year, folded: your events, and what you saved.
  const folded = [
    ...after.map((a) => ({ start: a.event.startLocal, line: () => summary(a) })),
    ...saved
      .filter((r) => !inYear(r))
      .map((r) => ({
        start: r.when.startLocal,
        line: () => savedLine(r, now),
      })),
  ].sort((a, b) => a.start.localeCompare(b.start));
  const nothing =
    needs.length === 0 &&
    others.length === 0 &&
    days.length === 0 &&
    months.length === 0 &&
    folded.length === 0;
  const range = busyRange(now, listUntil(now));
  const ctx = { ...(await rowContext(deps, me, "all", view.went, clock)), whose };

  // rc72: the list, or the same days as a calendar, chosen by the icons beside the heading.
  const shown: HomeViews = view.view ?? "list";
  const listCtx = { ...ctx, anchor: shown === "list" };
  const listHref = show === "mine" ? MINE : "/";
  const base = show === "mine" ? `${MINE}&` : "/?";
  // rc81: the rest of a heading's lines are on the same page, asked for by its name.
  const restOf = (key: string) =>
    key === view.more ? null : `${base}view=list&more=${key}${key === "needs" ? "" : "#more"}`;
  const opened = (key: string) => (key === view.more ? html` id="more"` : "");
  const foldedAs = (key: string) => (key === view.more ? html` id="more" open` : "");
  const toggle = viewSwitch([
    { view: "list", name: "List", icon: LIST_ICON, href: listHref, current: shown === "list" },
    {
      view: "calendar",
      name: "Calendar",
      icon: CALENDAR_ICON,
      // rc79: in hours, the address is theirs, for the script to come back to.
      href: `${base}view=calendar${hoursFrom(view.hours) === null ? "" : `&hours=${hoursFrom(view.hours)}`}`,
      current: shown === "calendar",
    },
    yearLink(`${base}view=year`, shown),
  ]);
  const calendar = calendarOf({ view, now, zone, events, options, on: [...on, ...saved], ctx });
  const { first, last } = yearDays(today);
  const year = yearOf({
    today,
    // What was cancelled leaves its day free; the calendar still has it, struck through.
    times: [
      ...eventsBetween(
        events.filter((a) => !isOff(a)),
        first,
        last,
        MAX_YEAR,
      ),
      ...options,
      ...on,
      ...saved,
    ],
    href: (to) => `${base}view=calendar&m=${to}`,
    google: view.google,
  });
  const list = html`${
    nothing
      ? // rc62, rc79: an empty list offers the starts, Add and Ask when being its main buttons.
        html`<p class="muted">Nothing planned yet. Events you create, or are added to, show up here.</p>
<ul class="starts"><li><strong>Add</strong>, above: put something in your own calendar.</li>
<li><strong>Ask when</strong>, beside it: offer some dates and send one link, and everyone says which work.</li>
<li><a href="${FOLLOWING_PATH}">Follow a calendar</a>: a dance school's classes or a venue's programme, beside your own.</li>
<li><a href="${WHATS_ON_VIEW}#${ADD_ANCHOR}">Add to WhenDoWe</a>: a button for your browser that saves the event on the page you're reading.</li></ul>`
      : days.length === 0
        ? html`<p class="muted">Nothing in the next ${LIST_DAYS} days.</p>`
        : days.map(
            (d) =>
              html`<h2 class="day"${opened(d.day)}>${dayTitle(d.day, d.rows[0]?.when.tzid ?? zone, now)}</h2><ul class="one">${firstLines(d.rows, (r) => row(r, listCtx), restOf(d.day), isWent(listCtx))}</ul>`,
          )
  }
${months.map(
  ({ month, rows }) =>
    html`<h2 class="day"${opened(month)}>${monthName(month, now)}</h2><ul class="one">${firstLines(rows, (r) => row(r, inMonthOf(listCtx, month, r.dates)), restOf(month), isWent(listCtx))}</ul>`,
)}
${folded.length === 0 ? "" : html`<details${foldedAs("later")}><summary>Later (${folded.length})</summary><ul>${firstLines(folded, (f) => html`<li>${f.line()}</li>`, restOf("later"))}</ul></details>`}
${split.past.length === 0 ? "" : html`<details${foldedAs("past")}><summary>Past (${split.past.length})</summary><ul>${firstLines(split.past, (a) => html`<li>${summary(a)}</li>`, restOf("past"))}</ul></details>`}`;
  const views = html`<div${inView("list calendar", shown)}>${listClockLine(clock)}</div><div${inView("list", shown)}>${list}</div><div${inView("calendar", shown)}>${calendar}</div><div${inView("year", shown)}>${year}</div>`;
  // The page's script marks, and never hides, what Google says you're busy for (rc58), in
  // either view; the year has none of them.
  const body =
    days.length === 0
      ? views
      : html`<div data-whats-on="${BUSY_PATH}" data-from="${range.from}" data-to="${range.to}" data-clashes="1">${views}</div>`;

  return html`${on.length === 0 && saved.length === 0 ? "" : FOLLOW_STYLE}${STYLE}${VIEWS_STYLE}${CALENDAR_STYLE}${YEAR_STYLE}<div data-views="homeView"${view.view === null || view.view === undefined ? "" : html` data-chosen`}>${head(me, show, toggle, null, shown === "calendar" ? homeDays(view, today) : null, await deletedLine(deps, me, view.deleted ?? null))}
${
  needs.length === 0 && others.length === 0
    ? ""
    : // rc67 H3: what waits for you in a box of sun; what waits for others folded under it.
      html`<section class="needs">${needs.length === 0 ? "" : html`<div class="sun"><h2>Needs you</h2>${items(needs, restOf("needs"))}</div>`}${
        others.length === 0
          ? ""
          : html`<details${foldedAs("others")}><summary>${others.length} ${others.length === 1 ? "question" : "questions"} waiting for others</summary>${items(others, restOf("others"))}</details>`
      }</section>`
}
${body}</div>${viewAssets()}${addTypedAssets()}${on.length === 0 ? "" : whatsOnBusyAssets()}`;
}

export function registerHomeRoutes(app: Hono<AppEnv>): void {
  // rc62: Plans is a filter of home now. A link already sent, or bookmarked, still works.
  app.get(PLANS_PATH, (c) => c.redirect(MINE, 302));
}
