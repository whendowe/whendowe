// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Context } from "hono";
import { checkPicture, PICTURE_MAX_BYTES, PICTURE_REFUSALS } from "../people/picture-file.js";
import {
  type Added,
  type AddedKind,
  addedSteps,
  addedText,
  MAX_PICTURES,
  type NewPicture,
  sectionsOf,
} from "../people/problem-added.js";
import { hashToken } from "../people/tokens.js";
import { bodyLimit, FORM_BODY_LIMIT } from "./body-limit.js";
import { type Html, html } from "./layout.js";
import { addMoreAssets } from "./more-script.js";
import { type About, aboutFor, typedAbout } from "./problem-about.js";
import type { AuthDeps } from "./routes/auth.js";
import { page } from "./session.js";

// Add more, if it helps (DESIGN §10 *Report a problem*, rc77 B4): under what a report sends, a
// tick for each further thing, none on, each opening to exactly what it adds. The event is drawn
// by the server, so it and the pictures work without scripts; the page's words and the addresses
// are only in the browser tab (steps.ts), and without scripts they aren't offered at all.

type Kind = AddedKind | "pictures";
/** A form as parseBody({ all: true }) reads it. */
type Form = Readonly<Record<string, unknown>>;

const text = (form: Form, name: string): string => {
  const v = form[name];
  return typeof v === "string" ? v : "";
};
const ticked = (form: Form, kind: Kind): boolean => form[`add_${kind}`] === "1";

/** Up to three pictures within the limits, or somewhat over them, so that a page can say so. */
const MORE_BODY_LIMIT = 16 * PICTURE_MAX_BYTES;

/**
 * Refuses a body past any use before it is read further. Someone without an account adds no
 * pictures, so theirs is any other form's.
 */
export const moreLimit = () =>
  bodyLimit({
    maxSize: (c) => (c.get("signedIn") === null ? FORM_BODY_LIMIT : MORE_BODY_LIMIT),
    onError: (c) => {
      c.header("Cache-Control", "private, no-store");
      c.header("Referrer-Policy", "no-referrer");
      const [title, what] =
        c.get("signedIn") === null
          ? ["That was too long to send", "make it shorter"]
          : ["Those pictures are too large", "choose smaller copies, up to 512 KB each"];
      return c.html(
        page(
          c,
          title,
          html`<h1>${title}</h1>
<p>Nothing was sent. Go back and ${what}: what you wrote should still be there.</p>`,
        ),
        413,
      );
    },
  });

/** What the Add more part shows: nothing ticked, unless the form is drawn again. */
interface MoreView {
  readonly about: About | null;
  /** Whether to ask for an address: on the report's own page, which doesn't know it. */
  readonly asks: boolean;
  readonly form: Form;
  /** What the report already has. */
  readonly has: { readonly added: Added; readonly pictures: number };
}

const NOTHING: MoreView["has"] = { added: {}, pictures: 0 };

const SCROLLS = "white-space:pre-wrap;overflow-wrap:anywhere;max-height:16rem;overflow:auto";

/** Someone's text, exactly as it is kept, in a box of its own. */
const textBox = (words: string): Html =>
  html`<pre style="${SCROLLS};margin:8px 0;padding:10px 12px;border:1px solid var(--line);border-radius:10px">${words}</pre>`;

async function addMore(v: MoreView): Promise<Html> {
  const item = (kind: Kind, label: Html, body: Html, scripted = false) =>
    html`<div data-add="${kind}"${scripted ? html` hidden` : ""}><p><label><input type="checkbox" name="add_${kind}" value="1" autocomplete="off"${ticked(v.form, kind) ? html` checked` : ""} /> ${label}</label></p>
<details${ticked(v.form, kind) ? html` open` : ""}><summary>What it adds</summary>${body}</details></div>`;
  const kept = (kind: "page" | "where", label: Html) =>
    v.has.added[kind] === undefined
      ? item(
          kind,
          label,
          html`<textarea name="${kind}" rows="8" readonly disabled autocomplete="off" aria-label="What it adds" style="width:100%"></textarea>`,
          true,
        )
      : "";
  const { about } = v;
  const left = MAX_PICTURES - v.has.pictures;
  // With nothing for it but what scripts fill in, it isn't there without them.
  const only = (v.has.added.about !== undefined || (about === null && !v.asks)) && left < 1;
  return html`<div data-add-more${only ? html` hidden` : ""}>
<h2>Add more, if it helps</h2>
<p>Only what you tick is added, and you can take it out again on the report’s page. Links that let someone in are left out of all of it.</p>
<p data-add-all hidden><button type="button">Add everything</button> <span class="muted">but pictures</span></p>
${kept("page", html`<strong>The page as I saw it</strong>, with events’ and people’s names`)}
${
  v.has.added.about !== undefined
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
${
  left < 1
    ? ""
    : item(
        "pictures",
        html`<strong>Pictures</strong>, ${left === MAX_PICTURES ? "up to three" : `${left} more`}`,
        html`<p><input type="file" name="pictures" accept="image/jpeg,image/png,image/webp" multiple autocomplete="off" aria-label="Pictures" /><br /><span class="muted">JPEG, PNG or WebP. Where and when they were taken is removed; what is in them isn’t.</span></p><div data-shown class="wd-shown"></div>`,
      )
}
<style>.wd-shown img { max-width: 100%; max-height: 16rem; margin: 0 8px 8px 0; border: 1px solid var(--line); border-radius: 10px; } [data-add] > p { margin: 12px 0 4px; } [data-add] label { overflow-wrap: anywhere; }</style>
</div>
${addMoreAssets()}`;
}

