// SPDX-License-Identifier: AGPL-3.0-or-later
import { leadingEmoji } from "../emoji.js";
import { type Html, html } from "./layout.js";

// One emoji, beside a name (DESIGN §10 *A picture and an emoji*, rc84): a plain field the phone's
// own keyboard fills in, and, with the script, a few to tap. The server keeps exactly one, or
// refuses (src/emoji.ts), so the field takes whatever is typed and the refusal says why.
//
// Like the other pages' scripts, a literal inside the html tag: no backtick, dollar-brace or
// backslash.
const SCRIPT = html`<script>
(function () {
  "use strict";
  document.querySelectorAll("[data-emoji]").forEach(function (box) {
    var field = box.querySelector("input"), taps = box.querySelector("[data-emoji-taps]");
    var buttons = Array.prototype.slice.call(taps.querySelectorAll("button"));
    function mark() {
      buttons.forEach(function (b) { b.setAttribute("aria-pressed", String(b.textContent === field.value.trim())); });
    }
    buttons.forEach(function (b) {
      // Tapped again, it is taken off.
      b.addEventListener("click", function () {
        field.value = b.textContent === field.value.trim() ? "" : b.textContent;
        mark();
      });
    });
    field.addEventListener("input", mark);
    window.addEventListener("pageshow", mark);
    mark();
    taps.hidden = false;
  });
})();
</script>`;

const STYLE = html`<style>
  .emoji input { font: inherit; width: 5rem; min-height: 44px; box-sizing: border-box; text-align: center; }
  .emoji-taps { display: inline-flex; flex-wrap: wrap; gap: 4px; vertical-align: middle; }
  .emoji-taps[hidden] { display: none; }
  .emoji-taps button { min-width: 44px; min-height: 44px; padding: 0; }
  .emoji-taps button[aria-pressed=true] { outline: 2px solid var(--fg); outline-offset: 1px; }
</style>`;

/** Once on a page with the field, after it. */
export function emojiAssets() {
  return html`${STYLE}${SCRIPT}`;
}

/** The few to tap, each with what a screen reader calls it. */
const TAPS: readonly (readonly [string, string])[] = [
  ["🎉", "Party"],
  ["🍽️", "Meal"],
  ["☕", "Coffee"],
  ["🎵", "Music"],
  ["🎬", "Film"],
  ["🎲", "Games"],
  ["⚽", "Sport"],
  ["✈️", "Trip"],
];

/** The field, named `emoji`. `value`: as it is, or as it was typed when the form was refused. */
export function emojiField(value: string, about: Html | string = ""): Html {
  return html`<div class="emoji" data-emoji><p><label>Emoji <span class="muted">(optional, one)</span><br /><input name="emoji" autocomplete="off" value="${value}" /></label> <span class="emoji-taps" role="group" aria-label="Or tap an emoji" data-emoji-taps hidden>${TAPS.map(
    ([emoji, name]) => html`<button type="button" aria-label="${name}">${emoji}</button>`,
  )}</span>${about === "" ? "" : html`<br /><span class="muted">${about}</span>`}</p></div>`;
}

/**
 * The emoji before a name, for a heading. Screen readers pass over it, as it says nothing the name
 * doesn't; and it isn't drawn twice where the name, as its source has it, begins with it.
 */
export function emojiBefore(emoji: string | null, name: string): Html | string {
  return emoji === null || leadingEmoji(name).emoji === emoji
    ? ""
    : html`<span aria-hidden="true">${emoji}</span> `;
}
