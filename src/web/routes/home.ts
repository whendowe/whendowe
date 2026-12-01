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
import { canSee } from "../../events/participation.js";
import type { Answer } from "../../events/poll.js";
import { type AskDraft, listAskDrafts } from "../../plans/ask.js";
import { listPlans } from "../../plans/plan.js";
import { decidesByConsensus, findThreadForMember, listThreadsFor } from "../../plans/thread.js";
import { dayLabel } from "../../plans/weeks.js";
import { EVENTS_PATH, type Html, html } from "../layout.js";
import type { AppEnv, SignedIn } from "../session.js";
import { ASK_PATH } from "./ask.js";
import { BUSY_LABEL, describeRRule, eventSummary, statusBadge } from "./events.js";
import { PLANS_PATH } from "./plans.js";
import { dayHeading } from "./whats-on.js";

// Home is one list (DESIGN §10 rc62): what needs you, then the next 14 days by day — your
// events solid, the options of open questions you're in dashed on each of their days — then
// your later events and the past, folded. Drawn on the server; GETs write nothing. What's on
// joins the list in U1b; until then it keeps its own page.

/** rc62: the old Plans page is home, showing what's yours. */
export const MINE = "/?show=mine";

export interface HomeDeps {
  readonly storage: StoragePort;
  readonly now: () => string;
}

const STYLE = html`<style>
  .one { list-style: none; padding: 0; display: grid; gap: .4rem; }
  .one > li { border-left: 4px solid var(--fg, currentColor); padding: .15rem 0 .15rem .75rem; }
  .one > li.opt { border-left-style: dashed; opacity: .85; }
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

type Row = OptionRow | EventRow;

function titleOf(access: EventAccess): string {
  return canSee(access.participation.visibility, "title") ? access.event.title : BUSY_LABEL;
}

function row(r: Row): Html {
  const when = html`<span class="when">${timeOf(r.when)}</span>`;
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
export async function homeList(deps: HomeDeps, me: SignedIn): Promise<Html> {
  const now = deps.now();
  const [events, threads, drafts] = await Promise.all([
    listEventsFor(deps.storage, me.personId),
    listThreadsFor(deps.storage, me.personId),
    listAskDrafts(deps.storage, me.personId),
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
  const soon: Row[] = [
    ...split.soon.map((s): Row => ({ kind: "event", ...s })),
    ...options.filter((o) => placeOf(o.when, now) === "soon"),
  ];
  const days = byDay(soon, now);
  const nothing =
    needs.length === 0 && others.length === 0 && days.length === 0 && split.later.length === 0;
  const summaries = (list: readonly EventAccess[]) => items(list.map(eventSummary));

  return html`${STYLE}<h1>Your events</h1>
<form method="post" action="${ASK_PATH}"><input type="hidden" name="csrf" value="${me.csrfToken}" /><button class="primary" type="submit">Ask when</button></form>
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
      : days.map(
          (d) =>
            html`<h2 class="day">${dayHeading(d.day, d.rows[0]?.when.tzid ?? null, now)}</h2><ul class="one">${d.rows.map(row)}</ul>`,
        )
}
${split.later.length === 0 ? "" : html`<details><summary>Later (${split.later.length})</summary>${summaries(split.later)}</details>`}
${split.past.length === 0 ? "" : html`<details><summary>Past (${split.past.length})</summary>${summaries(split.past)}</details>`}`;
}

export function registerHomeRoutes(app: Hono<AppEnv>): void {
  // rc62: Plans is a filter of home now. A link already sent, or bookmarked, still works.
  app.get(PLANS_PATH, (c) => c.redirect(MINE, 302));
}
