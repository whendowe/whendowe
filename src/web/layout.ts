// SPDX-License-Identifier: AGPL-3.0-or-later
import { type MailCapReachedError, SenderShareReachedError } from "../mail/capped.js";
import { UNAVAILABLE } from "../people/capability.js";
import { pictureUrl } from "../people/picture.js";
import { RETAIN_CHOICES, retainLabel } from "../privacy/retention.js";
import { META_CONTENT_SECURITY_POLICY } from "./csp.js";
import { escapeHtml } from "./escape.js";
import { APPLE_TOUCH_ICON, FACE_SVG } from "./icons/icons.js";
import { iconUrl, MANIFEST_PATH, PAPER } from "./offline.js";
import { SPACE_GROTESK_URL } from "./routes/fonts.js";

// The page shell, and a template tag that makes escaping the DEFAULT (§13).
//
// Before this, every page escaped by hand — escapeHtml(x) at each interpolation — and
// one forgotten call is an XSS hole. Here, `html` escapes every interpolated value
// unless it is itself an Html fragment produced by `html`. Raw HTML therefore has to
// be built from other `html` fragments; a plain string can never smuggle markup in.

/** HTML known to be safe: only ever constructed by the `html` tag below. */
export class Html {
  readonly value: string;

  constructor(value: string) {
    this.value = value;
  }

  toString(): string {
    return this.value;
  }
}

type Interpolation = Html | string | number | boolean | null | undefined | readonly Interpolation[];

function render(value: Interpolation): string {
  if (value instanceof Html) return value.value;
  if (Array.isArray(value)) return value.map(render).join("");
  // null/undefined/false render as nothing, so `${cond && html`…`}` works.
  if (value === null || value === undefined || value === false) return "";
  return escapeHtml(String(value));
}

/** Tagged template: literal parts pass through, every interpolation is escaped. */
export function html(strings: TemplateStringsArray, ...values: readonly Interpolation[]): Html {
  let out = strings[0] ?? "";
  for (let i = 0; i < values.length; i += 1) {
    out += render(values[i]) + (strings[i + 1] ?? "");
  }
  return new Html(out);
}

/**
 * What Enter in a field presses is its form's first submit button, whichever that is. So a form
 * with others before its main one begins with this, and takes it (`enter`) as that one. It is out
 * of the way of screen readers and Tab, and hidden by .wd-sr, not by `hidden`, as Safari passes
 * over a button that isn't drawn.
 */
export function enterButton(): Html {
  return html`<button class="wd-sr" type="submit" name="enter" value="1" tabindex="-1" aria-hidden="true"></button>`;
}

/**
 * rc67 H1 (DESIGN §10 *The header and home*): the icon's face, drawn inline before the wordmark.
 * The one Html not made by the tag above: FACE_SVG is generated from the committed icon.svg by
 * scripts/icons.mjs, never from anything a person typed, and a unit test pins it to drawing
 * elements only. Hidden from screen readers: the link's name stays "WhenDoWe".
 */
const FACE = new Html(FACE_SVG);

/** The link home that leads every page: the face and the wordmark. */
function homeLink(): Html {
  return html`<a class="wd-home" href="/"><span class="wd-face" aria-hidden="true">${FACE}</span>WhenDoWe</a>`;
}

/**
 * Who is looking (DESIGN §13 rc18): the header's view-model. Built per request from
 * this browser's accounts (src/web/session.ts `viewerOf`); never carries a token but
 * the active account's CSRF token, which every page already renders into its forms.
 */
export interface Viewer extends Avatar {
  readonly csrfToken: string;
  /** The other accounts on this browser, each with its avatar and a switch button. */
  readonly others: readonly (Avatar & { readonly sessionId: string })[];
  readonly canAddAccount: boolean;
  /** This page's path, so a switch comes back to it. */
  readonly here: string;
  /** This page's pattern, "/event/:id", never its address: what a report from it says (rc77). */
  readonly pattern?: string;
  /** "/events/<id>", on a page of an event, question or group: a report may add it (rc77 B4). */
  readonly about?: string | null;
  /** When the active account will be deleted, if its deletion was asked for (§10 rc22). */
  readonly deletesAt: string | null;
  /** Google stopped accepting the active account's calendar connection (rc40); see SignedIn. */
  readonly reconnect: "offer" | "unavailable" | null;
  readonly unreached?: boolean;
}