export type More =
  | { readonly ok: true; readonly added: Added; readonly pictures: readonly NewPicture[] }
  | { readonly ok: false; readonly problem: string };

/**
 * What the form ticked, read again: the event as its reporter may see it at this moment, which
 * must be what the form showed them; the tab's text cleaned; the pictures checked. Whatever
 * isn't ticked is ignored, except pictures, which someone may choose and not tick.
 */
export async function readMore(
  deps: AuthDeps,
  personId: string,
  form: Form,
  left = MAX_PICTURES,
): Promise<More> {
  const path = typedAbout(text(form, "about"), deps.publicBaseUrl);
  const about = await aboutFor(deps, personId, path);
  const no = (problem: string): More => ({ ok: false, problem });
  if (ticked(form, "about")) {
    if (about === null)
      return no("There’s nothing at that address that you can add. Nothing was sent.");
    if (text(form, "about_seen") !== (await hashToken(about.text)))
      return no("Look at what is added about it now, then send it. Nothing was sent yet.");
  }
  const given = [form.pictures].flat().filter((f): f is File => f instanceof File && f.size > 0);
  if (given.length > 0 && !ticked(form, "pictures"))
    return no(
      "You chose pictures but didn’t tick Pictures, so nothing was sent. Choose them again.",
    );
  if (given.length > left)
    return no(`A report has up to three pictures: choose ${left} at most. Nothing was sent.`);
  const pictures: NewPicture[] = [];
  for (const file of given) {
    const checked = checkPicture(new Uint8Array(await file.arrayBuffer()));
    if (!checked.ok)
      return no(`${PICTURE_REFUSALS[checked.reason]} Nothing was sent: choose the pictures again.`);
    pictures.push({ type: checked.type, bytes: checked.bytes });
  }
  const added: Added = {
    page: ticked(form, "page") ? addedText(text(form, "page")) : undefined,
    about: ticked(form, "about") ? about?.text : undefined,
    where: ticked(form, "where") ? addedSteps(text(form, "where")) : undefined,
  };
  return { ok: true, added, pictures };
}

/**
 * The Add more part for this person, about what the form's `about` says; empty for someone
 * without an account, who could never take anything out again.
 */
export async function moreFor(
  deps: AuthDeps,
  personId: string | null,
  form: Form,
  view: Pick<MoreView, "asks" | "has"> = { asks: false, has: NOTHING },
): Promise<Html | string> {
  if (personId === null) return "";
  const path = typedAbout(text(form, "about"), deps.publicBaseUrl);
  return addMore({ ...view, form, about: await aboutFor(deps, personId, path) });
}

/** Said beside a report's link, when it has more in it than kinds, times and versions. */
export function namesNote(added: Added, pictures: readonly string[]): Html | string {
  if (added.page !== undefined || added.about !== undefined)
    return html`
<p><strong>This has names of events and people in it.</strong></p>`;
  return pictures.length === 0
    ? ""
    : html`
<p><strong>This has pictures, which may show names of events and people.</strong></p>`;
}

/**
 * What was added to a report, for whoever reads it: on its link's page, where its reporter can
 * take each thing out again, and on the operators'.
 */
export function addedParts(
  added: Added,
  pictures: readonly string[],
  /** Where this reader's page has the pictures, by their ids. */
  picturesAt: string,
  takeOut: (what: string) => Html | string = () => "",
): Html {
  return html`${sectionsOf(added).map(
    (s) => html`<h2>${s.title}</h2>
${textBox(s.text)}${takeOut(s.kind)}`,
  )}${pictures.length === 0 ? "" : html`<h2>Pictures</h2>`}${pictures.map(
    (
      id,
      i,
    ) => html`<p><img src="${picturesAt}/${id}" alt="Picture ${i + 1} of the report" style="max-width:100%;border:1px solid var(--line);border-radius:10px" /></p>
${takeOut(id)}`,
  )}`;
}

/**
 * A picture and nothing else, whatever it is made to look like: no script or style runs in it, no
 * page can frame it, and nothing keeps it, so it is gone when the report is, or when it is taken
 * out. Whoever asks has shown a right to the report.
 */
export function sendPicture(c: Context, picture: NewPicture | null): Response {
  c.header("Cache-Control", "private, no-store");
  c.header("Referrer-Policy", "no-referrer");
  c.header("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; sandbox");
  c.header("Cross-Origin-Resource-Policy", "same-origin");
  c.header("X-Content-Type-Options", "nosniff");
  if (picture === null) return c.body(null, 404);
  return c.body(new Uint8Array(picture.bytes), 200, { "Content-Type": picture.type });
}
