// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Context, Hono } from "hono";
import {
  listingFields,
  MAX_AREA,
  MAX_LISTING_NAME,
  MAX_TOPICS,
  MAX_WAITING,
  removeOwnListing,
  withdraw,
} from "../../following/directory.js";
import { followableLink, MAX_LINK_LENGTH } from "../../following/link.js";
import {
  CODE_DAYS,
  changeOwnListing,
  claim,
  type YourCode,
  type YourListing,
  yourCodes,
  yourListings,
} from "../../following/organizer.js";
import { DIRECTORY_PATH, type Html, html, ORGANIZE_PATH } from "../layout.js";
import { type AppEnv, page, rejectedPage, type SignedIn, verifyFormCsrf } from "../session.js";
import {
  aboutOf,
  type DirectoryDeps,
  FIELDS_REFUSED,
  field,
  LINK_REFUSED,
  member,
  NOTHING_SENT,
  type Sent,
  STYLE,
  when,
} from "./directory.js";

// An organizer's own calendars in the directory (DESIGN §10 rc71 *Around here*, D3b): a form
// that gives them a code for a calendar they run; the codes waiting to be found, each with what
// to do with it and Withdraw; and the calendars they listed, each with Change and Remove. The
// code is found by the instance's own reads of the calendar (D3a), never by a fetch of its own,
// so nothing here fetches. For everyone signed in, 404 for anyone else; every action a POST form.

export { ORGANIZE_PATH };

const CLAIM_REFUSED = {
  yours: "That calendar is in the directory already, listed by you.",
  "too-many": `You have ${MAX_WAITING} codes waiting, the most there can be. Withdraw one, or let one be found.`,
  private:
    "That calendar is private: its address is a key to all of it, or you follow it just for yourself. The directory is for public ones.",
} as const;

/** What went wrong with a form: the add form's, or one of your listings'. */
interface Problem {
  readonly form: "add" | { readonly calendarId: string };
  readonly sent: Sent;
  readonly message: string;
}

const fieldsSent = (form: Record<string, unknown>): Omit<Sent, "link"> => ({
  name: field(form, "name").slice(0, MAX_LISTING_NAME + 1),
  area: field(form, "area").slice(0, MAX_AREA + 1),
  topics: field(form, "topics").slice(0, 200),
});

function fieldInputs(sent: Omit<Sent, "link">): Html {
  return html`<p><label>Name <input type="text" name="name" required maxlength="${MAX_LISTING_NAME}" value="${sent.name}" placeholder="Swing Club Brno" /></label></p>
  <p><label>Area <input type="text" name="area" maxlength="${MAX_AREA}" value="${sent.area}" placeholder="Brno" /></label></p>
  <p><label>Topics <input type="text" name="topics" value="${sent.topics}" placeholder="dance, swing" /></label></p>
  <p class="muted">Up to ${MAX_TOPICS} topics, separated by commas.</p>`;
}

function codeItem(x: YourCode, csrf: Html): Html {
  return html`<li><strong>${x.name}</strong><br />
<a href="${x.url}" rel="noreferrer noopener" class="muted">${x.url}</a><br />
<p>Put <code class="code">${x.code}</code> in the calendar's description, or in the description of any event in it. The calendar is listed when this instance next reads it, within six hours; then you can take the code out again.</p>
${x.taken ? html`<p>This calendar is in the directory already, added by another organizer. Your code lists it only once a curator has removed that listing.</p>` : ""}
<p class="muted">The code works until ${when(x.until)} (UTC); after that, ask for another.</p>
<form method="post" action="${ORGANIZE_PATH}/codes/${x.id}/withdraw">${csrf}<button type="submit">Withdraw</button></form></li>`;
}

function listingItem(l: YourListing, csrf: Html, problem: Problem | null): Html {
  const about = aboutOf(l);
  const mine =
    problem !== null && problem.form !== "add" && problem.form.calendarId === l.calendarId;
  const sent = mine
    ? problem.sent
    : { name: l.name, area: l.area ?? "", topics: l.topics.join(", ") };
  return html`<li><strong>${l.name}</strong>${about === "" ? "" : html` <span class="muted">· ${about}</span>`}<br />
<a href="${l.url}" rel="noreferrer noopener" class="muted">${l.url}</a>
<details${mine ? " open" : ""}><summary>Change</summary>
<form method="post" action="${ORGANIZE_PATH}/listings/${l.calendarId}/change" class="suggest">${csrf}
  ${mine ? html`<p class="error" role="alert">${problem.message}</p>` : ""}
  ${fieldInputs(sent)}
  <p><button type="submit">Save</button></p>
</form></details>
<form method="post" action="${ORGANIZE_PATH}/listings/${l.calendarId}/remove">${csrf}<button type="submit">Remove from the directory</button></form></li>`;
}

