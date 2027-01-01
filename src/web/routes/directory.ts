// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Context, Hono } from "hono";
import type { StoragePort } from "../../db/port.js";
import {
  approve,
  decline,
  directoryLog,
  type FieldsProblem,
  hiddenFromAroundHere,
  isCurator,
  type Listing,
  type LogLine,
  listingFields,
  listings,
  MAX_AREA,
  MAX_LISTING_NAME,
  MAX_TOPICS,
  MAX_WAITING,
  removeListing,
  type SuggestResult,
  showInAroundHere,
  suggest,
  type Waiting,
  waitingSuggestions,
  withdraw,
  yourSuggestions,
} from "../../following/directory.js";
import type { PublicGet } from "../../following/fetch.js";
import { followsFor, refreshCalendar } from "../../following/follow.js";
import { followableLink, type LinkRefusal, MAX_LINK_LENGTH } from "../../following/link.js";
import { KEEP_DAYS } from "../../following/read.js";
import { type CapabilityConfig, EVERYTHING } from "../../people/capability.js";
import { DIRECTORY_PATH, type Html, html, ORGANIZE_PATH } from "../layout.js";
import { type AppEnv, page, rejectedPage, type SignedIn, verifyFormCsrf } from "../session.js";
import { FOLLOWING_PATH } from "./following.js";

// The instance's directory of calendars (DESIGN §10 rc71 *Around here*, D2b), for everyone
// signed in: what it lists, each with Follow; a form to suggest a calendar, which waits for a
// curator; your own waiting suggestions, each with Withdraw; and where to ask that a listing be
// removed, which is never asked in the app. Browsing it tells nobody, and nothing counts it.
// Every action is a POST form, so it works without JavaScript; the GET writes nothing.
// D2c: the curators' page — what waits, with Approve and Decline; every listing, with Remove;
// and their log. Only curators see it (404 for everyone else), and nothing on it is voted on.

export { DIRECTORY_PATH };
export const CURATE_PATH = `${DIRECTORY_PATH}/curate`;

export interface DirectoryDeps {
  readonly storage: StoragePort;
  readonly now: () => string;
  /** INSTANCE_CONTACT (rc71): an email address or an https link; absent, none is named. */
  readonly contact?: string;
  /** The safe GET (rc57), so a suggestion is read at once for its curator; absent, in its turn. */
  readonly publicGet?: PublicGet;
  /** The operators, who curate (rc43); absent means none but those the instance keeps (rc60). */
  readonly capabilities?: CapabilityConfig;
}

export const LINK_REFUSED: Readonly<Record<LinkRefusal, string>> = {
  "not-a-link":
    "That isn't a link we can read. Paste the calendar's address, as its page gives it.",
  "not-https": "Only https: and webcal: links can be suggested.",
  credentials: "A link with a name or password in it can't be suggested: only public calendars.",
  port: "A link with a port number in it can't be suggested.",
};

export const FIELDS_REFUSED: Readonly<Record<FieldsProblem, string>> = {
  "no-name": "Give the calendar a name, as the directory should show it.",
  "name-too-long": `A name has at most ${MAX_LISTING_NAME} characters.`,
  "area-too-long": `An area has at most ${MAX_AREA} characters.`,
  topics: `At most ${MAX_TOPICS} topics, separated by commas, each a word or two.`,
};

const SUGGEST_REFUSED: Readonly<Record<Extract<SuggestResult, { ok: false }>["reason"], string>> = {
  listed: "That calendar is in the directory already.",
  waiting: "Someone has suggested that calendar already; it waits for a curator.",
  "too-many": `You have ${MAX_WAITING} suggestions waiting, the most there can be. Withdraw one, or wait for a curator.`,
  private:
    "That calendar is private: its address is a key to all of it, or you follow it just for yourself. The directory is for public ones.",
};

/** What the suggest form was sent, to show it again beside what was wrong with it. */
export interface Sent {
  readonly link: string;
  readonly name: string;
  readonly area: string;
  readonly topics: string;
}
export const NOTHING_SENT: Sent = { link: "", name: "", area: "", topics: "" };

export const field = (form: Record<string, unknown>, key: string): string =>
  typeof form[key] === "string" ? form[key] : "";

export const STYLE = html`<style>
  .listings { list-style: none; padding: 0; margin: 0 0 1rem; }
  .listings > li { padding: 10px 0; border-bottom: 1px solid var(--line); }
  .listings > li:first-child { border-top: 1px solid var(--line); }
  .listings form { display: inline; }
  .suggest input { font: inherit; padding: .5rem; width: 100%; box-sizing: border-box; }
</style>`;

