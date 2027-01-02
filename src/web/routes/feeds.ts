// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Context, Hono } from "hono";
import type { TokenCipher } from "../../crypto/tokens.js";
import type { StoragePort } from "../../db/port.js";
import { busyQuerySchema, type GoogleBusySource, ownBusy } from "../../feeds/busy.js";
import {
  type FeedScope,
  feedEntries,
  issueFeedLink,
  listSharedLinks,
  makeSharedLink,
  type ResolvedSharedLink,
  replaceSharedLink,
  resolveFeed,
  resolveSharedLink,
  type SharedLink,
  sharedEntries,
  sharedLabelSchema,
  sharedTierSchema,
  shownFeedLink,
  shownSharedLinks,
  stopSharedLink,
  TIER_WORDS,
} from "../../feeds/feed.js";
import { BUSY_SUMMARY, type FeedEntry, serializeFeed } from "../../feeds/ics.js";
import type { CapabilityConfig } from "../../people/capability.js";
import { findGroupForMember, type GroupMembership, listMembers } from "../../people/group.js";
import { hashToken } from "../../people/tokens.js";
import { whenText } from "../../plans/weeks.js";
import { firstOn } from "../../recurrence.js";
import {
  ACCOUNT_PATH,
  BUSY_PATH,
  EVENTS_PATH,
  GROUPS_PATH,
  type Html,
  html,
  renderPage,
  SHARE_BUTTONS,
  shareBox,
} from "../layout.js";
import { PLAN_STYLE } from "../plan-editor.js";
import { type AppEnv, rejectedPage, requireSignedIn, verifyFormCsrf } from "../session.js";
// A cycle (it draws the sections below), safe: read only inside handlers.
import { groupSettingsPage, groupSettingsPath } from "./group-settings.js";

// A calendar feed by its secret link (DESIGN §10 rc34): GET /feed/<token>.ics. A
// calendar app can't sign in, so the link is the key. It renders the feed from the
// database every time, with an ETag over the body: an unchanged feed answers 304.
// It never creates a session, never signs anyone in, and writes nothing — not even
// when it was last fetched. The token is in the path, which nothing here logs.

export const FEED_PATH = "/feed";

export interface FeedRouteDeps {
  readonly storage: StoragePort;
  /** Absolute origin, e.g. https://whendowe.org: the UIDs' host and the events' links. */
  readonly publicBaseUrl: string;
  readonly now: () => string;
  /** Absent: this instance has no TOKEN_ENCRYPTION_KEY, so it makes no feed links. */
  readonly feedCipher?: TokenCipher;
  /** Google's busy times (rc41); absent where the instance has no Google client. */
  readonly googleBusy?: GoogleBusySource;
  /** For a group's settings (rc73), which say whether verifying may be turned on (GroupDeps). */
  readonly capabilities?: CapabilityConfig;
  readonly noMail?: boolean;
}

/** Where a person makes or replaces their own feed's link, and a group's. */
export const ACCOUNT_FEED_PATH = `${ACCOUNT_PATH}/feed`;
export const groupFeedPath = (groupId: string) => `${GROUPS_PATH}/${groupId}/feed`;

/**
 * "Your calendar feed" / "This group's calendar feed" (§10 rc34), for the account page
 * and a group's settings. A GET shows the link if there is one; only the POST makes one.
 */
