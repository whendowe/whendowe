// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { SAVE_PATH, type Shared, savePage } from "./share";

// A share that waits until its form could be shown (DESIGN §10 rc74 *In the share menu*). Signed
// out, the instance has no form to show, and signing in may take a trip to the mail app. So the
// app keeps what was shared, in its own memory only, and opens the form once somebody is signed
// in. While nobody is, none of it is sent: not to the instance, not in a sign-in link. Pure.

/** How long: long enough to sign in, too short to surprise somebody later. */
const KEEP_MS = 60 * 60 * 1000;
/** Shown, and once more if that turned out to be a page from before a sign-out. */
const MOST_TIMES = 2;

export interface Waiting {
  readonly shared: Shared;
  readonly until: number;
  /** How often its form was asked for. */
  readonly opened: number;
  /** Its form was asked for just now: only that page says anything until it has loaded. */
  readonly loading: boolean;
  /** The person has seen that they need to sign in. */
  readonly told: boolean;
}

export function waitFor(shared: Shared, now: number): Waiting {
  return { shared, until: now + KEEP_MS, opened: 0, loading: false, told: false };
}

/**
 * Run in the page the web view shows, when it has loaded: which page it is, and whether it was
 * drawn for somebody signed in. It reads two things off the page and changes nothing.
 */
export const LOOK = `(function () {
  if (!window.ReactNativeWebView || document.readyState === "loading") return;
  window.ReactNativeWebView.postMessage(JSON.stringify({
    origin: location.origin,
    path: location.pathname,
    form: document.querySelector('form[action="${SAVE_PATH}"]') !== null,
    signedIn: document.querySelector('form[action="/auth/sign-out"]') !== null
  }));
})(); true;`;

const seenSchema = z.object({
  origin: z.string(),
  path: z.string(),
  form: z.boolean(),
  signedIn: z.boolean(),
});
export type Seen = z.infer<typeof seenSchema>;

/** What LOOK said, or null for any other message a page may send. */
export function seenIn(message: string): Seen | null {
  try {
    return seenSchema.nullable().catch(null).parse(JSON.parse(message));
  } catch {
    return null;
  }
}

/** What to do now that a page was seen: what still waits, and the page to open, if any. */
export function step(
  w: Waiting,
  seen: Seen,
  origin: string,
  now: number,
): { readonly waiting: Waiting | null; readonly open: string | null } {
  if (now >= w.until) return { waiting: null, open: null };
  const stay = { waiting: w, open: null };
  // Another page, still on its way out; or one of the app's own, such as connecting the calendar,
  // which is not to be taken from under anybody.
  if (seen.origin !== origin || seen.path.startsWith("/app/")) return stay;
  if (w.loading && seen.path !== SAVE_PATH) return stay;
  if (w.loading && seen.form) return { waiting: null, open: null };
  if (seen.signedIn || seen.form) {
    if (w.opened >= MOST_TIMES) return { waiting: null, open: null };
    return {
      waiting: { ...w, opened: w.opened + 1, loading: true },
      open: savePage(origin, w.shared),
    };
  }
  if (seen.path === SAVE_PATH || w.told)
    return { waiting: { ...w, loading: false, told: true }, open: null };
  // The form's own page says that it needs somebody signed in. It is asked for with nothing in it.
  return { waiting: { ...w, told: true }, open: origin + SAVE_PATH };
}