/** Where to ask that a listing be removed: the instance's contact, else whoever runs it. */
function contactLine(contact: string | undefined): Html {
  if (contact === undefined)
    return html`<p class="muted">To ask that a calendar be taken out of the directory, ask whoever runs this instance.</p>`;
  const href =
    contact.startsWith("https://") || contact.startsWith("http://") ? contact : `mailto:${contact}`;
  return html`<p class="muted">To ask that a calendar be taken out of the directory, write to <a href="${href}">${contact}</a>. Nobody is told who asked.</p>`;
}

/** A listing's area and topics, in a line: "Brno · dance, swing". */
export const aboutOf = (l: { readonly area: string | null; readonly topics: readonly string[] }) =>
  [l.area, l.topics.join(", ")].filter((x) => x !== null && x !== "").join(" · ");

function listingItem(l: Listing, followed: boolean, hidden: boolean, csrf: string): Html {
  const about = aboutOf(l);
  const added = l.addedBy === "organizer" ? "Added by its organizer" : "Suggested by a member";
  const follow = followed
    ? html`<span class="muted">You follow this.</span>`
    : html`<form method="post" action="${FOLLOWING_PATH}"><input type="hidden" name="csrf" value="${csrf}" /><input type="hidden" name="for" value="me" /><input type="hidden" name="calendar" value="${l.calendarId}" /><button type="submit">Follow</button></form>`;
  return html`<li><strong>${l.name}</strong>${about === "" ? "" : html` <span class="muted">· ${about}</span>`}<br />
<span class="muted">${added}</span> · <a href="${l.url}" rel="noreferrer noopener" class="muted">${l.url}</a><br />
${follow}${
  // rc71 D4: Not for this calendar, said in Around here, is undone here.
  hidden && !followed
    ? html` <span class="muted">Left out of what's around here, for you.</span> <form method="post" action="${DIRECTORY_PATH}/hidden/${l.calendarId}/show"><input type="hidden" name="csrf" value="${csrf}" /><button type="submit">Show it again</button></form>`
    : ""
}</li>`;
}

async function directoryPage(
  deps: DirectoryDeps,
  me: SignedIn,
  problem: { readonly sent: Sent; readonly message: string } | null,
  /** The suggestion just made, to say so; from the query. */
  suggested: boolean,
): Promise<Html> {
  // A calendar that can't be read is left out here, as in Around here; curators see it.
  const listed = (await listings(deps.storage)).filter((l) => l.status === "ok");
  const yours = new Set((await followsFor(deps.storage, me.personId)).map((f) => f.calendarId));
  const hidden = await hiddenFromAroundHere(deps.storage, me.personId);
  const waiting = await yourSuggestions(deps.storage, me.personId);
  const sent = problem?.sent ?? NOTHING_SENT;
  const csrf = html`<input type="hidden" name="csrf" value="${me.csrfToken}" />`;
  const curates = await isCurator(deps.storage, deps.capabilities ?? EVERYTHING, me);
  return html`${STYLE}<h1>Around here</h1>
${curates ? html`<p><a href="${CURATE_PATH}">Curate the directory</a> <span class="muted">· what waits for a curator, and the log</span></p>` : ""}
<p class="muted">Public calendars this instance lists, for everyone signed in to it. Looking here or following one tells nobody, and nothing counts it. A followed calendar's events are never yours: they don't make you busy.</p>
${listed.length === 0 ? html`<p class="muted">Nothing is listed yet.</p>` : html`<ul class="listings">${listed.map((l) => listingItem(l, yours.has(l.calendarId), hidden.has(l.calendarId), me.csrfToken))}</ul>`}
${contactLine(deps.contact)}
<p>Run a public calendar yourself? <a href="${ORGANIZE_PATH}">Add it as its organizer</a>, with no curator asked.</p>
<h2 id="suggest">Suggest a calendar</h2>
${suggested ? html`<p role="status"><strong>Suggested.</strong> It waits for a curator; it is listed as suggested by a member, never with your name.</p>` : ""}
<form method="post" action="${DIRECTORY_PATH}/suggest" class="suggest">${csrf}
  ${problem === null ? "" : html`<p class="error" role="alert">${problem.message}</p>`}
  <p><label>Calendar link <input type="text" inputmode="url" name="link" required maxlength="${MAX_LINK_LENGTH}" value="${sent.link}" placeholder="webcal://… or https://calendar.google.com/…" /></label></p>
  <p><label>Name <input type="text" name="name" required maxlength="${MAX_LISTING_NAME}" value="${sent.name}" placeholder="Swing Club Brno" /></label></p>
  <p><label>Area <input type="text" name="area" maxlength="${MAX_AREA}" value="${sent.area}" placeholder="Brno" /></label></p>
  <p><label>Topics <input type="text" name="topics" value="${sent.topics}" placeholder="dance, swing" /></label></p>
  <p class="muted">Up to ${MAX_TOPICS} topics, separated by commas. Only a public calendar: nothing is signed in to read it. A curator looks at what it holds before listing it.</p>
  <p><button class="primary" type="submit">Suggest</button></p>