// Paths the header posts to (src/web/routes/auth.ts registers them).
export const SWITCH_PATH = "/auth/switch";
export const SIGN_OUT_PATH = "/auth/sign-out";
export const SIGN_OUT_ALL_PATH = "/auth/sign-out-all";
export const ADD_ACCOUNT_PATH = "/auth/sign-in";
export const ACCOUNT_PATH = "/account";
export const KEEP_ACCOUNT_PATH = "/account/keep";
/** Plans (src/web/routes/plans.ts); here so routes that only link to it needn't import it. */
export const PLANS_PATH = "/plans";
/** Groups (src/web/routes/groups.ts); here for the same reason. */
export const GROUPS_PATH = "/groups";
/** Events (src/web/routes/events.ts); here for the same reason. */
export const EVENTS_PATH = "/events";
/** Busy times for the picker (src/web/routes/feeds.ts, rc41); here for the same reason. */
export const BUSY_PATH = "/busy";
/** What's on, as a filter of home's list (rc62); here so the following page can link to it. */
export const WHATS_ON_VIEW = "/?show=on";
/** The instance's directory of calendars (rc71); here so the following page can link to it. */
export const DIRECTORY_PATH = "/directory";
/** Where an organizer adds their own calendar to the directory, and keeps it (rc71 D3). */
export const ORGANIZE_PATH = `${DIRECTORY_PATH}/organize`;
/** Report a problem (src/web/routes/problem.ts, rc77); here for the account menu. */
export const PROBLEM_PATH = "/problem";
/** Starting a Google connection (src/web/routes/oauth.ts); here for the reconnect banner. */
export const GOOGLE_CONNECT_PATH = "/oauth/google/connect";

/** The day an account goes, as pages and mail say it: "2101-11-08 10:00 UTC". */
export function deletionDay(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

/**
 * What a page says when mail went unsent because a cap was reached (§13 rc9, rc37, rc39):
 * the instance's, or this sender's share, and then when it comes back. `copy` adds that the
 * links can still be copied, where the page offers that (rc36).
 */
export function cappedText(error: MailCapReachedError, now: string, copy: boolean): string {
  if (!(error instanceof SenderShareReachedError))
    return "We can't send email right now. Please try again later.";
  const or = copy ? ", or copy their links to send yourself" : "";
  if (error.period === "month") {
    const next = new Date(`${now.slice(0, 7)}-01T00:00:00.000Z`);
    next.setUTCMonth(next.getUTCMonth() + 1);
    return `You've sent as much email this month as one person can. You can send more from ${next.toISOString().slice(0, 10)}${or}.`;
  }
  const first =
    error.newUntil === null
      ? "You've sent as much email today as one person can."
      : `New accounts send less email in their first week, until ${deletionDay(error.newUntil)}.`;
  return `${first} You can send more tomorrow${or}.`;
}

/** "Your account will be deleted on …", with a button to keep it (§10 rc22). */
export function deletionNotice(v: Pick<Viewer, "csrfToken">, deletesAt: string): Html {
  return html`<form class="wd-deleting error" method="post" action="${KEEP_ACCOUNT_PATH}">
  <input type="hidden" name="csrf" value="${v.csrfToken}" />
  <strong>This account will be deleted on ${deletionDay(deletesAt)}.</strong>
  <button type="submit">Keep my account</button>
</form>`;
}

/** Why a calendar connection ended: refused by Google (rc40), or three days of nothing working (rc79). */
export const googleLostBecause = (unreached: boolean): Html =>
  unreached
    ? html`WhenDoWe couldn't reach your Google calendar for three days and stopped trying`
    : html`Google stopped accepting WhenDoWe's access`;

/**
 * "Reconnect Google Calendar" on every page once this account's connection ended (rc40, rc79):
 * the button starts the connect flow, which reconnects to the same calendar. Without
 * `calendar_sync` (rc43) it shows disabled, with its one line.
 */
export function reconnectNotice(
  v: Pick<Viewer, "csrfToken" | "unreached">,
  may: "offer" | "unavailable",
): Html {
  const lost =
    v.unreached === true
      ? html`<strong>WhenDoWe couldn't reach your Google calendar for three days and stopped trying, so your events aren't getting there.</strong>`
      : html`<strong>${googleLostBecause(false)}, so your events aren't reaching your Google calendar.</strong>`;
  return may === "offer"
    ? html`<form class="wd-deleting error" method="post" action="${GOOGLE_CONNECT_PATH}">
  <input type="hidden" name="csrf" value="${v.csrfToken}" />
  ${lost}
  <button type="submit">Reconnect Google Calendar</button>
</form>`
    : html`<p class="wd-deleting error">${lost}
  <button type="button" disabled>Reconnect Google Calendar</button> <span class="muted">${UNAVAILABLE.calendar_sync}</span></p>`;
}

/** A one-button form that makes another account on this browser active, then comes back here. */
export function switchForm(v: Viewer, to: { sessionId: string; email: string }): Html {
  return html`<form method="post" action="${SWITCH_PATH}"><input type="hidden" name="csrf" value="${v.csrfToken}" />
        <input type="hidden" name="session" value="${to.sessionId}" />
        <input type="hidden" name="back" value="${v.here}" />
        <button type="submit">Switch to <strong>${to.email}</strong></button>
      </form>`;
}

/**
 * rc67 H2 (DESIGN §10 *The header and home*): an account as the header draws it. Its initial
 * comes from its name, or its address when it has none; its colour is one of the people
 * colours, --f1…--f6 (rc64), never tomato, forest, sun or an option's.
 */
export interface Avatar {
  readonly email: string;
  /** The account's own name, or null when it has none. */
  readonly name: string | null;
  /** 1…6: which people colour, from avatarColour. */
  readonly colour: number;
  /** rc68: the account's picture's id, drawn over the initial; null when it has none. */
  readonly pictureId: string | null;
}

/** The people colours an avatar is drawn in (layout.ts :root --f1…--f6). */
export const AVATAR_COLOURS = 6;

/**
 * An account's colour, from its address (FNV-1a), which never changes: the same on every page
 * and every device, and nothing stored. Not its id: ids are random, so the example pages the
 * screenshots are taken from would draw a new colour on every run.
 */
export function avatarColour(email: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < email.length; i += 1) h = Math.imul(h ^ email.charCodeAt(i), 0x01000193);
  return ((h >>> 0) % AVATAR_COLOURS) + 1;
}

