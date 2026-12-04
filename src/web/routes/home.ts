// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Hono } from "hono";
import type { StoragePort } from "../../db/port.js";
import {
  byDay,
  type Dated,
  type EventNeed,
  eventNeed,
  LIST_DAYS,
  placeOf,
  splitEvents,
  threadNeed,
} from "../../events/day-list.js";
import { type EventAccess, listEventsFor } from "../../events/event.js";
import type { Answer } from "../../events/poll.js";
import { goingFields, undoable } from "../../following/going.js";
import { busyRange, type OnEvent, WHATS_ON_DAYS, whatsOn } from "../../following/whats-on.js";
import { type AskDraft, listAskDrafts } from "../../plans/ask.js";
import { listPlans } from "../../plans/plan.js";
import { decidesByConsensus, findThreadForMember, listThreadsFor } from "../../plans/thread.js";
import { dayLabel } from "../../plans/weeks.js";
import { BUSY_PATH, EVENTS_PATH, type Html, html } from "../layout.js";
import type { AppEnv, SignedIn } from "../session.js";
import { whatsOnBusyAssets } from "../whats-on-busy.js";
import { ASK_PATH } from "./ask.js";
import {
  clashNames,
  clashText,
  describeRRule,
  eventSummary,
  type NamedBusy,
  namedBusy,
  statusBadge,
  titleAt,
} from "./events.js";
import { FOLLOW_STYLE, FOLLOWING_PATH } from "./following.js";
import { PLANS_PATH } from "./plans.js";
import {
  dayHeading,
  type From,
  invitePath,
  sheetPath,
  WHATS_ON_PATH,
  WHATS_ON_VIEW,
} from "./whats-on.js";

// Home is one list (DESIGN §10 rc62): what needs you, then the next 14 days by day — your
// events solid, the options of open questions you're in dashed on each of their days — then
// your later events and the past, folded. What's on is in the days too, muted, and what of it
// clashes with something of yours says what with. Mine leaves What's on out; What's on is only
// what you follow, when you're free (rc58), with what clashes shown on asking. Drawn on the
// server; GETs write nothing.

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
}

