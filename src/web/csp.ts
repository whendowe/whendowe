// SPDX-License-Identifier: AGPL-3.0-or-later
import type { MiddlewareHandler } from "hono";
import { APP_LINKS, type AppBuild } from "../app-api/contract.js";

// Security headers on every response (DESIGN §13 rc21).
//
// Scripts are allowed by HASH, never 'unsafe-inline': the pages' inline scripts are
// fixed strings (picker.ts, plan-editor.ts, ask-drag.ts, whats-on-busy.ts, layout.ts ZONE_GUESS and SHARE_BUTTONS, views.ts's view switch, layout.ts REGISTER_WORKER, picture-shrink.ts, whose-clock.ts, steps.ts, problem-tab.ts, more-script.ts), so their hashes are
// constants. An injected <script> — the day an escaping bug slips through — matches none
// of them and does not run. tests/unit/csp.test.ts recomputes these from the shipped
// scripts and fails, naming the new values, whenever a script changes.
export const SCRIPT_HASHES: readonly string[] = [
  "sha256-hy1CT6orc1H1ttOry9+3LGLyKv9lFZDPcMIK/nQvAJo=",
  "sha256-ifuKO1T8Vg/qO2twwUmviNp1akRXwgQk4DZcpWtVKDE=",
  "sha256-ZwIcZqSAuDz8JUXT6a5uC5qq2tiPavr8XCcYgS8hQFM=",
  "sha256-hWK3RbfmK4EQY/KlCxEJl/d2d9qnuayNJNOB9lAiFvs=",
  "sha256-YbIyj0t2JPpMpPRvvlMC2q6UDSeuZ/WHtxoB4L/hG4A=",
  "sha256-LVKCHLWDNry28yhXTyjVNXxhF/ao9cSuytJeFBXp/oI=",
  "sha256-YCl0Vh9Vm11bN/I6I+KtOnAqEyF58wRQwiHB8x5UJQY=",
  "sha256-OZ8OYV2uAn85nRdHDcHy6DAPadgiz4qRvMyPfBSOf9A=",
  "sha256-8aUpdFpRCCZApHeZRI6V2IZ4R3SU9JDXG50jd4tgKUw=",
  "sha256-RsyfxSpfibAr+gCCiHGy4F4wN8oH+4s1QzlUvavxpnM=",
  "sha256-y4Y+OgjKB7yASnKVIWSZ1UH2EbBM0EDQOvMAXD2elPw=",
  "sha256-ahY4Ftwajdq+O+CUCUncJQB4cGlnWxc7wTTC42zvJPY=",
  "sha256-62tJ95J+ekz9thuAwuLvrqFDCqe+eYlvCsvvjsZ/x2w=",
  "sha256-wZODK/era9jxZBqmRXQCQhR9HjVTD6wuxCHpLjK3hdE=",
  "sha256-fHKNNlTNR8T2WfJ1ejUvB37ks03Xs+bIowjJAbY6bMM=",
  "sha256-ykGyKamSYGK238gHQApLY5r9dUtmhrBXBAr2JIva+pg=",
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