</form>
${
  waiting.length === 0
    ? ""
    : html`<h2>Your suggestions</h2>
<p class="muted">Waiting for a curator. Once one decides, the suggestion no longer says it was yours.</p>
<ul class="listings">${waiting.map(
        (w) =>
          html`<li><strong>${w.name}</strong><br /><a href="${w.url}" rel="noreferrer noopener" class="muted">${w.url}</a><br />
<form method="post" action="${DIRECTORY_PATH}/suggestions/${w.id}/withdraw">${csrf}<button type="submit">Withdraw</button></form></li>`,
      )}</ul>`
}`;
}

/** What a fetch made of a calendar, for a curator. */
function readLine(c: {
  readonly status: Listing["status"];
  readonly fetchedAt?: string | null;
  readonly events?: number;
}): Html {
  if (c.status === "refused")
    return html`<span class="error">This address can't be read: it isn't a public one.</span>`;
  if (c.status === "unreadable")
    return html`<span class="error">Couldn't read this calendar. Around here leaves it out.</span>`;
  if (c.fetchedAt === null) return html`<span class="muted">Not read yet.</span>`;
  if (c.events === undefined) return html``;
  return html`<span class="muted">${c.events === 1 ? "1 event" : `${c.events} events`} in the next ${KEEP_DAYS} days</span>`;
}

export const when = (at: string) => at.slice(0, 16).replace("T", " ");

function waitingItem(w: Waiting, csrf: Html): Html {
  const about = aboutOf(w);
  const own =
    w.calendarName !== null && w.calendarName !== w.name
      ? html` <span class="muted">· it calls itself ${w.calendarName}</span>`
      : "";
  const act = (what: "approve" | "decline", label: string) =>
    html`<form method="post" action="${CURATE_PATH}/${w.id}/${what}">${csrf}<button type="submit">${label}</button></form>`;
  return html`<li><strong>${w.name}</strong>${about === "" ? "" : html` <span class="muted">· ${about}</span>`}${own}<br />
${readLine(w)}<br />
<a href="${w.url}" rel="noreferrer noopener" class="muted">${w.url}</a><br />
<span class="muted">Suggested by ${w.suggestedBy}, ${when(w.createdAt)}</span><br />
${act("approve", "Approve")} ${act("decline", "Decline")}</li>`;
}

const DONE: Readonly<Record<LogLine["action"], string>> = {
  listed: "listed",
  approved: "approved",
  declined: "declined",
  removed: "removed",
  changed: "changed",
};

function logItem(x: LogLine): Html {
  const who =
    x.actor === "organizer"
      ? "Its organizer"
      : x.actorEmail === null
        ? "A former curator"
        : x.actorEmail;
  return html`<li><span class="muted">${when(x.at)}</span> · ${who} ${DONE[x.action]} <strong>${x.name}</strong> <a href="${x.url}" rel="noreferrer noopener" class="muted">${x.url}</a></li>`;
}

async function curatePage(deps: DirectoryDeps, me: SignedIn): Promise<Html> {
  const waiting = await waitingSuggestions(deps.storage);
  const listed = await listings(deps.storage);
  const log = await directoryLog(deps.storage);
  const csrf = html`<input type="hidden" name="csrf" value="${me.csrfToken}" />`;
  return html`${STYLE}<h1>Curating the directory</h1>
<p class="muted">Only curators see this page: the instance's operators, and whom they name. Approving lists a calendar as suggested by a member; deciding either way forgets who suggested it. Removing is at once, and whoever follows a removed calendar keeps it.</p>
<p><a href="${DIRECTORY_PATH}">Around here</a></p>
<h2>Waiting</h2>
${waiting.length === 0 ? html`<p class="muted">Nothing waits.</p>` : html`<ul class="listings">${waiting.map((w) => waitingItem(w, csrf))}</ul>`}
<h2>Listed</h2>
${
  listed.length === 0
    ? html`<p class="muted">Nothing is listed yet.</p>`
    : html`<ul class="listings">${listed.map((l) => {
        const about = aboutOf(l);
        return html`<li><strong>${l.name}</strong>${about === "" ? "" : html` <span class="muted">· ${about}</span>`}<br />
<span class="muted">${l.addedBy === "organizer" ? "Added by its organizer" : "Suggested by a member"}</span>${l.status === "ok" ? "" : html` · ${readLine(l)}`}<br />
<a href="${l.url}" rel="noreferrer noopener" class="muted">${l.url}</a><br />
<form method="post" action="${CURATE_PATH}/listings/${l.calendarId}/remove">${csrf}<button type="submit">Remove</button></form></li>`;
      })}</ul>`
}
<h2>Log</h2>
<p class="muted">What was listed, declined or removed, by whom, and when; kept a year. It never says who suggested a calendar or who asked for a removal.</p>
${log.length === 0 ? html`<p class="muted">Nothing yet.</p>` : html`<ul>${log.map(logItem)}</ul>`}`;
}