const STYLE = html`<style>
  .one { list-style: none; padding: 0; display: grid; gap: .4rem; }
  .one > li { border-left: 4px solid var(--fg, currentColor); padding: .15rem 0 .15rem .75rem; }
  .one > li.opt { border-left-style: dashed; opacity: .85; }
  .one > li.on { border-left-color: var(--fc); opacity: .75; }
  .one > li.on.clash { opacity: .5; }
  .filters a, .filters strong { margin-right: .25rem; }
  .one .when { font-variant-numeric: tabular-nums; margin-right: .5rem; }
  .one form.go { display: inline; }
  .one form.go button { padding: .1rem .6rem; font-size: .9rem; }
  .one .went { margin: .25rem 0 0; scroll-margin-top: 4rem; }
  .day { font-size: 1.05rem; margin: 1.25rem 0 .5rem; }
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
}

type Row = OptionRow | EventRow | OnRow;

function onRow(e: OnEvent, yours: readonly NamedBusy[]): OnRow {
  return {
    kind: "on",
    when: { allDay: e.allDay, startLocal: e.startLocal, endLocal: e.endLocal, tzid: e.tzid },
    on: e,
    with: e.clashes ? clashNames(e, yours) : [],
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
}

/** Going, posted from a row (rc62): the sheet's Going, coming back to this list. */
function goingForm(e: OnEvent, ctx: RowContext): Html | string {
  if (e.going !== null || goingFields(e) === null) return "";
  return html` <form class="go" method="post" action="${WHATS_ON_PATH}/${encodeURIComponent(e.calendarId)}/going"><input type="hidden" name="csrf" value="${ctx.csrf}" /><input type="hidden" name="e" value="${e.uid}" /><input type="hidden" name="from" value="${ctx.from}" /><button type="submit">Going</button></form>`;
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
  return html`<div class="went" id="went">You're going to ${title}${
    undo === null
      ? "."
      : html` · <form class="go" method="post" action="${WHATS_ON_PATH}/${encodeURIComponent(undo.calendarId)}/undo"><input type="hidden" name="csrf" value="${ctx.csrf}" /><input type="hidden" name="e" value="${undo.uid}" /><input type="hidden" name="from" value="${ctx.from}" /><button type="submit">Undo</button></form>`
  }</div>`;
}

function row(r: Row, ctx: RowContext): Html {
  const when = html`<span class="when">${timeOf(r.when)}</span>`;
  if (r.kind === "on") {
    const e = r.on;
    // data-start and data-end are for the page's script, which marks what Google says is busy.
    // One you're going to is left alone by it: your Google copy is one of Google's busy times.
    return html`<li class="on fc-${e.colour}${e.clashes ? " clash" : ""}"${goes(e) ? " data-going" : ""} data-start="${e.startUtc ?? ""}" data-end="${e.endUtc ?? ""}">${when}<a href="${sheetPath(e)}">${e.title}</a> <span class="muted">· ${e.calendarName}${
      e.clashes ? ` · ${clashText(r.with)}` : ""
    }</span>${
      goes(e) && e.going !== null
        ? html` · <a href="${EVENTS_PATH}/${e.going.eventId}">You're going</a>${inviteForm(e, ctx)}${wentLine(e.going.eventId, e.title, ctx)}`
        : html`${goingForm(e, ctx)}${inviteForm(e, ctx)}`
    }</li>`;
  }
  if (r.kind === "option")
    return html`<li class="opt">${when}${r.letter} · <a href="${PLANS_PATH}/${r.threadId}">${r.name}</a> <span class="muted">· ${
      r.answer === null ? "not answered" : `you: ${ANSWER[r.answer]}`
    }</span></li>`;
  const e = r.access.event;
  return html`<li>${when}<a href="${EVENTS_PATH}/${e.id}">${titleAt(r.access)}</a>${statusBadge(r.access)}${
    e.rrule === null ? "" : html` <span class="muted">· ↻ ${describeRRule(e.rrule)}</span>`
  }${wentLine(e.id, titleAt(r.access), ctx)}</li>`;
}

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

/** Its title, else its first option's day as a question: "Fri 4 Dec?". */
export function draftName(d: AskDraft): string {
  if (d.body.title.trim() !== "") return d.body.title;
  const day = d.body.options
    .flat()
    .find((e) => e.startLocal !== "")
    ?.startLocal.slice(0, 10);
  return day === undefined ? "Untitled question" : `${dayLabel(day)}?`;
}

const items = (lines: readonly Html[]) => html`<ul>${lines.map((l) => html`<li>${l}</li>`)}</ul>`;

/** The top of home: its heading, Ask when, and the filters (rc62). */
function head(me: SignedIn, show: Show): Html {
  const filter = (which: Show, href: string, name: Html) =>
    show === which ? html`<strong>${name}</strong>` : html`<a href="${href}">${name}</a>`;
  return html`<h1>${show === "on" ? html`What's on` : "Your events"}</h1>