async function organizePage(
  deps: DirectoryDeps,
  me: SignedIn,
  problem: Problem | null,
): Promise<Html> {
  const codes = await yourCodes(deps.storage, me.personId);
  const listed = await yourListings(deps.storage, me.personId);
  const csrf = html`<input type="hidden" name="csrf" value="${me.csrfToken}" />`;
  const sent = problem?.form === "add" ? problem.sent : NOTHING_SENT;
  return html`${STYLE}<style>.code { font-size: 1.1em; padding: 2px 6px; border: 1px solid var(--line); border-radius: 6px; user-select: all; }</style>
<h1>Your calendars in the directory</h1>
<p><a href="${DIRECTORY_PATH}">Around here</a></p>
<p class="muted">If you run a public calendar, a club's, a venue's or a school's, you can list it here yourself, and no curator is asked. To show it is yours, you put a code in it for a while. It is listed as added by its organizer, never with your name, and only you can change or remove it.</p>
${
  listed.length === 0
    ? ""
    : html`<h2 id="listed">Listed by you</h2>
<ul class="listings">${listed.map((l) => listingItem(l, csrf, problem))}</ul>`
}
${
  codes.length === 0
    ? ""
    : html`<h2 id="codes">Waiting for its code</h2>
<ul class="listings">${codes.map((x) => codeItem(x, csrf))}</ul>`
}
<h2 id="add">Add a calendar you organize</h2>
<form method="post" action="${ORGANIZE_PATH}" class="suggest">${csrf}
  ${problem?.form === "add" ? html`<p class="error" role="alert">${problem.message}</p>` : ""}
  <p><label>Calendar link <input type="text" inputmode="url" name="link" required maxlength="${MAX_LINK_LENGTH}" value="${sent.link}" placeholder="webcal://… or https://calendar.google.com/…" /></label></p>
  ${fieldInputs(sent)}
  <p class="muted">Only a public calendar: nothing is signed in to read it. A code goes after ${CODE_DAYS} days unfound.</p>
  <p><button class="primary" type="submit">Get a code</button></p>
</form>`;
}

export function registerOrganizeRoutes(app: Hono<AppEnv>, deps: DirectoryDeps): void {
  const render = async (c: Context<AppEnv>, me: SignedIn, problem: Problem | null) =>
    c.html(
      page(c, "Your calendars in the directory", await organizePage(deps, me, problem)),
      problem === null ? 200 : 400,
    );

  /** A member's verified POST, or the response that ends it. */
  const posted = async (c: Context<AppEnv>) => {
    const me = await member(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    return { me, form };
  };

  app.get(ORGANIZE_PATH, async (c) => {
    const me = await member(c);
    if (me instanceof Response) return me;
    c.header("Cache-Control", "private, no-store");
    return render(c, me, null);
  });

  app.post(ORGANIZE_PATH, async (c) => {
    const got = await posted(c);
    if (got instanceof Response) return got;
    const { me, form } = got;
    const sent: Sent = { link: field(form, "link").slice(0, MAX_LINK_LENGTH), ...fieldsSent(form) };
    const refuse = (message: string) => render(c, me, { form: "add", sent, message });
    const link = followableLink(field(form, "link"));
    if (!link.ok) return refuse(LINK_REFUSED[link.reason]);
    const fields = listingFields({
      name: field(form, "name"),
      area: field(form, "area"),
      topics: field(form, "topics"),
    });
    if (!fields.ok) return refuse(FIELDS_REFUSED[fields.problem]);
    const made = await claim(deps.storage, {
      personId: me.personId,
      url: link.url,
      fields: fields.fields,
      now: deps.now(),
    });
    if (!made.ok) return refuse(CLAIM_REFUSED[made.reason]);
    return c.redirect(`${ORGANIZE_PATH}#codes`, 303);
  });

  app.post(`${ORGANIZE_PATH}/codes/:id/withdraw`, async (c) => {
    const got = await posted(c);
    if (got instanceof Response) return got;
    if (!(await withdraw(deps.storage, got.me.personId, c.req.param("id") ?? "")))
      return c.text("That isn't a code of yours.", 404);
    return c.redirect(ORGANIZE_PATH, 303);
  });

  app.post(`${ORGANIZE_PATH}/listings/:id/change`, async (c) => {
    const got = await posted(c);
    if (got instanceof Response) return got;
    const { me, form } = got;
    const calendarId = c.req.param("id") ?? "";
    const fields = listingFields({
      name: field(form, "name"),
      area: field(form, "area"),
      topics: field(form, "topics"),
    });
    if (!fields.ok)
      return render(c, me, {
        form: { calendarId },
        sent: { link: "", ...fieldsSent(form) },
        message: FIELDS_REFUSED[fields.problem],
      });
    const done = await changeOwnListing(deps.storage, {
      calendarId,
      organizerId: me.personId,
      fields: fields.fields,
      now: deps.now(),
    });
    if (done === "missing") return c.text("That isn't a listing of yours.", 404);
    return c.redirect(`${ORGANIZE_PATH}#listed`, 303);
  });

  app.post(`${ORGANIZE_PATH}/listings/:id/remove`, async (c) => {
    const got = await posted(c);
    if (got instanceof Response) return got;
    const done = await removeOwnListing(deps.storage, {
      calendarId: c.req.param("id") ?? "",
      organizerId: got.me.personId,
      now: deps.now(),
    });
    if (done === "missing") return c.text("That isn't a listing of yours.", 404);
    return c.redirect(ORGANIZE_PATH, 303);
  });
}