export async function feedSection(
  deps: FeedRouteDeps,
  scope: FeedScope,
  csrf: string,
): Promise<Html> {
  const own = scope.groupId === null;
  // A group's settings give the section its anchor (rc73).
  const heading = own
    ? html`<h2 id="feed">Your calendar feed</h2>`
    : html`<h3>This group's calendar feed</h3>`;
  const what = own
    ? "Every event you're in, in your own calendar app, as you see it here. It keeps itself up to date."
    : "The events made in this group that you're in, as a calendar of their own: give it its own colour.";
  if (deps.feedCipher === undefined)
    return html`${heading}<p class="muted">Calendar feeds aren't set up on this server.</p>`;
  const action = own ? ACCOUNT_FEED_PATH : `${groupFeedPath(scope.groupId ?? "")}#feed`;
  const button = (label: string) => html`<form method="post" action="${action}">
  <input type="hidden" name="csrf" value="${csrf}" />
  <p><button type="submit">${label}</button></p>
</form>`;
  const token = await shownFeedLink(deps.storage, deps.feedCipher, scope);
  if (token === null)
    return html`${heading}<p class="muted">${what}</p>${button("Make a feed link")}`;
  return html`${PLAN_STYLE}<div class="pl">${linkShown(deps, token, heading, what, button)}</div>`;
}

/**
 * "Shared with people outside the group" (§10 rc36), in a group's settings. Every member sees
 * that links exist — who each is for, what it shows, who made and keeps it — so nobody's
 * schedule is published without them being able to see it. Organizers also see the links
 * themselves, make new ones, and replace or stop each.
 */
export async function sharedLinksSection(
  deps: FeedRouteDeps,
  membership: GroupMembership,
  csrf: string,
): Promise<Html | string> {
  const groupId = membership.group.id;
  const heading = html`<h3>Shared with people outside the group</h3>`;
  const organizer = membership.role === "organizer";
  if (deps.feedCipher === undefined)
    return organizer
      ? html`${heading}<p class="muted">Calendar links aren't set up on this server.</p>`
      : "";
  const links = await listSharedLinks(deps.storage, groupId);
  const names = new Map(
    (await listMembers(deps.storage, membership)).map((m) => [m.personId, m.shown.name]),
  );
  const nameOf = (id: string | null) =>
    id === null ? "a former member" : (names.get(id) ?? "a former member");
  const shown = organizer ? await shownSharedLinks(deps.storage, deps.feedCipher, groupId) : null;
  const action = (what: string) => `${GROUPS_PATH}/${groupId}/shared${what}#shared`;
  const rowForm = (
    what: string,
    hash: string,
    label: string,
  ) => html`<form method="post" action="${action(what)}" style="display:inline">
  <input type="hidden" name="csrf" value="${csrf}" />
  <input type="hidden" name="link" value="${hash}" />
  <button type="submit">${label}</button>
</form>`;
  const row = (l: SharedLink) => {
    const token = shown?.get(l.hash);
    const by =
      l.madeBy === l.keeperId
        ? `made by ${nameOf(l.madeBy)}`
        : `made by ${nameOf(l.madeBy)}, now kept by ${nameOf(l.keeperId)}`;
    return html`<li><strong>${l.label}</strong> · ${TIER_WORDS[l.tier]} <span class="muted">· ${l.createdAt.slice(0, 10)}, ${by}</span>${
      shown === null
        ? ""
        : html`${token === undefined ? html`<p class="muted">This link can't be shown again. It still works; make a new one to copy it.</p>` : shareBox(`Link for ${l.label}`, new URL(sharedPath(token), deps.publicBaseUrl).toString(), 2)}
${l.madeBy !== null && names.has(l.madeBy) ? "" : html`<p class="muted">Whoever made it is no longer in the group and may still have it. A new link stops this one, and everyone who uses it has to get the new one.</p>`}
<p>${rowForm("/replace", l.hash, "New link")} ${rowForm("/stop", l.hash, "Stop sharing")}</p>`
    }</li>`;
  };
  const list =
    links.length === 0
      ? html`<p class="muted">Nobody outside the group can see its calendar.</p>`
      : html`<p class="muted">People outside the group can see its calendar through these links: what's coming, never notes or anyone's name.</p>
<ul class="stack lines">${links.map(row)}</ul>${organizer ? SHARE_BUTTONS : ""}`;
  const make = organizer
    ? html`<form method="post" action="${action("")}" class="stack">
  <input type="hidden" name="csrf" value="${csrf}" />
  <p><label>Who is it for? <input name="label" maxlength="40" required placeholder="Grandparents" /></label></p>
  <p><label>What it shows <select name="tier"><option value="DETAILS">Details: what, when and where</option><option value="LINE">A line: times, each with its line</option><option value="BUSY">Busy only: just the times</option></select></label></p>
  <p><button type="submit">Make a link</button></p>
</form>
<p class="muted">Anyone with a link sees what it shows. An event's line is what its organizers wrote to show instead of Busy; without one, it says Busy. If one gets out, make it a new link: the old one stops working at once.</p>`
    : "";
  return html`${PLAN_STYLE}<div class="pl">${heading}${list}${make}</div>`;
}

