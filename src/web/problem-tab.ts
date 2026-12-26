// SPDX-License-Identifier: AGPL-3.0-or-later
import { NO_STEPS, NO_TAB, type Tab, tabLines } from "../people/problem-tab.js";
import { type Html, html } from "./layout.js";
import { STEPS_KEY } from "./steps.js";

// What the browser tab adds to a report (DESIGN §10 *Report a problem*, rc77 B3), on the form and
// on the report's page. On the form a script writes it out, since the server knows none of it yet,
// and puts the same in the hidden field: what is shown is what is sent. Without scripts the form
// says that there is none, and why.
//
// Like the other pages' scripts, a literal inside the html tag: no backtick or backslash. Its
// words are tabLines' (people/problem-tab.ts), published as globalThis.WhenDoWeTab for the test
// that holds the two equal.
const SCRIPT = html`<script>
(function () {
  "use strict";
  function at(iso) { return iso.slice(0, 10) + " " + iso.slice(11, 19) + " UTC"; }
  function lines(t) {
    var facts = [["Window", t.width + " by " + t.height], ["Colours", t.dark ? "dark" : "light"], ["Text size", t.text + " px"]];
    if (t.zone !== null) facts.push(["Time zone", t.zone]);
    return {
      facts: facts,
      steps: t.steps.map(function (s) {
        return at(s.at) + " · " + s.page + " · " + (s.answered === 0 ? "a copy kept on the device" : "answered " + s.answered);
      }),
      errors: t.errors.map(function (e) {
        return at(e.at) + " · " + e.page + " · " + e.kind + (e.line === 0 ? "" : ", line " + e.line + ", column " + e.column);
      }),
    };
  }
  globalThis.WhenDoWeTab = { lines: lines };
  if (typeof document === "undefined") return;

  var box = document.querySelector("[data-tab]");
  if (!box) return;
  var kept = null;
  try { kept = JSON.parse(sessionStorage.getItem("${STEPS_KEY}")); } catch (e) { kept = null; }
  var tab = {
    width: window.innerWidth,
    height: window.innerHeight,
    dark: matchMedia("(prefers-color-scheme: dark)").matches,
    text: Math.round(parseFloat(getComputedStyle(document.documentElement).fontSize)),
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone || null,
    steps: kept && kept.steps || [],
    errors: kept && kept.errors || [],
  };
  var shown = lines(tab);
  function write(name, texts) {
    var list = box.querySelector("[data-tab-" + name + "]");
    texts.forEach(function (text) {
      var item = document.createElement("li");
      if (typeof text === "string") item.textContent = text;
      else {
        var label = document.createElement("strong");
        label.textContent = text[0] + ":";
        item.append(label, " " + text[1]);
      }
      list.append(item);
    });
  }
  write("facts", shown.facts);
  write("steps", shown.steps);
  write("errors", shown.errors);
  box.querySelector("[data-tab-none]").hidden = shown.steps.length > 0;
  box.querySelector("[data-tab-failed]").hidden = shown.errors.length === 0;
  document.querySelector("input[name=tab]").value = JSON.stringify(tab);
  document.querySelector("[data-tab-off]").hidden = true;
  box.hidden = false;
})();
</script>`;

/** The script alone, for the CSP's list of hashes. */
export function problemTabAssets(): Html {
  return SCRIPT;
}

/** The facts go on from the list above them (routes/problem.ts factList): one list, to look at. */
const list = (name: "facts" | "steps" | "errors", items: Html | readonly Html[] | string) =>
  html`<ul class="lines" data-tab-${name} style="overflow-wrap:anywhere${name === "facts" ? ";margin-top:calc(-1rem - 1px)" : ""}">${items}</ul>`;

/** On the form, inside it: the script fills it in; without one, the line that says so stays. */
export function tabForm(): Html {
  return html`<p data-tab-off>${NO_TAB}</p>
<input type="hidden" name="tab" value="" />
<div data-tab hidden>
${list("facts", "")}
<h3>Last steps</h3>
<p>The last pages opened in this tab, by their kind. They’re kept only in this tab until you send the report, and go when you close it or sign out.</p>
<p data-tab-none>${NO_STEPS}</p>
${list("steps", "")}
<div data-tab-failed>
<h3>Errors in the pages’ scripts</h3>
${list("errors", "")}
</div>
</div>
${SCRIPT}`;
}

/** On the report's page: what came with it. */
export function tabSection(tab: Tab | undefined): Html {
  if (tab === undefined) return html`<p>${NO_TAB}</p>`;
  const { facts, steps, errors } = tabLines(tab);
  const items = (lines: readonly string[]) => lines.map((line) => html`<li>${line}</li>`);
  return html`${list(
    "facts",
    facts.map(([label, text]) => html`<li><strong>${label}:</strong> ${text}</li>`),
  )}
<h3>Last steps</h3>
${steps.length === 0 ? html`<p>${NO_STEPS}</p>` : list("steps", items(steps))}
${errors.length === 0 ? "" : html`<h3>Errors in the pages’ scripts</h3>${list("errors", items(errors))}`}`;
}