const GRAPHEMES = new Intl.Segmenter("en", { granularity: "grapheme" });

/** The letter on an avatar: the first character of the name, else of the address. */
export function initialOf(a: Pick<Avatar, "name" | "email">): string {
  const from = a.name?.trim() || a.email.trim();
  const first = GRAPHEMES.segment(from)[Symbol.iterator]().next();
  return first.done === true ? "?" : first.value.segment.toUpperCase();
}

/**
 * The avatar itself: decoration, as the address or "Signed in as" beside it says who. A
 * picture (rc68) covers the initial, which stays beneath it for a page read offline or a
 * picture still on its way; the account's colour is kept as a thin ring.
 */
export function avatar(a: Avatar, big = false): Html {
  const picture = a.pictureId === null ? "" : html`<img src="${pictureUrl(a.pictureId)}" alt="" />`;
  return html`<span class="wd-av wd-f${a.colour}${big ? " wd-big" : ""}${a.pictureId === null ? "" : " wd-pic"}" aria-hidden="true">${initialOf(a)}${picture}</span>`;
}

/** Name over address, or the address alone. */
function identity(a: Avatar): Html {
  const name = a.name?.trim();
  return html`<span class="wd-id">${name ? html`<strong>${name}</strong>` : ""}<span class="muted">${a.email}</span></span>`;
}

/**
 * Every signed-in page says who you are (rc18, whendowe#54), as an avatar; its menu switches,
 * adds and signs out. Plain HTML: <details> opens it and each action is a POST form, so it
 * works without JavaScript (rc15). The address shows beside the avatar only when several
 * accounts share this browser, when confusing them costs something; alone, it is the
 * summary's accessible name.
 */
function accountHeader(v: Viewer): Html {
  const csrf = html`<input type="hidden" name="csrf" value="${v.csrfToken}" />`;
  const several = v.others.length > 0;
  return html`<header class="wd-top">
  ${homeLink()}
  <details class="wd-who${several ? " wd-many" : ""}">
    <summary>${avatar(v)}<span class="wd-sr">Signed in as </span><strong>${v.email}</strong></summary>
    <div class="wd-menu">
      <div class="wd-me">${avatar(v, true)}${identity(v)}</div>
      <a href="${ACCOUNT_PATH}">Your name and account</a>
      ${v.others.map(
        (o) => html`<form method="post" action="${SWITCH_PATH}" class="wd-acct">${csrf}
        <input type="hidden" name="session" value="${o.sessionId}" />
        <input type="hidden" name="back" value="${v.here}" />
        ${avatar(o)}${identity(o)}<button type="submit">Switch<span class="wd-sr"> to ${o.email}</span></button>
      </form>`,
      )}
      ${
        v.canAddAccount
          ? html`<a href="${ADD_ACCOUNT_PATH}">Add another account</a>`
          : html`<p class="muted">Four accounts are signed in here, the most one browser holds.</p>`
      }
      <a href="${PROBLEM_PATH}${v.pattern === undefined ? "" : `?from=${encodeURIComponent(v.pattern)}`}${v.about == null ? "" : `&about=${encodeURIComponent(v.about)}`}">Report a problem</a>
      <form method="post" action="${SIGN_OUT_PATH}">${csrf}<button type="submit">Sign out of ${v.email}</button></form>
      ${
        several
          ? html`<form method="post" action="${SIGN_OUT_ALL_PATH}">${csrf}<button type="submit">Sign out of all accounts on this browser</button></form>`
          : ""
      }
    </div>
  </details>
</header>`;
}

