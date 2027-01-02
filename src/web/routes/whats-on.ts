// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Context, Hono } from "hono";
import { Temporal } from "temporal-polyfill";
import type { StoragePort } from "../../db/port.js";
import { leadingEmoji } from "../../emoji.js";
import { plusDays } from "../../events/day-list.js";
import { listEventsFor } from "../../events/event.js";
import { hideTold } from "../../events/tell.js";
import { hideFromAroundHere } from "../../following/directory.js";
import { go, goingFields, goingTo, undoGoing } from "../../following/going.js";
import { removeSaved, SAVED } from "../../following/saved.js";
import { followedEvent, type OnEvent } from "../../following/whats-on.js";
import { holdAction } from "../../held.js";
import { uuidv7 } from "../../ids.js";
import { type KnownPerson, listKnownPeople } from "../../people/known.js";
import { type AccountLimits, LimitReachedError } from "../../people/limits.js";
import {
  type AskBody,
  askNow,
  MAX_ASK_EMAILS,
  saveAskDraft,
  startAskDraft,
} from "../../plans/ask.js";
import { EVENTS_PATH, type Html, html, WHATS_ON_VIEW } from "../layout.js";
import {
  applyPick,
  type Chip,
  carriedFilter,
  chipsRefusal,
  NO_LEVERS,
  peoplePicker,
  pickerAction,
  readChips,
} from "../people-picker.js";
import {
  type AppEnv,
  page,
  rejectedPage,
  requireSignedIn,
  type SignedIn,
  verifyFormCsrf,
} from "../session.js";
import { DAY as DAY_KEY, shows } from "../views.js";
import { ASK_PATH, askProblem, fromChips } from "./ask.js";
import { clashText, namesNear } from "./events.js";
import { FOLLOW_STYLE, FOLLOWING_PATH } from "./following.js";
import { PLANS_PATH } from "./plans.js";

// A followed event's sheet (DESIGN §10 rc58): a page of its own, shown only to someone who
// follows its calendar; Going makes it an event of yours (rc59), and Invite people starts an
// Ask (rc46) with its time as the one option, from a short "Who's coming?" step (rc62): Ask
// them, Share in a group chat, or More options… for the whole Ask page. What's on itself is a filter of home now (rc62),
// and its old page redirects there. GETs write nothing.

export const WHATS_ON_PATH = "/whats-on";

export { WHATS_ON_VIEW };

/** Which of home's lists a row's Going or Undo was pressed in, to go back to (rc62). */
export type From = "all" | "on" | "clashes";

/** A form's `from`, if it is one; anything else isn't, so nothing redirects elsewhere. */
export function fromOf(value: unknown): From | null {
  return value === "all" || value === "on" || value === "clashes" ? value : null;
}

/**
 * The list a row was in, with the event Going made, when it made one, to say so there; and in
 * What's on, with what's around here still shown when it was (rc71 D4); and the list's calendar
 * when the row was in that (rc72, calendarQuery).
 */
export function listPath(
  from: From,
  went: string | null = null,
  around = false,
  calendar = "",
): string {
  const on = from === "on" ? WHATS_ON_VIEW : `${WHATS_ON_VIEW}&clashes=1`;
  const home = calendar === "" ? "/" : `/?${calendar.slice(1)}`;
  const path = from === "all" ? home : `${on}${around ? "&around=1" : ""}${calendar}`;
  if (went === null) return path;
  return `${path}${path === "/" ? "?" : "&"}went=${encodeURIComponent(went)}#went`;
}

/**
 * A calendar in a link (rc72): the weeks or month it shows and the day picked, each
 * only when it is one. From a row's form it is there only when the row was in the calendar.
 */
export function calendarQuery(m: unknown, day: unknown): string {
  const weeks = typeof m === "string" && shows(m) ? `&m=${m}` : "";
  const picked = typeof day === "string" && DAY_KEY.test(day) && shows(day) ? `&day=${day}` : "";
  return `&view=calendar${weeks}${picked}`;
}

