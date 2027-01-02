// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Context, Hono } from "hono";
import type { StoragePort } from "../../db/port.js";
import { emojiSchema, NOT_ONE_EMOJI } from "../../emoji.js";
import {
  byMonth,
  clockOf,
  type Dated,
  dayOf,
  daysOf,
  eventsBetween,
  instants,
  nextFirst,
  todayIn,
} from "../../events/day-list.js";
import { busyLineSchema, type EventAccess, listGroupEvents } from "../../events/event.js";
import { canSee } from "../../events/participation.js";
import { MailCapReachedError } from "../../mail/capped.js";
import { type MailPort, mailText } from "../../mail/port.js";
import { appearanceIn } from "../../people/appearance.js";
import type { CapabilityConfig } from "../../people/capability.js";
import {
  calendarAsSchema,
  createGroup,
  findGroupForMember,
  type GroupMembership,
  leaveGroup,
  listGroupsFor,
  listMembers,
  setDefaultOwnAnswersOnly,
  setGroupCalendarAs,
  setGroupDefaultVerified,
  setGroupEmoji,
  setGroupRetention,
} from "../../people/group.js";
import { acceptInvite, createInvite, INVITE_TTL_MS, peekInvite } from "../../people/invite.js";
import { type KnownPerson, knownAddresses, listKnownPeople, namingOf } from "../../people/known.js";
import { type AccountLimits, LimitReachedError, refuseWhenFull } from "../../people/limits.js";
import { normalizeEmail } from "../../people/person.js";
import {
  chooseGroupPicture,
  DEFAULT_PICTURES_PER_ACCOUNT,
  keepGroupPicture,
} from "../../people/picture.js";
import { PICTURE_REFUSALS } from "../../people/picture-file.js";
import { retainDaysSchema } from "../../privacy/retention.js";
import { bodyLimit } from "../body-limit.js";
import { comingState } from "../coming.js";
import {
  cappedText,
  EVENTS_PATH,
  GROUPS_PATH,
  type Html,
  html,
  SHARE_BUTTONS,
  shareBox,
  who,
} from "../layout.js";
import { askHere, fromOurPage, pageMark } from "../page-mark.js";
import {
  applyPick,
  type Chip,
  carriedFilter,
  chipProblem,
  leversValid,
  peoplePicker,
  pickerAction,
  readChips,
} from "../people-picker.js";
import {
  type AppEnv,
  notVisible,
  page,
  rejectedPage,
  requireSignedIn,
  type SignedIn,
  signInAs,
  verifyFormCsrf,
} from "../session.js";
import {
  CALENDAR_ICON,
  CALENDAR_STYLE,
  LIST_ICON,
  monthCalendar,
  shownOf,
  VIEWS_STYLE,
  viewAssets,
  viewSwitch,
} from "../views.js";
import { type ListClock, listClock, listClockLine, timeIn } from "../whose-clock.js";
import { saveAppearance } from "./account.js";
import { ASK_PATH } from "./ask.js";
import { SIGN_IN_PATH } from "./auth.js";
import {
  describeRRule,
  eventMark,
  eventSummary,
  lineMark,
  titleLink,
  verifyRefusal,
} from "./events.js";
import { type GroupSection, groupSettingsPage, groupSettingsPath } from "./group-settings.js";
import {
  askedOf,
  calendarDays,
  datedTime,
  dayTitle,
  STYLE as HOME_STYLE,
  type HomeShows,
  homeShowsOf,
  monthName,
  timeOf,
} from "./home.js";
import { PICTURES_FULL, receivedPicture, UPLOAD_BODY_LIMIT } from "./picture.js";

// Groups (MVP-1 slice D1). Every route needs a signed-in person; every group page
// goes through findGroupForMember, which is the only way to read a group at all, so
// a non-member gets the same 404 as a group that does not exist (§13: no IDOR, and
// no confirming that a group exists to someone outside it).

export { GROUPS_PATH };
export const INVITE_PATH = "/invite";

/** Where an organizer removes a member (rc80): group-remove.ts. */
export const removeMemberPath = (groupId: string, personId: string) =>
  `${GROUPS_PATH}/${groupId}/members/${personId}/remove`;

export interface GroupDeps {
  readonly storage: StoragePort;
  /** The capped mail port (src/mail/capped.ts). */
  readonly mail: MailPort;
  /** Links are built from this, never the Host header (see routes/auth.ts). */
  readonly publicBaseUrl: string;
  readonly secureCookies: boolean;
  /** rc43: who may turn verifying on; absent, everyone may. */
  readonly capabilities?: CapabilityConfig;
  readonly now: () => string;
  /** rc60: no email, so an invite is a link the inviter copies (AuthDeps.noMail). */
  readonly noMail?: boolean;
  /** rc68: PICTURES_PER_ACCOUNT (AuthDeps.picturesPerAccount). */
  readonly picturesPerAccount?: number;
  /** rc80: what one account can make (AuthDeps.limits). */
  readonly limits?: AccountLimits;
}

