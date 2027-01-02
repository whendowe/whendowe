// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Context, Hono } from "hono";
import { z } from "zod";
import type { StoragePort } from "../../db/port.js";
import { NOT_ONE_EMOJI } from "../../emoji.js";
import type { PublicGet } from "../../following/fetch.js";
import {
  calendarToFollow,
  FOLLOW_COLOURS,
  type FollowColour,
  type Follower,
  type FollowShown,
  follow,
  followsFor,
  MAX_FOLLOW_NAME,
  recolourFollow,
  refreshCalendar,
  renameFollow,
  setFollowEmoji,
  setPrivate,
  stopFollowing,
} from "../../following/follow.js";
import {
  type FollowableLink,
  followableLink,
  isPrivateAddress,
  type LinkRefusal,
  MAX_LINK_LENGTH,
} from "../../following/link.js";
import { KEEP_DAYS } from "../../following/read.js";
import { listGroupsFor } from "../../people/group.js";
import { type AccountLimits, DEFAULT_LIMITS } from "../../people/limits.js";
import { emojiAssets, emojiField } from "../emoji-field.js";
import { DIRECTORY_PATH, type Html, html, WHATS_ON_VIEW } from "../layout.js";
import {
  type AppEnv,
  page,
  rejectedPage,
  requireSignedIn,
  type SignedIn,
  verifyFormCsrf,
} from "../session.js";

// The calendars you and your groups follow (DESIGN §10 rc56): paste a link to follow it, for
// yourself or — as one of its organizers — for a group; rename, recolour and stop each. A
// group's follows are shown to all its members and changed only by its organizers. Every
// action is a POST form, so it all works without JavaScript; the GET writes nothing.

export const FOLLOWING_PATH = "/following";

export interface FollowingDeps {
  readonly storage: StoragePort;
  readonly now: () => string;
  /**
   * The safe GET (rc57), so following a link fetches it at once (rc56). Absent, a new follow
   * is read in its turn of the six-hourly pass.
   */
  readonly publicGet?: PublicGet;
  /** rc80: what one account can make (AuthDeps.limits). */
  readonly limits?: AccountLimits;
}

/**
 * A followed calendar's colour (rc56): six of its own, never an option's letter colour (rc46).
 * The colours themselves, --f1…--f6, are the page's (layout.ts :root, rc64), as people in the
 * week rows are given them too.
 */
export const FOLLOW_STYLE = html`<style>
  ${FOLLOW_COLOURS.map((k) => `.fc-${k} { --fc: var(--${k}); }`).join("\n  ")}
  /* rc61: what you saved from a page is no calendar's: a grey of its own. */
  .fc-saved { --fc: var(--muted); }
  .fc-dot { display: inline-block; width: .8em; height: .8em; border-radius: 50%; background: var(--fc);
    vertical-align: -.05em; margin-right: .4em; }
  /* rc64 L7: a followed calendar is a line, its colour a dot before its name, as on home. */
  .follows { list-style: none; padding: 0; margin: 0 0 1rem; }
  .follows > li { padding: 10px 0; border-bottom: 1px solid var(--line); }
  .follows > li:first-child { border-top: 1px solid var(--line); }
  .follows > li > strong::before { content: ""; display: inline-block; width: 9px; height: 9px; border-radius: 50%;
    background: var(--fc); margin-right: 8px; vertical-align: 1px; }
  .follows details form { margin: .5rem 0; }
  .follows input[type=text] { font: inherit; padding: .4rem; width: 100%; box-sizing: border-box; }
  .colours { display: flex; flex-wrap: wrap; gap: .5rem; border: 0; padding: 0; margin: 0 0 .5rem; }
  .colours label { display: inline-flex; align-items: center; gap: .25rem; }
  .follow-new input[type=text] { font: inherit; padding: .5rem; width: 100%; box-sizing: border-box; }
</style>`;

