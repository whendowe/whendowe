// SPDX-License-Identifier: AGPL-3.0-or-later

import { Hono } from "hono";
import type { PublicGet } from "../following/fetch.js";
import type { HeldRunners } from "../held.js";
import { revokeGoogleGrant } from "../oauth/token-exchange.js";
import { UNAVAILABLE } from "../people/capability.js";
import { findPersonById } from "../people/person.js";
import type { CalendarGrants } from "../privacy/erasure.js";
import { suppressingMailPort } from "../privacy/suppression.js";
import { reconnectMailPass } from "../reconcile/tick.js";
import { securityHeaders } from "./csp.js";
import { ACCOUNT_PATH, html } from "./layout.js";
import { registerAccountRoutes } from "./routes/account.js";
import { registerAskRoutes } from "./routes/ask.js";
import { type AuthDeps, registerAuthRoutes, SIGN_IN_PATH } from "./routes/auth.js";
import { EVENTS_PATH, googleNoticeRunner, registerEventRoutes } from "./routes/events.js";
import { registerFeedRoutes } from "./routes/feeds.js";
import { FOLLOWING_PATH, registerFollowingRoutes } from "./routes/following.js";
import { GROUPS_PATH, registerGroupRoutes } from "./routes/groups.js";
import { homeList, registerHomeRoutes, showOf } from "./routes/home.js";
import { registerHookRoutes } from "./routes/hooks.js";
import {
  BUSY_PATH,
  CONNECT_PATH,
  DISCONNECT_PATH,
  deleteMadeCalendar,
  googleBusySource,
  googleConnectionOf,
  maySync,
  type OAuthRouteDeps,
  registerOAuthRoutes,
} from "./routes/oauth.js";
import { registerOperatorRoutes } from "./routes/operator.js";
import { chooseRunner, registerPlanRoutes, voteLinksRunner } from "./routes/plans.js";
import { registerRespondRoutes } from "./routes/respond.js";
import { ownerNotice, registerSetupRoutes } from "./routes/setup.js";
import { registerShareRoutes } from "./routes/share.js";
import { registerWhatsOnRoutes } from "./routes/whats-on.js";
import { type AppEnv, page, sessionMiddleware } from "./session.js";

// The Hono app is shared verbatim by both deployments (DESIGN.md §6): workerd mounts
// it in deploy/cloudflare/worker.ts, Node in deploy/node/server.ts. Pages render
// through src/web/layout.ts, whose `html` tag escapes every interpolation (§13).

export interface AppOptions {
  /** People, sign-in and sessions. Absent only for the bare hello page (M0 proof, tests). */
  readonly auth?: AuthDeps;
  /** Google connect flow; absent on an instance with no Google credentials. */
  readonly oauth?: OAuthRouteDeps;
  /**
   * rc53: Google's push notifications ask for a connection to be read. Each deployment says how
   * (the connection's Durable Object, or the Node loop); absent, there is no endpoint.
   */
  readonly poke?: (connectionId: string) => Promise<void>;
  /**
   * rc56/rc57: the deployment's safe GET for followed calendars, so following a link fetches it
   * at once; absent, a new follow is read in the six-hourly pass.
   */
  readonly publicGet?: PublicGet;
}

/** Someone with no handle shows as "Guest …" to everyone: ask them, once, on home (§10 rc21). */
async function nameNudge(auth: AuthDeps, personId: string) {
  const person = await findPersonById(auth.storage, personId);
  return person?.displayName === null
    ? html`<p class="wd-nudge"><strong>Choose the name people see.</strong> Until you do, others see you as a guest, never your email address. <a href="${ACCOUNT_PATH}">Choose a name</a></p>`
    : "";
}

/**
 * A person's Google grants, for erasure: revoked before their tokens are deleted (§10 rc21),
 * best effort, and the calendar WhenDoWe made deleted if asked (rc40); undefined on an
 * instance with no Google credentials. Shared by the delete routes and the cron's purge pass.
 */
export function calendarGrants(oauth: OAuthRouteDeps | undefined): CalendarGrants | undefined {
  if (oauth === undefined) return undefined;
  return {
    revoke: async (connections) => {
      for (const conn of connections) {
        const token = await oauth.cipher.decrypt(conn.refreshTokenEnc);
        await revokeGoogleGrant(token, oauth.fetchImpl);
      }
    },
    deleteMadeCalendar: (personId) => deleteMadeCalendar(oauth, personId),
  };
}

/** Every send passes the opt-out seam (rc24): applied here, so no route or pass can bypass it. */
function withOptOut(auth: AuthDeps): AuthDeps {
  return {
    ...auth,
    mail: suppressingMailPort(auth.mail, auth.storage, {
      publicBaseUrl: auth.publicBaseUrl,
      now: auth.now,
    }),
  };
}

/**
 * rc46: what the scheduled pass runs for each held kind, with the same mail seam as the app.
 * Built once by each deployment beside the app.
 */
export function heldRunners(auth: AuthDeps): HeldRunners {
  const deps = withOptOut(auth);
  return {
    vote_links: voteLinksRunner(deps),
    choose: chooseRunner(deps),
    google_notice: googleNoticeRunner(deps),
  };
}

/**
 * The minute's "Reconnect Google Calendar" emails (rc40), for both targets' pass: through the
 * same mail as every other send, so the cap and the opt-out wrapper see it.
 */
export function reconnectMailer(
  auth: AuthDeps,
): (at: string) => Promise<{ readonly sent: number; readonly failed: number }> {
  const deps = withOptOut(auth);
  return (at) =>
    reconnectMailPass(deps.storage, deps.mail, { now: at, publicBaseUrl: deps.publicBaseUrl });
}

