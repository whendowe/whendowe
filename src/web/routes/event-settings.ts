// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Context } from "hono";
import type { StoragePort } from "../../db/port.js";
import {
  type EventAccess,
  eventRetention,
  listVerifiedRequests,
  type RequestKind,
} from "../../events/event.js";
import { BUSY_LABEL, canSee, TAKES_PEOPLE, titleFor } from "../../events/participation.js";
import {
  type Bringing,
  type CalendarAs,
  findGroupForMember,
  groupCalendarAs,
} from "../../people/group.js";
import { RETAIN_CHOICES } from "../../privacy/retention.js";
import { EVENTS_PATH, type Html, html, ownAnswersForm, retentionSection } from "../layout.js";
import { type AppEnv, page } from "../session.js";
import { appearanceSection } from "./account.js";
// A cycle (events.ts draws this page for the POSTs it holds), safe: read only inside functions.
import {
  BRINGING_WORDS,
  calendarAsChoices,
  type EventRouteDeps,
  peopleShownChoices,
  verifyRefusal,
} from "./events.js";
import { requestWhat } from "./respond.js";

// An event's settings (DESIGN §10 *After the first answer*, rc73): what you set about it for
// yourself, then what its editors set for everyone. The POSTs, and who may make them, are in
// events.ts; each comes back to its section here. A section is drawn only for whoever could
// use it, or read it, on the event's own page before rc73.

/** A section of the page, by its anchor. Fixed: where a POST returns to is never read from it. */
export type SettingsSection =
  | "in-my-calendar"
  | "appear"
  | "own-answers"
  | "whos-coming"
  | "bringing"
  | "line"
  | "verifying"
  | "kept";

/** The settings of an event, at a section when there is one to come back to. */
export function eventSettingsPath(eventId: string, section?: SettingsSection): string {
  return `${EVENTS_PATH}/${eventId}/settings${section === undefined ? "" : `#${section}`}`;
}

/** The settings page. `notice` is said in its section, where the form's POST scrolls to. */
export async function eventSettingsPage(
  c: Context<AppEnv>,
  deps: EventRouteDeps,
  access: EventAccess,
  csrf: string,
  notice: { readonly at: SettingsSection; readonly text: string } | null = null,
): Promise<string> {
  const { event, participation } = access;
  const { personId } = participation;
  const editing = participation.editTier === "edit";
  const open = editing && TAKES_PEOPLE.has(event.status);
  const title = titleFor(event, participation);
  const days = await eventRetention(deps.storage, access);
  const mine: readonly [SettingsSection, Html | string][] = [
    [
      "in-my-calendar",
      html`${participation.inCalendar ? calendarAsForm(access, event.groupId === null ? null : await groupDefaultFor(deps.storage, event.groupId, personId), csrf) : ""}${inCalendarForm(event.id, participation.inCalendar, csrf)}`,
    ],
    [
      "appear",
      canSee(participation.visibility, "participants")
        ? await appearanceSection(
            deps.storage,
            { kind: "event", id: event.id },
            { personId, csrfToken: csrf },
            `${EVENTS_PATH}/${event.id}/me`,
            "event",
          )
        : "",
    ],
    [
      "own-answers",
      event.verifiedAt === null
        ? ownAnswersForm({
            action: `${EVENTS_PATH}/${event.id}/own-answers#own-answers`,
            hidden: { csrf },
            on: participation.ownAnswersOnly,
            where: "here",
            noMail: deps.noMail === true,
          })
        : "",
    ],
  ];
  const everyones: readonly [SettingsSection, Html | string][] = [
    ["whos-coming", open ? peopleShownSection(event, csrf) : ""],
    ["bringing", open ? bringingSection(event, csrf) : ""],
    ["line", open ? busyLineSection(event, csrf) : ""],
    [
      "verifying",
      event.verifiedAt !== null
        ? await verifiedSection(deps, access, days, csrf)
        : editing
          ? verifyForm(event.id, csrf, await verifyRefusal(deps, personId))
          : "",
    ],
    [
      "kept",
      retentionSection({
        days,
        subject: "This event is",
        ends: "it ends",
        form: editing
          ? {
              action: `${EVENTS_PATH}/${event.id}/retention#kept`,
              csrf,
              note:
                event.verifiedAt === null
                  ? null
                  : "Answers here are verified: it can be kept longer, not shorter.",
            }
          : null,
      }),
    ],
  ];
  const said = notice === null ? "" : html`<p class="error">${notice.text}</p>`;
  // Someone may be told why a form not shown to them was refused: then it is said at the top.
  const placed = [...mine, ...everyones].some(([id, body]) => id === notice?.at && body !== "");
  const draw = (sections: readonly [SettingsSection, Html | string][]) =>
    sections.map(([id, body]) =>
      body === ""
        ? ""
        : html`<section id="${id}">${id === notice?.at ? said : ""}${body}</section>
`,
    );
  return page(
    c,
    `Settings · ${title}`,
    html`<p><a href="${EVENTS_PATH}/${event.id}">← ${title}</a></p>
<h1>Settings</h1>
${placed ? "" : said}
<h2>Yours</h2>
<p class="muted">Each person on it has their own.</p>
${draw(mine)}
<h2>The event's</h2>
<p class="muted">${editing ? "These are for everyone on it." : "These are for everyone on it. Its organizers set them."}</p>
${draw(everyones)}
${editing && event.verifiedAt === null ? html`<p class="muted"><a href="${EVENTS_PATH}/${event.id}/delete">Delete it for everyone</a></p>` : ""}`,
  );
}