const REFUSED: Readonly<Record<LinkRefusal, string>> = {
  "not-a-link":
    "That isn't a link we can read. Paste the calendar's address, as its page gives it.",
  "not-https": "Only https: and webcal: links can be followed.",
  credentials: "A link with a name or password in it can't be followed: only public calendars.",
  port: "A link with a port number in it can't be followed.",
};

/** Who a form acts as: `for` is "me", or the id of a group the person organizes. */
function followerOf(me: SignedIn, form: Record<string, unknown>): Follower {
  const forWhom = typeof form.for === "string" ? form.for : "me";
  return forWhom === "me"
    ? { kind: "person", personId: me.personId }
    : { kind: "group", groupId: forWhom, actorId: me.personId };
}

const field = (form: Record<string, unknown>, key: string): string =>
  typeof form[key] === "string" ? form[key] : "";

const colourSchema = z.enum(FOLLOW_COLOURS);

/** What a followed calendar is called: its name, else the host its link is on. */
function shownName(f: FollowShown): string {
  return f.name ?? new URL(f.url).hostname;
}

/** How the last fetch went, in a line. */
function statusLine(f: FollowShown): Html {
  if (f.status === "refused")
    return html`<span class="error">This address can't be followed: it isn't a public one.</span>`;
  if (f.status === "unreadable")
    return html`<span class="error">Couldn't read this calendar.</span>`;
  if (f.fetchedAt === null) return html`<span class="muted">Not read yet.</span>`;
  const events = f.kept === 1 ? "1 event" : `${f.kept} events`;
  const left =
    f.leftOut === 0
      ? ""
      : f.leftOut === 1
        ? " · 1 event we couldn't read is left out"
        : ` · ${f.leftOut} events we couldn't read are left out`;
  return html`<span class="muted">${events} in the next ${KEEP_DAYS} days${left}</span>`;
}

const PRIVATE_ADDRESS = "This is a private address: anyone who has it can read the whole calendar.";

/**
 * rc82: where the calendar is. One followed just for yourself, or whose address is known to be
 * private, is named by its site alone; a group's organizers are told why. So is one whose address
 * somebody else pasted.
 */
function addressLine(f: FollowShown): Html {
  const site = new URL(f.url).hostname;
  if (f.private) return html`<span class="muted">${site} · Just for you</span>`;
  if (f.privateAddress)
    return html`<span class="muted">${site}</span>${
      f.group?.organizer === true
        ? html`<br /><span>${PRIVATE_ADDRESS} So it isn't shown here any more. Stop following it if it isn't meant for everyone in the group.</span>`
        : ""
    }`;
  return f.addressShown
    ? html`<a href="${f.url}" rel="noreferrer noopener" class="muted">${f.url}</a>`
    : html`<span class="muted">${site}</span>`;
}

/** rc82: following it just for yourself, or not; an address known to be private has no choice. */
function privateForm(f: FollowShown, hidden: Html, action: string): Html | string {
  if (f.group !== null || f.privateAddress) return "";
  return html`<form method="post" action="${action}">${hidden}<input type="hidden" name="on" value="${f.private ? "0" : "1"}" />
    <p><button type="submit">${f.private ? "Not just for me" : "Just for me"}</button> <span class="muted">${
      f.private
        ? "Then people you tell you're going to one of its events see which calendar it's from."
        : "Nobody else sees that you follow it, or its address. Someone who followed it through you before keeps following it."
    }</span></p>
  </form>`;
}

/** rc84: what was typed as a follow's emoji, and refused. */
interface RefusedEmoji {
  readonly followId: string;
  readonly typed: string;
}

