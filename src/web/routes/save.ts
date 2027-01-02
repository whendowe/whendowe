// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Context, Hono } from "hono";
import { Temporal } from "temporal-polyfill";
import { ZodError } from "zod";
import type { StoragePort } from "../../db/port.js";
import { isTimeZone } from "../../events/range.js";
import {
  MAX_DESCRIPTION,
  MAX_URL,
  pageUrl,
  SAVED,
  type SavedInput,
  saveEvent,
} from "../../following/saved.js";
import { addDays } from "../../plans/weeks.js";
import { emojiAssets, emojiField } from "../emoji-field.js";
import { type Html, html, ZONE_GUESS } from "../layout.js";
import {
  type AppEnv,
  page,
  rejectedPage,
  requireSignedIn,
  type SignedIn,
  verifyFormCsrf,
} from "../session.js";
import { SIGN_IN_PATH } from "./auth.js";
import { zoneOptions } from "./events.js";
import { sheetPath } from "./whats-on.js";

// Saving an event from a page (DESIGN §10 rc61): GET /save draws what the bookmarklet read as a
// form and changes nothing; its POST saves it to What's on. The query string carries the
// event's details, so nothing here logs it, and the page sends no-referrer. What it holds is
// somebody else's page: cut to size, never refused, and only suggested until the POST, where
// zod checks it (following/saved.ts).
//
// GET /save's query, all of it optional (the bookmarklet, V2, and a phone's share, later):
//
//   title  the event's name, up to 200 characters
//   start  "2026-12-24" for all day; "2026-12-24T19:00" as the wall clock in `tz`; or an
//          instant, "2026-12-24T18:00:00Z" or with an offset, shown in `tz`
//   end    the same; for all day the last day, included. Without one that is after the start,
//          a time is two hours long and all day is one day
//   tz     the browser's IANA zone, "Europe/Prague"
//   place  up to 500 characters
//   about  the description, up to 1,000
//   url    the page's address, https: or http:, up to 2,000
//
// More than that is cut, and what can't be read is left empty for the person to fill in.

export const SAVE_PATH = "/save";

export interface SaveDeps {
  readonly storage: StoragePort;
  readonly now: () => string;
}

/** The form, as typed: a day, a time from and to (none: all day), and a last day if later. */
export interface SaveForm {
  readonly title: string;
  readonly emoji: string;
  readonly day: string;
  readonly from: string;
  readonly to: string;
  readonly last: string;
  readonly tzid: string;
  readonly location: string;
  readonly description: string;
  readonly url: string;
}