/** Bringing someone (DESIGN §10 rc69), for the event's editors. */
function bringingSection(event: EventAccess["event"], csrf: string): Html {
  const offered: readonly Bringing[] = ["anyone", "suggest", "off"];
  return html`<h3>Bringing someone</h3>
<form method="post" action="${EVENTS_PATH}/${event.id}/bringing#bringing">
  <input type="hidden" name="csrf" value="${csrf}" />
  ${offered.map(
    (v) =>
      html`<p><label><input type="radio" name="bringing" value="${v}"${event.bringing === v ? html` checked` : ""} /> ${BRINGING_WORDS[v]}</label></p>`,
  )}<p class="muted">Whoever said Going or Maybe adds a person as you do, or suggests one for you to invite: nobody suggested hears of it unless you invite them. Someone brought can change nothing and sees no more than whoever brought them. Removing people stays with the organizers.</p>
  <p><button type="submit">Save</button></p>
</form>`;
}

/** Who sees who's coming (DESIGN §10 rc69), for the event's editors. */
function peopleShownSection(event: EventAccess["event"], csrf: string): Html {
  return html`<h3>Who sees who's coming</h3>
<form method="post" action="${EVENTS_PATH}/${event.id}/people-shown#whos-coming">
  <input type="hidden" name="csrf" value="${csrf}" />
  ${peopleShownChoices(event.peopleShown)}
  <p><button type="submit">Save</button></p>
</form>`;
}

/**
 * The event's line instead of Busy (DESIGN §10 rc69), for its editors: what those who see it
 * only as busy time are shown — people on it at `BUSY`, unless an editor shows them "Busy",
 * and group calendar links that show a line. Never the title, place or notes.
 */
function busyLineSection(event: EventAccess["event"], csrf: string): Html {
  return html`<h3>Instead of Busy</h3>
<p class="muted">People who see this only as busy time, and group calendar links that show a line, see this instead of “Busy”. Never the title, place or notes. Empty: “Busy”.</p>
<form method="post" action="${EVENTS_PATH}/${event.id}/line#line">
  <input type="hidden" name="csrf" value="${csrf}" />
  <p><label>Line<br /><input name="line" maxlength="200" value="${event.busyLine ?? ""}" placeholder="Dancing out of town" /></label></p>
  <p><button type="submit">Save the line</button></p>
</form>`;
}

/** rc42: making an event verified, for its editors. One way for now: off needs everyone. */
function verifyForm(eventId: string, csrf: string, refusal: string | null): Html {
  if (refusal !== null)
    return html`<p class="wd-verify"><button type="button" disabled>Verify answers here</button> <span class="muted">${refusal}</span></p>`;
  return html`<details class="wd-verify"><summary>Verify answers here</summary>
<form method="post" action="${EVENTS_PATH}/${eventId}/verify#verifying">
  <input type="hidden" name="csrf" value="${csrf}" />
  <p>From then on an answer counts only from a link sent to that person's own address, or signed in. Nobody can copy a link that answers for someone, and links already copied stop working.</p>
  <p>Everyone on it then sees each person's email address, not only their name. Nobody removes anyone else, it can be kept longer but not shorter, and it can't be deleted. Turning it off, deleting it or keeping it shorter will need everyone on it to agree.</p>
  <p><button type="submit">Verify answers here</button></p>
</form></details>`;
}