const DAYS = INVITE_TTL_MS / (24 * 60 * 60 * 1000);

/** At most this many invites from one form (the group's daily limit bounds them all). */
const INVITES_PER_FORM = 20;

interface InvitePicker {
  readonly chips: readonly Chip[];
  readonly known: readonly KnownPerson[];
  readonly members: ReadonlySet<string>;
  readonly filter: string | null;
}

/** People to invite (rc48): the people picker, each chip with the defaults it joins with. */
function inviteForm(
  membership: GroupMembership,
  csrf: string,
  notice: ReturnType<typeof html> | null,
  picker: InvitePicker,
  noMail: boolean,
) {
  return html`<h2>Invite people</h2>
${notice}
<form method="post" action="${GROUPS_PATH}/${membership.group.id}/invites">
  <input type="hidden" name="csrf" value="${csrf}" />
  ${peoplePicker({
    chips: picker.chips,
    known: picker.known,
    levers: { terms: true, asking: false },
    filter: picker.filter,
    lead: noMail
      ? "Each gets a link to join, for you to send them: this instance doesn't send email. What they can change and see is their default on this group's events."
      : "Each gets an email with a link to join. What they can change and see is their default on this group's events.",
    group: null,
    exclude: picker.members,
  })}
  <p><button type="submit">${noMail ? "Make invite links" : "Send invites"}</button></p>
</form>`;
}

async function invitePicker(
  storage: StoragePort,
  membership: GroupMembership,
  me: string,
  chips: readonly Chip[] = [],
  filter: string | null = null,
): Promise<InvitePicker> {
  const members = new Set((await listMembers(storage, membership)).map((m) => m.personId));
  return { chips, known: await listKnownPeople(storage, me), members, filter };
}

function sensitive(c: { header: (name: string, value: string) => void }): void {
  c.header("Referrer-Policy", "no-referrer");
  c.header("Cache-Control", "no-store");
}

function inviteExpired(c: Context<AppEnv>) {
  return page(
    c,
    "Invite expired",
    html`<h1>This invite has expired or was already used</h1>
<p>Ask whoever invited you to send a new one. Invites last ${DAYS} days and work once.</p>`,
  );
}

function notFound(c: Context<AppEnv>) {
  return page(
    c,
    "Not found",
    html`<h1>Not found</h1><p><a href="${GROUPS_PATH}">Your groups</a></p>`,
  );
}

function createForm(csrf: string, name: string, error: string | null) {
  return html`<h2>New group</h2>
${error === null ? "" : html`<p class="error">${error}</p>`}
<form method="post" action="${GROUPS_PATH}">
  <input type="hidden" name="csrf" value="${csrf}" />
  <label for="name">Name</label>
  <input id="name" name="name" required maxlength="80" value="${name}" placeholder="Thursday Table" />
  <p><button class="primary" type="submit">Create group</button></p>
</form>`;
}

/** An h2's own margins, on the heading and its icons together, so they still collapse around them. */
const EVENTS_STYLE = html`<style>
  .titled { margin: 1.245rem 0; }
  .titled h2 { margin: 0; }
  /* rc78: what is next, said large: its day as home's days are, its name as a heading would be. */
  .next p { margin: 4px 0 0; }
  .next .what { margin-top: 10px; font-family: var(--display); font-size: 1.5rem; font-weight: 700; line-height: 1.25; overflow-wrap: anywhere; }
  /* The past, on a line of its own to tap, clear of the button under it. */
  [data-views=groupView] details { margin: 0 0 12px; }
  [data-views=groupView] details > summary { padding: 10px 0; line-height: 24px; cursor: pointer; }
</style>`;

/** rc72 C3: what a link to a group's page asks of its events: the view, and the calendar's days. */
interface EventsView {
  readonly view: HomeShows | null;
  readonly m: string | null;
  readonly day: string | null;
  /** rc81: the day of the calendar whose lines are all drawn. */
  readonly more: string | null;
}

/** More others to come than this are listed by month, as home's are. */
const BY_MONTH_FROM = 6;

/** The most past events listed: the latest. The calendar has them all. */
const PAST_SHOWN = 100;

/** An event's line, dated as given: a series by one of its dates, not by its first. */
const datedSummary = (
  access: EventAccess,
  when: Dated,
  clock: ListClock,
  now: string | null = null,
) =>
  eventSummary(
    {
      ...access,
      event: { ...access.event, startLocal: when.startLocal, endLocal: when.endLocal },
    },
    clock,
    now,
  );

