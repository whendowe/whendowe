// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Context, Hono } from "hono";
import { z } from "zod";
import { failureKind } from "../../apart.js";
import { disconnectSignedOut } from "../../app-api/device.js";
import { dropWaitingSignIns } from "../../app-api/sign-in.js";
import type { TokenCipher } from "../../crypto/tokens.js";
import type { StoragePort } from "../../db/port.js";
import { MailCapReachedError } from "../../mail/capped.js";
import { type MailPort, mailText } from "../../mail/port.js";
import { signOutActive, switchTo } from "../../people/accounts.js";
import type { CapabilityConfig } from "../../people/capability.js";
import type { AccountLimits } from "../../people/limits.js";
import {
  consumeLoginLink,
  issueLoginToken,
  LOGIN_TOKEN_TTL_MS,
  peekLoginLink,
} from "../../people/login.js";
import { findOrCreatePerson, findPersonByEmail, normalizeEmail } from "../../people/person.js";
import { revokeSession } from "../../people/session.js";
import type { InvitedOnly } from "../../people/sign-up.js";
import { type GuestToMove, guestToMove, moveGuest } from "../../plans/share.js";
import {
  type Html,
  html,
  PLANS_PATH,
  SIGN_OUT_ALL_PATH,
  SIGN_OUT_PATH,
  SWITCH_PATH,
} from "../layout.js";
import { askHere, fromOurPage, pageMark } from "../page-mark.js";
import {
  type AppEnv,
  page,
  rejectedPage,
  roomFor,
  signInAs,
  verifyFormCsrf,
  writeAccountsCookie,
} from "../session.js";
import { clearThisDevice } from "./app-shell.js";

// Magic-link sign-in (MVP-1 slice C). Sign-up and sign-in are one flow.
//
//   GET  /auth/sign-in   form: your email; ?next=/path is where it lands after (rc51)
//   POST /auth/sign-in   issue a link, email it, "check your inbox"
//   GET  /auth/confirm   "Sign in as ann@…? [Continue]" — reads, never consumes
//   POST /auth/confirm   consume the link, create the person if new, start a session;
//                        a link from Confirm with email also moves the guest (rc30), when
//                        that button is the one pressed: whoever typed the address may not
//                        be its owner, so the page names the guest and the question
//   POST /auth/sign-out      sign out of the active account; the next becomes active
//   POST /auth/sign-out-all  sign out of every account on this browser
//   POST /auth/switch        make another of this browser's accounts active
//
// "Sign in with Google" (DESIGN §13 rc20) starts and ends in routes/oauth.ts, and ends
// exactly where confirming a link does: the same person, added the same way.
//
// A browser holds up to four accounts (DESIGN §13 rc18). Signing in while signed in
// adds one; switching only reorders the cookie and writes nothing to storage. The
// three POSTs above are CSRF-checked against the active account.
//
// Security notes, each with a test:
// - The emailed link is built from PUBLIC_BASE_URL, NEVER from the request's Host
//   header. Otherwise a forged Host makes the app email someone's real login link
//   pointing at an attacker's domain (host-header injection → account takeover).
// - GET confirm never consumes: mail scanners open links automatically (§13 "GET
//   never mutates"). It names the account, and POST confirm takes the form only from
//   that page (page-mark.ts), so no other site can sign a browser in unasked.
// - The token is in the query string. §13 forbids LOGGING query strings and nothing
//   here logs them; exposure to intermediate logs is bounded by single use + 15 min.
//   Token-bearing responses send no-referrer and no-store.
// - Requesting a link for an address says the same thing whether or not an account
//   exists for it (none exist until a link is consumed), so it reveals nothing.
// - `next` is a path on this site or it is home (backTo), checked when the form is sent
//   and again when the link is used: an open redirect after sign-in would make our own
//   sign-in page the start of a phishing flow. It is kept with the token, not in the link.

