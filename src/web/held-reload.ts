// SPDX-License-Identifier: AGPL-3.0-or-later
import type { HeldAction } from "../held.js";
import { type Html, html } from "./layout.js";

// While a choice waits its minute (DESIGN §10 rc73 *After asking*), the question's page looks
// again once it should have happened, and shows itself anew when it has. It asks for its own
// address, a GET that writes nothing, and looks for this action's mark in the answer. Reloaded,
// the page has no mark, so no script: it can't go round. It gives up after five minutes.
//
// It never takes away what someone is typing, or a link shown only this once (a page that
// answered a POST, which a reload would also send again): then it shows a line with a link.
// Without a script nothing here shows, and the page is as it was.
//
// Like the other pages' scripts, a literal inside the html tag: no backtick, dollar-brace or
// backslash.
const SCRIPT = html`<script>
(function () {
  "use strict";
  var line = document.querySelector("[data-held-wait]");
  if (!line || typeof fetch !== "function") return;
  var mark = 'data-held-wait="' + line.getAttribute("data-held-wait") + '"';
  var address = line.querySelector("a").getAttribute("href");
  var left = 30;
  /** Something changed on the page and not sent, or a field being typed in. */
  function typing() {
    var at = document.activeElement;
    if (at && (at.tagName === "TEXTAREA" || (at.tagName === "INPUT" && at.type !== "checkbox"))) return true;
    return Array.prototype.some.call(document.querySelectorAll("input, textarea, select"), function (el) {
      if (el.type === "hidden") return false;
      if (el.type === "checkbox" || el.type === "radio") return el.checked !== el.defaultChecked;
      if (el.tagName === "SELECT")
        return Array.prototype.some.call(el.options, function (o) { return o.selected !== o.defaultSelected; });
      return el.value !== el.defaultValue;
    });
  }
  function look() {
    left -= 1;
    fetch(address, { credentials: "same-origin", cache: "no-store" })
      .then(function (res) { return res.ok && !res.redirected ? res.text() : null; })
      .catch(function () { return null; })
      .then(function (text) {
        if (text === null || text.indexOf(mark) !== -1) {
          if (left > 0) setTimeout(look, 10000);
        } else if (line.hasAttribute("data-keep") || typing()) line.hidden = false;
        else location.reload();
      });
  }
  setTimeout(look, Number(line.getAttribute("data-in")) + 1000);
})();
</script>`;

/** The script alone, for the CSP's list of hashes. */
export function heldReloadAssets() {
  return SCRIPT;
}

/**
 * The mark of a choice still to happen, for the script: hidden, and shown with its link when
 * the page can't show itself anew. Nothing when no choice waits.
 */
export function heldWait(input: {
  readonly held: readonly HeldAction[];
  readonly now: string;
  readonly href: string;
  /** This page answered a POST: reloading it would send that again. */
  readonly posted: boolean;
}): Html | "" {
  const h = input.held.find((x) => x.kind === "choose" && x.outcome === null);
  if (h === undefined) return "";
  const left = Math.max(0, Date.parse(h.dueAt) - Date.parse(input.now));
  return html`<p class="notice" role="status" data-held-wait="${h.id}" data-in="${String(left)}"${input.posted ? " data-keep" : ""} hidden>That has happened now. <a href="${input.href}">Show it</a></p>${SCRIPT}`;
}