/** What is next (rc78): its day, name, time and place, and whether you're coming. */
function nextEvent(
  access: EventAccess,
  when: Dated,
  now: string,
  zone: string | null,
  clock: ListClock,
): Html {
  const { event, participation } = access;
  const at = `${EVENTS_PATH}/${event.id}`;
  const day = dayOf(when, now, zone);
  const started = when.startLocal.slice(0, 10);
  const onNow = when.allDay
    ? started < day
    : clock.at(when.startLocal, when.tzid) <= Date.parse(now);
  const year = day.slice(0, 4);
  const several = daysOf(when, started, when.endLocal.slice(0, 10)).length > 1;
  return html`<div class="next"><h2 class="day">${onNow ? "On now" : "Next"} · ${dayTitle(day, when.tzid ?? zone, now)}${year === todayIn(now, zone).slice(0, 4) ? "" : ` ${year}`}</h2>
<p class="what">${lineMark(access)}${titleLink(access, true)}</p>
<p>${timeIn(when, several ? datedTime(when) : timeOf(when), clock)}${event.rrule === null ? "" : html` <span class="muted">· ↻ ${describeRRule(event.rrule)}</span>`}</p>
${canSee(participation.visibility, "location") && event.location !== null ? html`<p>📍 ${event.location}</p>` : ""}
${event.status === "scheduled" ? html`<p>${comingState(participation.attendance)}${participation.attendance === null ? html` <a href="${at}">Answer</a>` : ""}</p>` : ""}</div>`;
}

/**
 * The group's events as a list (rc78): what is next, said large; the others to come in order, a
 * series at its next date, by month when there are many; and the past folded, newest first.
 */
function eventsList(input: {
  readonly events: readonly EventAccess[];
  readonly now: string;
  /** Whose day it is (clockOf), and the clock its times are on. */
  readonly zone: string | null;
  readonly clock: ListClock;
  readonly nothing: Html;
  readonly calendarHref: string;
}): Html {
  const { now, zone, clock } = input;
  const today = todayIn(now, zone);
  const { next, others, past } = nextFirst(input.events, now, zone);
  const byMonths = others.length >= BY_MONTH_FROM;
  const groups = byMonths
    ? byMonth(others).map((m) => ({ name: monthName(m.month, today), rows: m.rows }))
    : others.length === 0
      ? []
      : [{ name: next === null ? "No longer on" : "Also coming up", rows: others }];
  const shown = past.slice(0, PAST_SHOWN);
  const oldest = shown.at(-1)?.event.startLocal.slice(0, 7) ?? "";
  return html`${next === null ? input.nothing : nextEvent(next.access, next.when, now, zone, clock)}${groups.map(
    (g) =>
      html`<h2 class="day">${g.name}</h2><ul class="one">${g.rows.map(
        // A month's heading has the year.
        (r) => html`<li>${datedSummary(r.access, r.when, clock, byMonths ? null : today)}</li>`,
      )}</ul>`,
  )}${
    past.length === 0
      ? ""
      : html`<details><summary>Past (${past.length})</summary><ul>${shown.map((a) => html`<li>${eventSummary(a, clock, today)}</li>`)}</ul>${
          shown.length === past.length
            ? ""
            : html`<p class="muted">These are the latest ${PAST_SHOWN}. <a href="${input.calendarHref}&m=${oldest}">The calendar</a> has the earlier ones.</p>`
        }</details>`
  }`;
}

/**
 * The group's events (rc15), as a list or by month (DESIGN §10 rc72): the same events, those
 * listGroupEvents lets this viewer see, each at their own tier in either view. A group has no
 * colour of its own, so an event's mark is a plain dot, or its emoji in
 * the ink's ring (rc84).
 */
function eventsSection(
  group: GroupMembership["group"],
  events: readonly EventAccess[],
  asked: EventsView,
  now: string,
): Html {
  const at = `${GROUPS_PATH}/${group.id}`;
  const heading = html`<h2>Events with these people</h2>`;
  const nothing = (said: string) =>
    html`<p class="muted">${said} <strong>Ask ${group.name} when</strong>, below, to find a day, or add a <a href="${at}/events/new">new event</a>.</p>`;
  if (events.length === 0) return html`${heading}\n${nothing("Nothing planned yet.")}`;
  const shown = asked.view ?? "list";
  const inView = (v: HomeShows) => html` data-view="${v}"${shown === v ? "" : html` hidden`}`;
  const calendarHref = `${at}?view=calendar`;
  const toggle = viewSwitch([
    { view: "list", name: "List", icon: LIST_ICON, href: at, current: shown === "list" },
    {
      view: "calendar",
      name: "Calendar",
      icon: CALENDAR_ICON,
      href: calendarHref,
      current: shown === "calendar",
    },
  ]);
  const clock = listClock(
    instants(),
    events.map((a) => a.event),
  );
  const zone = clockOf(events);
  const today = todayIn(now, zone);
  const { m: month, day } = askedOf(asked);
  const m = month ?? day ?? today;
  const { start, end } = shownOf(m);
  const [first, last] = [start.toString(), end.toString()];
  const href = (to: string, on: string | null) =>
    `${calendarHref}&m=${to}${on === null ? "" : `&day=${on}`}`;
  const calendar = monthCalendar({
    m,
    today,
    days: calendarDays(
      eventsBetween(events, first, last).map((e) => ({
        row: e,
        days: daysOf(e.when, first, last),
      })),
      now,
      {
        clock,
        mark: ({ access }) => eventMark(access),
        // A line of the list, a series dated by the occurrence on that day.
        draw: ({ access, when }) => html`<li>${datedSummary(access, when, clock)}</li>`,
        zone,
        rest: (d) => (d === asked.more ? null : `${href(m, d)}&more=${d}#cal-day`),
      },
    ),
    picked: day ?? (month === null ? today : null),
    href,
    roomy: true,
  });
  const list = eventsList({
    events,
    now,
    zone,
    clock,
    nothing: nothing("Nothing coming up."),
    calendarHref,
  });
  return html`${HOME_STYLE}${VIEWS_STYLE}${CALENDAR_STYLE}${EVENTS_STYLE}<div data-views="groupView"${asked.view === null ? "" : html` data-chosen`}><div class="titled">${heading}${toggle}</div>${listClockLine(clock)}
<div${inView("list")}>${list}</div><div${inView("calendar")}>${calendar}</div></div>${viewAssets()}`;
}

