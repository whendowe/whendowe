// SPDX-License-Identifier: AGPL-3.0-or-later

import { Hono } from "hono";
import type { PublicGet } from "../following/fetch.js";
import type { HeldRunners } from "../held.js";
import { grantPlace } from "../oauth/grant-place.js";
import { revokeGoogleGrant } from "../oauth/token-exchange.js";
import { DEFAULT_LIMITS } from "../people/limits.js";
import { findPersonById } from "../people/person.js";
import type { CalendarGrants } from "../privacy/erasure.js";
import { suppressingMailPort } from "../privacy/suppression.js";
import { reconnectMailPass } from "../reconcile/tick.js";
import { formLimit } from "./body-limit.js";
import { securityHeaders } from "./csp.js";
import { failedPage, missingPage } from "./failed-page.js";
import { ACCOUNT_PATH, html, SWITCH_PATH } from "./layout.js";
import { privacyLink } from "./privacy-link.js";
import { DELETE_ACCOUNT_PATH, registerAccountRoutes } from "./routes/account.js";
import { registerAppApiRoutes } from "./routes/app-api.js";
import { registerAppConnectRoutes } from "./routes/app-connect.js";
import { registerAppContinueRoutes } from "./routes/app-continue.js";
import { keepCopy, registerAppShellRoutes } from "./routes/app-shell.js";
import { registerAskRoutes } from "./routes/ask.js";
import { type AuthDeps, registerAuthRoutes, SIGN_IN_PATH } from "./routes/auth.js";
import { registerDirectoryRoutes } from "./routes/directory.js";
import {
  EVENTS_PATH,
  googleNoticeRunner,
  NEW_IN_WHATS_ON,
  registerEventRoutes,
} from "./routes/events.js";
import { registerFeedRoutes } from "./routes/feeds.js";
import { FOLLOWING_PATH, registerFollowingRoutes } from "./routes/following.js";
import { registerFontRoutes } from "./routes/fonts.js";
import { registerGroupRemoveRoutes } from "./routes/group-remove.js";
import { GROUPS_PATH, registerGroupRoutes } from "./routes/groups.js";
import { homeList, homeViewOf, registerHomeRoutes, showOf } from "./routes/home.js";
import { registerHookRoutes } from "./routes/hooks.js";
import {
  deleteMadeCalendar,
  googleBusySource,
  googleSection,
  type OAuthRouteDeps,
  registerOAuthRoutes,
} from "./routes/oauth.js";
import { registerOperatorRoutes } from "./routes/operator.js";
import { registerOrganizeRoutes } from "./routes/organize.js";
import { registerPictureRoutes } from "./routes/picture.js";
import { chooseRunner, registerPlanRoutes, voteLinksRunner } from "./routes/plans.js";
import { registerProblemRoutes } from "./routes/problem.js";
import { registerRespondRoutes, VOTE_PATH, waitingMarkup } from "./routes/respond.js";
import { registerSaveRoutes } from "./routes/save.js";
import { registerSessionRoutes } from "./routes/sessions.js";
import { ownerNotice, registerSetupRoutes } from "./routes/setup.js";
import { registerShareRoutes, SHARE_PATH } from "./routes/share.js";
import { registerWhatsOnRoutes } from "./routes/whats-on.js";
import { type AppEnv, page, sessionMiddleware } from "./session.js";
import { stepMarks } from "./steps.js";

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
  /** rc77: which version runs, for the log line of a page that failed. */
  readonly version?: string | undefined;
}

/** Someone with no handle shows as "Guest …" to everyone: ask them, once, on home (§10 rc21). */
async function nameNudge(auth: AuthDeps, personId: string) {
  const person = await findPersonById(auth.storage, personId);
  return person?.displayName === null
    ? html`<p class="wd-nudge"><strong>Choose the name people see.</strong> Until you do, others see you as a guest, or by the name someone added you under. <a href="${ACCOUNT_PATH}">Choose a name</a></p>`
    : "";
}

/**
 * A person's Google grants, for erasure: revoked before their tokens are deleted (§10 rc21),
 * tried again for a day while Google can't be asked (rc79), and the calendar WhenDoWe made deleted if asked (rc40); undefined on an
 * instance with no Google credentials. Shared by the delete routes and the cron's purge pass.
 */
export function calendarGrants(oauth: OAuthRouteDeps | undefined): CalendarGrants | undefined {
  if (oauth === undefined) return undefined;
  return {
    revoke: async (connections) => {
      for (const conn of connections) {
        const token = await oauth.cipher.decrypt(
          conn.refreshTokenEnc,
          grantPlace(conn.ownerId, "refresh"),
        );
        // Told and tried again by the erasure, which waits for it (erasure.ts).
        if (!(await revokeGoogleGrant(token, oauth.fetchImpl)))
          throw new Error("google_grant_not_revoked");
      }
    },
    deleteMadeCalendar: (personId) => deleteMadeCalendar(oauth, personId),
  };
}

/**
 * Every send passes the opt-out seam (rc24), and every account has its limits (rc80): applied
 * here, so no route or pass can bypass them.
 */
