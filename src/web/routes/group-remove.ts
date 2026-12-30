// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Context, Hono } from "hono";
import type { StoragePort } from "../../db/port.js";
import { clockOf, type Dated, instants, nextFirst } from "../../events/day-list.js";
import { type EventAccess, eventsToRemoveFrom } from "../../events/event.js";
import { removeParticipant } from "../../events/participation.js";
import {
  findGroupForMember,
  type GroupMembership,
  type GroupMemberView,
  listMembers,
  removeMember,
} from "../../people/group.js";
import {
  findThreadForMember,
  questionsToRemoveFrom,
  removeThreadMember,
  type Thread,
} from "../../plans/thread.js";
import { GROUPS_PATH, type Html, html, PLANS_PATH } from "../layout.js";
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
import { type GroupDeps, removeMemberPath } from "./groups.js";
import { datedTime } from "./home.js";

// Removing someone from a group (DESIGN §10 rc80): an organizer, a member who isn't one, on a page
// that says what happens and asks what else should. The GET only reads. The POST removes them, then
// does what was ticked, each thing by the code that does it alone, and says what it did and didn't.
// Nothing is kept about it.

/** What the page offers beside removing them: what they are on that this organizer may take them off. */
interface Offered {
  readonly events: readonly { readonly access: EventAccess; readonly when: Dated }[];
  readonly questions: readonly Thread[];
}

async function offeredFor(
  storage: StoragePort,
  of: { readonly groupId: string; readonly organizerId: string; readonly personId: string },
  now: string,
): Promise<Offered> {
  const events = await eventsToRemoveFrom(storage, of);
  // Coming, as the group's page has it.
  const { next, others } = nextFirst(events, now, clockOf(events));
  return {
    events: next === null ? others : [next, ...others],
    questions: await questionsToRemoveFrom(storage, of),
  };
}

/** Every value a form sent under one name, as text. */
function sentAs(form: Record<string, unknown>, name: string): ReadonlySet<string> {
  const v = form[name];
  return new Set((Array.isArray(v) ? v : [v]).filter((x) => typeof x === "string"));
}

function offeredSection(offered: Offered, name: string): Html {
  const { events, questions } = offered;
  if (events.length === 0 && questions.length === 0)
    return html`<p>${name} stays on the group's events and questions they're already on.</p>`;
  const clock = listClock(
    instants(),
    events.map((e) => e.when),
  );
  const box = (kind: "event" | "question", id: string, label: string) =>
    html`<label><input type="checkbox" name="${kind}" value="${id}" /> ${label}</label>`;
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

export function registerGroupRemoveRoutes(app: Hono<AppEnv>, deps: GroupDeps): void {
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

  app.get(path, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const found = await target(c, me);
    if (found instanceof Response) return found;
    const { group } = found.membership;
    const { personId, shown } = found.member;
    const { name } = shown;
    const offered = await offeredFor(
      storage,
      { groupId: group.id, organizerId: me.personId, personId },
      deps.now(),
    );
    return c.html(
      page(
        c,
        "Remove from group",
        html`<h1>Remove ${name} from “${group.name}”?</h1>
<p>${name} won't be on anything made from the group after this. Their nickname and picture here go, and their link to its calendar feed stops working. If an invitation to them is still open, it ends too. They can come back only by a new invitation.</p>
<p>Nobody is told, neither ${name} nor the others.</p>
<form method="post" action="${removeMemberPath(group.id, personId)}">
  <input type="hidden" name="csrf" value="${me.csrfToken}" />
  ${offeredSection(offered, name)}
  <p><button type="submit">Remove ${name}</button> <a href="${GROUPS_PATH}/${group.id}">Keep them</a></p>
</form>`,
      ),
    );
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
    const offered = await offeredFor(storage, of, now);
    if (!(await removeMember(storage, { ...of, now }))) {
      // Something changed since the page was read: say what is true now.
      const again = await target(c, me);
      if (again instanceof Response) return again;
      return c.redirect(removeMemberPath(group.id, personId), 303);
    }

    const off: Html[] = [];
    const still: Html[] = [];
    const events = sentAs(form, "event");
    for (const { access } of offered.events.filter((e) => events.has(e.access.event.id))) {
      const { kind } = await removeParticipant(storage, access, { personId, now });
      if (kind === "removed" || kind === "not_taking_part") off.push(titleLink(access));
      else
        still.push(
          html`${titleLink(access)}. ${kind === "forbidden" ? "You can't edit it." : NOT_REMOVED[kind]}`,
        );
    }
    const questions = sentAs(form, "question");
    for (const q of offered.questions.filter((x) => questions.has(x.id))) {
      const access = await findThreadForMember(storage, q.id, me.personId);
      const link = html`<a href="${PLANS_PATH}/${q.id}">${q.name}</a>`;
      if (access !== null && (await removeThreadMember(storage, access, personId, now)))
        off.push(link);
      else still.push(html`${link}. It changed meanwhile: look at who is in it.`);
    }
    const list = (heading: string, rows: readonly Html[]) =>
      rows.length === 0
        ? ""
        : html`<h2>${heading}</h2><ul>${rows.map((r) => html`<li>${r}</li>`)}</ul>`;
    return c.html(
      page(
        c,
        "Removed from group",
        html`<h1>${name} is no longer in “${group.name}”</h1>
${list("Also taken off", off)}${list("Not taken off", still)}
<p><a href="${GROUPS_PATH}/${group.id}">Back to ${group.name}</a></p>`,
      ),
    );
  });
}