/** The link, the ways into a calendar app, and how slowly Google reads it. */
function linkShown(
  deps: FeedRouteDeps,
  token: string,
  heading: Html,
  what: string,
  button: (label: string) => Html,
): Html {
  const https = new URL(feedPath(token), deps.publicBaseUrl).toString();
  const webcal = https.replace(/^https?:/, "webcal:");
  const google = `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`;
  return html`${heading}<p class="muted">${what}</p>
${shareBox("Feed link", https, 2, false)}${SHARE_BUTTONS}
<p><a href="${webcal}">Open in your calendar app</a> · <a href="${google}" rel="noreferrer">Add to Google Calendar</a></p>
<p class="muted">Google Calendar checks a feed every few hours, so a change can take that long to show there. Apple Calendar and others check more often.</p>
<p class="muted">Anyone with this link sees what you see. If it got out, make a new one: the old link stops working at once.</p>
${button("Make a new link")}`;
}

/** The path of a feed link, for the pages that show it (F3). */
export function feedPath(token: string): string {
  return `${FEED_PATH}/${token}.ics`;
}

const FILE = /^([A-Za-z0-9_-]{43})\.ics$/;

/** A group calendar link (rc36): `/c/<token>` the page, `/c/<token>.ics` the feed. */
export const SHARED_PATH = "/c";
const SHARED_FILE = /^([A-Za-z0-9_-]{43})(?:\.ics)?$/;

export function sharedPath(token: string, ics = false): string {
  return `${SHARED_PATH}/${token}${ics ? ".ics" : ""}`;
}

const NOT_ITS_LINK = "That link isn't this group's.";

