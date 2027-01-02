// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Context, Hono } from "hono";
import { clockOf, type Dated, instants, nextFirst } from "../../events/day-list.js";
import { type EventAccess, eventsToRemoveFrom } from "../../events/event.js";
import { removeParticipant } from "../../events/participation.js";
import { listSharedLinks, replaceSharedLink } from "../../feeds/feed.js";
import { MailCapReachedError } from "../../mail/capped.js";
import { mailText } from "../../mail/port.js";
import { appearanceIn } from "../../people/appearance.js";
import {
  findGroupForMember,
  type GroupMembership,
  type GroupMemberView,
  listMembers,
  removeMember,
} from "../../people/group.js";
import { findPersonById } from "../../people/person.js";
import {
  findThreadForMember,
  questionsToRemoveFrom,
  removeThreadMember,
  type Thread,
} from "../../plans/thread.js";
import { isSuppressed } from "../../privacy/suppression.js";
import { cappedText, GROUPS_PATH, type Html, html, PLANS_PATH } from "../layout.js";
import {
  type AppEnv,
  notVisible,
  page,
  rejectedPage,
  requireSignedIn,
  type SignedIn,
  verifyFormCsrf,
} from "../session.js";
import { listClock, listClockLine, timeIn } from "../whose-clock.js";
import { NOT_REMOVED, titleLink } from "./events.js";
import type { FeedRouteDeps } from "./feeds.js";
import { groupSettingsPath } from "./group-settings.js";
import { type GroupDeps, removeMemberPath } from "./groups.js";
import { datedTime } from "./home.js";

// Removing someone from a group (DESIGN §10 rc80): an organizer, a member who isn't one, on a page
// that says what happens and asks what else should. The GET only reads. The POST removes them, then
// does what was ticked, each thing by the code that does it alone, and says what it did and didn't.
// Nothing is kept about it: a message goes out as one email, or doesn't, and the page says which.

/** The longest message to someone removed, as a question's is (MAX_MESSAGE). */
const MAX_WORDS = 1000;

/** What the page offers beside removing them: what they are on that this organizer may take them off. */
interface Offered {
  readonly events: readonly { readonly access: EventAccess; readonly when: Dated }[];
  readonly questions: readonly Thread[];
  /** Who each of the group's calendar links is for (rc36); none where feeds aren't set up. */
  readonly links: readonly string[];
}

/** What the form was sent with, to show it again as it was. */
interface Chosen {
  readonly events: ReadonlySet<string>;
  readonly questions: ReadonlySet<string>;
  readonly newLinks: boolean;
  readonly message: string;
}
const NOTHING: Chosen = {
  events: new Set(),
  questions: new Set(),
  newLinks: false,
  message: "",
};

type Deps = GroupDeps & Pick<FeedRouteDeps, "feedCipher">;

async function offeredFor(
  { storage, feedCipher }: Pick<Deps, "storage" | "feedCipher">,
  of: { readonly groupId: string; readonly organizerId: string; readonly personId: string },
  now: string,
): Promise<Offered> {
  const events = await eventsToRemoveFrom(storage, of);
  // Coming, as the group's page has it.
  const { next, others } = nextFirst(events, now, clockOf(events));
  return {
    events: next === null ? others : [next, ...others],
    questions: await questionsToRemoveFrom(storage, of),
    links:
      feedCipher === undefined
        ? []
        : (await listSharedLinks(storage, of.groupId)).map((l) => l.label),
  };
}

/** Every value a form sent under one name, as text. */
function sentAs(form: Record<string, unknown>, name: string): ReadonlySet<string> {
  const v = form[name];
  return new Set((Array.isArray(v) ? v : [v]).filter((x) => typeof x === "string"));
}

function offeredSection(offered: Offered, name: string, chosen: Chosen): Html {
  const { events, questions } = offered;
  if (events.length === 0 && questions.length === 0)
    return html`<p>${name} stays on the group's events and questions they're already on.</p>`;
  const clock = listClock(
    instants(),
    events.map((e) => e.when),
  );
  const box = (kind: "event" | "question", id: string, label: string) =>
    html`<label><input type="checkbox" name="${kind}" value="${id}"${chosen[`${kind}s`].has(id) ? html` checked` : ""} /> ${label}</label>`;
  return html`<h2>What they're already on</h2>
<p>${name} stays on these, unless you tick them. They are the ones to come that you can take them off.</p>
${listClockLine(clock)}
<ul>${events.map(
    ({ access, when }) =>
      html`<li>${box("event", access.event.id, access.event.title)} <span class="muted">· ${timeIn(when, datedTime(when), clock)}</span></li>`,
  )}${questions.map(
    (q) =>
      html`<li>${box("question", q.id, q.name)} <span class="muted">· a question still open</span></li>`,
  )}</ul>`;
}

