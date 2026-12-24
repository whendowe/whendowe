// SPDX-License-Identifier: AGPL-3.0-or-later
import { html } from "./layout.js";

// The count on Ask (DESIGN §10 rc73): asking takes the addresses typed and not yet added along,
// so the button counts them as they are typed. Without a script the count is right after any
// button, since each one adds what was typed, and the page says that asking includes them.
//
// Like the other pages' scripts, a literal inside the html tag: no backtick, dollar-brace or
// backslash. Its pure logic is published as globalThis.WhenDoWeAskCount for the unit tests.
const SCRIPT = html`<script>
(function () {
  "use strict";
  var BETWEEN = new RegExp("[ ,;" + String.fromCharCode(9, 10, 13, 160) + "]+");

  /** How many addresses the text holds that aren't added already: each once, in any case. */
  function typed(text, added) {
    var seen = added.map(function (a) { return a.toLowerCase(); }), n = 0;
    String(text).split(BETWEEN).forEach(function (word) {
      var address = word.toLowerCase();
      if (address.indexOf("@") < 1 || seen.indexOf(address) !== -1) return;
      seen.push(address);
      n += 1;
    });
    return n;
  }
  function label(n, by) { return n === 0 ? "Ask" : "Ask " + n + (n === 1 ? " person" : " people") + by; }

  globalThis.WhenDoWeAskCount = { typed: typed, label: label };
  if (typeof document === "undefined") return;
  var button = document.querySelector("button[data-asked]");
  var field = button && button.form.querySelector("textarea[name=email]");
  if (!field) return;
  function show() {
    var added = [];
    button.form.querySelectorAll("input[name^=pc_]").forEach(function (chip) {
      if (chip.value.slice(0, 2) === "e:") added.push(chip.value.slice(2));
    });
    var n = typed(field.value, added);
    button.textContent = label(Number(button.getAttribute("data-asked")) + n, button.getAttribute("data-by"));
    document.querySelectorAll("[data-nobody]").forEach(function (el) { el.hidden = n > 0; });
    document.querySelectorAll("[data-typed]").forEach(function (el) { el.hidden = n === 0; });
  }
  field.addEventListener("input", show);
  // Coming back to the page, a browser puts what was typed back.
  window.addEventListener("pageshow", show);
  show();
})();
</script>`;

/** The count's script, for the Ask page and the CSP's list of hashes. */
export function askCountAssets() {
  return SCRIPT;
}
