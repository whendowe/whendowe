// SPDX-License-Identifier: AGPL-3.0-or-later
import { type Html, html } from "./layout.js";
import { STEPS_KEY } from "./steps.js";

// After the Add more part of a report (problem-more.ts; DESIGN §10 *Report a problem*, rc77 B4):
// shows what the tab kept (steps.ts) where it would be sent. A box is disabled until its tick is
// on, so what isn't ticked isn't even posted.
//
// Like the other pages' scripts, a literal inside the html tag: no backtick or backslash.
const SCRIPT = html`<script>
(function () {
  "use strict";
  var more = document.querySelector("[data-add-more]");
  if (!more) return;
  var tab = {};
  try { tab = JSON.parse(sessionStorage.getItem("${STEPS_KEY}")) || {}; } catch (e) {}
  var kept = { page: tab.words || "", where: (tab.where || []).join(String.fromCharCode(10)) };
  var rest = [];
  more.querySelectorAll("[data-add]").forEach(function (item) {
    var kind = item.getAttribute("data-add");
    var tick = item.querySelector("input[type=checkbox]");
    var box = item.querySelector("textarea");
    if (box) {
      if (!kept[kind]) {
        tick.checked = false;
        return;
      }
      box.value = kept[kind];
      item.hidden = false;
      more.hidden = false;
    }
    function settle() {
      if (box) box.disabled = !tick.checked;
      if (tick.checked) item.querySelector("details").open = true;
    }
    function turn(on) {
      tick.checked = on;
      settle();
    }
    tick.addEventListener("change", settle);
    settle();
    rest.push(turn);
  });
  var all = more.querySelector("[data-add-all]");
  if (all && rest.length > 1) {
    all.hidden = false;
    all.querySelector("button").addEventListener("click", function () {
      rest.forEach(function (turn) { turn(true); });
    });
  }
})();
</script>`;

/** The script, after the part. */
export function addMoreAssets(): Html {
  return SCRIPT;
}
