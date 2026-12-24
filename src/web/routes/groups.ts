// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { StoragePort } from "../../db/port.js";
import { daysOf, eventsBetween } from "../../events/day-list.js";
import {
  busyLineSchema,
  type EventAccess,
  groupDefaultVerified,
  listGroupEvents,
} from "../../events/event.js";
import { MailCapReachedError } from "../../mail/capped.js";
import type { MailPort } from "../../mail/port.js";
import type { CapabilityConfig } from "../../people/capability.js";
import {
  calendarAsSchema,
  createGroup,
  defaultOwnAnswersOnly,
  findGroupForMember,
  type GroupMembership,
  groupCalendarAs,
  groupRetention,
  leaveGroup,
  listGroupsFor,
  listMembers,
  setDefaultOwnAnswersOnly,
  setGroupCalendarAs,
  setGroupDefaultVerified,
  setGroupRetention,
} from "../../people/group.js";
import { acceptInvite, createInvite, INVITE_TTL_MS, peekInvite } from "../../people/invite.js";
import { type KnownPerson, knownAddresses, listKnownPeople } from "../../people/known.js";
import { appearanceIn, normalizeEmail } from "../../people/person.js";
import {
  accountPictureId,
  chooseGroupPicture,
  DEFAULT_PICTURES_PER_ACCOUNT,
  type GroupPicture,
  groupPicture,
  keepGroupPicture,
} from "../../people/picture.js";
import { PICTURE_REFUSALS } from "../../people/picture-file.js";
import { retainDaysSchema } from "../../privacy/retention.js";
import {
  cappedText,
  GROUPS_PATH,
  type Html,
  html,
  namePicture,
  ownAnswersForm,
  retentionSection,
  SHARE_BUTTONS,
  shareBox,
  who,
} from "../layout.js";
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
import { pictureShrinkAssets } from "../picture-shrink.js";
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
import { appearanceSection, saveAppearance } from "./account.js";
import { ASK_PATH } from "./ask.js";
import { SIGN_IN_PATH } from "./auth.js";
import { calendarAsChoices, eventSummary, verifyRefusal } from "./events.js";
import { feedSection, sharedLinksSection } from "./feeds.js";
import { askedOf, calendarDays, STYLE as HOME_STYLE, type HomeShows, homeShowsOf } from "./home.js";
import { PICTURES_FULL, receivedPicture, UPLOAD_BODY_LIMIT } from "./picture.js";

// Groups (MVP-1 slice D1). Every route needs a signed-in person; every group page
// goes through findGroupForMember, which is the only way to read a group at all, so
// a non-member gets the same 404 as a group that does not exist (§13: no IDOR, and
// no confirming that a group exists to someone outside it).

export { GROUPS_PATH };
export const INVITE_PATH = "/invite";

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

