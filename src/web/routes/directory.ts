// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Context, Hono } from "hono";
import type { StoragePort } from "../../db/port.js";
import {
  type FieldsProblem,
  type Listing,
  listingFields,
  listings,
  MAX_AREA,
  MAX_LISTING_NAME,
  MAX_TOPICS,
  MAX_WAITING,
  type SuggestResult,
  suggest,
  withdraw,
  yourSuggestions,
} from "../../following/directory.js";
import type { PublicGet } from "../../following/fetch.js";
import { followsFor, refreshCalendar } from "../../following/follow.js";
import { followableLink, type LinkRefusal, MAX_LINK_LENGTH } from "../../following/link.js";
import { DIRECTORY_PATH, type Html, html } from "../layout.js";
import { type AppEnv, page, rejectedPage, type SignedIn, verifyFormCsrf } from "../session.js";
import { FOLLOWING_PATH } from "./following.js";

// The instance's directory of calendars (DESIGN §10 rc71 *Around here*, D2b), for everyone
// signed in: what it lists, each with Follow; a form to suggest a calendar, which waits for a
// curator; your own waiting suggestions, each with Withdraw; and where to ask that a listing be
// removed, which is never asked in the app. Browsing it tells nobody, and nothing counts it.
// Every action is a POST form, so it works without JavaScript; the GET writes nothing.

export { DIRECTORY_PATH };

export interface DirectoryDeps {
  readonly storage: StoragePort;
  readonly now: () => string;
  /** INSTANCE_CONTACT (rc71): an email address or an https link; absent, none is named. */
  readonly contact?: string;
  /** The safe GET (rc57), so a suggestion is read at once for its curator; absent, in its turn. */
  readonly publicGet?: PublicGet;
}

const LINK_REFUSED: Readonly<Record<LinkRefusal, string>> = {
  "not-a-link":
    "That isn't a link we can read. Paste the calendar's address, as its page gives it.",
  "not-https": "Only https: and webcal: links can be suggested.",
  credentials: "A link with a name or password in it can't be suggested: only public calendars.",
  port: "A link with a port number in it can't be suggested.",
};

const FIELDS_REFUSED: Readonly<Record<FieldsProblem, string>> = {
  "no-name": "Give the calendar a name, as the directory should show it.",
  "name-too-long": `A name has at most ${MAX_LISTING_NAME} characters.`,
  "area-too-long": `An area has at most ${MAX_AREA} characters.`,
  topics: `At most ${MAX_TOPICS} topics, separated by commas, each a word or two.`,
};

const SUGGEST_REFUSED: Readonly<Record<Extract<SuggestResult, { ok: false }>["reason"], string>> = {
  listed: "That calendar is in the directory already.",
  waiting: "Someone has suggested that calendar already; it waits for a curator.",
  "too-many": `You have ${MAX_WAITING} suggestions waiting, the most there can be. Withdraw one, or wait for a curator.`,
};

/** What the suggest form was sent, to show it again beside what was wrong with it. */
interface Sent {
  readonly link: string;
  readonly name: string;
  readonly area: string;
  readonly topics: string;
}
const NOTHING_SENT: Sent = { link: "", name: "", area: "", topics: "" };

const field = (form: Record<string, unknown>, key: string): string =>
  typeof form[key] === "string" ? form[key] : "";

const STYLE = html`<style>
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

function listingItem(l: Listing, followed: boolean, csrf: string): Html {
  const about = [l.area, l.topics.join(", ")].filter((x) => x !== null && x !== "").join(" · ");
  const added = l.addedBy === "organizer" ? "Added by its organizer" : "Suggested by a member";
  const follow = followed
    ? html`<span class="muted">You follow this.</span>`
    : html`<form method="post" action="${FOLLOWING_PATH}"><input type="hidden" name="csrf" value="${csrf}" /><input type="hidden" name="for" value="me" /><input type="hidden" name="link" value="${l.url}" /><button type="submit">Follow</button></form>`;
  return html`<li><strong>${l.name}</strong>${about === "" ? "" : html` <span class="muted">· ${about}</span>`}<br />
<span class="muted">${added}</span> · <a href="${l.url}" rel="noreferrer noopener" class="muted">${l.url}</a><br />
${follow}</li>`;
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
  const waiting = await yourSuggestions(deps.storage, me.personId);
  const sent = problem?.sent ?? NOTHING_SENT;
  const csrf = html`<input type="hidden" name="csrf" value="${me.csrfToken}" />`;
  return html`${STYLE}<h1>Around here</h1>
<p class="muted">Public calendars this instance lists, for everyone signed in to it. Looking here or following one tells nobody, and nothing counts it. A followed calendar's events are never yours: they don't make you busy.</p>
${listed.length === 0 ? html`<p class="muted">Nothing is listed yet.</p>` : html`<ul class="listings">${listed.map((l) => listingItem(l, yours.has(l.calendarId), me.csrfToken))}</ul>`}
${contactLine(deps.contact)}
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

/** The signed-in person; for anyone else the directory doesn't exist (rc71: 404, not sign-in). */
async function member(c: Context<AppEnv>): Promise<SignedIn | Response> {
  return c.get("signedIn") ?? (await c.notFound());
}

export function registerDirectoryRoutes(app: Hono<AppEnv>, deps: DirectoryDeps): void {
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
