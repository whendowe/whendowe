// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Context, Hono } from "hono";
import {
  APP_LINKS,
  type AppBuild,
  CONNECT_PATH,
  connectQuerySchema,
  MAX_PHONE_NAME,
} from "../../app-api/contract.js";
import {
  type ConnectedPhone,
  disconnectPhone,
  issueCode,
  MAX_PHONES,
  PHONE_DAYS,
  phoneName,
} from "../../app-api/device.js";
import type { StoragePort } from "../../db/port.js";
import { toAppPolicy } from "../csp.js";
import { ACCOUNT_PATH, type Html, html, renderPage } from "../layout.js";
import {
  type AppEnv,
  page,
  rejectedPage,
  requireSignedIn,
  type SignedIn,
  verifyFormCsrf,
  viewerOf,
} from "../session.js";
import { SIGN_IN_PATH } from "./auth.js";

// Connecting a phone (DESIGN §10 rc74 *How the app is let in*): pages of the instance, with the
// ordinary sign-in.
//
//   GET  /app/connect               what the phone will be able to do, and its name
//   POST /app/connect               makes the one-time code and hands it to the app, by a redirect
//                                   to the app's own link (APP_LINKS)
//   POST /account/phone/disconnect  from the account page's list: the phone's key ends
//
// The query carries the app's PKCE challenge, which is no secret: it is worth something only to
// whoever holds the secret it was made from. So it may go with the sign-in's `next`, where every
// other page sends its path alone (§13). The code is in the redirect and nowhere else.
//
// What PKCE does and doesn't do here: an app that only picks up the code, by claiming the same
// link on the phone, can't use it. An app that opens this page itself, with a challenge of its
// own, and also gets the link, can; on Android any app may claim a link of this kind. Against
// that there is only the person: the page says to go on only if they just asked for this, and
// what for, and the account page lists what was let in, to end it.

export const DISCONNECT_PHONE_PATH = `${ACCOUNT_PATH}/phone/disconnect`;

export interface AppConnectDeps {
  readonly storage: StoragePort;
  readonly now: () => string;
  /** Whether test builds are let in (APP_TEST_BUILDS); absent, only the released app is. */
  readonly appTestBuilds?: boolean;
}

/** The builds of the app this instance hands a code to. */
export const buildsOf = (deps: Pick<AppConnectDeps, "appTestBuilds">): readonly AppBuild[] =>
  deps.appTestBuilds === true ? ["release", "dev"] : ["release"];

interface Asked {
  readonly challenge: string;
  readonly name: string;
  readonly build: AppBuild;
}

/** What the app asked, or null: nothing else can be connected. The name is cut, not refused. */
function askedOf(given: Record<string, unknown>, builds: readonly AppBuild[]): Asked | null {
  const asked = connectQuerySchema.safeParse(given);
  if (!asked.success || !builds.includes(asked.data.build)) return null;
  const { challenge, name, build } = asked.data;
  return { challenge, name: phoneName(name ?? ""), build };
}

/** These pages lead to a code: kept nowhere, told to nobody. */
export function sealed(c: Context<AppEnv>): void {
  c.header("Referrer-Policy", "no-referrer");
  c.header("Cache-Control", "no-store");
}

function notAsked(c: Context<AppEnv>) {
  return c.html(
    page(
      c,
      "Connect a phone",
      html`<h1>Start in the WhenDoWe app</h1>
<p>This page connects a phone when the app opens it. Go back to the app and press <strong>Connect</strong> there.</p>
<p><a href="/">Home</a></p>`,
    ),
    400,
  );
}

/** To sign in, and back to this page with what the app asked. */
export function signInFirst(
  c: Context<AppEnv>,
  path: string,
  asked: Readonly<Record<string, string>>,
): Response {
  const next = `${path}?${new URLSearchParams(asked)}`;
  return c.redirect(`${SIGN_IN_PATH}?next=${encodeURIComponent(next)}`, 303);
}

function connectSignIn(c: Context<AppEnv>, { name, ...asked }: Asked): Response {
  // As long as backTo (auth.ts) lets a page be: a name past that is left out.
  const fits = new URLSearchParams({ name }).toString().length <= 350;
  return signInFirst(c, CONNECT_PATH, fits ? { ...asked, name } : asked);
}