export const SIGN_IN_PATH = "/auth/sign-in";
export const CONFIRM_PATH = "/auth/confirm";
/** Sign in with Google (§13 rc20); the flow itself lives with the OAuth routes. */
export const GOOGLE_SIGN_IN_PATH = "/oauth/google/sign-in";
export { SIGN_OUT_ALL_PATH, SIGN_OUT_PATH, SWITCH_PATH };

export interface AuthDeps {
  readonly storage: StoragePort;
  /** Always the capped port (src/mail/capped.ts); never a bare provider. */
  readonly mail: MailPort;
  /** Absolute origin links are built from, e.g. https://whendowe.org. Never the Host header. */
  readonly publicBaseUrl: string;
  readonly secureCookies: boolean;
  readonly now: () => string;
  /**
   * The token cipher, for calendar feed links (§10 rc34): they are kept encrypted so their
   * owner can be shown them again. Absent on an instance with no TOKEN_ENCRYPTION_KEY,
   * which then offers no feeds.
   */
  readonly feedCipher?: TokenCipher;
  /** Capabilities (rc43): absent means everyone has everything, and no operators. */
  readonly capabilities?: CapabilityConfig;
  /** rc80: SIGN_UP, who can make an account; absent, anyone. */
  readonly signUp?: "open" | "invited";
  /** rc80: what one account can make in a day, and follow at once; absent: the defaults. */
  readonly limits?: AccountLimits;
  /** rc68: how many pictures an account keeps, its own and its groups'; absent: the default. */
  readonly picturesPerAccount?: number;
  /** rc84: how many pictures on top of events an account has uploaded; absent: the default. */
  readonly eventPicturesPerAccount?: number;
  /** rc71: INSTANCE_CONTACT, an email address or an https link; absent, none is named. */
  readonly contact?: string;
  /** PRIVACY_URL, the page on what this instance does with people's data; absent, none is linked. */
  readonly privacyUrl?: string;
  /** rc74: APP_TEST_BUILDS, whether test builds of the phone app are let in; absent, they aren't. */
  readonly appTestBuilds?: boolean;
  /**
   * rc60: this instance sends no email (MAIL_PROVIDER=disabled), so no page offers to email
   * anything and every link that would have been emailed is copied instead. Absent: it does.
   */
  readonly noMail?: boolean;
  /**
   * rc60: the instance was just claimed by its setup link. Node removes SETUP_LINK_FILE here;
   * absent, nothing else happens.
   */
  readonly onClaimed?: () => Promise<void>;
}

/** Said on every way in to an instance where only invited people make accounts (rc80). */
export const INVITED_INSTANCE = "This instance is for people someone here has added.";

/** Whether only named addresses may sign in, and who the operators are (rc80); else undefined. */
export function invitedOnlyOf(
  deps: Pick<AuthDeps, "signUp" | "capabilities">,
): InvitedOnly | undefined {
  return deps.signUp === "invited" ? { operators: deps.capabilities?.operators ?? [] } : undefined;
}

const tokenSchema = z.string().min(1).max(256);

function sensitive(c: Context): void {
  // Pages carrying or consuming a login token: keep the token out of Referer headers
  // and out of every cache.
  c.header("Referrer-Policy", "no-referrer");
  c.header("Cache-Control", "no-store");
}

export interface SignInOptions {
  /** Offer "Sign in with Google": the instance has Google credentials. */
  readonly google: boolean;
  /** rc60: "This instance has no owner yet", while it has none (routes/setup.ts). */
  readonly ownerNotice?: () => Promise<Html | string>;
}

/**
 * rc60: the ways in on an instance that sends no email, in place of the email form. Each is a
 * link someone already in hands over; none is a form here.
 */