/** A real day, in a year that needs no sign; else "". */
function dayOf(text: string): string {
  if (!/^[12]\d{3}-\d{2}-\d{2}$/.test(text)) return "";
  try {
    return Temporal.PlainDate.from(text, { overflow: "reject" }).toString();
  } catch {
    return "";
  }
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const HOURS = 2;

type Moment = { readonly day: string; readonly time: string | null };

/** A `start` or `end` as a day and the time in `zone`, or null when it can't be read. */
function momentOf(text: string, zone: string): Moment | null {
  const s = text.trim();
  if (s.length > 64) return null;
  try {
    if (dayOf(s) !== "") return { day: s, time: null };
    if (!/^\d{4}-\d{2}-\d{2}[Tt ]\d{2}/.test(s)) return null;
    // An offset or Z after the time makes it an instant; without one it is a wall clock.
    const local = /(?:[Zz]|[+-]\d{2}(?::?\d{2})?)(?:\[|$)/.test(s.slice(11))
      ? Temporal.Instant.from(s).toZonedDateTimeISO(zone).toPlainDateTime()
      : Temporal.PlainDateTime.from(s);
    const at = local.toString({ smallestUnit: "minute" });
    const day = dayOf(at.slice(0, 10));
    return day === "" ? null : { day, time: at.slice(11) };
  } catch {
    return null;
  }
}

/** Two hours after a time, over midnight if it is late. */
const later = (day: string, time: string) =>
  Temporal.PlainDateTime.from(`${day}T${time}`)
    .add({ hours: HOURS })
    .toString({ smallestUnit: "minute" });

/** What GET /save was given, as the form it fills in. Nothing here refuses. */
export function formOf(query: (key: string) => string | undefined): SaveForm {
  const text = (key: string, max: number) => (query(key) ?? "").trim().slice(0, max);
  const given = text("tz", 64);
  const known = given !== "" && isTimeZone(given);
  const zone = known ? given : "UTC";
  const start = momentOf(query("start") ?? "", zone);
  const end = momentOf(query("end") ?? "", zone);
  const rest = {
    title: text("title", 200),
    emoji: "",
    location: text("place", 500),
    description: text("about", 1000),
    url: pageUrl(query("url") ?? "") ?? "",
  };
  // With no time to place, an empty zone is filled in by the page's script (ZONE_GUESS).
  if (start === null)
    return { ...rest, day: "", from: "", to: "", last: "", tzid: known ? zone : "" };
  if (start.time === null) {
    const last = end !== null && end.day > start.day ? end.day : "";
    return { ...rest, day: start.day, from: "", to: "", last, tzid: known ? zone : "" };
  }
  const from = `${start.day}T${start.time}`;
  const ends = end?.time == null ? "" : `${end.day}T${end.time}`;
  const to = ends > from ? ends : later(start.day, start.time);
  // A To before From is the next day, as the Ask page reads it (rc58); any other later day is said.
  const next = to.slice(11) < start.time ? addDays(start.day, 1) : start.day;
  return {
    ...rest,
    day: start.day,
    from: start.time,
    to: to.slice(11),
    last: to.slice(0, 10) === next ? "" : to.slice(0, 10),
    // An instant shown in no zone we know is in UTC, and says so.
    tzid: zone,
  };
}

/** The form's event; what isn't a day or a time is left for the schema to refuse. */
export function eventOf(f: SaveForm): SavedInput {
  const text = (s: string) => (s.trim() === "" ? null : s);
  const rest = {
    title: f.title,
    emoji: f.emoji,
    location: text(f.location),
    description: text(f.description),
    url: text(f.url),
  };
  const day = dayOf(f.day);
  const last = dayOf(f.last) > day ? f.last : "";
  if (day === "" || f.from === "")
    return {
      ...rest,
      allDay: true,
      startLocal: day,
      endLocal: day === "" ? "" : addDays(last === "" ? day : last, 1),
      tzid: null,
    };
  const timed = { ...rest, allDay: false, startLocal: `${day}T${f.from}`, tzid: text(f.tzid) };
  if (!TIME.test(f.from)) return { ...timed, endLocal: "" };
  if (f.to === "" && last === "") return { ...timed, endLocal: later(day, f.from) };
  const ends = last !== "" ? last : f.to < f.from ? addDays(day, 1) : day;
  return { ...timed, endLocal: `${ends}T${f.to}` };
}

function formPage(me: SignedIn, f: SaveForm, problem: string | null): Html {
  return html`<style>
  .save .when { display: flex; flex-wrap: wrap; align-items: end; gap: 8px 16px; }
  .save input, .save textarea { font: inherit; box-sizing: border-box; min-height: 44px; }
</style><h1>Save to What's on</h1>
<p class="muted">Check it, then save. It's a maybe beside what you follow: only you see it, and it isn't in your calendar.</p>
${problem === null ? "" : html`<p class="error" role="alert">${problem}</p>`}
<form method="post" action="${SAVE_PATH}" class="save">
  <input type="hidden" name="csrf" value="${me.csrfToken}" />
  <p><label>Title<br /><input name="title" required maxlength="200" value="${f.title}" style="width:100%" /></label></p>
  ${emojiField(f.emoji)}
  <p class="when"><label>Day<br /><input type="date" name="day" required value="${f.day}" /></label>
  <label>From <span class="muted small">(empty: all day)</span><br /><input type="time" name="from" value="${f.from}" /></label>
  <label>To<br /><input type="time" name="to" value="${f.to}" /></label>
  <label>Last day <span class="muted small">(if it's several days)</span><br /><input type="date" name="last" value="${f.last}" /></label></p>
  <p><label>Time zone<br /><input id="tzid" name="tzid" list="zones" value="${f.tzid}" placeholder="Europe/Prague" /></label></p>
  ${zoneOptions()}
  <p><label>Where<br /><input name="location" maxlength="500" value="${f.location}" style="width:100%" /></label></p>
  <p><label>Description<br /><textarea name="description" rows="4" maxlength="${MAX_DESCRIPTION}" style="width:100%">${f.description}</textarea></label></p>
  <p><label>Link<br /><input name="url" inputmode="url" maxlength="${MAX_URL}" value="${f.url}" style="width:100%" /></label></p>
  <p><button class="primary" type="submit">Save to What's on</button></p>
</form>
${emojiAssets()}${ZONE_GUESS}`;
}

/** The page holds what was read on another: kept nowhere, and not told to where a link leads. */
function sealed(c: Context<AppEnv>): void {
  c.header("Referrer-Policy", "no-referrer");
  c.header("Cache-Control", "no-store");
}

export function registerSaveRoutes(app: Hono<AppEnv>, deps: SaveDeps): void {
  app.get(SAVE_PATH, (c) => {
    sealed(c);
    const me = c.get("signedIn");
    // Not a redirect: sign-in comes back by path alone (§13), without what was read.
    if (me === null)
      return c.html(
        page(
          c,
          "Save to What's on",
          html`<h1>Sign in to save this</h1><p>Sign in first. What you shared to the app opens again by itself; from a web page, go back to it and press <strong>Add to WhenDoWe</strong> again.</p><p><a href="${SIGN_IN_PATH}">Sign in</a></p>`,
        ),
      );
    return c.html(
      page(
        c,
        "Save to What's on",
        formPage(
          me,
          formOf((k) => c.req.query(k)),
          null,
        ),
      ),
    );
  });

  app.post(SAVE_PATH, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    sealed(c);
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const str = (key: string) => {
      const v = form[key];
      return typeof v === "string" ? v : "";
    };
    const f: SaveForm = {
      title: str("title"),
      emoji: str("emoji"),
      day: str("day"),
      from: str("from"),
      to: str("to"),
      last: str("last"),
      tzid: str("tzid"),
      location: str("location"),
      description: str("description"),
      url: str("url"),
    };
    const again = (problem: string) =>
      c.html(page(c, "Save to What's on", formPage(me, f, problem)), 400);
    const now = deps.now();
    try {
      const event = eventOf(f);
      const id = await saveEvent(deps.storage, { personId: me.personId, event, now });
      if (id === null) return again("It's over already, so What's on wouldn't show it.");
      return c.redirect(sheetPath({ calendarId: SAVED, uid: id }), 303);
    } catch (error) {
      if (!(error instanceof ZodError)) throw error;
      return again(error.issues[0]?.message ?? "Please check the form.");
    }
  });
}
