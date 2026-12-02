// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Context, Hono } from "hono";
import { Temporal } from "temporal-polyfill";
import type { StoragePort } from "../../db/port.js";
import { splitEvents } from "../../events/day-list.js";
import { listEventsFor } from "../../events/event.js";
import { go, goingFields, undoGoing } from "../../following/going.js";
import { followedEvent, type OnEvent } from "../../following/whats-on.js";
import { uuidv7 } from "../../ids.js";
import { type AskBody, saveAskDraft, startAskDraft } from "../../plans/ask.js";
import { EVENTS_PATH, type Html, html } from "../layout.js";
import {
  type AppEnv,
  page,
  rejectedPage,
  requireSignedIn,
  type SignedIn,
  verifyFormCsrf,
} from "../session.js";
import { ASK_PATH } from "./ask.js";
import { clashNames, clashText, namedBusy } from "./events.js";
import { FOLLOW_STYLE } from "./following.js";

// A followed event's sheet (DESIGN §10 rc58): a page of its own, shown only to someone who
// follows its calendar; Going makes it an event of yours (rc59), and Invite people starts an
// Ask (rc46) with its time as the one option. What's on itself is a filter of home now (rc62),
// and its old page redirects there. GETs write nothing.

export const WHATS_ON_PATH = "/whats-on";

/** What's on, as a filter of home's list (rc62). */
export const WHATS_ON_VIEW = "/?show=on";

/** Which of home's lists a row's Going or Undo was pressed in, to go back to (rc62). */
export type From = "all" | "on" | "clashes";

/** A form's `from`, if it is one; anything else isn't, so nothing redirects elsewhere. */
export function fromOf(value: unknown): From | null {
  return value === "all" || value === "on" || value === "clashes" ? value : null;
}

/** The list a row was in, with the event Going made, when it made one, to say so there. */
export function listPath(from: From, went: string | null = null): string {
  const path = from === "all" ? "/" : from === "on" ? WHATS_ON_VIEW : `${WHATS_ON_VIEW}&clashes=1`;
  if (went === null) return path;
  return `${path}${from === "all" ? "?" : "&"}went=${encodeURIComponent(went)}#went`;
}

export interface WhatsOnDeps {
  readonly storage: StoragePort;
  readonly now: () => string;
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

/** What of yours a followed event clashes with, by name (rc62). */
async function clashesWith(deps: WhatsOnDeps, me: SignedIn, e: OnEvent): Promise<string[]> {
  if (!e.clashes) return [];
  const now = deps.now();
  return clashNames(
    e,
    namedBusy(splitEvents(await listEventsFor(deps.storage, me.personId), now).soon),
  );
}

function sheetPage(
  e: OnEvent & { readonly cancelled: boolean },
  me: SignedIn,
  names: readonly string[],
): Html {
  const day = dayText(e.startLocal.slice(0, 10));
  return html`${FOLLOW_STYLE}${STYLE}<div class="sheet fc-${e.colour}">
<h1>${e.title}</h1>
${e.cancelled ? html`<p class="error">Cancelled.</p>` : ""}
<p>${day} · ${timeText(e)}${e.tzid === null ? "" : html` <span class="muted">${e.tzid}</span>`}</p>
${e.location === null ? "" : html`<p>${e.location}</p>`}
${e.description === null ? "" : html`<p class="description">${e.description}</p>`}
${feedLink(e.url)}
<p class="muted"><span class="fc-dot" aria-hidden="true"></span>From ${e.calendarName}.${goes(e) ? "" : html` It isn't an event of yours: nobody is asked anything about it.`}</p>
${e.clashes ? html`<p class="muted">${clashText(names)}.</p>` : ""}
</div>
${goingPart(e, me)}
${
  e.cancelled
    ? ""
    : html`<form method="post" action="${WHATS_ON_PATH}/${encodeURIComponent(e.calendarId)}/invite">
  <input type="hidden" name="csrf" value="${me.csrfToken}" />
  <input type="hidden" name="e" value="${e.uid}" />
  <p><button type="submit">Invite people</button> <span class="muted">Ask who's coming, with this time as the one option.</span></p>
</form>`
}
<p><a href="${WHATS_ON_VIEW}">What's on</a></p>`;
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
    if (e === null) return notFound(c);
    return c.html(page(c, e.title, sheetPage(e, me, await clashesWith(deps, me, e))));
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
    if (e === null || (e.cancelled && e.going === null)) return notFound(c);
    const went = await go(deps.storage, { personId: me.personId, event: e, now: deps.now() });
    if (went.kind === "moment") return c.redirect(sheetPath(e), 303);
    // From a row of home's list (rc62): back to that list, which says so with Undo.
    const from = fromOf(form.from);
    if (from !== null) return c.redirect(listPath(from, went.eventId), 303);
    return c.redirect(`${EVENTS_PATH}/${went.eventId}`, 303);
  });

  // Undo deletes the event Going made (rc62), so it is a POST (§13: GET never mutates).
  app.post(`${WHATS_ON_PATH}/:calendar/undo`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const uid = typeof form.e === "string" ? form.e : "";
    const back = listPath(fromOf(form.from) ?? "all");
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

  // Starting an Ask writes a draft, so it is a POST (§13: GET never mutates).
  app.post(`${WHATS_ON_PATH}/:calendar/invite`, async (c) => {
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
    if (e === null || e.cancelled) return notFound(c);
    const draft = await startAskDraft(deps.storage, {
      authorId: me.personId,
      groupId: null,
      now: deps.now(),
    });
    if (draft === null) return notFound(c);
    await saveAskDraft(deps.storage, {
      id: draft.id,
      authorId: me.personId,
      body: inviteBody(e),
      now: deps.now(),
    });
    return c.redirect(`${ASK_PATH}/${draft.id}`, 303);
  });
}