export function registerGroupRoutes(app: Hono<AppEnv>, deps: GroupDeps): void {
  /**
   * A group's page, as its member `me` sees it, for what people come to it for (rc73): its
   * events, its people, and inviting. Its settings are a page of their own.
   */
  const groupPage = async (
    c: Context<AppEnv>,
    me: SignedIn,
    membership: GroupMembership,
    asked: EventsView,
  ): Promise<string> => {
    const members = await listMembers(deps.storage, membership);
    // Events from this group or shared with its members (DESIGN rc15); each rendered
    // at THIS viewer's visibility tier (eventSummary → canSee).
    const events = await listGroupEvents(deps.storage, membership, me.personId);
    return page(
      c,
      membership.group.name,
      html`<p><a href="${GROUPS_PATH}">← Your groups</a></p>
<h1>${membership.group.name}</h1>
${eventsSection(membership.group, events, asked, deps.now())}
<form method="post" action="${ASK_PATH}" class="row wrap"><input type="hidden" name="csrf" value="${me.csrfToken}" /><input type="hidden" name="group" value="${membership.group.id}" /><button class="primary" type="submit">Ask ${membership.group.name} when</button></form>
<p class="muted"><a href="${GROUPS_PATH}/${membership.group.id}/events/new">New event</a></p>
<h2>People</h2>
<ul>${members.map(
        (m) =>
          html`<li>${who(m.shown)}${m.personId === me.personId ? " (you)" : ""}${m.role === "organizer" ? html` <span class="muted">· organizer</span>` : ""}${
            membership.role === "organizer" && m.role === "member"
              ? html` · <a href="${removeMemberPath(membership.group.id, m.personId)}">Remove<span class="wd-sr"> ${m.shown.name}</span></a>`
              : ""
          }</li>`,
      )}</ul>
${membership.role === "organizer" ? inviteForm(membership, me.csrfToken, null, await invitePicker(deps.storage, membership, me.personId), deps.noMail === true) : ""}
<p><a href="${groupSettingsPath(membership.group.id)}">Settings</a></p>
<p class="muted"><a href="${GROUPS_PATH}/${membership.group.id}/leave">Leave this group</a></p>`,
    );
  };

  app.get(GROUPS_PATH, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const groups = await listGroupsFor(deps.storage, me.personId);
    return c.html(
      page(
        c,
        "Your groups",
        html`<p><a href="/">← Home</a></p>
<h1>Your groups</h1>
${
  groups.length === 0
    ? html`<p class="muted">No groups yet. A group is the people you plan with — a household, a game night.</p>`
    : html`<ul>${groups.map(
        (g) =>
          html`<li><a href="${GROUPS_PATH}/${g.id}">${g.name}</a> <span class="muted">· ${g.memberCount} ${g.memberCount === 1 ? "person" : "people"}${g.role === "organizer" ? " · you organize" : ""}</span></li>`,
      )}</ul>`
}
${createForm(me.csrfToken, "", null)}`,
      ),
    );
  });

  app.post(GROUPS_PATH, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) {
      return rejectedPage(c, form);
    }
    const raw = typeof form.name === "string" ? form.name : "";
    try {
      const group = await createGroup(deps.storage, {
        name: raw,
        creatorId: me.personId,
        now: deps.now(),
        limits: deps.limits,
      });
      return c.redirect(`${GROUPS_PATH}/${group.id}`, 303);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not create the group.";
      return c.html(page(c, "New group", createForm(me.csrfToken, raw.slice(0, 80), message)), 400);
    }
  });

  /** The 404 for a group this account isn't in, the same whether or not there is one. */
  const groupNotVisible = (c: Context<AppEnv>, id: string) =>
    notVisible(
      c,
      async (personId) => (await findGroupForMember(deps.storage, id, personId)) !== null,
    );

  app.get(`${GROUPS_PATH}/:id`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const membership = await findGroupForMember(deps.storage, c.req.param("id"), me.personId);
    if (membership === null) return groupNotVisible(c, c.req.param("id"));
    const asked = {
      view: homeShowsOf(c.req.query("view")),
      m: c.req.query("m") ?? null,
      day: c.req.query("day") ?? null,
      more: c.req.query("more") ?? null,
    };
    return c.html(await groupPage(c, me, membership, asked));
  });

  // rc73: its settings, on a page of their own; not there for whoever the group isn't there for.
  app.get(`${GROUPS_PATH}/:id/settings`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const membership = await findGroupForMember(deps.storage, c.req.param("id"), me.personId);
    if (membership === null) return groupNotVisible(c, c.req.param("id"));
    return c.html(await groupSettingsPage(c, deps, membership, me));
  });

  /** rc73: the settings page again, with why its form was refused said in the form's section. */
  const settingsAgain = async (
    c: Context<AppEnv>,
    me: SignedIn,
    membership: GroupMembership,
    at: GroupSection,
    text: string,
    status: 400 | 403 | 413,
  ) => c.html(await groupSettingsPage(c, deps, membership, me, { at, text }), status);

  // rc68 R5: a picture of its own for this group. Checked and kept as the account's is
  // (routes/picture.ts); refused past the body limit before the body is read further.
  const pictureRefused = async (c: Context<AppEnv>, why: string, status: 400 | 413) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const membership = await findGroupForMember(deps.storage, c.req.param("id") ?? "", me.personId);
    if (membership === null) return c.notFound();
    return settingsAgain(c, me, membership, "picture", why, status);
  };

  app.post(
    `${GROUPS_PATH}/:id/picture`,
    bodyLimit({
      maxSize: UPLOAD_BODY_LIMIT,
      onError: (c) => pictureRefused(c, PICTURE_REFUSALS["too-large"], 413),
    }),
    async (c) => {
      const me = requireSignedIn(c);
      if (me instanceof Response) return me;
      const form = await c.req.parseBody();
      if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
      const membership = await findGroupForMember(deps.storage, c.req.param("id"), me.personId);
      if (membership === null) return c.notFound();
      const received = await receivedPicture(form);
      if (!received.ok) return pictureRefused(c, received.why, 400);
      const kept = await keepGroupPicture(
        deps.storage,
        me.personId,
        membership.group.id,
        received,
        { now: deps.now(), limit: deps.picturesPerAccount ?? DEFAULT_PICTURES_PER_ACCOUNT },
      );
      if (kept.kind === "full") return pictureRefused(c, PICTURES_FULL, 400);
      return c.redirect(groupSettingsPath(membership.group.id, "picture"), 303);
    },
  );

  // rc68 R5: the account's picture here, or none; either removes the group's own picture.
  app.post(`${GROUPS_PATH}/:id/picture/choice`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const membership = await findGroupForMember(deps.storage, c.req.param("id"), me.personId);
    if (membership === null) return c.notFound();
    const choice = form.choice;
    // "Its own picture" keeps what there is; anything else isn't a choice.
    if (choice === "account" || choice === "none") {
      await chooseGroupPicture(deps.storage, me.personId, membership.group.id, choice);
    } else if (choice !== "own") {
      return settingsAgain(c, me, membership, "picture", "Choose one of the three.", 400);
    }
    return c.redirect(groupSettingsPath(membership.group.id, "picture"), 303);
  });

  // rc69: your default for this group's events in your own calendar. Membership is the check.
  app.post(`${GROUPS_PATH}/:id/calendar-as`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const membership = await findGroupForMember(deps.storage, c.req.param("id"), me.personId);
    if (membership === null) return c.notFound();
    const as = calendarAsSchema.safeParse(form.as);
    const line = busyLineSchema.safeParse(typeof form.line === "string" ? form.line : "");
    if (!as.success) return settingsAgain(c, me, membership, "in-my-calendar", "Choose one.", 400);
    if (!line.success)
      return settingsAgain(
        c,
        me,
        membership,
        "in-my-calendar",
        "Keep your line to 200 characters.",
        400,
      );
    await setGroupCalendarAs(deps.storage, membership.group.id, me.personId, as.data, line.data);
    return c.redirect(groupSettingsPath(membership.group.id, "in-my-calendar"), 303);
  });

  // "You appear here as…" (§10 rc21). Membership is the access check; saveAppearance
  // checks CSRF and writes only this person's own row.
  // Leaving (DESIGN §10 rc21). GET says what will happen; POST does it.
  app.get(`${GROUPS_PATH}/:id/leave`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const membership = await findGroupForMember(deps.storage, c.req.param("id"), me.personId);
    if (membership === null) return c.notFound();
    const others = (await listMembers(deps.storage, membership)).length - 1;
    const id = membership.group.id;
    return c.html(
      page(
        c,
        "Leave group",
        html`<h1>Leave “${membership.group.name}”?</h1>
<p>Your events stay as they are: leaving a group doesn't take you off its events, and doesn't take anyone off yours.</p>
${
  others === 0
    ? html`<p class="error">You're the last one in it, so leaving deletes the group.</p>`
    : membership.role === "organizer"
      ? html`<p>Someone else will organize it: whoever has been in it longest.</p>`
      : ""
}
<form method="post" action="${GROUPS_PATH}/${id}/leave">
  <input type="hidden" name="csrf" value="${me.csrfToken}" />
  <p><button type="submit">${others === 0 ? "Leave and delete it" : "Leave"}</button> <a href="${GROUPS_PATH}/${id}">Stay</a></p>
</form>`,
      ),
    );
  });

  app.post(`${GROUPS_PATH}/:id/leave`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const membership = await findGroupForMember(deps.storage, c.req.param("id"), me.personId);
    if (membership === null) return c.notFound();
    await leaveGroup(deps.storage, membership, me.personId, deps.now());
    return c.redirect(GROUPS_PATH, 303);
  });

  app.post(`${GROUPS_PATH}/:id/me`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const membership = await findGroupForMember(deps.storage, c.req.param("id"), me.personId);
    if (membership === null) return c.notFound();
    const id = membership.group.id;
    return saveAppearance(c, deps.storage, { kind: "group", id }, groupSettingsPath(id, "appear"));
  });

  // rc42: whether the group's new events start verified; its organizers'.
  app.post(`${GROUPS_PATH}/:id/verified`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const membership = await findGroupForMember(deps.storage, c.req.param("id"), me.personId);
    if (membership === null) return c.notFound();
    const unverifiable = form.on === "1" ? await verifyRefusal(deps, me.personId) : null;
    if (unverifiable !== null)
      return settingsAgain(c, me, membership, "verifying", unverifiable, 403);
    if (!(await setGroupDefaultVerified(deps.storage, membership, form.on === "1")))
      return settingsAgain(
        c,
        me,
        membership,
        "verifying",
        "Only the group's organizers can change this.",
        403,
      );
    return c.redirect(groupSettingsPath(membership.group.id, "verifying"), 303);
  });

  // rc84: the group's emoji, its organizers' to set.
  app.post(`${GROUPS_PATH}/:id/emoji`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const membership = await findGroupForMember(deps.storage, c.req.param("id"), me.personId);
    if (membership === null) return c.notFound();
    const typed = typeof form.emoji === "string" ? form.emoji : "";
    const only = "Only the group's organizers can change this.";
    if (membership.role !== "organizer")
      return settingsAgain(c, me, membership, "emoji", only, 403);
    const emoji = emojiSchema.safeParse(typed);
    if (!emoji.success) {
      const notice = { at: "emoji", text: NOT_ONE_EMOJI } as const;
      return c.html(await groupSettingsPage(c, deps, membership, me, notice, typed), 400);
    }
    await setGroupEmoji(deps.storage, membership, emoji.data);
    return c.redirect(groupSettingsPath(membership.group.id, "emoji"), 303);
  });

  // rc42: a member's default for their own answers, copied onto events made afterwards.
  app.post(`${GROUPS_PATH}/:id/own-answers`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const membership = await findGroupForMember(deps.storage, c.req.param("id"), me.personId);
    if (membership === null) return c.notFound();
    await setDefaultOwnAnswersOnly(deps.storage, membership, me.personId, form.on === "1");
    return c.redirect(groupSettingsPath(membership.group.id, "own-answers"), 303);
  });

  // Retention (DESIGN §10 rc23): organizers only; the domain refuses anyone else too.
  app.post(`${GROUPS_PATH}/:id/retention`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const membership = await findGroupForMember(deps.storage, c.req.param("id"), me.personId);
    if (membership === null) return c.notFound();
    const days = retainDaysSchema.safeParse(form.retain_days);
    if (!days.success)
      return settingsAgain(c, me, membership, "kept", "Choose one of the periods.", 400);
    if (!(await setGroupRetention(deps.storage, membership, days.data)))
      return settingsAgain(
        c,
        me,
        membership,
        "kept",
        "Only the group's organizers can change this.",
        403,
      );
    return c.redirect(groupSettingsPath(membership.group.id, "kept"), 303);
  });

  app.post(`${GROUPS_PATH}/:id/invites`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) {
      return rejectedPage(c, form);
    }
    const membership = await findGroupForMember(deps.storage, c.req.param("id"), me.personId);
    if (membership === null) return c.html(notFound(c), 404);
    if (membership.role !== "organizer") {
      return c.html(
        page(c, "Not allowed", html`<h1>Only the group's organizer can invite people</h1>`),
        403,
      );
    }

    // rc60: the page may carry invite links to copy.
    if (deps.noMail === true) sensitive(c);
    type Status = 200 | 400 | 409 | 422 | 429 | 502 | 503;
    /** `box`: the link to copy, after the line (rc60). */
    type Outcome = { status: Status; notice: Html; box?: Html };
    const known = await listKnownPeople(deps.storage, me.personId);
    const typed = readChips(form, INVITES_PER_FORM);
    const reply = async (
      status: Status,
      notice: ReturnType<typeof html> | null,
      chips: readonly Chip[] = [],
      filter: string | null = null,
    ) =>
      c.html(
        page(
          c,
          membership.group.name,
          html`<p><a href="${GROUPS_PATH}/${membership.group.id}">← ${membership.group.name}</a></p>
${inviteForm(
  membership,
  me.csrfToken,
  notice,
  {
    ...(await invitePicker(deps.storage, membership, me.personId, chips, filter)),
    known,
  },
  deps.noMail === true,
)}${deps.noMail === true ? SHARE_BUTTONS : ""}`,
        ),
        status,
      );

    if (!leversValid(form, true))
      return reply(400, html`<p class="error">Choose what they can change and see.</p>`);
    // A picker button: the form again, with its chips; nobody is invited yet (rc48).
    const pick = pickerAction(form);
    if (pick !== null && pick !== "add") {
      const members = (await invitePicker(deps.storage, membership, me.personId)).members;
      const picked = applyPick({
        chips: typed,
        action: pick,
        known,
        max: INVITES_PER_FORM,
        filter: carriedFilter(form),
        exclude: members,
      });
      return reply(200, null, picked.chips, picked.filter);
    }
    if (pick === "add") return reply(200, null, typed, carriedFilter(form));
    if (typed.length === 0)
      return reply(400, html`<p class="error">Add someone to invite first.</p>`);
    const marked = typed.filter((t) => chipProblem(t, known) !== null);
    if (marked.length > 0) {
      const one = marked.length === 1 && typed.length === 1 && marked[0]?.kind === "email";
      return reply(
        400,
        one
          ? html`<p class="error">That doesn't look like an email address.</p>`
          : html`<p class="error">Some of these are marked: fix or remove them first.</p>`,
        typed,
        carriedFilter(form),
      );
    }
    // A person chosen from the suggestions is named by how they're shown, never by address.
    const addresses = await knownAddresses(
      deps.storage,
      me.personId,
      typed.filter((t) => t.kind === "person").map((t) => t.value),
    );
    // rc82: all of them or none, told before the first is invited.
    const naming = await namingOf(
      deps.storage,
      { personId: me.personId, now: deps.now(), limits: deps.limits },
      typed.flatMap((t) => (t.kind === "email" ? t.value : (addresses.get(t.value)?.email ?? []))),
    );
    try {
      await refuseWhenFull(deps.storage, naming.all);
    } catch (error) {
      if (!(error instanceof LimitReachedError)) throw error;
      return reply(
        429,
        html`<p class="error">${error.message} Nobody was invited.</p>`,
        typed,
        carriedFilter(form),
      );
    }
    // Named as the group sees them, never by address (§10 rc21).
    const from =
      (await appearanceIn(deps.storage, { kind: "group", id: membership.group.id }, me.personId))
        ?.shown.name ?? "Someone";
    const inviteOne = async (email: string, label: string, chip: Chip): Promise<Outcome> => {
      const invite = await createInvite(deps.storage, membership, {
        email,
        invitedBy: me.personId,
        editTier: chip.editTier,
        visibility: chip.visibility,
        naming: naming.one(email),
        now: deps.now(),
      });
      if (!invite.ok) {
        if (invite.reason === "full") return { status: 429, notice: html`${invite.why.message}` };
        if (invite.reason === "already_member")
          return { status: 409, notice: html`${label} is already in this group.` };
        if (invite.reason === "unreachable")
          return { status: 422, notice: html`Couldn't add ${label}.` };
        if (invite.reason === "rate_limited")
          return { status: 429, notice: html`That's a lot of invites today. Try again tomorrow.` };
        return { status: 422, notice: html`Couldn't add ${label}.` };
      }
      const link = new URL(INVITE_PATH, deps.publicBaseUrl);
      link.searchParams.set("t", invite.token);
      // rc60: no email, so the inviter is shown the link once, to copy into a chat.
      if (deps.noMail === true)
        return {
          status: 200,
          notice: html`<strong>${label}</strong>'s invite link. Send it only to them: it works once, for ${DAYS} days, and joining also signs in someone who is new here.`,
          box: shareBox(`${label}'s invite link`, link.toString(), 2),
        };
      try {
        // The group name is user-written text inside an email from our domain. It is
        // plain text (no HTML to inject) and capped at 80 characters; within a group of
        // people who know each other that is acceptable, but it is a phishing surface to
        // revisit before discoverable groups exist.
        await deps.mail.send({
          to: invite.email,
          subject: `${from} invited you to "${membership.group.name}" on WhenDoWe`,
          cause: {
            kind: "from",
            senderId: me.personId,
            groupId: membership.group.id,
            why: `${from} invited this address to the group "${membership.group.name}"`,
          },
          text: mailText([
            `${from} invited you to the group "${membership.group.name}" on WhenDoWe.`,
            "",
            "Join (this also signs you in — no password, nothing to install):",
            link.toString(),
            "",
            `The link works once and expires in ${DAYS} days.`,
            "If you don't know this person, ignore this email — nothing happens unless the link is used.",
          ]),
        });
      } catch (error) {
        if (error instanceof MailCapReachedError)
          return { status: 503, notice: html`${cappedText(error, deps.now(), false)}` };
        return {
          status: 502,
          notice: html`We couldn't send the invite to ${label}. Please check the address and try again.`,
        };
      }
      return { status: 200, notice: html`Invite sent to <strong>${label}</strong>.` };
    };

    const outcomes: Outcome[] = [];
    for (const chip of typed) {
      const label =
        chip.kind === "email"
          ? normalizeEmail(chip.value)
          : (known.find((k) => k.personId === chip.value)?.shown.name ?? "Someone");
      const email = chip.kind === "email" ? label : addresses.get(chip.value)?.email;
      if (email === undefined) {
        outcomes.push({ status: 422, notice: html`Couldn't add ${label}.` });
        continue;
      }
      outcomes.push(await inviteOne(email, label, chip));
    }

    const failed = outcomes.filter((o) => o.status !== 200);
    const status = failed[0]?.status ?? 200;
    const one = outcomes.length === 1 ? outcomes[0] : undefined;
    return reply(
      status,
      one !== undefined
        ? html`<p${one.status === 200 ? "" : html` class="error"`}>${one.notice}</p>${one.box ?? ""}`
        : html`<ul>${outcomes.map((o) => html`<li${o.status === 200 ? "" : html` class="error"`}>${o.notice}${o.box ?? ""}</li>`)}</ul>`,
    );
  });

  // rc60: without mail the inviter saw the link, so it doesn't prove whose the address is.
  const copied =
    deps.noMail === true ? { operators: deps.capabilities?.operators ?? [] } : undefined;

  app.get(INVITE_PATH, async (c) => {
    sensitive(c);
    const token = c.req.query("t");
    const preview =
      token === undefined || token.length > 256
        ? null
        : await peekInvite(deps.storage, token, deps.now(), copied);
    if (token === undefined || preview === null) return c.html(inviteExpired(c), 400);
    const signedIn = c.get("signedIn");
    return c.html(
      page(
        c,
        "Join group",
        html`<h1>Join “${preview.groupName}”?</h1>
<p><strong>${preview.inviter.name}</strong> invited <strong>${preview.email}</strong>.</p>
${
  signedIn !== null && signedIn.email !== preview.email && preview.newcomer
    ? html`<p class="muted">You're signed in as ${signedIn.email}. Joining also signs this browser in as ${preview.email}, and you can switch between them from the menu at the top.</p>`
    : preview.newcomer
      ? html`<p class="muted">Joining also signs you in as ${preview.email}.</p>`
      : html`<p class="muted">Joining adds ${preview.email} to the group. To see it, you then sign in as that address.</p>`
}
<form method="post" action="${INVITE_PATH}">
  <input type="hidden" name="t" value="${token}" />
  ${pageMark(c, deps.secureCookies)}
  <button type="submit">Join</button>
</form>`,
      ),
    );
  });

  app.post(INVITE_PATH, async (c) => {
    sensitive(c);
    const form = await c.req.parseBody();
    const token = typeof form.t === "string" && form.t.length <= 256 ? form.t : null;
    if (token !== null && !fromOurPage(c, form, deps.secureCookies))
      return askHere(c, INVITE_PATH, token);
    const now = deps.now();
    const accepted = token === null ? null : await acceptInvite(deps.storage, token, now, copied);
    if (accepted === null) return c.html(inviteExpired(c), 400);

    // Sign the browser in as the invited account too (§13 rc18): it joins this browser's
    // accounts, the others stay. With four others already here the invite still counts,
    // but signing in waits until there is room.
    const here = c.get("accounts").some((a) => a.personId === accepted.personId);
    // An account that has signed in before is joined, never signed in (rc42): a forwarded or
    // week-old invite must not open what that account already holds. The group was shown on
    // the invite's own page, so naming it tells the link's holder nothing new.
    if (!here && !accepted.newcomer)
      return c.html(
        page(
          c,
          "Joined",
          html`<h1>You've joined “${accepted.groupName}”</h1>
<p><a href="${SIGN_IN_PATH}">Sign in</a> to see it.</p>${
            deps.noMail === true
              ? html`
<p class="muted">Never signed in here? This link can't do it for that address. Ask whoever runs this instance for a sign-in link.</p>`
              : ""
          }`,
        ),
      );
    if (!here && !(await signInAs(c, deps, accepted.personId, "invite"))) {
      return c.html(
        page(
          c,
          "Joined",
          html`<h1>You've joined</h1>
<p>Four accounts are already signed in on this browser, the most it holds, so this one isn't yet. Sign out of one from the menu at the top, then sign in as the invited address.</p>`,
        ),
      );
    }
    return c.redirect(`${GROUPS_PATH}/${accepted.groupId}`, 303);
  });
}