export function registerFeedRoutes(app: Hono<AppEnv>, deps: FeedRouteDeps): void {
  // Busy times for the picker (rc41): JSON for the signed-in asker, times only. A
  // GET, so it reads and writes nothing else; the picker works without it.
  app.get(BUSY_PATH, async (c) => {
    c.header("Cache-Control", "no-store");
    const me = c.get("signedIn");
    if (me === null) return c.json({ busy: [] }, 401);
    const query = busyQuerySchema.safeParse(c.req.query());
    if (!query.success) return c.json({ busy: [] }, 400);
    // Both at once, so Google's answer adds no wait to ours. Google's part is named only
    // when there was something to ask: `google` says shown, unavailable or failed.
    const [own, google] = await Promise.all([
      ownBusy(deps.storage, me.personId, query.data, deps.now()),
      deps.googleBusy?.(me.personId, query.data) ?? { state: "none" as const },
    ]);
    if (google.state === "none") return c.json({ busy: own });
    return c.json({
      busy: google.state === "shown" ? [...own, ...google.busy] : own,
      google: google.state,
    });
  });
  const cipher = deps.feedCipher;
  if (cipher !== undefined) {
    // Make or replace a link (GET never mutates): your own feed, or a group's for a member.
    app.post(ACCOUNT_FEED_PATH, async (c) => {
      const me = requireSignedIn(c);
      if (me instanceof Response) return me;
      const form = await c.req.parseBody();
      if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
      await issueFeedLink(deps.storage, cipher, {
        personId: me.personId,
        groupId: null,
        now: deps.now(),
      });
      return c.redirect(`${ACCOUNT_PATH}#feed`, 303);
    });
    app.post(`${GROUPS_PATH}/:id/feed`, async (c) => {
      const me = requireSignedIn(c);
      if (me instanceof Response) return me;
      const form = await c.req.parseBody();
      if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
      const membership = await findGroupForMember(deps.storage, c.req.param("id"), me.personId);
      if (membership === null) return c.text("Not found", 404);
      await issueFeedLink(deps.storage, cipher, {
        personId: me.personId,
        groupId: membership.group.id,
        now: deps.now(),
      });
      return c.redirect(groupSettingsPath(membership.group.id, "feed"), 303);
    });

    // Group calendar links (rc36): make, replace, stop. Organizers only, which the domain
    // checks in the statement that writes; anyone else changes nothing.
    const organizerPost = async (
      c: Context<AppEnv>,
      why: string,
      act: (
        groupId: string,
        organizerId: string,
        form: Record<string, unknown>,
      ) => Promise<boolean>,
    ) => {
      const me = requireSignedIn(c);
      if (me instanceof Response) return me;
      const form = await c.req.parseBody();
      if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
      const membership = await findGroupForMember(
        deps.storage,
        c.req.param("id") ?? "",
        me.personId,
      );
      if (membership === null) return c.text("Not found", 404);
      // rc73: refused, its settings again, saying why in their section.
      const refused = async (text: string, status: 403 | 409) =>
        c.html(await groupSettingsPage(c, deps, membership, me, { at: "shared", text }), status);
      if (membership.role !== "organizer")
        return refused("Only the group's organizers share its calendar.", 403);
      if (!(await act(membership.group.id, me.personId, form))) return refused(why, 409);
      return c.redirect(groupSettingsPath(membership.group.id, "shared"), 303);
    };
    const field = (form: Record<string, unknown>, key: string) =>
      typeof form[key] === "string" ? form[key] : "";
    app.post(`${GROUPS_PATH}/:id/shared`, (c) =>
      organizerPost(
        c,
        "Say who the link is for, in up to 40 characters, and what it shows.",
        async (groupId, organizerId, form) => {
          const label = sharedLabelSchema.safeParse(field(form, "label"));
          const tier = sharedTierSchema.safeParse(field(form, "tier"));
          if (!label.success || !tier.success) return false;
          const made = await makeSharedLink(deps.storage, cipher, {
            groupId,
            organizerId,
            label: label.data,
            tier: tier.data,
            now: deps.now(),
          });
          return made !== null;
        },
      ),
    );
    app.post(`${GROUPS_PATH}/:id/shared/replace`, (c) =>
      organizerPost(c, NOT_ITS_LINK, async (groupId, organizerId, form) => {
        const made = await replaceSharedLink(deps.storage, cipher, {
          groupId,
          organizerId,
          hash: field(form, "link"),
          now: deps.now(),
        });
        return made !== null;
      }),
    );
    app.post(`${GROUPS_PATH}/:id/shared/stop`, (c) =>
      organizerPost(c, NOT_ITS_LINK, (groupId, organizerId, form) =>
        stopSharedLink(deps.storage, { groupId, organizerId, hash: field(form, "link") }),
      ),
    );
  }

  app.get(`${FEED_PATH}/:file`, async (c) => {
    c.header("Referrer-Policy", "no-referrer");
    const token = FILE.exec(c.req.param("file"))?.[1];
    const feed = token === undefined ? null : await resolveFeed(deps.storage, token);
    if (feed === null) {
      c.header("Cache-Control", "no-store");
      return c.text("This feed link no longer works.", 404);
    }
    const base = new URL(deps.publicBaseUrl);
    const now = deps.now();
    const body = serializeFeed({
      name: feed.groupName === null ? "WhenDoWe" : `WhenDoWe · ${feed.groupName}`,
      host: base.host,
      // Your own feed: without what you asked to keep out of your calendar (rc40).
      entries: await feedEntries(
        deps.storage,
        { ...feed, ownCalendar: true },
        {
          now,
          eventUrl: (id) => new URL(`${EVENTS_PATH}/${id}`, base).toString(),
        },
      ),
      now,
    });
    return serveCalendar(c, body);
  });

  // A group calendar link (rc36): /c/<token> is a read-only page of what is coming,
  // /c/<token>.ics the same events as a feed. For people outside the group: no names,
  // no notes, no links into pages only members can open, nothing for search engines.
  app.get(`${SHARED_PATH}/:file`, async (c) => {
    c.header("Referrer-Policy", "no-referrer");
    c.header("X-Robots-Tag", "noindex, nofollow");
    const file = c.req.param("file");
    const token = SHARED_FILE.exec(file)?.[1];
    const link = token === undefined ? null : await resolveSharedLink(deps.storage, token);
    if (token === undefined || link === null) {
      c.header("Cache-Control", "no-store");
      return c.html(
        renderPage(
          "Link no longer works",
          html`<h1>This link no longer works</h1><p>Ask whoever sent it for a new one.</p>`,
          null,
        ),
        404,
      );
    }
    const now = deps.now();
    const entries = await sharedEntries(deps.storage, link, now);
    if (file.endsWith(".ics"))
      return serveCalendar(
        c,
        serializeFeed({
          name: link.groupName,
          host: new URL(deps.publicBaseUrl).host,
          entries,
          now,
        }),
      );
    c.header("Cache-Control", "private, no-cache");
    return c.html(
      renderPage(
        link.groupName,
        sharedPage(link, entries, new URL(sharedPath(token, true), deps.publicBaseUrl), now),
        null,
        // A link preview names the group, never an event: a card in a chat is how it spreads.
        { title: link.groupName, description: "What's coming, shared by its organizers." },
      ),
    );
  });
}

