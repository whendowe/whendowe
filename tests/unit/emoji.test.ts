// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { emojiSchema, leadingEmoji, NOT_ONE_EMOJI, oneEmoji } from "../../src/emoji.js";
import { canSeeField } from "../../src/events/participation.js";

// Exactly one emoji (DESIGN §10 *A picture and an emoji*, rc84), by example.

it.each([
  "🧗",
  "⚽",
  "🇨🇿",
  "🏴󠁧󠁢󠁳󠁣󠁴󠁿",
  "👍🏽",
  "🧗🏽‍♀️",
  "👨‍👩‍👧‍👦",
  "🏳️‍🌈",
  "1️⃣",
  "❤️",
])("%s is one emoji", (e) => {
  expect(oneEmoji(e)).toBe(e);
  expect(oneEmoji(` ${e} `)).toBe(e);
  expect(leadingEmoji(`${e} climbing`)).toEqual({ emoji: e, name: "climbing" });
});

it("isn't one emoji", () => {
  const texts = [
    "",
    "climbing",
    "1",
    "#",
    ":)",
    "🧗🧗",
    "🧗 climbing",
    "🇨🇿🇸🇰",
    "🧗a",
    "🇨",
    "🏽x",
    "<b>",
  ];
  for (const text of texts) expect(oneEmoji(text), text).toBeNull();
});

it("takes one typed without the mark that makes it a picture, and adds it", () => {
  expect(oneEmoji("❤")).toBe("❤️");
  expect(oneEmoji("🤷‍♂")).toBe("🤷‍♂️");
});

it("a form's emoji is one, or none; anything else is refused with why", () => {
  expect([null, "", "  ", "🧗"].map((t) => emojiSchema.parse(t))).toEqual([null, null, null, "🧗"]);
  expect(emojiSchema.safeParse("🧗🧗").error?.issues[0]?.message).toBe(NOT_ONE_EMOJI);
});

it.each([
  ["🧗climbing", "🧗", "climbing"],
  ["  🧗   climbing 🎉", "🧗", "climbing 🎉"],
  ["🎉🎂 Party", "🎉", "🎂 Party"],
  ["climbing 🧗", null, "climbing 🧗"],
  // A name is never left empty; a figure or a sign is the name's.
  ["🧗", null, "🧗"],
  ["5 people", null, "5 people"],
  ["© 2027", null, "© 2027"],
  ["", null, ""],
])("the emoji %j begins with", (text, emoji, name) => {
  expect(leadingEmoji(text)).toEqual({ emoji, name });
});

it("whoever sees the name sees it in the history, and nobody else", () => {
  const seen = (["FULL", "DETAILS", "BUSY", "HIDDEN"] as const).map((v) => canSeeField(v, "emoji"));
  expect(seen).toEqual([true, true, false, false]);
});