function changeForms(f: FollowShown, csrf: string, refused: RefusedEmoji | null): Html {
  const forWhom = f.group === null ? "me" : f.group.id;
  const hidden = html`<input type="hidden" name="csrf" value="${csrf}" />
    <input type="hidden" name="for" value="${forWhom}" />`;
  const action = (what: string) => `${FOLLOWING_PATH}/${f.followId}/${what}`;
  const colour = (k: FollowColour) =>
    html`<label class="fc-${k}"><input type="radio" name="colour" value="${k}"${
      k === f.colour ? " checked" : ""
    } /><span class="fc-dot" aria-hidden="true"></span><span class="muted">${k.slice(1)}</span></label>`;
  const wrong = refused?.followId === f.followId ? refused.typed : null;
  return html`<details${wrong === null ? "" : html` open`}><summary>Change</summary>
  <form method="post" action="${action("name")}">${hidden}
    <p><label>Name <input type="text" name="name" maxlength="${MAX_FOLLOW_NAME}" value="${f.ownName ?? ""}" placeholder="${shownName(f)}" /></label></p>
    <p><button type="submit">Rename</button> <span class="muted">Empty goes back to the calendar's own name.</span></p>
  </form>
  <form method="post" action="${action("colour")}">${hidden}
    <fieldset class="colours"><legend>Colour</legend>${FOLLOW_COLOURS.map(colour)}</fieldset>
    <p><button type="submit">Change colour</button></p>
  </form>
  <form method="post" action="${action("emoji")}">${hidden}
    ${wrong === null ? "" : html`<p class="error" role="alert">${NOT_ONE_EMOJI}</p>`}
    ${emojiField(wrong ?? f.emoji ?? "", f.group === null ? "For its events that have none of their own. Only you see it." : "For its events that have none of their own. Everyone in the group sees it.")}
    <p><button type="submit">Save emoji</button></p>
  </form>
  ${privateForm(f, hidden, action("private"))}
  <form method="post" action="${action("stop")}">${hidden}
    <p><button type="submit">Stop following</button></p>
  </form>
</details>`;
}

function followItem(f: FollowShown, csrf: string, refused: RefusedEmoji | null): Html {
  const mayChange = f.group === null || f.group.organizer;
  return html`<li id="f-${f.followId}" class="fc-${f.colour}"><strong>${shownName(f)}</strong><br />
${statusLine(f)}<br />
${addressLine(f)}
${mayChange ? changeForms(f, csrf, refused) : html`<br /><span class="muted">The group's organizers follow this for it.</span>`}</li>`;
}