/**
 * rc42: on a verified event, the ways to ask everyone to agree to what no editor may do alone,
 * for everyone who sees it; while something is being asked, where to answer it.
 */
async function verifiedSection(
  deps: EventRouteDeps,
  access: EventAccess,
  retainDays: number,
  csrf: string,
): Promise<Html> {
  const { event } = access;
  const asking = (await listVerifiedRequests(deps.storage, access, deps.now())).find(
    (r) => r.outcome === null,
  );
  if (asking !== undefined)
    return html`<p>Answers here are verified. Everyone on it is being asked to agree to <strong>${requestWhat(asking.kind, asking.retainDays)}</strong>: <a href="${EVENTS_PATH}/${event.id}#agree">see who has, and answer</a>.</p>`;
  const shorter = RETAIN_CHOICES.filter((r) => r.days < retainDays);
  const ask = (kind: RequestKind, label: string, extra: Html | string = "") =>
    html`<form method="post" action="${EVENTS_PATH}/${event.id}/ask#verifying" style="display:inline">
  <input type="hidden" name="csrf" value="${csrf}" /><input type="hidden" name="kind" value="${kind}" />${extra}<button type="submit">${label}</button></form>`;
  return html`<details class="wd-agree"><summary>Ask everyone to agree</summary>
<p>Answers here are verified, so these need everyone on it to say yes, by their own email or signed in. Each is asked by email and has 14 days.</p>
<p>${ask("unverify", "Stop verifying answers")} ${ask("remove", "Remove it for good")}</p>
${
  shorter.length === 0
    ? ""
    : html`<p>${ask(
        "shorten",
        "Keep it for less long",
        html`<select name="retain_days">${shorter.map((r) => html`<option value="${r.days}">${r.label}</option>`)}</select> `,
      )}</p>`
}</details>`;
}

/**
 * "Don't put this in my calendar", and undoing it (rc40, MVP-4 G3): for you only — it leaves
 * your calendar feeds and your Google Calendar, and nobody else's.
 */
function inCalendarForm(eventId: string, inCalendar: boolean, csrf: string): Html {
  return html`<form method="post" action="${EVENTS_PATH}/${eventId}/in-calendar#in-my-calendar"><input type="hidden" name="csrf" value="${csrf}" /><input type="hidden" name="in" value="${inCalendar ? "0" : "1"}" /><p>${
    inCalendar
      ? html`<button type="submit">Don't put this in my calendar</button> <span class="muted">Only for you: it leaves your calendar feeds and your Google Calendar. Nobody else's changes.</span>`
      : html`<strong>Not in your calendar.</strong> <button type="submit">Put it back in my calendar</button>`
  }</p></form>`;
}

/** Your default for this event's group (rc69), or null when you aren't in that group. */
async function groupDefaultFor(storage: StoragePort, groupId: string, personId: string) {
  return (await findGroupForMember(storage, groupId, personId)) === null
    ? null
    : groupCalendarAs(storage, groupId, personId);
}

/** "In my calendar as" for one event (rc69), for someone whose calendar it goes into. */
function calendarAsForm(
  access: EventAccess,
  group: { readonly as: CalendarAs | null; readonly line: string | null } | null,
  csrf: string,
): Html {
  const { event, participation } = access;
  return html`<form method="post" action="${EVENTS_PATH}/${event.id}/calendar-as#in-my-calendar">
  <input type="hidden" name="csrf" value="${csrf}" />
  <fieldset><legend>In my calendar as</legend>
  ${calendarAsChoices({ current: participation.calendarAs, line: participation.ownLine, fallback: event.busyLine ?? BUSY_LABEL, group })}
  <p><button type="submit">Save</button> <span class="muted">Only in your own calendar feeds and Google Calendar: never the place or notes for a line or Busy. Nobody else's changes.</span></p>
  </fieldset>
</form>`;
}
