// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Hono } from "hono";
import type { StoragePort } from "../../db/port.js";
import {
  busyOf,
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
import { canSee } from "../../events/participation.js";
import type { Answer } from "../../events/poll.js";
import { busyRange, clashes, type OnEvent, whatsOn } from "../../following/whats-on.js";
import { type AskDraft, listAskDrafts } from "../../plans/ask.js";
import { listPlans } from "../../plans/plan.js";
import { decidesByConsensus, findThreadForMember, listThreadsFor } from "../../plans/thread.js";
import { dayLabel } from "../../plans/weeks.js";
import { BUSY_PATH, EVENTS_PATH, type Html, html } from "../layout.js";
import type { AppEnv, SignedIn } from "../session.js";
import { whatsOnBusyAssets } from "../whats-on-busy.js";
import { ASK_PATH } from "./ask.js";
import { BUSY_LABEL, describeRRule, eventSummary, statusBadge } from "./events.js";
import { FOLLOW_STYLE } from "./following.js";
import { PLANS_PATH } from "./plans.js";
import { dayHeading, sheetPath, WHATS_ON_PATH } from "./whats-on.js";

// Home is one list (DESIGN §10 rc62): what needs you, then the next 14 days by day — your
// events solid, the options of open questions you're in dashed on each of their days — then
// your later events and the past, folded. What's on is in the days too, muted, and what of it
// clashes with something of yours says what with. Mine leaves What's on out. Drawn on the
// server; GETs write nothing. What's on keeps its own page until it is a filter here too.

/** rc62: the old Plans page is home, showing what's yours. */
export const MINE = "/?show=mine";

/** Which of the list: all of it, or yours alone (rc62). */
export type Show = "all" | "mine";

export function showOf(query: string | undefined): Show {
  return query === "mine" ? "mine" : "all";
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

function titleOf(access: EventAccess): string {
  return canSee(access.participation.visibility, "title") ? access.event.title : BUSY_LABEL;
}

/** "Clashes with Board games", or, with nothing of yours to name, "with something of yours". */
export function clashText(names: readonly string[]): string {
  return `Clashes with ${names.length === 0 ? "something of yours" : names.join(", ")}`;
}

function row(r: Row): Html {
  const when = html`<span class="when">${timeOf(r.when)}</span>`;
  if (r.kind === "on") {
    const e = r.on;
    // data-start and data-end are for the page's script, which marks what Google says is busy.
    return html`<li class="on fc-${e.colour}${e.clashes ? " clash" : ""}" data-start="${e.startUtc ?? ""}" data-end="${e.endUtc ?? ""}">${when}<a href="${sheetPath(e)}">${e.title}</a> <span class="muted">· ${e.calendarName}${
      e.clashes ? ` · ${clashText(r.with)}` : ""
    }</span></li>`;
  }
  if (r.kind === "option")
    return html`<li class="opt">${when}${r.letter} · <a href="${PLANS_PATH}/${r.threadId}">${r.name}</a> <span class="muted">· ${
      r.answer === null ? "not answered" : `you: ${ANSWER[r.answer]}`
    }</span></li>`;
  const e = r.access.event;
  return html`<li>${when}<a href="${EVENTS_PATH}/${e.id}">${titleOf(r.access)}</a>${statusBadge(r.access)}${
    e.rrule === null ? "" : html` <span class="muted">· ↻ ${describeRRule(e.rrule)}</span>`
  }</li>`;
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

/** Home's list for a signed-in person (rc62). Reads only. */
export async function homeList(deps: HomeDeps, me: SignedIn, show: Show = "all"): Promise<Html> {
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
        html`<a href="${EVENTS_PATH}/${a.event.id}">${titleOf(a)}</a> · <strong class="attn">${NEED[need]}</strong>`,
      );
  }
  for (const d of drafts.filter(started))
    needs.push(
      html`<a href="${ASK_PATH}/${d.id}">${draftName(d)}</a> <span class="muted">· not asked yet</span>`,
    );

  const split = splitEvents(events, now);
  // Your scheduled events in the days, as busy times, to name what something on clashes with.
  const busy = split.soon
    .filter((s) => s.access.event.status === "scheduled")
    .map((s) => ({ name: titleOf(s.access), busy: busyOf(s.when) }));
  const on = followed
    // One you're going to is your event now, listed as one: never twice (rc62).
    .filter((e) => e.going === null || e.going.cancelled)
    .map(
      (e): OnRow => ({
        kind: "on",
        when: { allDay: e.allDay, startLocal: e.startLocal, endLocal: e.endLocal, tzid: e.tzid },
        on: e,
        with: e.clashes
          ? [...new Set(busy.filter((b) => clashes(e, [b.busy])).map((b) => b.name))]
          : [],
      }),
    );
  const soon: Row[] = [
    ...split.soon.map((s): Row => ({ kind: "event", ...s })),
    ...options.filter((o) => placeOf(o.when, now) === "soon"),
    ...on,
  ];
  const days = byDay(soon, now);
  const nothing =
    needs.length === 0 && others.length === 0 && days.length === 0 && split.later.length === 0;
  const filters = html`<p class="filters">${
    show === "all" ? html`<strong>All</strong>` : html`<a href="/">All</a>`
  } · ${show === "mine" ? html`<strong>Mine</strong>` : html`<a href="${MINE}">Mine</a>`} · <a href="${WHATS_ON_PATH}">What's on</a></p>`;
  const range = busyRange(now);
  const summaries = (list: readonly EventAccess[]) => items(list.map(eventSummary));

  return html`${on.length === 0 ? "" : FOLLOW_STYLE}${STYLE}<h1>Your events</h1>
<form method="post" action="${ASK_PATH}"><input type="hidden" name="csrf" value="${me.csrfToken}" /><button class="primary" type="submit">Ask when</button></form>
${filters}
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
    ? html`<p class="muted">Nothing planned yet. Events you create, or are added to, show up here.</p>`
    : days.length === 0
      ? html`<p class="muted">Nothing in the next ${LIST_DAYS} days.</p>`
      : // The page's script marks, and never hides, what Google says you're busy for (rc58).
        html`<div data-whats-on="${BUSY_PATH}" data-from="${range.from}" data-to="${range.to}" data-clashes="1">${days.map(
          (d) =>
            html`<h2 class="day">${dayHeading(d.day, d.rows[0]?.when.tzid ?? null, now)}</h2><ul class="one">${d.rows.map(row)}</ul>`,
        )}</div>${on.length === 0 ? "" : whatsOnBusyAssets()}`
}
${split.later.length === 0 ? "" : html`<details><summary>Later (${split.later.length})</summary>${summaries(split.later)}</details>`}
${split.past.length === 0 ? "" : html`<details><summary>Past (${split.past.length})</summary>${summaries(split.past)}</details>`}`;
}

export function registerHomeRoutes(app: Hono<AppEnv>): void {
  // rc62: Plans is a filter of home now. A link already sent, or bookmarked, still works.
  app.get(PLANS_PATH, (c) => c.redirect(MINE, 302));
}