/**
 * A person as others see them in one group, event or thread (DESIGN §10 rc21): their
 * handle, and their address only where they chose to show it.
 */
export function who(shown: {
  readonly name: string;
  readonly email: string | null;
  readonly pictureId?: string | null;
}): Html {
  const pictured = html`${namePicture(shown.pictureId ?? null)}${shown.name}`;
  return shown.email === null
    ? pictured
    : html`${pictured} <span class="muted">${shown.email}</span>`;
}

/** rc82: what answering shows in what is verified, beside the buttons that do it. */
export function answeringShowsLine(shows: "first" | "again" | null): Html | string {
  return shows === null
    ? ""
    : html`<p class="small">${shows === "again" ? "Answering again" : "Answering"} shows your email address to everyone here.</p>`;
}

/**
 * rc68 R4 (§10 *An account's picture*, "Where others see it"): a small round picture before a
 * listed name, or nothing without one. The circle is drawn by the page, not the server.
 */
export function namePicture(pictureId: string | null): Html | string {
  return pictureId === null
    ? ""
    : html`<img class="wd-namepic" src="${pictureUrl(pictureId)}" alt="" />`;
}

/** How the viewer appears in one group, event or thread: its form (DESIGN §10 rc21). */
export interface AppearanceView {
  readonly action: string;
  readonly csrf: string;
  readonly handle: string | null;
  readonly accountHandle: string | null;
  /** Their own setting: what the checkbox says. */
  readonly showEmail: boolean;
  /** rc82: their answer here shows their address, ticked or not. */
  readonly shownAnyway: boolean;
  /** Whether the others here see their address, by either. */
  readonly emailShown: boolean;
  readonly shownName: string;
  /** "group", "event", "plan": the word for where they are. */
  readonly here: string;
}

/** "You appear here as …": a handle for this one place, and whether these people see your address. */
export function appearanceForm(v: AppearanceView): Html {
  return html`<details class="wd-me"><summary>You appear here as <strong>${v.shownName}</strong>${
    v.emailShown ? " · your email is shown" : ""
  }</summary>
<form method="post" action="${v.action}">
  <input type="hidden" name="csrf" value="${v.csrf}" />
  <p><label>Your name in this ${v.here}<br /><input name="handle" maxlength="40" value="${v.handle ?? ""}" placeholder="${v.accountHandle ?? "Your name"}" /></label><br />
  <span class="muted">Leave it empty to use the name on <a href="${ACCOUNT_PATH}">your account</a>.</span></p>
  <p><label><input type="checkbox" name="show_email" value="1"${v.showEmail ? html` checked` : ""} /> Show my email address to the people in this ${v.here}</label>${
    v.shownAnyway
      ? html`<br />
  <span class="muted">You answered here, and answers here are verified, so everyone here sees your email address, ticked or not.</span>`
      : ""
  }</p>
  <p><button type="submit">Save</button></p>
</form></details>`;
}

/**
 * "Only my own email answers for me" (DESIGN §10 rc42): one checkbox and a save. `hidden`
 * carries the form's proof — a CSRF token signed in, the link's token on a mailed link.
 */
export function ownAnswersForm(v: {
  readonly action: string;
  readonly hidden: Readonly<Record<string, string>>;
  readonly on: boolean;
  /** "here", or "on new events from this group". */
  readonly where: string;
  /** rc73: this instance sends no email, so no link is ever sent to an address. */
  readonly noMail?: boolean;
}): Html {
  return html`<form method="post" action="${v.action}" class="wd-own">${Object.entries(
    v.hidden,
  ).map(([name, value]) => html`<input type="hidden" name="${name}" value="${value}" />`)}
  <p><label><input type="checkbox" name="on" value="1"${v.on ? html` checked` : ""} /> Only my own email answers for me ${v.where}</label> <button type="submit">Save</button><br />
  <span class="muted">Then nobody can copy a link that answers as you. ${v.noMail === true ? "Signing in still works." : "Links sent to your address, and signing in, still work."}</span></p>
</form>`;
}

/** How long something is kept, and — for whoever may change it — the form (DESIGN §10 rc23). */
export interface RetentionView {
  readonly days: number;
  /** "Events made in this group are" / "This event is". */
  readonly subject: string;
  /** "they end" / "it ends". */
  readonly ends: string;
  /** Null: this viewer may not change it. */
  readonly form: {
    readonly action: string;
    readonly csrf: string;
    readonly note: string | null;
  } | null;
}

