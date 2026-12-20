// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { newCode } from "../../src/following/organizer.js";
import { CODE_ALPHABET, codesIn, MAX_CODES } from "../../src/following/read.js";

// An organizer's code (DESIGN §10 rc71 *Around here*, D3): made from the CSPRNG without bias, of
// characters not read alike; found in a calendar's description or any event's, in any case.

const feed = (...lines: string[]) => ["BEGIN:VCALENDAR", ...lines, "END:VCALENDAR"].join("\r\n");

it("a code is whendowe- and two groups of four, from an alphabet without look-alikes", () => {
  for (let i = 0; i < 200; i++) {
    const code = newCode();
    expect(code).toMatch(/^whendowe-[2-9A-Z]{4}-[2-9A-Z]{4}$/);
    for (const ch of code.slice(9).replace("-", "")) expect(CODE_ALPHABET).toContain(ch);
  }
  for (const ch of "01ILOUV") expect(CODE_ALPHABET).not.toContain(ch);
});

it("bytes beyond the alphabet's last whole multiple are drawn again, not folded in", () => {
  const n = CODE_ALPHABET.length;
  const limit = 256 - (256 % n);
  // First draw: all too large but one; then enough small ones.
  const draws = [
    [limit, 255, 0, limit + 1, ...Array(12).fill(255)],
    Array.from({ length: 16 }, (_, i) => i + 1),
  ];
  const code = newCode(() => new Uint8Array(draws.shift() ?? []));
  expect(code).toBe(
    `whendowe-${CODE_ALPHABET[0]}${CODE_ALPHABET[1]}${CODE_ALPHABET[2]}${CODE_ALPHABET[3]}-${CODE_ALPHABET[4]}${CODE_ALPHABET[5]}${CODE_ALPHABET[6]}${CODE_ALPHABET[7]}`,
  );
});

it("finds codes in the calendar's description and in events' descriptions, uppercased, once", () => {
  const text = feed(
    "X-WR-CALNAME:Swing school",
    "X-WR-CALDESC:Our classes. whendowe-7kq2-m9xd",
    "BEGIN:VEVENT",
    "UID:a",
    "SUMMARY:whendowe-AAAA-BBBB is not looked for in a title",
    // Folded, and in Google's HTML.
    "DESCRIPTION:<p>See <b>whendowe-7KQ2-",
    " M9XD</b> and whendowe-2345-6789</p>",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "UID:b",
    "DESCRIPTION:xwhendowe-CCCC-DDDD is part of a word\\, whendowe-CCCC-DDDDx too",
    "END:VEVENT",
  );
  expect(codesIn(text)).toEqual(["whendowe-7KQ2-M9XD", "whendowe-2345-6789"]);
  expect(codesIn(feed("X-WR-CALNAME:None"))).toEqual([]);
  expect(codesIn("<html>whendowe-7KQ2-M9XD</html>")).toEqual([]);
});

it("keeps at most MAX_CODES from one feed", () => {
  const many = Array.from(
    { length: MAX_CODES + 5 },
    (_, i) => `whendowe-${String(1000 + i)}-ABCD`,
  ).join(" ");
  expect(codesIn(feed(`X-WR-CALDESC:${many}`))).toHaveLength(MAX_CODES);
});