function waysIn(signedInAs: string | null): Html {
  return html`<h1>${signedInAs === null ? "Sign in" : "Add another account"}</h1>
<p>This instance doesn't send email, so signing in is by a link someone gives you:</p>
<ul>
  <li><strong>Invited to a group?</strong> Ask whoever invited you for a new invite link.</li>
  <li><strong>Signed in on another device?</strong> Open your account page there and use <em>Sign in on another device</em>.</li>
  <li><strong>Otherwise</strong>, ask whoever runs this instance for a sign-in link.</li>
</ul>`;
}

/** The form; signed in, it adds another account rather than replacing this one. */
function signInForm(
  email: string,
  error: string | null,
  signedInAs: string | null,
  options: SignInOptions & { readonly noMail: boolean; readonly invited: boolean },
  next: string,
) {
  // Home is where every sign-in lands anyway: no field for it.
  const nextField = next === "/" ? "" : html`<input type="hidden" name="next" value="${next}" />`;
  const google = options.google
    ? html`<form method="post" action="${GOOGLE_SIGN_IN_PATH}">
  ${nextField}
  <p><button type="submit">Sign in with Google</button></p>
</form>`
    : "";
  if (options.noMail)
    return html`${waysIn(signedInAs)}${options.google ? html`<p class="muted">or</p>${google}` : ""}`;
  return html`${
    signedInAs === null
      ? html`<h1>Sign in</h1>
<p class="muted">${options.invited ? `${INVITED_INSTANCE} If that's you, we'll email you a link. No password.` : "We'll email you a link. No password, and no account to create first."}</p>`
      : html`<h1>Add another account</h1>
<p class="muted">You stay signed in as ${signedInAs}. Once you open the link we email, you can switch between the two from the menu at the top.</p>`
  }
${error === null ? "" : html`<p class="error">${error}</p>`}
<form method="post" action="${SIGN_IN_PATH}">
  ${nextField}
  <label for="email">Email address</label>
  <input id="email" name="email" type="email" autocomplete="email" required value="${email}" />
  <p><button class="primary" type="submit">Email me a sign-in link</button></p>
</form>
${
  options.google
    ? html`<p class="muted">or</p>
${google}`
    : ""
}`;
}

/** A browser already holds four accounts (§13 rc18); shared with Google sign-in. */
export function tooManyAccounts(c: Context<AppEnv>) {
  return c.html(
    page(
      c,
      "Too many accounts",
      html`<h1>Four accounts are already signed in here</h1>
<p>That is the most one browser holds. Sign out of one from the menu at the top, then add this one.</p>`,
    ),
    409,
  );
}

function expiredPage(c: Context<AppEnv>) {
  return page(
    c,
    "Link expired",
    html`<h1>This link has expired or was already used</h1>
<p>Sign-in links work once and last ${LOGIN_TOKEN_TTL_MS / 60_000} minutes.</p>
<p><a href="${SIGN_IN_PATH}">Get a new link</a></p>`,
  );
}

/** `no_mail` (rc60): the instance sends no email, so no link was made. */
export type SendResult = "sent" | "rate_limited" | "capped" | "failed" | "no_mail";

/** Start it once the answer is on its way, so that how long the answer took says nothing of it. */
function afterAnswering(c: Context<AppEnv>, work: () => Promise<void>): void {
  const done = new Promise<void>((begin) => setTimeout(begin, 0)).then(work).catch((error) => {
    console.error(JSON.stringify({ reason: "sign_in_link_failed", error: failureKind(error) }));
  });
  try {
    c.executionCtx.waitUntil(done);
  } catch {
    // Node has no execution context, and finishes it by itself.
  }
}

/**
 * Issue a sign-in link for an address and email it. With a guest (rc30), the link's page
 * offers that guest's answers to the address: Confirm with email on a shared link. The mail
 * says so without the guest's name, which anyone may have typed.
 * With `next` (rc51), using it lands there; the caller has checked it with backTo.
 *
 * Where only invited people make accounts (rc80), an address nobody named gets nothing, and the
 * answer is as for too many links. A guest's address needs no naming: whoever shared the link
 * they answered by did that.
 */
