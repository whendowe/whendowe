// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Context, Hono } from "hono";
import {
  APP_SIGN_IN_LINKS,
  type AppBuild,
  CONTINUE_PATH,
  continueQuerySchema,
  SESSION_PATH,
  sessionRequestSchema,
} from "../../app-api/contract.js";
import { issueSignInCode, peekSignIn, takeSignIn } from "../../app-api/sign-in.js";
import { ACCOUNT_PATH, html } from "../layout.js";
import {
  type AppEnv,
  page,
  rejectedPage,
  roomFor,
  type SessionDeps,
  signInAs,
  verifyFormCsrf,
} from "../session.js";
import { CODE_BODY_LIMIT, jsonOf, limited, refuse } from "./app-api.js";
import { type AppConnectDeps, buildsOf, sealed, signInFirst, toAppPage } from "./app-connect.js";

// Continue in the app (DESIGN §10 rc74): signed in here in the phone's browser, to be signed in
// inside the app too, which Google and an emailed link can't do there.
//
//   GET  /app/continue  says what it does and for whom; makes nothing
//   POST /app/continue  makes the one-time code and hands it to the app, by the app's own link
//   POST /app/session   the app's: the code and its verifier, for a session of its own, `app`
//
// What it gives is the whole account, so the page says so, and the code is of a kind of its own
// (app-api/sign-in.ts). POST /app/session sets a cookie and has no form token, since whoever
// sends it may not be signed in yet: it takes application/json alone, which a browser lets no
// other site send here (that needs a preflight, which nothing here answers), so nobody can be
// signed in to somebody else's account by opening a page. What PKCE leaves to the person reading
// the page is said in app-connect.ts; here it is the whole account that depends on it.

/** What the app asked, or null. */
function askedOf(given: Record<string, unknown>, builds: readonly AppBuild[]) {
  const asked = continueQuerySchema.safeParse(given);
  return asked.success && builds.includes(asked.data.build) ? asked.data : null;
}

function notAsked(c: Context<AppEnv>) {
  return c.html(
    page(
      c,
      "Continue in the app",
      html`<h1>Start in the WhenDoWe app</h1>
<p>This page signs the app in when the app opens it. Go back to the app and try again there.</p>
<p><a href="/">Home</a></p>`,
    ),
    400,
  );
}

export function registerAppContinueRoutes(
  app: Hono<AppEnv>,
  deps: SessionDeps & AppConnectDeps,
): void {
  const builds = buildsOf(deps);

  app.get(CONTINUE_PATH, (c) => {
    sealed(c);
    const asked = askedOf(c.req.query(), builds);
    if (asked === null) return notAsked(c);
    const me = c.get("signedIn");
    if (me === null) return signInFirst(c, CONTINUE_PATH, asked);
    return toAppPage(
      c,
      builds,
      "Continue in the app",
      html`<h1>Sign the app in as ${me.email}?</h1>
<p><strong>The WhenDoWe app on this phone will be signed in to your whole account</strong>, and can see and do everything you can here. Only go on if you just came from the app.</p>
<form method="post" action="${CONTINUE_PATH}">
  <input type="hidden" name="csrf" value="${me.csrfToken}" />
  <input type="hidden" name="challenge" value="${asked.challenge}" />
  <input type="hidden" name="build" value="${asked.build}" />
  <p><button class="primary" type="submit">Continue in the app</button> <a href="/">Not now</a></p>
</form>
<p class="muted">You stay signed in in this browser too. <a href="${ACCOUNT_PATH}">Your account page</a> lists where you're signed in; to end the app's, sign out in the app.</p>`,
    );
  });

  app.post(CONTINUE_PATH, async (c) => {
    sealed(c);
    const form = await c.req.parseBody();
    const asked = askedOf(form, builds);
    if (asked === null) return notAsked(c);
    const me = c.get("signedIn");
    if (me === null) return signInFirst(c, CONTINUE_PATH, asked);
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const code = await issueSignInCode(deps.storage, {
      personId: me.personId,
      challenge: asked.challenge,
      now: deps.now(),
    });
    return c.redirect(`${APP_SIGN_IN_LINKS[asked.build]}?code=${code}`, 303);
  });

  app.post(SESSION_PATH, limited(CODE_BODY_LIMIT), async (c) => {
    sealed(c);
    const type = (c.req.header("Content-Type") ?? "").split(";")[0]?.trim().toLowerCase();
    if (type !== "application/json") return refuse(c, 422, "body");
    const body = sessionRequestSchema.safeParse(await jsonOf(c));
    if (!body.success) return refuse(c, 422, "body");
    const shown = { ...body.data, now: deps.now() };
    // Room first, so that a full app can sign out of one and use the same code.
    const personId = await peekSignIn(deps.storage, shown);
    if (personId === null) return refuse(c, 400, "code");
    if (!roomFor(c, personId)) return refuse(c, 409, "full");
    if ((await takeSignIn(deps.storage, shown)) === null) return refuse(c, 400, "code");
    if (!(await signInAs(c, deps, personId, "app"))) return refuse(c, 409, "full");
    return c.json({ signedIn: true });
  });
}
