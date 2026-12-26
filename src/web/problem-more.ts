// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type Added,
  type AddedKind,
  addedSteps,
  addedText,
  sectionsOf,
} from "../people/problem-added.js";
import { hashToken } from "../people/tokens.js";
import { type Html, html } from "./layout.js";
import { addMoreAssets } from "./more-script.js";
import { type About, aboutFor, typedAbout } from "./problem-about.js";
import type { AuthDeps } from "./routes/auth.js";

// Add more, if it helps (DESIGN §10 *Report a problem*, rc77 B4): under what a report sends, a
// tick for each further thing, none on, each opening to exactly what it adds. The event is drawn
// by the server, so it works without scripts; the page's words and the addresses
// are only in the browser tab (steps.ts), and without scripts they aren't offered at all.

/** A form as parseBody({ all: true }) reads it. */
type Form = Readonly<Record<string, unknown>>;

const text = (form: Form, name: string): string => {
  const v = form[name];
  return typeof v === "string" ? v : "";
};
const ticked = (form: Form, kind: AddedKind): boolean => form[`add_${kind}`] === "1";

/** What the Add more part shows: nothing ticked, unless the form is drawn again. */
interface MoreView {
  readonly about: About | null;
  /** Whether to ask for an address: on the report's own page, which doesn't know it. */
  readonly asks: boolean;
  readonly form: Form;
  /** What the report already has. */
  readonly has: Added;
}

const SCROLLS = "white-space:pre-wrap;overflow-wrap:anywhere;max-height:16rem;overflow:auto";

/** Someone's text, exactly as it is kept, in a box of its own. */
const textBox = (words: string): Html =>
  html`<pre style="${SCROLLS};margin:8px 0;padding:10px 12px;border:1px solid var(--line);border-radius:10px">${words}</pre>`;

async function addMore(v: MoreView): Promise<Html> {
  const item = (kind: AddedKind, label: Html, body: Html, scripted = false) =>
    html`<div data-add="${kind}"${scripted ? html` hidden` : ""}><p><label><input type="checkbox" name="add_${kind}" value="1" autocomplete="off"${ticked(v.form, kind) ? html` checked` : ""} /> ${label}</label></p>
<details${ticked(v.form, kind) ? html` open` : ""}><summary>What it adds</summary>${body}</details></div>`;
  const kept = (kind: "page" | "where", label: Html) =>
    v.has[kind] === undefined
      ? item(
          kind,
          label,
          html`<textarea name="${kind}" rows="8" readonly disabled autocomplete="off" aria-label="What it adds" style="width:100%"></textarea>`,
          true,
        )
      : "";
  const { about } = v;
  // With nothing for it but what scripts fill in, it isn't there without them.
  const only = v.has.about !== undefined || (about === null && !v.asks);
  return html`<div data-add-more${only ? html` hidden` : ""}>
<h2>Add more, if it helps</h2>
<p>Only what you tick is added, and you can take it out again on the report’s page. Links that let someone in are left out of all of it.</p>
<p data-add-all hidden><button type="button">Add everything</button></p>
${kept("page", html`<strong>The page as I saw it</strong>, with events’ and people’s names`)}
${
  v.has.about !== undefined
    ? ""
    : about !== null
      ? item(
          "about",
          html`<strong>The ${about.name} it is about</strong>, as you can see it, with its history`,
          html`<input type="hidden" name="about" value="${about.path}" /><input type="hidden" name="about_seen" value="${await hashToken(about.text)}" />${textBox(about.text)}`,
        )
      : v.asks
        ? item(
            "about",
            html`<strong>The event, question or group it is about</strong>, as you can see it, with its history`,
            html`<p><label>The address of its page<br /><input name="about" autocomplete="off" value="${text(v.form, "about")}" style="width:100%" /></label><br /><span class="muted">You see what it adds before it’s added.</span></p>`,
          )
        : ""
}
${kept("where", html`<strong>Where I was, exactly</strong>: the addresses of the last pages`)}
<style>[data-add] > p { margin: 12px 0 4px; } [data-add] label { overflow-wrap: anywhere; }</style>
</div>
${addMoreAssets()}`;
}

export type More =
  | { readonly ok: true; readonly added: Added }
  | { readonly ok: false; readonly problem: string };

/**
 * What the form ticked, read again: the event as its reporter may see it at this moment, which
 * must be what the form showed them; the tab's text cleaned. Whatever isn't ticked
 * is ignored.
 */
export async function readMore(deps: AuthDeps, personId: string, form: Form): Promise<More> {
  const path = typedAbout(text(form, "about"), deps.publicBaseUrl);
  const about = await aboutFor(deps, personId, path);
  const no = (problem: string): More => ({ ok: false, problem });
  if (ticked(form, "about")) {
    if (about === null)
      return no("There’s nothing at that address that you can add. Nothing was sent.");
    if (text(form, "about_seen") !== (await hashToken(about.text)))
      return no("Look at what is added about it now, then send it. Nothing was sent yet.");
  }
  const added: Added = {
    page: ticked(form, "page") ? addedText(text(form, "page")) : undefined,
    about: ticked(form, "about") ? about?.text : undefined,
    where: ticked(form, "where") ? addedSteps(text(form, "where")) : undefined,
  };
  return { ok: true, added };
}

/**
 * The Add more part for this person, about what the form's `about` says; empty for someone
 * without an account, who could never take anything out again.
 */
export async function moreFor(
  deps: AuthDeps,
  personId: string | null,
  form: Form,
  view: Pick<MoreView, "asks" | "has"> = { asks: false, has: {} },
): Promise<Html | string> {
  if (personId === null) return "";
  const path = typedAbout(text(form, "about"), deps.publicBaseUrl);
  return addMore({ ...view, form, about: await aboutFor(deps, personId, path) });
}

/** Said beside a report's link, when it has more in it than kinds, times and versions. */
export function namesNote(added: Added): Html | string {
  if (added.page !== undefined || added.about !== undefined)
    return html`
<p><strong>This has names of events and people in it.</strong></p>`;
  return "";
}

/**
 * What was added to a report, for whoever reads it: on its link's page, where its reporter can
 * take each thing out again, and on the operators'.
 */
export function addedParts(
  added: Added,
  takeOut: (what: string) => Html | string = () => "",
): Html {
  return html`${sectionsOf(added).map(
    (s) => html`<h2>${s.title}</h2>
${textBox(s.text)}${takeOut(s.kind)}`,
  )}`;
}