/** The signed-in person; for anyone else the directory doesn't exist (rc71: 404, not sign-in). */
export async function member(c: Context<AppEnv>): Promise<SignedIn | Response> {
  return c.get("signedIn") ?? (await c.notFound());
}

export function registerDirectoryRoutes(app: Hono<AppEnv>, deps: DirectoryDeps): void {
  /** A curator; for anyone else the curators' page doesn't exist (404). */
  const curator = async (c: Context<AppEnv>): Promise<SignedIn | Response> => {
    const me = await member(c);
    if (me instanceof Response) return me;
    return (await isCurator(deps.storage, deps.capabilities ?? EVERYTHING, me))
      ? me
      : await c.notFound();
  };

  app.get(CURATE_PATH, async (c) => {
    const me = await curator(c);
    if (me instanceof Response) return me;
    c.header("Cache-Control", "private, no-store");
    return c.html(page(c, "Curating the directory", await curatePage(deps, me)));
  });

  /** A curator's POST: verified, then `act`; back to the page either way, as another may have decided. */
  const curating =
    (act: (curatorId: string, key: string, now: string) => Promise<unknown>) =>
    async (c: Context<AppEnv>) => {
      const me = await curator(c);
      if (me instanceof Response) return me;
      const form = await c.req.parseBody();
      if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
      await act(me.personId, c.req.param("id") ?? "", deps.now());
      return c.redirect(CURATE_PATH, 303);
    };
  app.post(
    `${CURATE_PATH}/:id/approve`,
    curating((curatorId, requestId, now) => approve(deps.storage, { requestId, curatorId, now })),
  );
  app.post(
    `${CURATE_PATH}/:id/decline`,
    curating((curatorId, requestId, now) => decline(deps.storage, { requestId, curatorId, now })),
  );
  app.post(
    `${CURATE_PATH}/listings/:id/remove`,
    curating((curatorId, calendarId, now) =>
      removeListing(deps.storage, { calendarId, curatorId, now }),
    ),
  );

  app.get(DIRECTORY_PATH, async (c) => {
    const me = await member(c);
    if (me instanceof Response) return me;
    c.header("Cache-Control", "private, no-store");
    const suggested = c.req.query("suggested") !== undefined;
    return c.html(page(c, "Around here", await directoryPage(deps, me, null, suggested)));
  });

  app.post(`${DIRECTORY_PATH}/suggest`, async (c) => {
    const me = await member(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const sent: Sent = {
      link: field(form, "link").slice(0, MAX_LINK_LENGTH),
      name: field(form, "name").slice(0, MAX_LISTING_NAME + 1),
      area: field(form, "area").slice(0, MAX_AREA + 1),
      topics: field(form, "topics").slice(0, 200),
    };
    const refuse = async (message: string) =>
      c.html(page(c, "Around here", await directoryPage(deps, me, { sent, message }, false)), 400);
    const link = followableLink(field(form, "link"));
    if (!link.ok) return refuse(LINK_REFUSED[link.reason]);
    const fields = listingFields({
      name: field(form, "name"),
      area: field(form, "area"),
      topics: field(form, "topics"),
    });
    if (!fields.ok) return refuse(FIELDS_REFUSED[fields.problem]);
    const now = deps.now();
    const made = await suggest(deps.storage, {
      personId: me.personId,
      url: link.url,
      fields: fields.fields,
      now,
    });
    if (!made.ok) return refuse(SUGGEST_REFUSED[made.reason]);
    // Read at once, so the curator sees what it holds (rc71), within the fetch's limits (rc57).
    if (made.fetchNow && deps.publicGet !== undefined)
      await refreshCalendar(deps.storage, deps.publicGet, made.calendarId, now);
    return c.redirect(`${DIRECTORY_PATH}?suggested=1#suggest`, 303);
  });

  // rc71 D4: a calendar left out of your Around here comes back into it.
  app.post(`${DIRECTORY_PATH}/hidden/:id/show`, async (c) => {
    const me = await member(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    await showInAroundHere(deps.storage, me.personId, c.req.param("id") ?? "");
    return c.redirect(DIRECTORY_PATH, 303);
  });

  app.post(`${DIRECTORY_PATH}/suggestions/:id/withdraw`, async (c) => {
    const me = await member(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    if (!(await withdraw(deps.storage, me.personId, c.req.param("id") ?? "")))
      return c.text("That isn't a suggestion of yours.", 404);
    return c.redirect(DIRECTORY_PATH, 303);
  });
}