export function createApp(options: AppOptions = {}): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const { oauth } = options;
  const auth = options.auth === undefined ? undefined : withOptOut(options.auth);
  // First, so every response — errors and redirects included — carries them (§13 rc21).
  app.use(securityHeaders());

  if (auth === undefined) {
    app.use(async (c, next) => {
      c.set("signedIn", null);
      c.set("accounts", []);
      await next();
    });
  } else {
    app.use(sessionMiddleware(auth));
  }

  // rc60: an instance with no operator says so to signed-out visitors, on home and sign-in.
  const noOwner = auth === undefined ? undefined : ownerNotice(auth);

  app.get("/", async (c) => {
    const signedIn = c.get("signedIn");
    // Who is signed in, and the menu, are in every page's header (layout.ts, rc18).
    const account =
      signedIn !== null
        ? ""
        : auth === undefined
          ? html`<p class="muted">Sign-in is not configured on this instance.</p>`
          : html`<p><a href="${SIGN_IN_PATH}">Sign in</a></p>`;
    // POST, not a link: starting a flow sets state, and a GET would let any page
    // trigger it with an <img> tag.
    // Connecting a calendar needs a person to own it (MVP-1 E), so the button only
    // appears signed in, and carries that session's CSRF token.
    // One Google connection per account (rc40): once connected, this says where, and
    // offers the button again only to reconnect a grant Google stopped honouring.
    const connection =
      oauth === undefined || signedIn === null
        ? null
        : await googleConnectionOf(oauth.storage, signedIn.personId);
    // Without `calendar_sync` (rc43) the button shows disabled with its line, and a
    // connection already made says why its copies are no longer updated.
    const allowed =
      oauth === undefined || signedIn === null
        ? true
        : await maySync(oauth.storage, auth?.capabilities, signedIn.personId);
    const unavailable = html`<span class="muted">${UNAVAILABLE.calendar_sync}</span>`;
    const button = (label: string) =>
      signedIn === null
        ? ""
        : allowed
          ? html`<form method="post" action="${CONNECT_PATH}">
  <input type="hidden" name="csrf" value="${signedIn.csrfToken}" />
  <button type="submit">${label}</button>
</form>`
          : html`<p><button type="button" disabled>${label}</button> ${unavailable}</p>`;
    // A link to a page that asks (rc40); disconnecting works with or without calendar_sync.
    const disconnect = html`<a href="${DISCONNECT_PATH}">Disconnect</a>`;
    const connect =
      oauth === undefined
        ? html`<p class="muted">Google credentials are not configured on this instance.</p>`
        : connection === null
          ? button("Connect Google Calendar")
          : connection.status === "disconnected"
            ? html`<p class="muted">Disconnecting Google Calendar: removing your WhenDoWe events from it.</p>`
            : connection.status === "auth_error"
              ? // The Reconnect button is the banner every page shows (rc40), this one included.
                html`<p>Google stopped accepting WhenDoWe's access to <strong>${connection.accountEmail}</strong>. ${disconnect}</p>`
              : allowed
                ? html`<p class="muted">Google Calendar connected: ${connection.accountEmail}. <a href="${BUSY_PATH}">Choose whose busy times count</a> · ${disconnect}</p>`
                : html`<p class="muted">Google Calendar connected: ${connection.accountEmail}. The events already there stay, and are no longer updated. ${UNAVAILABLE.calendar_sync} ${disconnect}</p>`;
    const view = {
      show: showOf(c.req.query("show")),
      clashes: c.req.query("clashes") === "1",
      google: oauth !== undefined,
      went: c.req.query("went") ?? null,
    };
    return c.html(
      page(
        c,
        signedIn === null ? "Home" : view.show === "on" ? "What's on" : "Your events",
        signedIn === null || auth === undefined
          ? html`${noOwner === undefined ? "" : await noOwner()}${account}
<h1>WhenDoWe</h1>
<p>One canonical event, projected into many calendars — with attribution.</p>
<p class="muted">Milestone: MVP-1 — People</p>
${connect}`
          : html`${await nameNudge(auth, signedIn.personId)}${await homeList(auth, signedIn, view)}
<p class="muted"><a href="${EVENTS_PATH}/new">New repeating event</a></p>
<p><a href="${GROUPS_PATH}">Your groups</a> · <a href="${FOLLOWING_PATH}">Calendars you follow</a></p>
${connect}`,
      ),
    );
  });

  app.get("/healthz", (c) => c.json({ ok: true }));

  if (auth !== undefined) {
    registerAuthRoutes(app, auth, {
      google: oauth !== undefined,
      ...(noOwner === undefined ? {} : { ownerNotice: noOwner }),
    });
    registerSetupRoutes(app, auth);
    registerAccountRoutes(app, auth, { calendars: calendarGrants(oauth) });
    registerGroupRoutes(app, auth);
    registerEventRoutes(app, auth);
    registerHomeRoutes(app);
    registerPlanRoutes(app, auth);
    registerAskRoutes(app, auth);
    registerRespondRoutes(app, auth);
    registerShareRoutes(app, auth);
    registerFeedRoutes(app, {
      ...auth,
      ...(oauth === undefined ? {} : { googleBusy: googleBusySource(oauth, auth.capabilities) }),
    });
    registerOperatorRoutes(app, auth);
    registerWhatsOnRoutes(app, auth);
    registerFollowingRoutes(app, {
      ...auth,
      ...(options.publicGet === undefined ? {} : { publicGet: options.publicGet }),
    });
  }
  if (oauth !== undefined) registerOAuthRoutes(app, oauth, auth);
  if (oauth !== undefined && options.poke !== undefined)
    registerHookRoutes(app, { storage: oauth.storage, poke: options.poke });

  return app;
}