function withOptOut(auth: AuthDeps): AuthDeps {
  return {
    ...auth,
    limits: auth.limits ?? DEFAULT_LIMITS,
    mail: suppressingMailPort(auth.mail, auth.storage, {
      publicBaseUrl: auth.publicBaseUrl,
      now: auth.now,
      privacyUrl: auth.privacyUrl,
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
    remind: voteLinksRunner(deps, true),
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
  // rc77: a page that fails says so, with a code that is in the log.
  app.onError(
    failedPage({
      now: auth?.now ?? (() => new Date().toISOString()),
      version: options.version,
      ...(auth === undefined ? {} : { report: { cipher: auth.feedCipher } }),
    }),
  );
  app.notFound(missingPage);
  // First, so every response — errors and redirects included — carries them (§13 rc21).
  app.use(securityHeaders());
  // rc77 B3: every page says which kind it is and how it was answered, for the steps in its tab.
  app.use(stepMarks());
  // Every page ends with a link to what this instance does with people's data, if it says.
  if (auth?.privacyUrl !== undefined) app.use(privacyLink(auth.privacyUrl));
  // How much a request may send, ahead of anything that reads one.
  app.use(formLimit());
  // rc64: the self-hosted font, ahead of the session — a font request reads no cookie or storage.
  registerFontRoutes(app);
  // rc66: the manifest, the icons, the service worker and its offline page; no cookie either.
  registerAppShellRoutes(app, { paths: [VOTE_PATH, SHARE_PATH], markup: waitingMarkup() }, [
    SWITCH_PATH,
    DELETE_ACCOUNT_PATH,
  ]);

  // rc68: pictures by their random id, ahead of the session too: one read, no cookie.
  if (auth !== undefined) registerPictureRoutes(app, auth.storage);
  // rc74: the phone app's own part, ahead of the session too: a key of its own, never a cookie.
  if (auth !== undefined) registerAppApiRoutes(app, auth);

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
    // rc62: signed out, home says what WhenDoWe is in one line and offers Sign in. Google
    // Calendar is on the account page, and its reconnect banner on every page (rc40).
    const account =
      auth === undefined
        ? html`<p class="muted">Sign-in is not configured on this instance.</p>`
        : html`<p><a href="${SIGN_IN_PATH}">Sign in</a></p>`;
    const view = {
      show: showOf(c.req.query("show")),
      clashes: c.req.query("clashes") === "1",
      known: c.req.query("known") === "1",
      around: c.req.query("around") === "1",
      google: oauth !== undefined,
      went: c.req.query("went") ?? null,
      deleted: c.req.query("deleted") ?? null,
      // rc72: the calendar beside the list (rc76: or the year), what it shows, and the day picked.
      view: homeViewOf(c.req.query("view")),
      m: c.req.query("m") ?? null,
      day: c.req.query("day") ?? null,
      // rc79: its hours, from the day asked for, and an empty one tapped.
      hours: c.req.query("hours") ?? null,
      at: c.req.query("at") ?? null,
      more: c.req.query("more") ?? null,
    };
    // rc66 P2: a signed-in home is kept on the phone for reading offline; signed out, it isn't.
    if (signedIn !== null && auth !== undefined) keepCopy(c);
    return c.html(
      page(
        c,
        signedIn === null ? "Home" : view.show === "on" ? "What's on" : "Your events",
        signedIn === null || auth === undefined
          ? html`${noOwner === undefined ? "" : await noOwner()}<h1>WhenDoWe</h1>
<p>Agree on a date with the people you do things with, without anyone installing anything.</p>
${account}`
          : html`${await nameNudge(auth, signedIn.personId)}${await homeList(auth, signedIn, view)}
<p class="muted"><a href="${view.show === "on" ? NEW_IN_WHATS_ON : `${EVENTS_PATH}/new`}">New event</a></p>
<p><a href="${GROUPS_PATH}">Your groups</a> · <a href="${FOLLOWING_PATH}">Calendars you follow</a></p>`,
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
    registerSessionRoutes(app, auth);
    registerAccountRoutes(app, auth, {
      calendars: calendarGrants(oauth),
      ...(oauth === undefined
        ? {}
        : { google: (me) => googleSection(oauth.storage, auth.capabilities, me) }),
    });
    registerAppConnectRoutes(app, auth);
    registerAppContinueRoutes(app, auth);
    registerGroupRoutes(app, auth);
    registerGroupRemoveRoutes(app, auth);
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
    registerOperatorRoutes(app, auth, { google: oauth !== undefined });
    registerWhatsOnRoutes(app, auth);
    registerSaveRoutes(app, auth);
    registerFollowingRoutes(app, {
      ...auth,
      ...(options.publicGet === undefined ? {} : { publicGet: options.publicGet }),
    });
    registerDirectoryRoutes(app, {
      ...auth,
      ...(options.publicGet === undefined ? {} : { publicGet: options.publicGet }),
    });
    registerOrganizeRoutes(app, auth);
    registerProblemRoutes(app, auth, { version: options.version ?? "unknown" });
  }
  if (oauth !== undefined) registerOAuthRoutes(app, oauth, auth);
  if (oauth !== undefined && options.poke !== undefined)
    registerHookRoutes(app, { storage: oauth.storage, poke: options.poke });

  return app;
}