/** One month's page of What's on in a link (rc76): "&m=2027-03", or "" for anything else. */
export function monthQuery(m: unknown): string {
  return typeof m === "string" && m.length === 7 && shows(m) ? `&m=${m}` : "";
}

/** The calendar a row's form was in, to come back to, or the month's list (rc76). */
const calendarOfForm = (form: Record<string, unknown>) =>
  form.day === undefined ? monthQuery(form.m) : calendarQuery(form.m, form.day);

export interface WhatsOnDeps {
  readonly storage: StoragePort;
  readonly now: () => string;
  /** rc60: an instance with no mail holds nothing; each person's link is copied instead. */
  readonly noMail?: boolean;
  /** rc80: what one account can make (AuthDeps.limits). */
  readonly limits?: AccountLimits;
}

/** "Who's coming?" (rc62): a GET, so a row's Invite is a link-like form that makes nothing. */
export function invitePath(e: Pick<OnEvent, "calendarId">): string {
  return `${WHATS_ON_PATH}/${encodeURIComponent(e.calendarId)}/invite`;
}

/** A followed event's sheet: its calendar in the path, its UID (which may hold "/") in `e`. */
export function sheetPath(e: Pick<OnEvent, "calendarId" | "uid">): string {
  return `${WHATS_ON_PATH}/${encodeURIComponent(e.calendarId)}?e=${encodeURIComponent(e.uid)}`;
}

const DAY = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});
const WEEKDAY = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" });
const dayText = (d: string) => DAY.format(new Date(`${d}T00:00:00Z`));

/** "Today", "Tomorrow", else "Thursday 26 November": today as the calendar's own zone has it. */
export function dayHeading(day: string, zone: string | null, now: string): string {
  // No zone is more than a day from UTC: a day further off is neither today nor tomorrow.
  const utc = now.slice(0, 10);
  if (day > plusDays(utc, 2) || day < plusDays(utc, -1)) return dayText(day);
  const today = Temporal.Instant.from(now)
    .toZonedDateTimeISO(zone ?? "UTC")
    .toPlainDate();
  if (day === today.toString()) return `Today · ${dayText(day)}`;
  if (day === today.add({ days: 1 }).toString()) return `Tomorrow · ${dayText(day)}`;
  return dayText(day);
}

/** "19:00–23:00", "20:00 – Sat 01:00", "All day", or "All day, to Sunday 29 November". */
function timeText(e: OnEvent): string {
  if (e.allDay) {
    const first = Temporal.PlainDate.from(e.startLocal);
    const last = Temporal.PlainDate.from(e.endLocal).subtract({ days: 1 });
    return Temporal.PlainDate.compare(last, first) > 0
      ? `All day, to ${dayText(last.toString())}`
      : "All day";
  }
  const from = e.startLocal.slice(11, 16);
  const to = e.endLocal.slice(11, 16);
  if (e.endLocal.slice(0, 10) === e.startLocal.slice(0, 10))
    return from === to ? from : `${from}–${to}`;
  return `${from} – ${WEEKDAY.format(new Date(`${e.endLocal.slice(0, 10)}T00:00:00Z`))} ${to}`;
}

/**
 * A feed's link, as a link (rc58). The reader keeps only http: and https: ones (read.ts); an
 * href from a feed is checked again here, as it is the one place its text becomes markup.
 */