export async function sendSignInLink(
  deps: Pick<
    AuthDeps,
    "storage" | "mail" | "publicBaseUrl" | "now" | "noMail" | "signUp" | "capabilities"
  >,
  email: string,
  carries: { readonly guestId?: string; readonly next?: string } = {},
): Promise<SendResult> {
  // Before a token exists: one nobody is sent would only wait to expire.
  if (deps.noMail === true) return "no_mail";
  const issued = await issueLoginToken(deps.storage, email, {
    now: deps.now(),
    guestId: carries.guestId,
    next: carries.next === "/" ? undefined : carries.next,
    invitedOnly: carries.guestId === undefined ? invitedOnlyOf(deps) : undefined,
  });
  if (!issued.ok) return "rate_limited";
  // From the configured origin — never c.req.url / Host (see the header comment).
  const link = new URL(CONFIRM_PATH, deps.publicBaseUrl);
  link.searchParams.set("t", issued.token);
  try {
    await deps.mail.send({
      to: email,
      subject: "Your WhenDoWe sign-in link",
      // Anyone can ask for one, signed in or not: it draws on the anonymous share.
      anonymous: true,
      // Asked for on our own form: no opt-out stops it (rc24).
      cause: { kind: "self" },
      text: mailText([
        "Sign in to WhenDoWe:",
        "",
        link.toString(),
        "",
        ...(carries.guestId === undefined
          ? []
          : [
              "It was asked for on a question's shared link, to confirm the answers given there. The page it opens says whose they are, and you choose whether they become yours.",
              "",
            ]),
        `The link works once and expires in ${LOGIN_TOKEN_TTL_MS / 60_000} minutes.`,
        "If you didn't ask for it, ignore this email — nothing happens unless the link is used.",
      ]),
    });
  } catch (error) {
    return error instanceof MailCapReachedError ? "capped" : "failed";
  }
  return "sent";
}

/**
 * sendSignInLink where only invited people make accounts (rc80): the page can't say how it went,
 * since that would tell who is here, so it isn't waited for and only the log says.
 */
export function sendUnsaid(
  c: Context<AppEnv>,
  deps: Parameters<typeof sendSignInLink>[0],
  email: string,
  carries: Parameters<typeof sendSignInLink>[2],
): void {
  afterAnswering(c, async () => {
    const sent = await sendSignInLink(deps, email, carries);
    if (sent === "capped" || sent === "failed")
      console.error(JSON.stringify({ reason: "sign_in_link_not_sent", why: sent }));
  });
}

/** The page for a link that wasn't sent, and why. */
export function notSent(c: Context<AppEnv>, why: Exclude<SendResult, "sent">) {
  if (why === "no_mail")
    return c.html(page(c, "Sign in", waysIn(c.get("signedIn")?.email ?? null)), 400);
  if (why === "rate_limited")
    return c.html(
      page(
        c,
        "Too many requests",
        html`<h1>Too many sign-in links</h1>
<p>Several links were already sent to this address in the last hour. Use the newest one, or try again in ${LOGIN_TOKEN_TTL_MS / 60_000} minutes.</p>`,
      ),
      429,
    );
  if (why === "capped")
    return c.html(
      page(
        c,
        "Can't send email",
        html`<h1>We can't send email right now</h1><p>Please try again later.</p>`,
      ),
      503,
    );
  return c.html(
    page(
      c,
      "Couldn't send",
      html`<h1>We couldn't send your link</h1><p>Please check the address and try again.</p>`,
    ),
    502,
  );
}

/** The link's button; with a guest's answers on offer (rc30), whose they are, and a choice. */
function confirmButtons(guest: GuestToMove | null): Html {
  if (guest === null) return html`<button type="submit">Continue</button>`;
  return html`<p>Someone answered as <strong>${guest.name}</strong> in <strong>${guest.question}</strong>, and asked for this link to confirm those answers. If that was you, ${
    guest.notesOnly
      ? "their notes become yours. The answers don't: there you take answers only from your own email."
      : "they become yours, with any notes. Where you both answered, the later answer is kept."
  }</p>
  <p><button class="primary" type="submit" name="move" value="1">Sign in, and make ${guest.name}'s ${guest.notesOnly ? "notes" : "answers"} mine</button></p>
  <p><button type="submit">Only sign in</button></p>`;
}