/** A calendar body with an ETag over it: an unchanged one answers 304 (rc34). */
async function serveCalendar(c: Context<AppEnv>, body: string): Promise<Response> {
  const etag = `"${await hashToken(body)}"`;
  c.header("ETag", etag);
  // Private: each link is one view at one tier, never a shared cache's.
  c.header("Cache-Control", "private, max-age=900");
  if (c.req.header("If-None-Match") === etag) return c.body(null, 304);
  c.header("Content-Type", "text/calendar; charset=utf-8");
  return c.body(body, 200);
}

/** A group calendar link's page: what is coming, at the link's tier, and ways to subscribe. */
function sharedPage(
  link: ResolvedSharedLink,
  entries: readonly FeedEntry[],
  ics: URL,
  now: string,
): Html {
  const today = now.slice(0, 10);
  // Coming up: anything that repeats, or ends today or later. Past ones are in the feed.
  const coming = entries.filter((e) => e.rrule !== null || e.endLocal.slice(0, 10) >= today);
  const webcal = ics.toString().replace(/^https?:/, "webcal:");
  const google = `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`;
  const line = (e: FeedEntry) => {
    const busy = e.visibility === "BUSY";
    return html`<li><strong>${busy ? (e.busyLine ?? BUSY_SUMMARY) : e.title}</strong>${
      e.status === "cancelled" ? html` <span class="muted">(cancelled)</span>` : ""
    }<br /><span class="muted">${whenText(firstOn(e))}${e.tzid === null ? "" : ` · ${e.tzid}`}${
      e.rrule === null ? "" : " · repeats"
    }${!busy && e.location !== null ? html` · 📍 ${e.location}` : ""}</span></li>`;
  };
  return html`<h1>${link.groupName}</h1>
<p class="muted">What's coming, shared by its organizers${link.tier === "DETAILS" ? "" : ": when they're busy, not what with"}.</p>
${coming.length === 0 ? html`<p>Nothing coming up.</p>` : html`<ul class="shared-cal lines">${coming.map(line)}</ul>`}
<p><a href="${webcal}">Open in your calendar app</a> · <a href="${google}" rel="noreferrer">Add to Google Calendar</a></p>
<p class="muted">Google Calendar checks a calendar like this every few hours. Apple Calendar and others check more often.</p>`;
}