export function retentionSection(v: RetentionView): Html {
  const kept = html`${v.subject} kept for <strong>${retainLabel(v.days)}</strong> after ${v.ends}, then deleted`;
  if (v.form === null) return html`<p class="muted wd-retention">${kept}.</p>`;
  return html`<details class="wd-retention"><summary>${kept}</summary>
<form method="post" action="${v.form.action}">
  <input type="hidden" name="csrf" value="${v.form.csrf}" />
  <p><label>Keep for
    <select name="retain_days">${RETAIN_CHOICES.map(
      (c) =>
        html`<option value="${c.days}"${c.days === v.days ? html` selected` : ""}>${c.label}</option>`,
    )}</select></label>
  <button type="submit">Save</button></p>
  ${v.form.note === null ? "" : html`<p class="muted">${v.form.note}</p>`}
</form></details>`;
}

/**
 * Something to paste into a chat (§10 rc25): its text, then Share… (the phone's share sheet)
 * and Copy, each shown only where the browser has it. Without them, or without JavaScript,
 * the text is there to select. Follow it with SHARE_BUTTONS once per page.
 */
export function shareBox(
  label: string,
  text: Html | string,
  rows = 2,
  /** False for a secret only its owner should hold, like a feed link: Copy, no Share… */
  share = true,
): Html {
  return html`<div class="share-box" data-share><textarea class="paste wide" rows="${String(rows)}" readonly aria-label="${label}">${text}</textarea>
<div class="row">${share ? html`<button type="button" data-share-sheet hidden>Share…</button>` : ""}<button type="button" data-copy hidden>Copy</button></div></div>`;
}

/**
 * A person's own answer link, copied by an organizer instead of emailed (DESIGN §10 rc36),
 * shown once in that person's row of the list it was copied from (rc62). Follow the page
 * with SHARE_BUTTONS.
 */
export function copiedLink(name: string, url: string, days: number): Html {
  return html`<div class="copied"><p class="small"><strong>This link answers as ${name}. Send it only to ${name}.</strong> It works for ${String(days)} days and never signs anyone in. It's shown only now: copying it again makes a new one, and this one stops working.</p>
${shareBox(`${name}'s link`, url, 2)}</div>`;
}

/** rc62: answer links made by the request drawing the page, by person, shown once. */
export interface CopiedLinks {
  readonly urls: ReadonlyMap<string, string>;
  /** What making them did, said beside the list (madeLinksNote). */
  readonly note: string | null;
}

export const NO_COPIES: CopiedLinks = { urls: new Map(), note: null };

/**
 * What Make links for everyone without one did (rc62), beside the links it shows: a link
 * that still works was left alone, so whoever already has it can still answer.
 */
export function madeLinksNote(made: number, kept: number): string {
  const people = (n: number) => (n === 1 ? "1 person" : `${String(n)} people`);
  const keptText =
    kept === 0
      ? ""
      : ` ${people(kept)} already ${kept === 1 ? "has a link that works" : "have links that work"}, left as ${kept === 1 ? "it is" : "they are"}; Copy their link makes a new one.`;
  return made === 0
    ? `Nobody here was without a link.${keptText}`
    : `Made links for ${people(made)}, shown in their rows.${keptText}`;
}

/**
 * Copy link (rc51): in a verified plan of two, for the person whose email stopped — the
 * page's own address, with no token in it, so opening it means signing in as them and an
 * answer given there is a signed-in one. Follow it with SHARE_BUTTONS.
 */
export function plainLinkBox(name: string, url: string): Html {
  return html`<p class="muted">Send ${name} the link instead. Opening it asks them to sign in, so only ${name} can answer through it.</p>
${shareBox("Link to this page", url, 1)}`;
}

/** Wires every shareBox on the page. One fixed script, so the CSP allows it by hash. */
export const SHARE_BUTTONS = html`<script>
  document.querySelectorAll("[data-share]").forEach(function (box) {
    var text = box.querySelector("textarea").value;
    var sheet = box.querySelector("[data-share-sheet]");
    var copy = box.querySelector("[data-copy]");
    if (sheet && navigator.share) {
      sheet.hidden = false;
      sheet.addEventListener("click", function () {
        navigator.share({ text: text }).catch(function () {});
      });
    }
    if (navigator.clipboard) {
      copy.hidden = false;
      copy.addEventListener("click", function () {
        navigator.clipboard.writeText(text).then(function () {
          copy.textContent = "Copied";
        });
      });
    }
  });
</script>`;

/**
 * Progressive enhancement only: suggest the browser's own zone for a new event, poll or
 * thread. One fixed script, so the CSP allows it by hash (csp.ts).
 */
export const ZONE_GUESS = html`<script>
  var tz = document.getElementById("tzid");
  if (tz && !tz.value) tz.value = Intl.DateTimeFormat().resolvedOptions().timeZone;
</script>`;