<form method="post" action="${ASK_PATH}"><input type="hidden" name="csrf" value="${me.csrfToken}" /><button class="primary" type="submit">Ask when</button></form>
<p class="filters">${filter("all", "/", html`All`)} · ${filter("mine", MINE, html`Mine`)} · ${filter("on", WHATS_ON_VIEW, html`What's on`)}</p>`;
}

/**
 * What's on, as a filter of home (rc62; rc58's page): what you and your groups follow, when
 * you're free. What clashes is left out, and Show what clashes — a link, so it works without
 * JavaScript — shows it dimmed, saying what with.
 */
async function whatsOnList(deps: HomeDeps, me: SignedIn, view: HomeView): Promise<Html> {
  const showClashes = view.clashes;
  const google = view.google;
  const now = deps.now();
  const ctx = await rowContext(deps, me, showClashes ? "clashes" : "on", view.went);
  const [events, all] = await Promise.all([
    listEventsFor(deps.storage, me.personId),
    whatsOn(deps.storage, me.personId, now),
  ]);
  const yours = namedBusy(splitEvents(events, now).soon);
  const shown = showClashes ? all : all.filter((e) => !e.clashes);
  const hidden = all.length - shown.length;
  const days = byDay(
    shown.map((e) => onRow(e, yours)),
    now,
  );
  // Without clashes shown, the toggle is there even with none, hidden: the script shows it
  // when Google's busy times take some out (F2b), adding to the count it holds.
  const toggle = showClashes
    ? html`<p><a href="${WHATS_ON_VIEW}">Hide what clashes</a></p>`
    : html`<p data-clash-toggle="${hidden}"${hidden === 0 ? " hidden" : ""}><a href="${WHATS_ON_VIEW}&amp;clashes=1">Show what clashes</a> <span class="muted" data-clash-count>(${
        hidden === 1 ? "1 event overlaps" : `${hidden} events overlap`
      } something of yours)</span></p>`;
  const intro = html`<p class="muted intro">The next ${WHATS_ON_DAYS} days from the calendars you and your groups follow, when you're free: what overlaps something of yours is left out. <a href="${FOLLOWING_PATH}">Calendars you follow</a></p>`;
  const noscript = google
    ? html`<noscript><p class="small muted">Without JavaScript, your Google busy times aren't counted.</p></noscript>`
    : "";
  if (all.length === 0)
    return html`${head(me, "on")}${intro}${noscript}<p class="muted">Nothing on in the next ${WHATS_ON_DAYS} days from the calendars you follow.</p>`;
  const range = busyRange(now);
  return html`${FOLLOW_STYLE}${STYLE}${head(me, "on")}
<div data-whats-on="${BUSY_PATH}" data-from="${range.from}" data-to="${range.to}" data-clashes="${showClashes ? "1" : "0"}">${intro}
${noscript}
${toggle}
<p class="muted" data-none${shown.length === 0 ? "" : " hidden"}>Nothing on when you're free in the next ${WHATS_ON_DAYS} days.</p>${days.map(
    (d) =>
      html`<h2 class="day">${dayHeading(d.day, d.rows[0]?.when.tzid ?? null, now)}</h2><ul class="one">${d.rows.map((r) => row(r, ctx))}</ul>`,
  )}</div>${whatsOnBusyAssets()}`;
}

/** Which of home's list, and for What's on, whether to show what clashes (rc62). */
export interface HomeView {
  readonly show: Show;
  readonly clashes: boolean;
  /** This instance has a Google client, so Google's busy times may count (rc41). */
  readonly google: boolean;
  /** The event a row's Going just made, to say so on its row (rc62); from the query. */
  readonly went: string | null;
}

async function rowContext(
  deps: HomeDeps,
  me: SignedIn,
  from: From,
  went: string | null,
): Promise<RowContext> {
  return {
    csrf: me.csrfToken,
    from,
    went,
    undo: went === null ? null : await undoable(deps.storage, me.personId, went),
  };
}