/** rc36: a link they may know. Whoever made one may have sent it to anybody in the group. */
function linksSection(links: readonly string[], name: string, chosen: Chosen): Html | "" {
  if (links.length === 0) return "";
  return html`<h2>The group's calendar links</h2>
<p>${name} may know the ${links.length === 1 ? "link" : "links"} the group's calendar is shared by: ${links.join(", ")}. A new link stops the old one at once, and everyone who uses the old one has to add the new one.</p>
<p><label><input type="checkbox" name="links" value="new"${chosen.newLinks ? html` checked` : ""} /> Make ${links.length === 1 ? "a new link" : "new links"}</label></p>`;
}

function messageSection(name: string, chosen: Chosen, noMail: boolean): Html {
  if (noMail)
    return html`<p>This instance doesn't send email, so if you want ${name} to know, tell them yourself.</p>`;
  return html`<h2>Tell them</h2>
<p><label>A message to ${name}, if you want to send one<br />
<textarea name="message" rows="3" maxlength="${MAX_WORDS}" style="width:100%">${chosen.message}</textarea></label><br />
<span class="muted">Left empty, nothing is sent: the group is just no longer among theirs. With something written, they get one email saying they are no longer in the group, with this as your words, under your name. It isn't kept here.</span></p>`;
}

/**
 * The one email to someone removed (rc80), and what the page says of it. The organizer's words are
 * quoted line by line, so nothing in them reads as ours. An opt-out stops it as it does any other
 * (suppressingMailPort), which never says so to its caller, so it is asked here first; the page
 * says only that it didn't go out.
 */
async function tell(
  deps: Deps,
  of: { readonly organizerId: string; readonly personId: string; readonly message: string },
  group: GroupMembership["group"],
): Promise<string> {
  const notOut = "Your message didn't go out. If you want them to know, tell them yourself.";
  const to = (await findPersonById(deps.storage, of.personId))?.email;
  const scope = { senderId: of.organizerId, groupId: group.id };
  if (to === undefined || (await isSuppressed(deps.storage, to, scope))) return notOut;
  const from =
    (await appearanceIn(deps.storage, { kind: "group", id: group.id }, of.organizerId))?.shown
      .name ?? "Someone";
  try {
    await deps.mail.send({
      to,
      subject: `You're no longer in "${group.name}" on WhenDoWe`,
      cause: {
        kind: "from",
        ...scope,
        why: `${from} removed you from the group "${group.name}" and wrote to you`,
      },
      text: mailText([
        `You're no longer in the group "${group.name}" on WhenDoWe.`,
        "",
        `${from}, who organizes it, wrote:`,
        "",
        ...of.message.split(/\r\n|\r|\n/).map((line) => `> ${line}`),
      ]),
    });
  } catch (error) {
    return error instanceof MailCapReachedError
      ? `Your message didn't go out. ${cappedText(error, deps.now(), false)}`
      : notOut;
  }
  return "Your message was emailed to them.";
}