/**
 * rc66 (DESIGN §10 *Works offline*): registers the service worker on every page. One fixed
 * script, so the CSP allows it by hash (csp.ts); not on pages opened from files, as the
 * browser tier's fixtures are, where there is no worker to register.
 */
export const REGISTER_WORKER = html`<script>
  if ("serviceWorker" in navigator && location.protocol !== "file:")
    navigator.serviceWorker.register("/sw.js").catch(function () {});
</script>`;

/** rc66: what every page's head carries for installing — the manifest, the colours, the icon. */
function installHead(): Html {
  return html`<link rel="manifest" href="${MANIFEST_PATH}" />
<meta name="theme-color" content="${PAPER.light}" media="(prefers-color-scheme: light)" />
<meta name="theme-color" content="${PAPER.dark}" media="(prefers-color-scheme: dark)" />
<link rel="apple-touch-icon" href="${iconUrl(APPLE_TOUCH_ICON)}" />
${REGISTER_WORKER}`;
}

/**
 * What a chat app's card shows for a pasted link page (§10 rc25): the question's title and
 * its times, never the place, notes or people. Only link pages carry one.
 */
export interface Preview {
  readonly title: string;
  readonly description: string;
}

export function renderPage(
  title: string,
  body: Html,
  viewer: Viewer | null,
  preview: Preview | null = null,
  /** The policy in the page itself; a page needing another also sends it as its header (rc74). */
  policy: string = META_CONTENT_SECURITY_POLICY,
): string {
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="${policy}" />
<title>${title} · WhenDoWe</title>
<link rel="preload" href="${SPACE_GROTESK_URL}" as="font" type="font/woff2" crossorigin />
${installHead()}
${
  preview === null
    ? ""
    : html`<meta property="og:type" content="website" />
<meta property="og:site_name" content="WhenDoWe" />
<meta property="og:title" content="${preview.title}" />
<meta property="og:description" content="${preview.description}" />
`
}<style>
  /* rc50: one attention colour for what waits for you, used for nothing else; as a mark beside
     words (.attn) or a bar along a card (.waits), never as the words' own colour. */
  /* rc64 L1 (DESIGN §10 *One look*): one set of colours for every page, the plan editor's
     included. Warm paper and ink; a soft dark theme, never inverted black and white. The brand
     colour (--accent, tomato) is on actions only (rc50); --attn is the one attention colour. */
  :root { color-scheme: light dark;
    --paper: light-dark(#f3f0e8, #22201d); --fg: light-dark(#121212, #ddd5c8); --muted: light-dark(#5f5b55, #a0998e);
    --line: light-dark(#d6cfc2, #4a4640); --rule: light-dark(#121212, #4a4640); --edge: light-dark(#121212, #8d867b);
    --tile: light-dark(#e8e2d5, #2c2a26); --card: light-dark(#fbf9f4, #2a2723);
    --accent: light-dark(#c23a1f, #e36f55); --on: light-dark(#ffffff, #1d1b19); --hi: light-dark(#fff1c2, #3a3214);
    --ok: light-dark(#1f6f43, #6db58a); --bad: light-dark(#9a2a1f, #f19185); --attn: light-dark(#d18f00, #e3b947);
    --sun: light-dark(#ffcf3f, #e3b947); --on-sun: #121212; --shadow: light-dark(#121212, #121110);
    --fill-edge: light-dark(#121212, rgb(0 0 0 / .42));
    --o0: light-dark(#2b4c9e, #8fb0e8); --o1: light-dark(#6a3fb4, #c3a6f2); --o2: light-dark(#0a6272, #6cc3cf);
    --o3: light-dark(#9a2d63, #ef8fb9); --o4: light-dark(#4f5d75, #a6b8c8); --o5: light-dark(#713976, #d59dd2);
    --o6: light-dark(#1a5f8c, #82c0e8); --o7: light-dark(#3c3a8f, #a7a5ec);
    --f1: light-dark(#603f62, #e3bbe4); --f2: light-dark(#5d492d, #dec7a7); --f3: light-dark(#295171, #a5d0f6);
    --f4: light-dark(#74607d, #bda8c7); --f5: light-dark(#626e4f, #aab795); --f6: light-dark(#2a583c, #a7d9b7);
    --display: "Space Grotesk", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  /* rc64 L3, stickers: a 2 px outline and a hard 3 px shadow, only on what you act on and on
     state. Sun is the one attention colour (rc50). A coloured fill's outline in dark is a deeper
     tone of the fill itself (--fill-edge), never a grey. The option colours --o0…--o7 are a
     reserved set (rc46, retuned in rc64): none is tomato, forest or sun, and calendars, groups
     and people are never given one. Each passes 4.5:1 as a letter on its own 16% tint.
     --f1…--f6 are what calendars (rc56) and people (rc64 L6) are given: muted, each at least
     0.05 in OKLab from every option colour and from tomato, forest and sun, in light and dark. */
  /* rc64 L2: Space Grotesk, self-hosted (routes/fonts.ts), for headlines, date numerals, the
     wordmark and option letters; everything else is the system font. swap: no page waits for it. */
  @font-face { font-family: "Space Grotesk"; src: url("${SPACE_GROTESK_URL}") format("woff2");
    font-weight: 300 700; font-style: normal; font-display: swap; }
  .attn::before { content: ""; display: inline-block; width: .6em; height: .6em; border-radius: 50%;
    background: var(--attn); margin-right: .4em; vertical-align: .02em; }
  .waits { box-shadow: inset 4px 0 0 var(--attn); }
  body { font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; max-width: 34rem; margin: 3rem auto; padding: 0 1.25rem;
    background: var(--paper); color: var(--fg); }
  h1, h2 { font-family: var(--display); font-weight: 700; }
  /* Whole pixels, like the header below: a headline of fractional height moves everything under
     it to a sub-pixel offset, where edges are drawn a shade differently from one paint to the next. */
  h1 { line-height: round(1.15em, 1px); letter-spacing: -.03em; }
  h2 { letter-spacing: -.02em; }
  a { color: inherit; text-decoration-thickness: 1px; text-underline-offset: 3px; }
  :focus-visible { outline: 2px solid var(--fg); outline-offset: 2px; }
  /* Plain controls, on every page: an outlined button and a quiet field, each 44 px tall (rc46). */
  button { font: inherit; font-weight: 600; min-height: 44px; padding: 0 16px; cursor: pointer; border: 1.5px solid var(--edge);
    border-radius: 999px; background: transparent; color: var(--fg); }
  button.primary { background: var(--accent); color: var(--on); border: 2px solid var(--fill-edge); border-radius: 12px; font-weight: 700; box-shadow: 3px 3px 0 var(--shadow); }
  button.primary:active { transform: translate(3px, 3px); box-shadow: none; }
  input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=file]), select, textarea { font: inherit; min-height: 44px;
    box-sizing: border-box; padding: 0 12px; border: 1px solid var(--line); border-radius: 10px; background: var(--card); color: var(--fg); }
  textarea { padding: 10px 12px; }
  input[type=checkbox], input[type=radio] { accent-color: var(--fg); }
  input[type=email] { width: 100%; }
  /* rc68: a file field is its button, drawn as every other, with the file's name beside it. */
  input[type=file] { font: inherit; max-width: 100%; color: var(--muted); }
  input[type=file]::file-selector-button { font: inherit; font-weight: 600; min-height: 44px; padding: 0 16px; margin-right: 12px;
    cursor: pointer; border: 1.5px solid var(--edge); border-radius: 999px; background: transparent; color: var(--fg); }
  /* rc64 L7: a list is a list of lines (DESIGN §10 *One look*); a list inside a line is quieter. */
  ul:not([class]), ul.lines { list-style: none; padding: 0; margin: 0 0 1rem; }
  ul:not([class]) > li, ul.lines > li { padding: 10px 0; border-bottom: 1px solid var(--line); }
  ul:not([class]) > li:first-child, ul.lines > li:first-child { border-top: 1px solid var(--line); }
  li ul:not([class]) { margin: 6px 0 0; }
  li ul:not([class]) > li, li ul:not([class]) > li:first-child { padding: 2px 0; border: 0; }
  .muted { color: var(--muted); }
  .error { color: var(--bad); }
  header form { margin: 0; }
  /* Whole pixels throughout: the header moves every page down by its height, and a
     fractional height redraws everything below it at a sub-pixel offset. */
  .wd-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px;
    margin: -24px 0 24px; padding-bottom: 11px; border-bottom: 1px solid var(--rule); }
  .wd-home { font-family: var(--display); font-weight: 700; letter-spacing: -.02em; text-decoration: none; color: inherit; padding: 2px 0; line-height: 24px;
    display: flex; align-items: center; gap: 8px; }
  /* rc67 H1: the face at 32 px, its corners rounded as a phone rounds the icon; 2 px above and
     below keep the header the height it was (36 px). */
  .wd-face { flex: none; width: 32px; height: 32px; border-radius: 22%; overflow: hidden; }
  .wd-face svg { display: block; width: 100%; height: 100%; }
  /* Read out, not shown. */
  .wd-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  /* rc67 H2: who you are is an avatar, a people colour (--f1…--f6) with the account's initial.
     The summary is a 44 px target drawn in the header's 36 px: the 4 px above and below
     overlap the header's padding, so the header keeps its height. */
  .wd-who { position: relative; min-width: 0; }
  .wd-who summary { list-style: none; cursor: pointer; display: flex; align-items: center; gap: 8px; min-height: 44px;
    box-sizing: border-box; margin: -4px 0; padding: 4px; border-radius: 22px; overflow-wrap: anywhere; }
  .wd-who summary::-webkit-details-marker { display: none; }
  .wd-many summary { padding-right: 14px; }
  .wd-who:not(.wd-many) summary strong { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%);
    white-space: nowrap; }
  .wd-who summary:hover, .wd-who[open] summary { background: var(--tile); }
  .wd-who summary strong { font-weight: 600; }
  .wd-av { flex: none; display: inline-grid; place-items: center; width: 36px; height: 36px; border-radius: 50%;
    background: var(--fc); color: var(--on); font: 700 18px/1 var(--display); }
  .wd-av.wd-big { width: 48px; height: 48px; font-size: 24px; }
  /* rc68: a picture fills the circle, cropped by the page; the colour stays as a ring. */
  .wd-av.wd-pic { position: relative; box-shadow: 0 0 0 2px var(--fc); }
  .wd-av img { position: absolute; inset: 0; width: 100%; height: 100%; border-radius: 50%; object-fit: cover; }
  .wd-namepic { width: 1.5em; height: 1.5em; margin: -0.25em 0.35em -0.25em 0; border-radius: 50%; object-fit: cover; vertical-align: middle; }
  .wd-f1 { --fc: var(--f1); } .wd-f2 { --fc: var(--f2); } .wd-f3 { --fc: var(--f3); }
  .wd-f4 { --fc: var(--f4); } .wd-f5 { --fc: var(--f5); } .wd-f6 { --fc: var(--f6); }
  .wd-id { display: flex; flex-direction: column; min-width: 0; line-height: 1.3; overflow-wrap: anywhere; }
  .wd-menu { position: absolute; right: 0; z-index: 1; margin-top: 10px; padding: 8px; width: max-content;
    max-width: min(22rem, calc(100vw - 2.5rem)); display: grid; gap: 4px; text-align: left;
    background: var(--paper); color: var(--fg); border: 1px solid var(--line);
    border-radius: .6rem; box-shadow: 0 .4rem 1.2rem rgb(0 0 0 / .18); }
  .wd-me { display: flex; align-items: center; gap: 12px; padding: 8px 8px 12px; margin-bottom: 4px; border-bottom: 1px solid var(--line); }
  .wd-me strong { font-family: var(--display); font-size: 1.15rem; }
  .wd-acct { display: flex; align-items: center; gap: 12px; padding: 4px 0 4px 8px; }
  .wd-acct .wd-id { flex: 1; }
  .wd-menu > form:not(.wd-acct) > button { width: 100%; text-align: left; overflow-wrap: anywhere; }
  .wd-menu a { display: flex; align-items: center; min-height: 44px; padding: 0 16px; }
  .wd-menu p { margin: .25rem .5rem; font-size: .9rem; }
  /* rc66 P2: a page kept for reading offline says so at its top; the service worker writes it at
     the mark after <body> (offline.ts COPY_MARK), only when it serves the copy. */
  .wd-copy { margin: -32px 0 32px; padding: 6px 12px; border-radius: 8px; background: var(--hi); font-weight: 600; }
  .wd-foot { margin: 48px 0 0; color: var(--muted); }
  .wd-foot a { display: inline-flex; align-items: center; min-height: 44px; }
  .wd-deleting { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin: 0 0 24px; }
  /* rc75 (DESIGN §10 *Room on a wide screen*): from a tablet held sideways up, a page that marks
     itself wd-roomy is wider than the one column; below, and on every other page, nothing changes.
     The width is written out wherever it is used (here, plan-editor.ts, views.ts): a media query
     reads no variable. */
  @media (width < 60rem) { .wd-wide { display: none !important; } }
  @media (width >= 60rem) {
    .wd-narrow { display: none !important; }
    body:has(.wd-roomy) { max-width: 68rem; }
    /* Two columns, read left to right and then the next row, as their order in the page is. */
    .wd-two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 32px 48px; align-items: start;
      overflow-wrap: anywhere; }
    .wd-two > * > :first-child { margin-top: 0; }
  }
</style>
</head>
<body>
<!--wd:copy-->
${viewer === null ? html`<header class="wd-top">${homeLink()}</header>` : accountHeader(viewer)}
${viewer === null || viewer.deletesAt === null ? "" : deletionNotice(viewer, viewer.deletesAt)}
${viewer === null || viewer.reconnect === null ? "" : reconnectNotice(viewer, viewer.reconnect)}
${body}
</body>
</html>`.value;
}