/** Home's list for a signed-in person (rc62). Reads only. */
export async function homeList(deps: HomeDeps, me: SignedIn, view: HomeView): Promise<Html> {
  const show = view.show;
  if (show === "on") return whatsOnList(deps, me, view);
  const now = deps.now();
  const [events, threads, drafts, followed] = await Promise.all([
    listEventsFor(deps.storage, me.personId),
    listThreadsFor(deps.storage, me.personId),
    listAskDrafts(deps.storage, me.personId),
    show === "all" ? whatsOn(deps.storage, me.personId, now) : Promise.resolve([]),
  ]);
  const needs: Html[] = [];
  const others: Html[] = [];
  const options: OptionRow[] = [];
  for (const t of threads.filter((t) => t.onTable > 0)) {
    const access = await findThreadForMember(deps.storage, t.id, me.personId);
    if (access === null) continue;
    const onTable = (await listPlans(deps.storage, access)).filter((p) => p.status === "on_table");
    const need = threadNeed({
      personId: me.personId,
      organizerId: t.organizerId,
      consensus: decidesByConsensus(access),
      memberIds: access.members.map((m) => m.personId),
      onTable: onTable.map((p) => ({ voterIds: p.votes.map((v) => v.personId) })),
    });
    const link = html`<a href="${PLANS_PATH}/${t.id}">${t.name}</a>`;
    if (need === "vote")
      needs.push(html`${link} · <strong class="attn">${t.waiting} waiting for your vote</strong>`);
    else if (need === "choose")
      needs.push(html`${link} · <strong class="attn">everyone answered: choose</strong>`);
    else if (need === "others")
      others.push(html`${link} <span class="muted">· ${t.onTable} on the table</span>`);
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
        html`<a href="${EVENTS_PATH}/${a.event.id}">${titleAt(a)}</a> · <strong class="attn">${NEED[need]}</strong>`,
      );
  }
  for (const d of drafts.filter(started))
    needs.push(
      html`<a href="${ASK_PATH}/${d.id}">${draftName(d)}</a> <span class="muted">· not asked yet</span>`,
    );

  const split = splitEvents(events, now);
  // Your scheduled events in the days, as busy times, to name what something on clashes with.
  const yours = namedBusy(split.soon);
  const on = followed
    // One you're going to is your event now, listed as one: never twice (rc62).
    .filter((e) => !goes(e))
    .map((e) => onRow(e, yours));
  const soon: Row[] = [
    ...split.soon.map((s): Row => ({ kind: "event", ...s })),
    ...options.filter((o) => placeOf(o.when, now) === "soon"),
    ...on,
  ];
  const days = byDay(soon, now);
  const nothing =
    needs.length === 0 && others.length === 0 && days.length === 0 && split.later.length === 0;
  const range = busyRange(now);
  const ctx = await rowContext(deps, me, "all", view.went);
  const summaries = (list: readonly EventAccess[]) => items(list.map(eventSummary));

  return html`${on.length === 0 ? "" : FOLLOW_STYLE}${STYLE}${head(me, show)}
${
  needs.length === 0 && others.length === 0
    ? ""
    : html`<section><h2>Needs you</h2>${needs.length === 0 ? html`<p class="muted">Nothing right now.</p>` : items(needs)}${
        others.length === 0
          ? ""
          : html`<details><summary>${others.length} ${others.length === 1 ? "question" : "questions"} waiting for others</summary>${items(others)}</details>`
      }</section>`
}
${
  nothing
    ? // rc62: an empty list offers the starts, Ask when being the page's one primary button.
      html`<p class="muted">Nothing planned yet. Events you create, or are added to, show up here.</p>
<ul class="starts"><li><strong>Ask when</strong>, above: offer some dates and send one link, and everyone says which work.</li>
<li><a href="${FOLLOWING_PATH}">Follow a calendar</a>: a dance school's classes or a venue's programme, beside your own.</li></ul>`
    : days.length === 0
      ? html`<p class="muted">Nothing in the next ${LIST_DAYS} days.</p>`
      : // The page's script marks, and never hides, what Google says you're busy for (rc58).
        html`<div data-whats-on="${BUSY_PATH}" data-from="${range.from}" data-to="${range.to}" data-clashes="1">${days.map(
          (d) =>
            html`<h2 class="day">${dayHeading(d.day, d.rows[0]?.when.tzid ?? null, now)}</h2><ul class="one">${d.rows.map((r) => row(r, ctx))}</ul>`,
        )}</div>${on.length === 0 ? "" : whatsOnBusyAssets()}`
}
${split.later.length === 0 ? "" : html`<details><summary>Later (${split.later.length})</summary>${summaries(split.later)}</details>`}
${split.past.length === 0 ? "" : html`<details><summary>Past (${split.past.length})</summary>${summaries(split.past)}</details>`}`;
}

export function registerHomeRoutes(app: Hono<AppEnv>): void {
  // rc62: Plans is a filter of home now. A link already sent, or bookmarked, still works.
  app.get(PLANS_PATH, (c) => c.redirect(MINE, 302));
}
