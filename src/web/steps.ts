// SPDX-License-Identifier: AGPL-3.0-or-later
import type { MiddlewareHandler } from "hono";
import { MAX_ADDED } from "../people/problem-added.js";
import { MAX_ERRORS, MAX_STEPS } from "../people/problem-tab.js";
import { sameSignInMark } from "../people/tokens.js";
import { CLEANING } from "./clean-script.js";
import { type Html, html, PROBLEM_PATH } from "./layout.js";
import { COPY_MARK } from "./offline.js";
import { pagePattern } from "./page-pattern.js";
import type { AppEnv } from "./session.js";

// The last steps (DESIGN §10 *Report a problem*, rc77 B3). Every page says its own pattern and how
// it was answered, and its script keeps the last twenty in this tab's sessionStorage, with the
// kinds of its scripts' errors. Nothing sends them: only the report's form reads them
// (problem-tab.ts), and only sending the report takes them anywhere. No address, no query, no
// title is in a step, even here.
//
// rc77 B4: beside them, for the reporter to add or not (problem-more.ts), are the same pages' exact
// addresses and, when Report a problem is tapped, the words of the page it was tapped on, until
// the next page. Both have lost whatever lets someone in before they are kept (clean-script.ts).
//
// All of it goes when the tab closes, and when the account in use stops being the one it was made
// with: signed out, here or in another tab, expired, or switched. The page carries a mark made for
// telling one sign-in from another and nothing else; it is compared here and never sent.
//
// Like the other pages' scripts, a literal inside the html tag: no backtick or backslash.
export const STEPS_KEY = "wd-steps";

const SCRIPT = html`<script>
(function () {
  "use strict";${CLEANING}
  globalThis.WhenDoWeKeep = { scrub: scrub, address: address };
  if (typeof document === "undefined") return;

  var mark = document.querySelector("[data-wd-step]");
  if (!mark) return;
  var page = mark.getAttribute("data-wd-step");
  // A copy kept for reading offline says who was signed in then, not who is now.
  var copy = document.querySelector(".wd-copy") !== null;
  var who = copy ? "?" : mark.getAttribute("data-who");

  function read() {
    try {
      var kept = JSON.parse(sessionStorage.getItem("${STEPS_KEY}"));
      if (kept && Array.isArray(kept.steps) && Array.isArray(kept.errors) && Array.isArray(kept.where)) return kept;
    } catch (e) { /* no storage here, or nothing of ours */ }
    return none("?");
  }
  function none(who) { return { who: who, steps: [], errors: [], where: [], words: "" }; }
  function keep(kept) {
    try { sessionStorage.setItem("${STEPS_KEY}", JSON.stringify(kept)); } catch (e) { /* none kept */ }
  }
  function now() { return new Date().toISOString().slice(0, 19) + "Z"; }

  var kept = read();
  if (who !== "?" && who !== kept.who) {
    if (kept.who !== "?" && kept.who !== "-") kept = none(who);
    kept.who = who;
  }
  // The report's own pages are not steps on the way to it.
  if (page.indexOf("${PROBLEM_PATH}") !== 0) {
    kept.steps.push({ page: page, at: now(), answered: copy ? 0 : Number(mark.getAttribute("data-answered")) });
    kept.steps = kept.steps.slice(-${MAX_STEPS});
    var minute = now().slice(0, 16).replace("T", " ");
    kept.where = kept.where.concat(minute + " " + address(location.pathname + location.search)).slice(-${MAX_STEPS});
    kept.words = "";
  }
  keep(kept);

  // Not from a copy read offline, which may be of another account's page.
  window.addEventListener("click", function (e) {
    var link = !copy && e.target.closest && e.target.closest(".wd-menu a[href^='${PROBLEM_PATH}']");
    if (!link) return;
    var kept = read();
    kept.words = scrub(wordsOf(document.body)).slice(0, ${MAX_ADDED});
    keep(kept);
  }, true);

  /** An error's kind and place; never its message, which may quote what someone typed. */
  function failed(error, line, column) {
    var name = error && typeof error.name === "string" ? error.name : "";
    var kept = read();
    kept.errors.push({ page: page, at: now(), kind: /^[A-Za-z]{0,50}Error$/.test(name) ? name : "another error", line: line || 0, column: column || 0 });
    kept.errors = kept.errors.slice(-${MAX_ERRORS});
    keep(kept);
  }
  window.addEventListener("error", function (e) {
    // The pages' scripts are in the pages: another scheme is a browser extension's.
    if (e.filename && e.filename.indexOf(location.protocol) === 0) failed(e.error, e.lineno, e.colno);
  });
  window.addEventListener("unhandledrejection", function (e) { failed(e.reason, 0, 0); });
})();
</script>`;

/** The script alone, for the CSP's list of hashes. */
export function stepsAssets(): Html {
  return SCRIPT;
}

/**
 * Puts the page's own step and the script at the top of every page (layout.ts, where a kept
 * copy says it is one). From here, since only the finished answer has its status.
 */
export function stepMarks(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    await next();
    if (!(c.res.headers.get("Content-Type") ?? "").startsWith("text/html")) return;
    const me = c.get("signedIn");
    // Not looked up: the offline page, which is everyone's, or finding out failed.
    const who = me === undefined ? "?" : me === null ? "-" : await sameSignInMark(me.sessionId);
    const step = html`
<span hidden data-wd-step="${pagePattern(c)}" data-answered="${c.res.status}" data-who="${who}"></span>
${SCRIPT}`;
    const body = await c.res.text();
    c.res = new Response(
      body.replace(COPY_MARK, () => `${COPY_MARK}${step.value}`),
      c.res,
    );
  };
}