export function registerGroupRemoveRoutes(app: Hono<AppEnv>, deps: Deps): void {
  const { storage } = deps;
  const path = removeMemberPath(":id", ":person");

  /** The member the page is about, or why this person can't remove them. */
  const target = async (
    c: Context<AppEnv>,
    me: SignedIn,
  ): Promise<
    { readonly membership: GroupMembership; readonly member: GroupMemberView } | Response
  > => {
    const id = c.req.param("id") ?? "";
    const membership = await findGroupForMember(storage, id, me.personId);
    if (membership === null)
      return notVisible(c, async (p) => (await findGroupForMember(storage, id, p)) !== null);
    const { group } = membership;
    const refused = (heading: string, status: 403 | 404 | 409, more: Html | string = "") =>
      c.html(
        page(
          c,
          "Not removed",
          html`<h1>${heading}</h1>
${more}<p><a href="${GROUPS_PATH}/${group.id}">Back to ${group.name}</a></p>`,
        ),
        status,
      );
    if (membership.role !== "organizer")
      return refused("Only the group's organizers can remove someone", 403);
    const personId = c.req.param("person") ?? "";
    if (personId === me.personId)
      return refused(
        "You can't remove yourself",
        409,
        html`<p>You can <a href="${GROUPS_PATH}/${group.id}/leave">leave the group</a>.</p>`,
      );
    const member = (await listMembers(storage, membership)).find((m) => m.personId === personId);
    if (member === undefined) return refused("They aren't in this group", 404);
    if (member.role === "organizer")
      return refused("An organizer can't be removed", 409, html`<p>They can leave the group.</p>`);
    return { membership, member };
  };

  const removePage = (
    c: Context<AppEnv>,
    me: SignedIn,
    { membership, member }: { membership: GroupMembership; member: GroupMemberView },
    offered: Offered,
    chosen: Chosen,
    error: string | null,
  ) => {
    const { group } = membership;
    const { name } = member.shown;
    return page(
      c,
      "Remove from group",
      html`<h1>Remove ${name} from “${group.name}”?</h1>
${error === null ? "" : html`<p class="error">${error}</p>`}
<p>${name} won't be on anything made from the group after this. Their nickname and picture here go, and their link to its calendar feed stops working. If an invitation to them is still open, it ends too. They can come back only by a new invitation.</p>
<p>The others aren't told.</p>
<form method="post" action="${removeMemberPath(group.id, member.personId)}">
  <input type="hidden" name="csrf" value="${me.csrfToken}" />
  ${offeredSection(offered, name, chosen)}
  ${linksSection(offered.links, name, chosen)}
  ${messageSection(name, chosen, deps.noMail === true)}
  <p><button type="submit">Remove ${name}</button> <a href="${GROUPS_PATH}/${group.id}">Keep them</a></p>
</form>`,
    );
  };

  app.get(path, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const found = await target(c, me);
    if (found instanceof Response) return found;
    const of = {
      groupId: found.membership.group.id,
      organizerId: me.personId,
      personId: found.member.personId,
    };
    const offered = await offeredFor(deps, of, deps.now());
    return c.html(removePage(c, me, found, offered, NOTHING, null));
  });

  app.post(path, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody({ all: true });
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const found = await target(c, me);
    if (found instanceof Response) return found;
    const { group } = found.membership;
    const { personId, shown } = found.member;
    const { name } = shown;
    const now = deps.now();
    const of = { groupId: group.id, organizerId: me.personId, personId };
    // Read before they are removed; each is checked again as it is done.
    const offered = await offeredFor(deps, of, now);
    const chosen: Chosen = {
      events: sentAs(form, "event"),
      questions: sentAs(form, "question"),
      newLinks: form.links === "new",
      message: deps.noMail !== true && typeof form.message === "string" ? form.message.trim() : "",
    };
    // Before anything is done: what is too long to send is still there to shorten.
    if (chosen.message.length > MAX_WORDS)
      return c.html(
        removePage(
          c,
          me,
          found,
          offered,
          chosen,
          `Keep the message to ${MAX_WORDS} characters. Nothing was changed.`,
        ),
        400,
      );
    if (!(await removeMember(storage, { ...of, now }))) {
      // Something changed since the page was read: say what is true now.
      const again = await target(c, me);
      if (again instanceof Response) return again;
      return c.redirect(removeMemberPath(group.id, personId), 303);
    }

    const off: Html[] = [];
    const still: Html[] = [];
    for (const { access } of offered.events.filter((e) => chosen.events.has(e.access.event.id))) {
      const { kind } = await removeParticipant(storage, access, { personId, now });
      if (kind === "removed" || kind === "not_taking_part") off.push(titleLink(access));
      else
        still.push(
          html`${titleLink(access)}. ${kind === "forbidden" ? "You can't edit it." : NOT_REMOVED[kind]}`,
        );
    }
    for (const q of offered.questions.filter((x) => chosen.questions.has(x.id))) {
      const access = await findThreadForMember(storage, q.id, me.personId);
      const link = html`<a href="${PLANS_PATH}/${q.id}">${q.name}</a>`;
      if (access !== null && (await removeThreadMember(storage, access, personId, now)))
        off.push(link);
      else still.push(html`${link}. It changed meanwhile: look at who is in it.`);
    }
    const said: Html[] = [];
    if (chosen.newLinks && deps.feedCipher !== undefined) {
      const links = await listSharedLinks(storage, group.id);
      for (const { hash } of links)
        await replaceSharedLink(storage, deps.feedCipher, {
          groupId: group.id,
          organizerId: me.personId,
          hash,
          now,
        });
      if (links.length > 0)
        said.push(
          html`<p>The old calendar ${links.length === 1 ? "link has" : "links have"} stopped working. <a href="${groupSettingsPath(group.id, "shared")}">Copy the new ${links.length === 1 ? "one" : "ones"}</a> for whoever used ${links.length === 1 ? "it" : "them"}.</p>`,
        );
    }
    if (chosen.message !== "")
      said.push(html`<p>${await tell(deps, { ...of, message: chosen.message }, group)}</p>`);
    const list = (heading: string, rows: readonly Html[]) =>
      rows.length === 0
        ? ""
        : html`<h2>${heading}</h2><ul>${rows.map((r) => html`<li>${r}</li>`)}</ul>`;
    return c.html(
      page(
        c,
        "Removed from group",
        html`<h1>${name} is no longer in “${group.name}”</h1>
${said}${list("Also taken off", off)}${list("Not taken off", still)}
<p><a href="${GROUPS_PATH}/${group.id}">Back to ${group.name}</a></p>`,
      ),
    );
  });
}
