// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Hono } from "hono";
import { type ConnectedPhone, disconnectSignedOut } from "../../app-api/device.js";
import { dropWaitingSignIns, signOutElsewhere } from "../../app-api/sign-in.js";
import {
  listSessions,
  revokeSessionById,
  type SessionSummary,
  type SessionVia,
} from "../../people/session.js";
import { ACCOUNT_PATH, type Html, html, SIGN_OUT_PATH } from "../layout.js";
import {
  type AppEnv,
  rejectedPage,
  requireSignedIn,
  type SessionDeps,
  type SignedIn,
  verifyFormCsrf,
} from "../session.js";

// Where you're signed in (DESIGN §10 rc60), on the account page: each place, when it began and
// how, and Sign out beside it.
//
//   POST /account/sign-out         one of your own sessions ends, wherever it is
//   POST /account/sign-out-others  every one but this, and the phones with them
//
// The session you are looking from signs out as the header's button does (routes/auth.ts), which
// also clears what this device kept.

export const SIGN_OUT_ELSEWHERE_PATH = `${ACCOUNT_PATH}/sign-out`;
export const SIGN_OUT_OTHERS_PATH = `${ACCOUNT_PATH}/sign-out-others`;

/** How each session was made (rc42, rc60), as the list says it. */
const MADE_BY: Record<SessionVia, string> = {
  magic: "by an emailed sign-in link",
  google: "with Google",
  invite: "by a group invite",
  setup: "by the setup link",
  console: "by a sign-in link from whoever runs this instance",
  device: "by Sign in on another device",
  app: "in the WhenDoWe app, by Continue in the app",
};

/** Where you're signed in: when each began and how, this browser marked. */
export async function sessionsSection(
  deps: SessionDeps,
  me: SignedIn,
  phones: readonly ConnectedPhone[],
): Promise<Html> {
  const sessions = await listSessions(deps.storage, me.personId, deps.now());
  const row = (s: SessionSummary) => {
    const here = s.id === me.sessionId;
    const since = `${s.createdAt.slice(0, 16).replace("T", " ")} UTC`;
    return html`<li>Since ${since}, ${s.via === null ? "how isn't recorded" : MADE_BY[s.via]}${here ? html` <strong>· this browser</strong>` : ""} <form method="post" action="${here ? SIGN_OUT_PATH : SIGN_OUT_ELSEWHERE_PATH}" style="display:inline">
  <input type="hidden" name="csrf" value="${me.csrfToken}" />
  <input type="hidden" name="session" value="${s.id}" />
  <button type="submit">Sign out<span class="wd-sr"> the one since ${since}</span></button></form></li>`;
  };
  return html`<h2 id="signed-in">Where you're signed in</h2>
<ul>${sessions.map(row)}</ul>${sessions.length > 1 || phones.length > 0 ? othersForm(me.csrfToken, phones.length > 0) : ""}`;
}

/** For someone who thinks another person is signed in as them: one button for all of it. */
const othersForm = (csrf: string, phones: boolean): Html => html`
<form method="post" action="${SIGN_OUT_OTHERS_PATH}">
  <input type="hidden" name="csrf" value="${csrf}" />
  <p><button type="submit">Sign out everywhere else</button> <span class="muted">You stay signed in here.${phones ? " Your other connected phones are disconnected too." : ""}</span></p>
</form>`;

export function registerSessionRoutes(app: Hono<AppEnv>, deps: SessionDeps): void {
  app.post(SIGN_OUT_ELSEWHERE_PATH, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    // Never this one: its own button is the header's Sign out. One already over, or somebody
    // else's, changes nothing, and the list says so.
    if (typeof form.session === "string" && form.session !== me.sessionId) {
      await revokeSessionById(deps.storage, me.personId, form.session, deps.now());
      await dropWaitingSignIns(deps.storage, [me.personId], deps.now());
      // The app signed out from here: its calendar on that phone goes with it.
      await disconnectSignedOut(deps.storage, {
        personId: me.personId,
        sessionId: form.session,
        now: deps.now(),
      });
    }
    return c.redirect(`${ACCOUNT_PATH}#signed-in`, 303);
  });

  app.post(SIGN_OUT_OTHERS_PATH, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    await signOutElsewhere(deps.storage, {
      personId: me.personId,
      sessionId: me.sessionId,
      now: deps.now(),
    });
    return c.redirect(`${ACCOUNT_PATH}#signed-in`, 303);
  });
}
