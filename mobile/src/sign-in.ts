// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { base64url } from "./connect";
import {
  APP_SIGN_IN_LINKS,
  type AppBuild,
  CONTINUE_PATH,
  connectedSchema,
  SESSION_PATH,
} from "./contract";

// Signing in (DESIGN §10 rc74 *Everything the website does, the app does*). Google signs nobody in
// on a page inside an app, and an emailed link opens in the browser, which would be the one signed
// in. So it happens in the browser from the start, and the instance's page Continue in the app
// answers with a link that opens the app: PKCE, as connecting is. No React Native here.

/** The instance's page for signing in: the only one with its forms. */
const SIGN_IN_PATH = "/auth/sign-in";

/**
 * Where a sign-in page would lead once signed in, as a path of this instance; null for any other
 * page. The app shows its own screen in place of that page.
 */
export function signInNext(link: string, origin: string): string | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (`${url.protocol}//${url.host}` !== origin || url.pathname !== SIGN_IN_PATH) return null;
  const next = url.searchParams.get("next") ?? "/";
  // A path here and nothing else: "//evil.example" and "/\evil.example" lead away.
  return /^\/(?![/\\])/.test(next) ? next : "/";
}

/** Whether a link is Google asking to let the instance at a calendar, which it won't in an app. */
export function asksForGoogleCalendar(link: string): boolean {
  try {
    const url = new URL(link);
    return (
      url.protocol === "https:" &&
      url.hostname === "accounts.google.com" &&
      (url.searchParams.get("scope") ?? "").includes("/auth/calendar")
    );
  } catch {
    return false;
  }
}

/** Long enough to find the mail and come back; the link in it doesn't last longer either. */
const KEEP_MS = 60 * 60 * 1000;

/**
 * A sign-in the browser was opened for. Android may stop the app meanwhile, so unlike connecting's
 * secret this one is written down, in Android's protected storage, until it is used or too old.
 */
const pendingSchema = z.object({
  origin: z.string(),
  verifier: z.string(),
  next: z.string(),
  until: z.number(),
});
export type Pending = z.infer<typeof pendingSchema>;

export function parsePending(text: string | null, origin: string, now: number): Pending | null {
  if (text === null) return null;
  try {
    const kept = pendingSchema.parse(JSON.parse(text));
    return kept.origin === origin && now < kept.until ? kept : null;
  } catch {
    return null;
  }
}

export async function startSigningIn(input: {
  readonly origin: string;
  readonly next: string;
  readonly build: AppBuild;
  readonly now: number;
  readonly randomBytes: (n: number) => Uint8Array;
  readonly sha256: (text: string) => Promise<Uint8Array>;
}): Promise<{ readonly pending: Pending; readonly page: string }> {
  const verifier = base64url(input.randomBytes(32));
  const challenge = base64url(await input.sha256(verifier));
  const query = new URLSearchParams({ challenge, build: input.build });
  return {
    pending: { origin: input.origin, verifier, next: input.next, until: input.now + KEEP_MS },
    page: `${input.origin}${CONTINUE_PATH}?${query.toString()}`,
  };
}

/** The code in the link the browser comes back with; null for any other link. */
export function signInCodeIn(link: string, build: AppBuild): string | null {
  const [at, query] = link.split("?");
  if (at !== APP_SIGN_IN_LINKS[build] || query === undefined) return null;
  const code = query.split("&").find((p) => p.startsWith("code="));
  const read = connectedSchema.safeParse({ code: code?.slice("code=".length) });
  return read.success ? read.data.code : null;
}

const saidSchema = z.object({ signIn: z.enum(["done", "full", "refused", "failed"]) });
export type Said = z.infer<typeof saidSchema>["signIn"];

/**
 * Run in a page of the instance, so that the session's cookie lands where the pages are: the code
 * and its secret, for a session. Only how it went is told to the app; the cookie is not readable.
 */
export function sessionScript(origin: string, code: string, verifier: string): string {
  const body = JSON.stringify(JSON.stringify({ code, verifier }));
  return `(function () {
  var say = function (how) {
    window.ReactNativeWebView.postMessage(JSON.stringify({ signIn: how }));
  };
  if (location.origin !== ${JSON.stringify(origin)}) return say("failed");
  var stop = new AbortController();
  setTimeout(function () { stop.abort(); }, 20000);
  fetch("${SESSION_PATH}", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    redirect: "error",
    signal: stop.signal,
    body: ${body}
  }).then(function (answer) {
    say(answer.ok ? "done" : answer.status === 409 ? "full" : answer.status === 400 ? "refused" : "failed");
  }, function () { say("failed"); });
})(); true;`;
}

/** What sessionScript said, or null for any other message a page may send. */
export function saidIn(message: string): Said | null {
  try {
    const said = saidSchema.safeParse(JSON.parse(message));
    return said.success ? said.data.signIn : null;
  } catch {
    return null;
  }
}