/** rc42: whether new events start verified — shown to everyone, set by organizers. */
async function verifiedDefault(
  storage: StoragePort,
  membership: GroupMembership,
  csrf: string,
  /** rc43/rc60: why this organizer may not turn it on; turning it off is always theirs. */
  refusal: string | null,
): Promise<Html | string> {
  const on = await groupDefaultVerified(storage, membership.group.id);
  const said = on
    ? html`New events in this group are verified: answers count only from each person's own email, or signed in.`
    : html`New events in this group aren't verified unless whoever makes one says so.`;
  if (membership.role !== "organizer") return html`<p class="muted">${said}</p>`;
  if (!on && refusal !== null)
    return html`<p><label><input type="checkbox" name="on" disabled /> Verify answers on new events from this group</label><br />
  <span class="muted">${refusal}</span></p>`;
  return html`<form method="post" action="${GROUPS_PATH}/${membership.group.id}/verified">
  <input type="hidden" name="csrf" value="${csrf}" />
  <p><label><input type="checkbox" name="on" value="1"${on ? html` checked` : ""} /> Verify answers on new events from this group</label> <button type="submit">Save</button><br />
  <span class="muted">Events already made keep theirs.</span></p>
</form>`;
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
</style>`;

/** rc72 C3: what a link to a group's page asks of its events: the view, and the calendar's days. */
interface EventsView {
  readonly view: HomeShows | null;
  readonly m: string | null;
  readonly day: string | null;
}

/**
 * The group's events (rc15), as a list or by month (DESIGN §10 rc72): the same events, those
 * listGroupEvents lets this viewer see, each at their own tier in either view. A group has no
 * colour of its own, so an event's mark is a plain dot.
 */
function eventsSection(
  at: string,
  events: readonly EventAccess[],
  asked: EventsView,
  now: string,
): Html {
  const heading = html`<h2>Events with these people</h2>`;
  if (events.length === 0) return html`${heading}\n<p class="muted">Nothing planned yet.</p>`;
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
  const today = now.slice(0, 10);
  const { m: month, day } = askedOf(asked);
  const m = month ?? day ?? today;
  const { start, end } = shownOf(m);
  const [first, last] = [start.toString(), end.toString()];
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
        mark: () => ({ kind: "dot", colour: null }),
        // The list's row, a series dated by the occurrence on that day rather than by its first.
        draw: ({ access, when: { startLocal, endLocal } }) =>
          html`<li>${eventSummary({ ...access, event: { ...access.event, startLocal, endLocal } })}</li>`,
      },
    ),
    picked: day ?? (month === null ? today : null),
    href: (to, on) => `${calendarHref}&m=${to}${on === null ? "" : `&day=${on}`}`,
  });
  return html`${HOME_STYLE}${VIEWS_STYLE}${CALENDAR_STYLE}${EVENTS_STYLE}<div data-views="groupView"${asked.view === null ? "" : html` data-chosen`}><div class="titled">${heading}${toggle}</div>
<div${inView("list")}><ul>${events.map((a) => html`<li>${eventSummary(a)}</li>`)}</ul></div><div${inView("calendar")}>${calendar}</div></div>${viewAssets()}`;
}

export function registerGroupRoutes(app: Hono<AppEnv>, deps: GroupDeps): void {
  /** A group's page, as its member `me` sees it; with why a picture was refused, if one was. */
  const groupPage = async (
    c: Context<AppEnv>,
    me: SignedIn,
    membership: GroupMembership,
    pictureError: string | null,
    asked: EventsView = { view: null, m: null, day: null },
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
${eventsSection(`${GROUPS_PATH}/${membership.group.id}`, events, asked, deps.now())}
<form method="post" action="${ASK_PATH}" class="row wrap"><input type="hidden" name="csrf" value="${me.csrfToken}" /><input type="hidden" name="group" value="${membership.group.id}" /><button class="primary" type="submit">Ask ${membership.group.name} when</button></form>
<p class="muted"><a href="${GROUPS_PATH}/${membership.group.id}/events/new">New repeating event</a></p>
<h2>People</h2>
<ul>${members.map(
        (m) =>
          html`<li>${who(m.shown)}${m.personId === me.personId ? " (you)" : ""}${m.role === "organizer" ? html` <span class="muted">· organizer</span>` : ""}</li>`,
      )}</ul>
${await pictureSection(membership, me, pictureError)}
${await feedSection(deps, { personId: me.personId, groupId: membership.group.id }, me.csrfToken)}
${await calendarAsSection(membership, me)}
${await sharedLinksSection(deps, membership, me.csrfToken)}
${await appearanceSection(deps.storage, { kind: "group", id: membership.group.id }, me, `${GROUPS_PATH}/${membership.group.id}/me`, "group")}
${ownAnswersForm({ action: `${GROUPS_PATH}/${membership.group.id}/own-answers`, hidden: { csrf: me.csrfToken }, on: await defaultOwnAnswersOnly(deps.storage, membership.group.id, me.personId), where: "on new events from this group" })}
${membership.role === "organizer" ? inviteForm(membership, me.csrfToken, null, await invitePicker(deps.storage, membership, me.personId), deps.noMail === true) : ""}
${retentionSection({
  days: await groupRetention(deps.storage, membership.group.id),
  subject: "Events made in this group are",
  ends: "they end",
  form:
    membership.role === "organizer"
      ? {
          action: `${GROUPS_PATH}/${membership.group.id}/retention`,
          csrf: me.csrfToken,
          note: "A change applies to events made from now on; events already made keep theirs.",
        }
      : null,
})}
${await verifiedDefault(deps.storage, membership, me.csrfToken, await verifyRefusal(deps, me.personId))}
<p class="muted"><a href="${GROUPS_PATH}/${membership.group.id}/leave">Leave this group</a></p>`,
    );
  };

  /**
   * rc69 (DESIGN §10 *In my calendar as*): your default for how this group's events go into your
   * own feed and Google calendar — as they are, a line of yours ("Rehearsal"), or Busy. An event
   * can say otherwise on its own page.
   */
  const calendarAsSection = async (membership: GroupMembership, me: SignedIn): Promise<Html> => {
    const now = await groupCalendarAs(deps.storage, membership.group.id, me.personId);
    return html`<h2 id="in-my-calendar">This group's events in your calendar</h2>
<p class="muted">How they go into your own calendar feeds and Google Calendar. A line, or Busy, never shows the place or notes; without a line of yours, each event's own line or Busy. Each event's page can say otherwise. Nobody else's changes.</p>
<form method="post" action="${GROUPS_PATH}/${membership.group.id}/calendar-as#in-my-calendar">
  <input type="hidden" name="csrf" value="${me.csrfToken}" />
  ${calendarAsChoices({ current: now.as, line: now.line, fallback: "Rehearsal", group: null })}
  <p><button type="submit">Save</button></p>
</form>`;
  };

  /**
   * rc68 R5 (§10 *A different picture in a group*): beside the members, how you are pictured
   * here — your account's picture, one of its own, or none — and the upload for one of its own.
   */
  const pictureSection = async (
    membership: GroupMembership,
    me: SignedIn,
    error: string | null,
  ): Promise<Html> => {
    const at = `${GROUPS_PATH}/${membership.group.id}/picture`;
    const now = (await groupPicture(deps.storage, me.personId, membership.group.id)) ?? {
      kind: "account",
    };
    const account = await accountPictureId(deps.storage, me.personId);
    const csrf = html`<input type="hidden" name="csrf" value="${me.csrfToken}" />`;
    const choice = (value: GroupPicture["kind"], label: Html) =>
      html`<p><label><input type="radio" name="choice" value="${value}"${now.kind === value ? html` checked` : ""} /> ${label}</label></p>`;
    return html`<h2 id="picture">Your picture in this group</h2>
<p class="muted">What the people here see beside your name, here and on this group's events and questions. Everywhere else they see your account's.</p>
${error === null ? "" : html`<p class="error">${error}</p>`}
<form method="post" action="${at}/choice">
  ${csrf}
  ${choice("account", html`${namePicture(account)}Your account's picture${account === null ? html` <span class="muted">(you have none: your initial)</span>` : ""}`)}
  ${now.kind === "own" ? choice("own", html`${namePicture(now.id)}Its own picture`) : ""}
  ${choice("none", html`No picture here`)}
  <p><button type="submit">Save</button></p>
</form>
<form method="post" action="${at}" enctype="multipart/form-data">
  ${csrf}
  <p><label>${now.kind === "own" ? "Another picture for this group" : "A picture of its own"}<br /><input type="file" name="picture" accept="image/jpeg,image/png,image/webp" required data-picture-shrink /></label></p>
  <p><button type="submit">Upload</button></p>
</form>
${pictureShrinkAssets()}`;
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
      });
      return c.redirect(`${GROUPS_PATH}/${group.id}`, 303);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not create the group.";
      return c.html(page(c, "New group", createForm(me.csrfToken, raw.slice(0, 80), message)), 400);
    }
  });

  app.get(`${GROUPS_PATH}/:id`, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const membership = await findGroupForMember(deps.storage, c.req.param("id"), me.personId);
    if (membership === null) {
      const id = c.req.param("id");
      return notVisible(
        c,
        async (personId) => (await findGroupForMember(deps.storage, id, personId)) !== null,
      );
    }
    const asked = {
      view: homeShowsOf(c.req.query("view")),
      m: c.req.query("m") ?? null,
      day: c.req.query("day") ?? null,
    };
    return c.html(await groupPage(c, me, membership, null, asked));
  });

  // rc68 R5: a picture of its own for this group. Checked and kept as the account's is
  // (routes/picture.ts); refused past the body limit before the body is read further.
  const pictureRefused = async (c: Context<AppEnv>, why: string, status: 400 | 413) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const membership = await findGroupForMember(deps.storage, c.req.param("id") ?? "", me.personId);
    if (membership === null) return c.notFound();
    return c.html(await groupPage(c, me, membership, why), status);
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
      return c.redirect(`${GROUPS_PATH}/${membership.group.id}#picture`, 303);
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
      return c.html(await groupPage(c, me, membership, "Choose one of the three."), 400);
    }
    return c.redirect(`${GROUPS_PATH}/${membership.group.id}#picture`, 303);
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
    if (!as.success || !line.success)
      return c.html(
        page(
          c,
          "Not saved",
          html`<h1>${as.success ? "Keep your line to 200 characters" : "Choose one"}</h1>
<p><a href="${GROUPS_PATH}/${membership.group.id}#in-my-calendar">Back</a></p>`,
        ),
        400,
      );
    await setGroupCalendarAs(deps.storage, membership.group.id, me.personId, as.data, line.data);
    return c.redirect(`${GROUPS_PATH}/${membership.group.id}#in-my-calendar`, 303);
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
    return saveAppearance(c, deps.storage, { kind: "group", id }, `${GROUPS_PATH}/${id}`);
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
      return c.html(page(c, "Not allowed", html`<h1>${unverifiable}</h1>`), 403);
    if (!(await setGroupDefaultVerified(deps.storage, membership, form.on === "1")))
      return c.html(page(c, "Not allowed", html`<h1>Only organizers change that</h1>`), 403);
    return c.redirect(`${GROUPS_PATH}/${membership.group.id}`, 303);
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
    return c.redirect(`${GROUPS_PATH}/${membership.group.id}`, 303);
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
      return c.html(page(c, "Not saved", html`<h1>Choose one of the periods</h1>`), 400);
    if (!(await setGroupRetention(deps.storage, membership, days.data)))
      return c.html(
        page(c, "Not allowed", html`<h1>Only the group's organizers can change this</h1>`),
        403,
      );
    return c.redirect(`${GROUPS_PATH}/${membership.group.id}`, 303);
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
        now: deps.now(),
      });
      if (!invite.ok) {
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
          notice: html`<strong>${label}</strong>'s invite link. Send it only to them: it works once, for ${DAYS} days, and joining also signs in someone who has never signed in here.`,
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
          text: [
            `${from} invited you to the group "${membership.group.name}" on WhenDoWe.`,
            "",
            "Join (this also signs you in — no password, nothing to install):",
            link.toString(),
            "",
            `The link works once and expires in ${DAYS} days.`,
            "If you don't know this person, ignore this email — nothing happens unless the link is used.",
          ].join("\n"),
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
      const email = chip.kind === "email" ? label : addresses.get(chip.value);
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

  app.get(INVITE_PATH, async (c) => {
    sensitive(c);
    const token = c.req.query("t");
    const preview =
      token === undefined || token.length > 256
        ? null
        : await peekInvite(deps.storage, token, deps.now());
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
  <button type="submit">Join</button>
</form>`,
      ),
    );
  });

  app.post(INVITE_PATH, async (c) => {
    sensitive(c);
    const form = await c.req.parseBody();
    const token = typeof form.t === "string" && form.t.length <= 256 ? form.t : null;
    const now = deps.now();
    const accepted = token === null ? null : await acceptInvite(deps.storage, token, now);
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
<p><a href="${SIGN_IN_PATH}">Sign in</a> to see it.</p>`,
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