/** A page whose form is answered with the app's link, which its policy allows (csp.ts). */
export function toAppPage(
  c: Context<AppEnv>,
  builds: readonly AppBuild[],
  title: string,
  body: Html,
) {
  const policy = toAppPolicy(builds);
  c.header("Content-Security-Policy", policy.header);
  return c.html(renderPage(title, body, viewerOf(c), null, policy.meta));
}

function connectForm(me: SignedIn, asked: Asked): Html {
  return html`<h1>Connect this phone?</h1>
<p>Only go on if you just asked for this in the WhenDoWe app on your phone.</p>
<form method="post" action="${CONNECT_PATH}">
  <input type="hidden" name="csrf" value="${me.csrfToken}" />
  <input type="hidden" name="challenge" value="${asked.challenge}" />
  <input type="hidden" name="build" value="${asked.build}" />
  <p><label>Phone<br /><input name="name" required maxlength="${MAX_PHONE_NAME}" value="${asked.name}" /></label></p>
  <p>Its WhenDoWe calendar will be able to:</p>
  <ul>
    <li>show the events of <strong>${me.email}</strong>, as your own calendar feed has them</li>
    <li>save what you add to it, to your What's on or as an event of yours, as you choose in the app. Only you see it</li>
  </ul>
  <p class="muted">Nothing else: it can't change the events you have, answer for you or open your account. Sign out in the app, or disconnect it on your account page, whenever you like. Unused for ${PHONE_DAYS} days, it is disconnected by itself.</p>
  <p><button class="primary" type="submit">Connect</button> <a href="/">Not now</a></p>
</form>`;
}

/** "Connected phones", under where you're signed in; nothing for an account with none. */
export function phonesSection(csrf: string, phones: readonly ConnectedPhone[]): Html | string {
  if (phones.length === 0) return "";
  return html`<h2 id="phones">Connected phones</h2>
<p class="muted">Each shows your events in its own calendar, and saves what you add there.</p>
<ul>${phones.map(
    (p) =>
      html`<li><strong>${p.name}</strong> · since ${p.createdAt.slice(0, 10)}, last used ${p.usedOn} <form method="post" action="${DISCONNECT_PHONE_PATH}" style="display:inline">
  <input type="hidden" name="csrf" value="${csrf}" />
  <input type="hidden" name="phone" value="${p.id}" />
  <button type="submit">Disconnect<span class="wd-sr"> ${p.name}</span></button></form></li>`,
  )}</ul>
<p class="muted">Disconnecting stops a phone at once. What you saved from it stays. Of each entry it added we keep only a number and a date, until a few days after the event, so that connecting again adds nothing twice.</p>`;
}

export function registerAppConnectRoutes(app: Hono<AppEnv>, deps: AppConnectDeps): void {
  const builds = buildsOf(deps);

  app.get(CONNECT_PATH, (c) => {
    sealed(c);
    const asked = askedOf(c.req.query(), builds);
    if (asked === null) return notAsked(c);
    const me = c.get("signedIn");
    if (me === null) return connectSignIn(c, asked);
    return toAppPage(c, builds, "Connect this phone", connectForm(me, asked));
  });

  app.post(CONNECT_PATH, async (c) => {
    sealed(c);
    const form = await c.req.parseBody();
    const asked = askedOf(form, builds);
    if (asked === null) return notAsked(c);
    const me = c.get("signedIn");
    if (me === null) return connectSignIn(c, asked);
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const code = await issueCode(deps.storage, {
      personId: me.personId,
      name: asked.name,
      challenge: asked.challenge,
      sessionId: me.sessionId,
      now: deps.now(),
    });
    if (code === null)
      return c.html(
        page(
          c,
          "Not connected",
          html`<h1>${MAX_PHONES} phones are connected already</h1>
<p>That is the most an account has. Disconnect one you don't use on <a href="${ACCOUNT_PATH}#phones">your account page</a>, then press <strong>Connect</strong> in the app again.</p>`,
        ),
        409,
      );
    // A code is base64url, so nothing in it needs escaping in a link.
    return c.redirect(`${APP_LINKS[asked.build]}?code=${code}`, 303);
  });

  app.post(DISCONNECT_PHONE_PATH, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    if (typeof form.phone === "string")
      await disconnectPhone(deps.storage, me.personId, form.phone);
    return c.redirect(ACCOUNT_PATH, 303);
  });
}
