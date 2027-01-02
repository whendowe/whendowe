// SPDX-License-Identifier: AGPL-3.0-or-later
import type { MiddlewareHandler } from "hono";
import { APP_LINKS, type AppBuild } from "../app-api/contract.js";

// Security headers on every response (DESIGN §13 rc21).
//
// Scripts are allowed by HASH, never 'unsafe-inline': the pages' inline scripts are
// fixed strings (picker.ts, plan-editor.ts, ask-drag.ts, whats-on-busy.ts, layout.ts ZONE_GUESS and SHARE_BUTTONS, views.ts's view switch, layout.ts REGISTER_WORKER, picture-shrink.ts, whose-clock.ts, steps.ts, problem-tab.ts, more-script.ts, add-typed.ts, emoji-field.ts), so their hashes are
// constants. An injected <script> — the day an escaping bug slips through — matches none
// of them and does not run. tests/unit/csp.test.ts recomputes these from the shipped
// scripts and fails, naming the new values, whenever a script changes.
export const SCRIPT_HASHES: readonly string[] = [
  "sha256-hy1CT6orc1H1ttOry9+3LGLyKv9lFZDPcMIK/nQvAJo=",
  "sha256-ifuKO1T8Vg/qO2twwUmviNp1akRXwgQk4DZcpWtVKDE=",
  "sha256-qO5L5elfx5+gVk4G9JABJZ1kMIEo/M0fFNZ/sJgWubE=",
  "sha256-hWK3RbfmK4EQY/KlCxEJl/d2d9qnuayNJNOB9lAiFvs=",
  "sha256-YbIyj0t2JPpMpPRvvlMC2q6UDSeuZ/WHtxoB4L/hG4A=",
  "sha256-LVKCHLWDNry28yhXTyjVNXxhF/ao9cSuytJeFBXp/oI=",
  "sha256-B718QJjq6R8FF6tdLfsPFn7x8RD8a7DpJCDeoTlLj68=",
  "sha256-tyFLRxCN+lwU9srXrqll7ZljNpJzypiryNh1WvmZ7aA=",
  "sha256-8aUpdFpRCCZApHeZRI6V2IZ4R3SU9JDXG50jd4tgKUw=",
  "sha256-7wlsKcXdSapj6OdXM4XHb9ShcoJuX+rNfIXJFhRo60U=",
  "sha256-y4Y+OgjKB7yASnKVIWSZ1UH2EbBM0EDQOvMAXD2elPw=",
  "sha256-ahY4Ftwajdq+O+CUCUncJQB4cGlnWxc7wTTC42zvJPY=",
  "sha256-kTw9usyqhilm4POPzlWRmlTAg01r60V9zh6tooBGRJQ=",
  "sha256-5vqkPipErsN7eaja/jw5OORyTSS8BnccMZaQTpmNJUY=",
  "sha256-fHKNNlTNR8T2WfJ1ejUvB37ks03Xs+bIowjJAbY6bMM=",
  "sha256-7uutAUNz/cOCTmMBAsWFJEYjYTA1oHmeZq2k1ZRWobs=",
  "sha256-1MPKxixZ0UH5wDjLgVn4vFHsswJbLdypL8QOEGgzD4I=",
  "sha256-yO/JJpYGioPSZ52m0luNdlyebnJ1s7M9FCnJ/qp5kCo=",
];

/**
 * The policy. Styles stay inline (`<style>` blocks and `style=` attributes are used
 * throughout, and style injection is not script execution). Forms may post only here —
 * and to Google, because the sign-in and connect POSTs answer with a redirect there,
 * which browsers check against form-action too.
 */
function policy(withFrameAncestors: boolean, builds: readonly AppBuild[] = []): string {
  return [
    "default-src 'none'",
    `script-src ${SCRIPT_HASHES.map((h) => `'${h}'`).join(" ")}`,
    "style-src 'unsafe-inline'",
    "img-src 'self' data:",
    // rc64: the one self-hosted font (routes/fonts.ts); no font is loaded from elsewhere.
    "font-src 'self'",
    "connect-src 'self'",
    // rc66: the service worker and the manifest, only ever from this instance.
    "worker-src 'self'",
    "manifest-src 'self'",
    `form-action 'self' https://accounts.google.com${builds.map((b) => ` ${new URL(APP_LINKS[b]).protocol}`).join("")}`,
    "base-uri 'none'",
    ...(withFrameAncestors ? ["frame-ancestors 'none'"] : []),
  ].join("; ");
}

export const CONTENT_SECURITY_POLICY = policy(true);

/**
 * The same policy for a `<meta>` tag in every page, so pages opened as files — the
 * browser tier's fixtures — run their scripts under it too. frame-ancestors is header-only.
 */
export const META_CONTENT_SECURITY_POLICY = policy(false);

/**
 * rc74: the two again, as the header and in the page, for the pages whose form is answered with a
 * redirect into the phone app (routes/app-connect.ts): browsers check that against form-action as
 * they do Google's. Only the schemes of the builds this instance lets in.
 */
export const toAppPolicy = (builds: readonly AppBuild[]) => ({
  header: policy(true, builds),
  meta: policy(false, builds),
});

const HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy": CONTENT_SECURITY_POLICY,
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  // Routes that put a token on the page send no-referrer instead; theirs wins.
  "Referrer-Policy": "same-origin",
};

/** Adds each header the route didn't set itself, after the route has answered. */
export function securityHeaders(): MiddlewareHandler {
  return async (c, next) => {
    await next();
    for (const [name, value] of Object.entries(HEADERS)) {
      if (!c.res.headers.has(name)) c.res.headers.set(name, value);
    }
  };
}