function feedLink(url: string | null): Html | string {
  if (url === null || !/^https?:\/\//i.test(url)) return "";
  return html`<p><a href="${url}" rel="noreferrer noopener">${url}</a></p>`;
}

const STYLE = html`<style>
  .sheet { border-left: 4px solid var(--fc); padding-left: .75rem; }
  .sheet .description { white-space: pre-line; }
</style>`;

/**
 * rc70: who told you they're going — "Lea is going", "Lea and Tom are going", "Lea, Tom and Ana
 * are going". Names only: whoever's answer you may read, never a count of anyone else's.
 */
export function toldGoingText(names: readonly string[]): string {
  if (names.length === 0) return "";
  const last = names[names.length - 1] ?? "";
  const list = names.length === 1 ? last : `${names.slice(0, -1).join(", ")} and ${last}`;
  return `${list} ${names.length === 1 ? "is" : "are"} going`;
}

/**
 * rc70 T3b: on an event you see only because someone told you, from a calendar you don't follow —
 * Follow this calendar, so what it holds is in What's on from now on, and Not for me, which hides
 * it for you only and tells nobody.
 */
function toldOnlyPart(e: OnEvent, me: SignedIn): Html {
  // One they saved from a page (rc61) has no calendar to follow.
  const follow =
    e.calendarUrl === null
      ? ""
      : html`<form method="post" action="${FOLLOWING_PATH}">
  <input type="hidden" name="csrf" value="${me.csrfToken}" /><input type="hidden" name="calendar" value="${e.calendarId}" />
  <p><button type="submit">Follow this calendar</button> <span class="muted">Everything ${e.calendarName} holds, in What's on.</span></p>
</form>`;
  return html`${follow}
<form method="post" action="${WHATS_ON_PATH}/${encodeURIComponent(e.calendarId)}/not-for-me">
  <input type="hidden" name="csrf" value="${me.csrfToken}" /><input type="hidden" name="e" value="${e.uid}" />
  <p><button type="submit">Not for me</button> <span class="muted">Hidden for you; nobody is told.</span></p>
</form>`;
}

/**
 * rc71 D4: on an event from a listed calendar you don't follow — Follow this calendar, so it is
 * yours from now on, and Not for this calendar, which leaves it out of your Around here, for you
 * only. Neither tells anybody, and nothing counts them.
 */
function aroundHerePart(e: OnEvent, me: SignedIn): Html {
  return html`<form method="post" action="${FOLLOWING_PATH}">
  <input type="hidden" name="csrf" value="${me.csrfToken}" /><input type="hidden" name="calendar" value="${e.calendarId}" />
  <p><button type="submit">Follow this calendar</button> <span class="muted">Everything ${e.calendarName} holds, in What's on.</span></p>
</form>
<form method="post" action="${WHATS_ON_PATH}/${encodeURIComponent(e.calendarId)}/not-for-this-calendar">
  <input type="hidden" name="csrf" value="${me.csrfToken}" />
  <p><button type="submit">Not for this calendar</button> <span class="muted">Left out of what's around here, for you; nobody is told.</span></p>
</form>`;
}

/** You're going to it (rc59), and haven't cancelled your event. */
const goes = (e: OnEvent) => e.going !== null && !e.going.cancelled;

/**
 * Going, on a followed event's sheet (rc59): the button, or your event once you went — never
 * the button again, as one followed event makes one event of yours.
 */
function goingPart(e: OnEvent & { readonly cancelled: boolean }, me: SignedIn): Html | string {
  if (e.going !== null) {
    const yours = html`<a href="${EVENTS_PATH}/${e.going.eventId}">your event</a>`;
    return e.going.cancelled
      ? html`<p>You cancelled ${yours} from this.</p>`
      : html`<p><strong>You're going.</strong> It's ${yours} now, in your calendar.</p>`;
  }
  if (e.cancelled) return "";
  if (goingFields(e) === null)
    return html`<p class="muted">It has no length, so it can't be an event of yours.</p>`;
  return html`<form method="post" action="${WHATS_ON_PATH}/${encodeURIComponent(e.calendarId)}/going">
  <input type="hidden" name="csrf" value="${me.csrfToken}" />
  <input type="hidden" name="e" value="${e.uid}" />
  <p><button type="submit">Going</button> <span class="muted">Make it an event of yours, in your calendar. Nobody is told.</span></p>
</form>`;
}

/** What of yours a followed event clashes with, by name (rc62), however far ahead it is (rc76). */
async function clashesWith(deps: WhatsOnDeps, me: SignedIn, e: OnEvent): Promise<string[]> {
  if (!e.clashes) return [];
  return namesNear(e, await listEventsFor(deps.storage, me.personId), deps.now());
}

/** rc61: Remove, on an event you saved from a page. */
function savedPart(e: OnEvent, me: SignedIn): Html {
  return html`<form method="post" action="${WHATS_ON_PATH}/${SAVED}/remove">
  <input type="hidden" name="csrf" value="${me.csrfToken}" /><input type="hidden" name="e" value="${e.uid}" />
  <p><button type="submit">Remove</button> <span class="muted">Take it out of What's on.</span></p>
</form>`;
}

function sheetPage(
  e: OnEvent & { readonly cancelled: boolean },
  me: SignedIn,
  names: readonly string[],
  /** rc78: the New event form just saved it, to say so. */
  justSaved: boolean,
): Html {
  const day = dayText(e.startLocal.slice(0, 10));
  return html`${FOLLOW_STYLE}${STYLE}${justSaved ? html`<p role="status"><strong>Saved in What's on.</strong> Only you see it.</p>` : ""}<div class="sheet fc-${e.colour}">
<h1>${e.title}</h1>
${e.cancelled ? html`<p class="error">Cancelled.</p>` : ""}
<p>${day} · ${timeText(e)}${e.tzid === null ? "" : html` <span class="muted">${e.tzid}</span>`}</p>
${e.location === null ? "" : html`<p>${e.location}</p>`}
${e.description === null ? "" : html`<p class="description">${e.description}</p>`}
${feedLink(e.url)}
<p class="muted"><span class="fc-dot" aria-hidden="true"></span>${e.calendarUrl === null ? "" : "From "}${e.calendarName}${e.aroundHere ? ", around here: a calendar you don't follow" : e.toldOnly && e.calendarUrl !== null ? ", a calendar you don't follow" : ""}.${goes(e) ? "" : html` It isn't an event of yours: nobody is asked anything about it.`}</p>
${e.toldGoing.length === 0 ? "" : html`<p class="told"><strong>${toldGoingText(e.toldGoing)}.</strong> <span class="muted">They told you.</span></p>`}
${e.clashes ? html`<p class="muted">${clashText(names)}.</p>` : ""}
</div>
${goingPart(e, me)}
${e.calendarId === SAVED && !e.toldOnly ? savedPart(e, me) : ""}
${e.toldOnly && !goes(e) ? toldOnlyPart(e, me) : ""}
${e.aroundHere ? aroundHerePart(e, me) : ""}
${
  e.cancelled
    ? ""
    : html`<form method="get" action="${invitePath(e)}">
  <input type="hidden" name="e" value="${e.uid}" />
  <p><button type="submit">Invite people</button> <span class="muted">Ask who's coming, with this as the one time.</span></p>
</form>`
}
<p><a href="${e.aroundHere ? `${WHATS_ON_VIEW}&around=1` : WHATS_ON_VIEW}">What's on</a></p>`;
}

interface StepView {
  readonly e: OnEvent;
  readonly me: SignedIn;
  /** The list its row was in, to go back to; null from its sheet. */
  readonly from: From | null;
  readonly chips: readonly Chip[];
  readonly known: readonly KnownPerson[];
  readonly filter: string | null;
  readonly problem: string | null;
  readonly noMail: boolean;
}

/**
 * "Who's coming?" (rc62): the event, who to ask, and three ways on — ask them, share a link in
 * a group chat, or the whole Ask page. The picker's buttons post here and draw it again.
 */
function stepPage(v: StepView): Html {
  const { e } = v;
  const back = v.from === null ? sheetPath(e) : listPath(v.from);
  return html`${FOLLOW_STYLE}${STYLE}<h1>Who's coming?</h1>
<div class="sheet fc-${e.colour}">
<p><strong>${e.title}</strong></p>
<p>${dayText(e.startLocal.slice(0, 10))} · ${timeText(e)}${e.tzid === null ? "" : html` <span class="muted">${e.tzid}</span>`}</p>
${e.location === null ? "" : html`<p>${e.location}</p>`}
${feedLink(e.url)}
</div>
${v.problem === null ? "" : html`<p class="error" role="alert">${v.problem}</p>`}
<form method="post" action="${invitePath(e)}">
<input type="hidden" name="csrf" value="${v.me.csrfToken}" />
<input type="hidden" name="e" value="${e.uid}" />
${v.from === null ? "" : html`<input type="hidden" name="from" value="${v.from}" />`}
${peoplePicker({
  chips: v.chips,
  known: v.known,
  levers: NO_LEVERS,
  filter: v.filter,
  lead: "Who are you asking? Each is asked whether this time works, and sees the whole question.",
  group: null,
  exclude: new Set(),
})}
<p class="row wrap"><button class="primary" type="submit" name="act" value="ask">Ask them</button> <button type="submit" name="act" value="share">Share in a group chat</button> <button type="submit" name="act" value="more">More options…</button></p>
<p class="muted small">${v.noMail ? "This instance doesn't send email: after asking, copy each person's own link and send it to them." : "Asking emails them a minute later; until then you can undo it."} More options… is the whole Ask page, for more times or anything else.</p>
</form>
<p><a href="${back}">Back</a></p>`;
}

/** The Ask a followed event starts (rc58): its time the one option; title, place and link. */
export function inviteBody(e: OnEvent): AskBody {
  const event = e.allDay
    ? {
        allDay: true,
        startLocal: e.startLocal.slice(0, 10),
        endLocal: e.endLocal.slice(0, 10),
      }
    : { allDay: false, startLocal: e.startLocal.slice(0, 16), endLocal: e.endLocal.slice(0, 16) };
  return {
    title: e.title.slice(0, 200),
    emoji: e.emoji ?? leadingEmoji(e.title).emoji,
    location: e.location?.slice(0, 200) ?? null,
    note: e.url?.slice(0, 2000) ?? null,
    tzid: e.tzid,
    options: [[{ ...event, sid: uuidv7() }]],
    emails: [],
  };
}

export function registerWhatsOnRoutes(app: Hono<AppEnv>, deps: WhatsOnDeps): void {
  const notFound = (c: Context<AppEnv>) =>
    c.html(
      page(
        c,
        "Not found",
        html`<h1>Not found</h1><p>That isn't an event from a calendar you follow.</p><p><a href="${WHATS_ON_VIEW}">What's on</a></p>`,
      ),
      404,
    );

  /** Not found, unless you saved it from a page and went: then it says it's yours (rc61). */
  const goneTo = async (c: Context<AppEnv>, me: SignedIn, calendarId: string, uid: string) => {
    const going =
      calendarId === SAVED ? await goingTo(deps.storage, me.personId, { calendarId, uid }) : null;
    if (going === null) return notFound(c);
    return c.html(
      page(
        c,
        "It's yours already",
        html`<h1>It's yours already</h1><p>${going.cancelled ? html`You went, and cancelled it since: it's` : html`You're going, so it's`} <a href="${EVENTS_PATH}/${going.eventId}">your event</a> now, and no longer in What's on.</p><p><a href="${WHATS_ON_VIEW}">What's on</a></p>`,
      ),
    );
  };

  // rc62: What's on is a filter of home. A link already sent, or bookmarked, still works,
  // with what it asked for: "?clashes=1" still shows what clashes.
  app.get(WHATS_ON_PATH, (c) => {
    const query = new URL(c.req.url).search.slice(1);
    return c.redirect(query === "" ? WHATS_ON_VIEW : `${WHATS_ON_VIEW}&${query}`, 302);
  });

  app.get(`${WHATS_ON_PATH}/:calendar`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    c.header("Cache-Control", "private, no-store");
    const uid = c.req.query("e") ?? "";
    const e = await followedEvent(
      deps.storage,
      me.personId,
      c.req.param("calendar"),
      uid,
      deps.now(),
    );
    if (e === null) return goneTo(c, me, c.req.param("calendar"), uid);
    return c.html(
      page(
        c,
        e.title,
        sheetPage(
          e,
          me,
          await clashesWith(deps, me, e),
          e.calendarId === SAVED && !e.toldOnly && c.req.query("saved") === "1",
        ),
      ),
    );
  });

  // Going makes an event of yours (rc59), so it is a POST (§13: GET never mutates).
  app.post(`${WHATS_ON_PATH}/:calendar/going`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const uid = typeof form.e === "string" ? form.e : "";
    const e = await followedEvent(
      deps.storage,
      me.personId,
      c.req.param("calendar"),
      uid,
      deps.now(),
    );
    // A cancelled one offers no Going; one you went to before goes to your event.
    if (e === null || (e.cancelled && e.going === null))
      return goneTo(c, me, c.req.param("calendar"), uid);
    let went: Awaited<ReturnType<typeof go>>;
    try {
      went = await go(deps.storage, {
        personId: me.personId,
        event: e,
        now: deps.now(),
        limits: deps.limits,
      });
    } catch (error) {
      // rc80: Going makes an event of yours, so it counts as one.
      if (!(error instanceof LimitReachedError)) throw error;
      return c.html(
        page(
          c,
          "Not added",
          html`<h1>Not added to your events</h1>
<p>${error.message}</p>
<p><a href="${sheetPath(e)}">Back to ${e.title}</a></p>`,
        ),
        429,
      );
    }
    if (went.kind === "moment") return c.redirect(sheetPath(e), 303);
    // From a row of home's list (rc62): back to that list, which says so with Undo.
    // One you saved (rc61) is gone from What's on once it's yours, so from there, to your event.
    const from = fromOf(form.from);
    const listed = e.calendarId !== SAVED || e.toldOnly || from === "all";
    if (from !== null && listed)
      return c.redirect(
        listPath(from, went.eventId, form.around === "1", calendarOfForm(form)),
        303,
      );
    return c.redirect(`${EVENTS_PATH}/${went.eventId}`, 303);
  });

  // rc70 T3b: Not for me on a told event — hidden for you only, nobody told. A POST (§13).
  app.post(`${WHATS_ON_PATH}/:calendar/not-for-me`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const uid = typeof form.e === "string" ? form.e : "";
    await hideTold(deps.storage, me.personId, `${c.req.param("calendar")}/${uid}`);
    return c.redirect(WHATS_ON_PATH, 303);
  });

  // rc71 D4: Not for this calendar, from an Around here sheet — for you only, nobody told. A POST (§13).
  app.post(`${WHATS_ON_PATH}/:calendar/not-for-this-calendar`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    await hideFromAroundHere(deps.storage, me.personId, c.req.param("calendar"));
    return c.redirect(`${WHATS_ON_VIEW}&around=1`, 303);
  });

  // rc61: Remove, on an event you saved from a page: yours alone, so only ever your own. A POST (§13).
  app.post(`${WHATS_ON_PATH}/${SAVED}/remove`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    await removeSaved(deps.storage, me.personId, typeof form.e === "string" ? form.e : "");
    return c.redirect(WHATS_ON_VIEW, 303);
  });

  // Undo deletes the event Going made (rc62), so it is a POST (§13: GET never mutates).
  app.post(`${WHATS_ON_PATH}/:calendar/undo`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const uid = typeof form.e === "string" ? form.e : "";
    const back = listPath(
      fromOf(form.from) ?? "all",
      null,
      form.around === "1",
      calendarOfForm(form),
    );
    const result = await undoGoing(deps.storage, {
      personId: me.personId,
      event: { calendarId: c.req.param("calendar"), uid },
      now: deps.now(),
    });
    switch (result) {
      case "undone":
      case "none":
        return c.redirect(back, 303);
      case "changed":
        return c.html(
          page(
            c,
            "It's yours now",
            html`<h1>It's yours now</h1><p>You've changed it, or added people, since you went, so it isn't undone here. Cancel or delete it from its page.</p><p><a href="${back}">Back</a></p>`,
          ),
          409,
        );
      case "mirrored":
        return c.html(
          page(
            c,
            "In your calendar",
            html`<h1>It's in your calendar already</h1><p>Cancel or delete it from its page, so its copy goes too.</p><p><a href="${back}">Back</a></p>`,
          ),
          409,
        );
      default: {
        const unreachable: never = result;
        return unreachable;
      }
    }
  });

  /** The followed event a form or link names, if it can be invited to: not cancelled. */
  const invitable = async (me: SignedIn, calendar: string, uid: string) => {
    const e = await followedEvent(deps.storage, me.personId, calendar, uid, deps.now());
    return e === null || e.cancelled ? null : e;
  };

  // "Who's coming?" (rc62): drawn, and nothing made, until one of its buttons is pressed.
  app.get(`${WHATS_ON_PATH}/:calendar/invite`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    c.header("Cache-Control", "private, no-store");
    const e = await invitable(me, c.req.param("calendar"), c.req.query("e") ?? "");
    if (e === null) return notFound(c);
    return c.html(
      page(
        c,
        "Who's coming?",
        stepPage({
          e,
          me,
          from: fromOf(c.req.query("from")),
          chips: [],
          known: await listKnownPeople(deps.storage, me.personId),
          filter: null,
          problem: null,
          noMail: deps.noMail === true,
        }),
      ),
    );
  });

  // Its buttons: the picker's draw it again and write nothing; asking, sharing and More
  // options… make a question or a draft, so they are POSTs (§13: GET never mutates).
  app.post(`${WHATS_ON_PATH}/:calendar/invite`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const e = await invitable(
      me,
      c.req.param("calendar"),
      typeof form.e === "string" ? form.e : "",
    );
    if (e === null) return notFound(c);
    const known = await listKnownPeople(deps.storage, me.personId);
    const typed = readChips(form, MAX_ASK_EMAILS);
    const again = (
      chips: readonly Chip[],
      filter: string | null,
      problem: string | null,
      status: 200 | 400,
    ) =>
      c.html(
        page(
          c,
          "Who's coming?",
          stepPage({
            e,
            me,
            from: fromOf(form.from),
            chips,
            known,
            filter,
            problem,
            noMail: deps.noMail === true,
          }),
        ),
        status,
      );
    const pick = pickerAction(form);
    if (pick !== null) {
      const picked = applyPick({
        chips: typed,
        action: pick,
        known,
        max: MAX_ASK_EMAILS,
        filter: carriedFilter(form),
        exclude: new Set(),
      });
      return again(picked.chips, picked.filter, null, 200);
    }
    const body: AskBody = { ...inviteBody(e), ...fromChips(typed) };
    const act = form.enter === undefined ? form.act : "ask";
    if (act === "ask" || act === "share") {
      const refused =
        act === "ask" && typed.length === 0
          ? "Add who you're asking, or share it in a group chat."
          : chipsRefusal(typed, known);
      if (refused !== null) return again(typed, carriedFilter(form), refused, 400);
      const now = deps.now();
      let asked: Awaited<ReturnType<typeof askNow>>;
      try {
        asked = await askNow(deps.storage, {
          authorId: me.personId,
          body,
          now,
          limits: deps.limits,
        });
      } catch (err) {
        const message = askProblem(err);
        if (message === null) throw err;
        return again(typed, carriedFilter(form), message, 400);
      }
      // As the Ask page: emailing them waits a minute with Undo (A0); with no email, each
      // person's own link is copied from the thread's page (rc60).
      if (typed.length > 0 && deps.noMail !== true)
        await holdAction(deps.storage, {
          actorId: me.personId,
          threadId: asked.threadId,
          kind: "vote_links",
          now,
        });
      const step = act === "share" ? "#share" : deps.noMail === true ? "#links" : "";
      return c.redirect(`${PLANS_PATH}/${asked.threadId}${step}`, 303);
    }
    // More options… (and a sheet's Invite from before rc62): the Ask page, with a draft
    // made from the event and whoever was added here.
    const draft = await startAskDraft(deps.storage, {
      authorId: me.personId,
      groupId: null,
      now: deps.now(),
    });
    if (draft === null) return notFound(c);
    await saveAskDraft(deps.storage, {
      id: draft.id,
      authorId: me.personId,
      body,
      now: deps.now(),
    });
    return c.redirect(`${ASK_PATH}/${draft.id}`, 303);
  });
}
