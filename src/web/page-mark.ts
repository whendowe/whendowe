// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { bytesToBase64Url } from "../crypto/base64.js";
import { hostCookie } from "../host-cookie.js";
import { timingSafeEqual } from "../oauth/pkce.js";
import { type Html, html } from "./layout.js";

// The forms that sign someone in by a link: a sign-in link's, a group invite's, the setup link's
// (DESIGN §13). Signed out there is no session for a CSRF token to come from, and the link's own
// token says who is signed in, not who pressed the button. So these forms carry a mark: a random
// value the page put in a cookie of this browser and in its own form. A form sent from another
// site has no way to know it, and what it asks isn't done: the link's own page is shown instead,
// which names the account.
//
// Every browser says where a form came from (`Origin`, "null" from these pages, which send no
// referrer). A request without it isn't a browser's, has nobody's cookies, and needs no mark.

export const pageMarkCookie = (secure: boolean): string => hostCookie("wdw_page", secure);
const FIELD = "page";
const MARK = /^[A-Za-z0-9_-]{43}$/;

const markOf = (c: Context, secure: boolean): string | null => {
  const mark = getCookie(c, pageMarkCookie(secure)) ?? "";
  return MARK.test(mark) ? mark : null;
};

/**
 * The hidden field for such a form, and its cookie: one mark for every page open in a browser,
 * made by the GET that shows the first.
 */
export function pageMark(c: Context, secure: boolean): Html {
  let mark = markOf(c, secure);
  if (mark === null && c.req.method === "GET") {
    mark = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    setCookie(c, pageMarkCookie(secure), mark, {
      httpOnly: true,
      secure,
      sameSite: "Lax",
      path: "/",
    });
  }
  if (mark === null) return html``;
  return html`<input type="hidden" name="${FIELD}" value="${mark}" />`;
}

/** Whether the form was sent from this instance's own page, open in this browser. */
export function fromOurPage(
  c: Context,
  form: Readonly<Record<string, unknown>>,
  secure: boolean,
): boolean {
  if (c.req.header("Origin") === undefined) return true;
  const mark = markOf(c, secure);
  const given = form[FIELD];
  return mark !== null && typeof given === "string" && timingSafeEqual(mark, given);
}

/** Where a form that wasn't goes: to the link's own page, which asks. Nothing was used. */
export const askHere = (c: Context, path: string, token: string): Response =>
  c.redirect(`${path}?t=${encodeURIComponent(token)}`, 303);
