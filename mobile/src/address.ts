// SPDX-License-Identifier: AGPL-3.0-or-later

// The instance's address, and which links belong to it. No React Native here.

export type Address =
  | {
      readonly ok: true;
      readonly origin: string;
      /** The page of it that was given, from the first /: a sign-in link opens signed in. */
      readonly page: string;
    }
  | { readonly ok: false; readonly why: "empty" | "not-an-address" | "not-https" };

/**
 * What a person typed or pasted, as the instance's origin: any page of it will do. Without a
 * scheme it is https. http is for test builds only, since a password or a link would cross the
 * network readable.
 */
export function parseAddress(typed: string, allowHttp: boolean): Address {
  const text = typed.trim();
  if (text === "") return { ok: false, why: "empty" };
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return { ok: false, why: "not-an-address" };
  }
  if (url.hostname === "" || url.username !== "" || url.password !== "")
    return { ok: false, why: "not-an-address" };
  if (url.protocol !== "https:" && url.protocol !== "http:")
    return { ok: false, why: "not-an-address" };
  if (url.protocol === "http:" && !allowHttp) return { ok: false, why: "not-https" };
  const page = `${url.pathname || "/"}${url.search}${url.hash}`;
  return { ok: true, origin: `${url.protocol}//${url.host}`, page };
}

/** Kinds of link another app may open. Never javascript:, file:, content: or intent:. */
const OUTSIDE = new Set([
  "https:",
  "http:",
  "mailto:",
  "tel:",
  "sms:",
  "geo:",
  "webcal:",
  "webcals:",
]);

/**
 * Where a link goes: `here`, in the pages; `outside`, in the browser or the app that opens it;
 * or `nowhere`. Origins are compared whole, so https://whendowe.example.evil.test is not ours.
 */
export function placeOf(link: string, origin: string): "here" | "outside" | "nowhere" {
  if (link === "about:blank") return "here";
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return "nowhere";
  }
  if (`${url.protocol}//${url.host}` === origin) return "here";
  return OUTSIDE.has(url.protocol) ? "outside" : "nowhere";
}

/**
 * How to have the web view open a page. It does nothing when told to open the page it is on, though
 * somebody may have signed in since; nor when told the same address as the last time, though the
 * person has gone elsewhere since.
 */
export function wayTo(
  page: string,
  { at, given }: { readonly at: string | null; readonly given: string },
): "tell" | "reload" | "go" {
  if (page === at) return "reload";
  return page === given ? "go" : "tell";
}

/** The address without its scheme, as people say it; http is shown, so that it is noticed. */
export function shortAddress(origin: string): string {
  return origin.replace(/^https:\/\//, "");
}