export function registerAuthRoutes(
  app: Hono<AppEnv>,
  deps: AuthDeps,
  given: SignInOptions = { google: false },
): void {
  // rc60: with no email, the page lists the ways in instead of the form.
  const invited = invitedOnlyOf(deps) !== undefined;
  const options = { ...given, noMail: deps.noMail === true, invited };
  app.get(SIGN_IN_PATH, async (c) => {
    if (!roomFor(c, null)) return tooManyAccounts(c);
    const next = backTo(c.req.query("next"));
    const notice = options.ownerNotice === undefined ? "" : await options.ownerNotice();
    return c.html(
      page(
        c,
        "Sign in",
        html`${notice}${signInForm("", null, c.get("signedIn")?.email ?? null, options, next)}`,
      ),
    );
  });

  app.post(SIGN_IN_PATH, async (c) => {
    const form = await c.req.parseBody();
    const raw = typeof form.email === "string" ? form.email : "";
    const next = backTo(form.next);

    let email: string;
    try {
      email = normalizeEmail(raw);
    } catch {
      return c.html(
        page(
          c,
          "Sign in",
          signInForm(
            raw.slice(0, 200),
            "That doesn't look like an email address.",
            c.get("signedIn")?.email ?? null,
            options,
            next,
          ),
        ),
        400,
      );
    }

    // rc80: the same for everyone, or the page would tell who is on this instance: whether the
    // address was named, had too many links, or met the mail cap. So nothing about it is looked
    // up before the answer, and what goes wrong is only in the log.
    if (invited && deps.noMail !== true) {
      sendUnsaid(c, deps, email, { next });
      return c.html(
        page(
          c,
          "Check your email",
          html`<h1>Check your email</h1>
<p>If someone here has added this address, a sign-in link is on its way.</p>
<p class="muted">It goes to <strong>${email}</strong>, works once and expires in ${LOGIN_TOKEN_TTL_MS / 60_000} minutes. If none comes, ask whoever you plan with to add that address, or try again in an hour.</p>`,
        ),
      );
    }

    const sent = await sendSignInLink(deps, email, { next });
    if (sent !== "sent") return notSent(c, sent);
    return c.html(
      page(
        c,
        "Check your email",
        html`<h1>Check your email</h1>
<p>We sent a sign-in link to <strong>${email}</strong>. It works once and expires in ${LOGIN_TOKEN_TTL_MS / 60_000} minutes.</p>`,
      ),
    );
  });

  app.get(CONFIRM_PATH, async (c) => {
    sensitive(c);
    const token = tokenSchema.safeParse(c.req.query("t"));
    const link = token.success
      ? await peekLoginLink(deps.storage, token.data, { now: deps.now() })
      : null;
    if (!token.success || link === null) return c.html(expiredPage(c), 400);
    const guest =
      link.guestId === null ? null : await guestToMove(deps.storage, link.guestId, link.email);
    return c.html(
      page(
        c,
        "Sign in",
        html`<h1>Sign in as ${link.email}?</h1>
<p class="muted">If that isn't you, close this page — nothing happens unless you continue.</p>
<form method="post" action="${CONFIRM_PATH}">
  <input type="hidden" name="t" value="${token.data}" />
  ${pageMark(c, deps.secureCookies)}
  ${confirmButtons(guest)}
</form>`,
      ),
    );
  });

  app.post(CONFIRM_PATH, async (c) => {
    sensitive(c);
    const form = await c.req.parseBody();
    const token = tokenSchema.safeParse(form.t);
    if (token.success && !fromOurPage(c, form, deps.secureCookies))
      return askHere(c, CONFIRM_PATH, token.data);
    const now = deps.now();
    // A full browser refuses before the link is used, so it still works after signing
    // out of one account.
    const peeked = token.success ? await peekLoginLink(deps.storage, token.data, { now }) : null;
    if (peeked !== null) {
      const known = await findPersonByEmail(deps.storage, peeked.email);
      if (!roomFor(c, known?.id ?? null)) return tooManyAccounts(c);
    }
    const used = token.success ? await consumeLoginLink(deps.storage, token.data, { now }) : null;
    if (used === null) return c.html(expiredPage(c), 400);

    const person = await findOrCreatePerson(deps.storage, used.email, { now });
    if (!(await signInAs(c, deps, person.id, used.via ?? "magic"))) return tooManyAccounts(c);
    // Confirm with email (rc30): the link carries the guest, and this button moves its answers.
    if (used.guestId !== null && form.move === "1") {
      const moved = await moveGuest(deps.storage, { guestId: used.guestId, personId: person.id });
      const [thread] = moved.kind === "moved" ? moved.threadIds : [];
      if (thread !== undefined) return c.redirect(`${PLANS_PATH}/${thread}`, 303);
    }
    // Checked again on the way out: the row is ours, but a check here costs nothing.
    return c.redirect(backTo(used.next), 303);
  });

  app.post(SIGN_OUT_PATH, async (c) => {
    const signedIn = c.get("signedIn");
    if (signedIn === null) return c.redirect("/", 303);
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(signedIn, form))) return rejectedPage(c, form);
    const { accounts, signedOut } = signOutActive(c.get("accounts"));
    if (signedOut !== null) {
      await revokeSession(deps.storage, signedOut.token, deps.now());
      await dropWaitingSignIns(deps.storage, [signedOut.personId], deps.now());
      await disconnectSignedOut(deps.storage, { ...signedOut, now: deps.now() });
    }
    writeAccountsCookie(c, accounts, deps.secureCookies);
    // rc66: nothing the app kept on this device outlives signing out of it.
    clearThisDevice(c);
    return c.redirect("/", 303);
  });

  app.post(SIGN_OUT_ALL_PATH, async (c) => {
    const signedIn = c.get("signedIn");
    if (signedIn === null) return c.redirect("/", 303);
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(signedIn, form))) return rejectedPage(c, form);
    const now = deps.now();
    for (const a of c.get("accounts")) {
      await revokeSession(deps.storage, a.token, now);
      await disconnectSignedOut(deps.storage, { ...a, now });
    }
    await dropWaitingSignIns(
      deps.storage,
      c.get("accounts").map((a) => a.personId),
      now,
    );
    writeAccountsCookie(c, [], deps.secureCookies);
    clearThisDevice(c);
    return c.redirect("/", 303);
  });

  // Switching changes nothing on the server: the cookie is reordered, that's all (§6).
  app.post(SWITCH_PATH, async (c) => {
    const signedIn = c.get("signedIn");
    if (signedIn === null) return c.redirect("/", 303);
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(signedIn, form))) return rejectedPage(c, form);
    const target = typeof form.session === "string" ? form.session : "";
    const accounts = switchTo(c.get("accounts"), target);
    // Gone already (signed out in another tab, or expired): stay as we are.
    if (accounts !== null) writeAccountsCookie(c, accounts, deps.secureCookies);
    return c.redirect(backTo(form.back), 303);
  });
}

/**
 * Where a switch, or a sign-in (rc51), returns to: this site's own path, or home. Never
 * another origin — "//evil.example" and "/\\evil.example" are protocol-relative to a
 * browser — and nothing a Location header can't carry.
 */
export function backTo(value: unknown): string {
  return typeof value === "string" && /^\/(?![/\\])[^\s\p{Cc}]{0,500}$/u.test(value) ? value : "/";
}