async function followingPage(
  deps: FollowingDeps,
  me: SignedIn,
  problem: {
    readonly link: string;
    readonly message: string;
    /** Whom it was for: "me", or a group's id. */
    readonly forWhom?: string;
    /** rc82: it is a private address, so it is offered just for them. */
    readonly privately?: boolean;
  } | null,
  /** rc62: the follow just made, to say so and lead to What's on; from the query. */
  followed: string | null = null,
  refused: RefusedEmoji | null = null,
): Promise<Html> {
  const follows = await followsFor(deps.storage, me.personId);
  const made = followed === null ? undefined : follows.find((f) => f.followId === followed);
  const organized = (await listGroupsFor(deps.storage, me.personId)).filter(
    (g) => g.role === "organizer",
  );
  const forWhom =
    organized.length === 0
      ? html`<input type="hidden" name="for" value="me" />`
      : html`<p><label>For <select name="for"><option value="me">You</option>${organized.map(
          (g) =>
            html`<option value="${g.id}"${problem?.forWhom === g.id ? html` selected` : ""}>${g.name}: everyone in it</option>`,
        )}</select></label></p>`;
  const own = follows.filter((f) => f.group === null);
  const groups = new Map<string, { name: string; follows: FollowShown[] }>();
  for (const f of follows) {
    if (f.group === null) continue;
    const g = groups.get(f.group.id) ?? { name: f.group.name, follows: [] };
    g.follows.push(f);
    groups.set(f.group.id, g);
  }
  const list = (items: readonly FollowShown[]) =>
    html`<ul class="follows">${items.map((f) => followItem(f, me.csrfToken, refused))}</ul>`;
  return html`${FOLLOW_STYLE}<h1>Calendars you follow</h1>
${made === undefined ? "" : html`<p role="status"><strong>Following ${shownName(made)}</strong> · <a href="${WHATS_ON_VIEW}">See what's on</a></p>`}
<p class="muted">What's on beside what you're in: a dance school's classes, a venue's programme. A followed event is never yours: it isn't in your calendar or your feed, and it doesn't make you busy.</p>
<p><a href="${DIRECTORY_PATH}">Around here</a> <span class="muted">· public calendars this instance lists</span></p>
${
  problem?.privately === true
    ? html`<form method="post" action="${FOLLOWING_PATH}"><input type="hidden" name="csrf" value="${me.csrfToken}" /><input type="hidden" name="for" value="me" /><input type="hidden" name="private" value="1" /><input type="hidden" name="link" value="${problem.link}" />
  <p role="alert"><strong>${problem.message}</strong></p>
  <p><button class="primary" type="submit">Follow privately</button> <span class="muted">Only you see its events here, and nobody is shown its address.</span></p>
</form>`
    : ""
}<form method="post" action="${FOLLOWING_PATH}" class="follow-new">
  <input type="hidden" name="csrf" value="${me.csrfToken}" />
  ${problem === null || problem.privately === true ? "" : html`<p class="error" role="alert">${problem.message}</p>`}
  <p><label>Calendar link <input type="text" inputmode="url" name="link" required maxlength="${MAX_LINK_LENGTH}" value="${problem?.privately === true ? "" : (problem?.link ?? "")}" placeholder="webcal://… or https://calendar.google.com/…" /></label></p>
  ${forWhom}
  <p><label><input type="checkbox" name="private" value="1" /> Just for me</label><br /><span class="muted">Nobody else sees that you follow it, or its address. For a calendar whose address isn't public.</span></p>
  <p><button class="primary" type="submit">Follow</button></p>
  <p class="muted">An iCal link, or a Google calendar's embed or share link. Nothing is signed in to read it. Each calendar is read again every six hours.</p>
</form>
<h2>Yours</h2>
${own.length === 0 ? html`<p class="muted">You don't follow any calendars yet.</p>` : list(own)}
${[...groups.values()].map((g) => html`<h2>${g.name}</h2>${list(g.follows)}`)}${follows.length === 0 ? "" : emojiAssets()}`;
}

export function registerFollowingRoutes(app: Hono<AppEnv>, deps: FollowingDeps): void {
  app.get(FOLLOWING_PATH, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    c.header("Cache-Control", "private, no-store");
    const followed = c.req.query("followed") ?? null;
    return c.html(page(c, "Calendars you follow", await followingPage(deps, me, null, followed)));
  });

  app.post(FOLLOWING_PATH, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    // rc82: from an event someone told them about, or the directory, a calendar is followed by its
    // id, so that its address needn't be on the page.
    const id = field(form, "calendar");
    const byId = id === "" ? null : await calendarToFollow(deps.storage, me.personId, id);
    if (id !== "" && byId === null) return c.text("That isn't a calendar you can follow.", 404);
    const pasted = field(form, "link");
    const link: FollowableLink = byId === null ? followableLink(pasted) : { ok: true, url: byId };
    if (!link.ok) {
      const problem = { link: pasted.slice(0, MAX_LINK_LENGTH), message: REFUSED[link.reason] };
      return c.html(page(c, "Calendars you follow", await followingPage(deps, me, problem)), 400);
    }
    const now = deps.now();
    const most = (deps.limits ?? DEFAULT_LIMITS).follows;
    const follower = followerOf(me, form);
    const privately = form.private === "1";
    // rc82: a private address isn't refused, and isn't followed as any other without being asked.
    if (isPrivateAddress(link.url) && !(privately && follower.kind === "person")) {
      const message = `${PRIVATE_ADDRESS} ${follower.kind === "group" ? "It can't be followed for a group. " : ""}You can follow it just for yourself.`;
      const problem = { link: pasted.slice(0, MAX_LINK_LENGTH), message, privately: true };
      return c.html(page(c, "Calendars you follow", await followingPage(deps, me, problem)), 409);
    }
    const followed = await follow(deps.storage, follower, link.url, now, most, undefined, {
      privately,
      byId: byId !== null,
    });
    if (!followed.ok && followed.reason === "private") {
      const problem = {
        link: pasted.slice(0, MAX_LINK_LENGTH),
        message:
          "Just for me is for a calendar you follow yourself. To follow it for the group, untick it.",
        ...(follower.kind === "group" ? { forWhom: follower.groupId } : {}),
      };
      return c.html(page(c, "Calendars you follow", await followingPage(deps, me, problem)), 400);
    }
    if (!followed.ok && followed.reason === "full") {
      const who = follower.kind === "person" ? "You follow" : "That group follows";
      const problem = {
        link: pasted.slice(0, MAX_LINK_LENGTH),
        message: `${who} ${most} calendars already, as many as one can. Stop following one to follow another.`,
        ...(follower.kind === "group" ? { forWhom: follower.groupId } : {}),
      };
      return c.html(page(c, "Calendars you follow", await followingPage(deps, me, problem)), 409);
    }
    if (!followed.ok) return c.text("Only a group's organizers follow calendars for it.", 403);
    // Following a link fetches it at once (rc56), bounded by the fetch's own limits (rc57).
    if (followed.fetchNow && deps.publicGet !== undefined)
      await refreshCalendar(deps.storage, deps.publicGet, followed.calendarId, now);
    // rc62: the page says what was followed, and leads to What's on.
    const made = encodeURIComponent(followed.followId);
    return c.redirect(`${FOLLOWING_PATH}?followed=${made}#f-${made}`, 303);
  });

  const change =
    (
      act: (
        me: SignedIn,
        follower: Follower,
        followId: string,
        form: Record<string, unknown>,
      ) => Promise<boolean>,
    ) =>
    async (c: Context<AppEnv>) => {
      const me = requireSignedIn(c);
      if (me instanceof Response) return me;
      const form = await c.req.parseBody();
      if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
      const followId = c.req.param("id") ?? "";
      if (!(await act(me, followerOf(me, form), followId, form)))
        return c.text("That isn't a calendar you can change.", 404);
      return c.redirect(`${FOLLOWING_PATH}#f-${followId}`, 303);
    };

  app.post(
    `${FOLLOWING_PATH}/:id/name`,
    change((_, follower, id, form) =>
      renameFollow(deps.storage, follower, id, field(form, "name")),
    ),
  );
  app.post(
    `${FOLLOWING_PATH}/:id/colour`,
    change(async (_, follower, id, form) => {
      const colour = colourSchema.safeParse(field(form, "colour"));
      return colour.success && recolourFollow(deps.storage, follower, id, colour.data);
    }),
  );
  // rc84: a refusal says why in the follow's own form, with what was typed.
  const changeEmoji = change((_, follower, id, form) =>
    setFollowEmoji(deps.storage, follower, id, field(form, "emoji")),
  );
  app.post(`${FOLLOWING_PATH}/:id/emoji`, async (c) => {
    try {
      return await changeEmoji(c);
    } catch (error) {
      const me = c.get("signedIn");
      if (!(error instanceof z.ZodError) || me === null) throw error;
      const typed = field(await c.req.parseBody(), "emoji");
      const again = { followId: c.req.param("id"), typed };
      const body = await followingPage(deps, me, null, null, again);
      return c.html(page(c, "Calendars you follow", body), 400);
    }
  });
  app.post(
    `${FOLLOWING_PATH}/:id/private`,
    change((me, _, id, form) =>
      setPrivate(deps.storage, me.personId, id, field(form, "on") === "1"),
    ),
  );
  app.post(
    `${FOLLOWING_PATH}/:id/stop`,
    change((_, follower, id) => stopFollowing(deps.storage, follower, id)),
  );
}
