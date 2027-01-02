// SPDX-License-Identifier: AGPL-3.0-or-later
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { expect, test } from "vitest";
import { leadingEmoji, oneEmoji } from "../../src/emoji.js";
import { propertySettings } from "./budget.js";

// One emoji (DESIGN §10 *A picture and an emoji*, rc84): whatever is typed, what is kept is one
// emoji or none, and nothing typed is lost.

/** Whole emoji, and the parts they are joined from, which alone or misplaced are not one. */
const WHOLE = ["🧗", "🎉", "🇨🇿", "👍🏽", "👨‍👩‍👧", "🏴‍☠️", "1️⃣", "❤️"];
const PARTS = [
  "\u200D",
  "\uFE0F",
  "\u20E3",
  "🏽",
  "🇨",
  "❤",
  "1",
  "#",
  "a",
  "é",
  " ",
  "\uD83E",
  "18:00",
];

const drawText = (tc: hegel.TestCase): string =>
  Array.from({ length: tc.draw(gs.integers({ minValue: 0, maxValue: 6 })) }, () =>
    tc.draw(gs.integers({ minValue: 0, maxValue: 9 })) > 0
      ? tc.draw(gs.sampledFrom([...WHOLE, ...PARTS]))
      : tc.draw(gs.text({ maxSize: 4 })),
  ).join("");

test("what is taken is one emoji, and nothing typed is lost", () => {
  hegel.test((tc) => {
    const text = drawText(tc);
    const { emoji, name } = leadingEmoji(text);
    if (emoji === null) expect(name).toBe(text.trim());
    else {
      expect(oneEmoji(emoji)).toBe(emoji);
      expect(name).not.toBe("");
      expect(text.trim().startsWith(emoji)).toBe(true);
      expect(text.trim().slice(emoji.length).trim()).toBe(name);
    }
    const kept = oneEmoji(text);
    if (kept !== null) expect(oneEmoji(kept)).toBe(kept);
  }, propertySettings);
});

test("an emoji typed first is found whatever the name is", () => {
  hegel.test((tc) => {
    const emoji = tc.draw(gs.sampledFrom(WHOLE));
    const name = tc.draw(gs.sampledFrom(["climbing", "Oběd", "5 people", "🎂 party", "x"]));
    expect(leadingEmoji(`${emoji} ${name}`)).toEqual({ emoji, name });
  }, propertySettings);
});
