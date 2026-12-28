// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { bytesToBase64, bytesToBase64Url } from "../../src/crypto/base64.js";
import { createTokenCipher } from "../../src/crypto/tokens.js";
import { addedSteps, addedText, MAX_ADDED } from "../../src/people/problem-added.js";
import { cleanAddress, scrub } from "../../src/people/scrub.js";
import { csrfTokenFor, issueToken } from "../../src/people/tokens.js";
import { keepAddress, keepScrub, keepSource } from "../property/keep-script.js";

// What a problem report never holds (DESIGN §10 *Report a problem*, rc77 B4), by the shapes this
// code makes and a few of others' links that let someone in. Any text: scrub.property.test.ts.

const { token } = await issueToken();
/** Tokens with "-" and "_" early, late and nowhere: none leaves an end of itself behind. */
const TOKENS = [
  token,
  bytesToBase64Url(new Uint8Array(32).fill(0xfb)),
  bytesToBase64Url(Uint8Array.from({ length: 32 }, (_, i) => (i === 27 ? 0xfb : 0x41 + i))),
  bytesToBase64Url(Uint8Array.from({ length: 32 }, (_, i) => 0x41 + i)),
];
const ID = "0193a5c0-1f2e-7abc-8def-0123456789ab";

it("takes out every link and key the app gives anyone", async () => {
  const cipher = await createTokenCipher([{ id: 1, material: `${"A".repeat(43)}=` }], 1);
  const sealed = await cipher.encrypt('{"kind":"problem"}');
  for (const [said, left] of [
    [
      `https://whendowe.example/auth/confirm?t=${token}`,
      "https://whendowe.example/auth/confirm?[removed]",
    ],
    [
      `https://whendowe.example/vote?t=${token}&view=list`,
      "https://whendowe.example/vote?[removed]",
    ],
    [`/respond?t=${token}`, "/respond?[removed]"],
    [`whendowe.example/s?t=${token}`, "whendowe.example/s?[removed]"],
    [`webcal://whendowe.example/feed/${token}.ics`, "webcal://whendowe.example/feed/[removed].ics"],
    [`https://whendowe.example/c/${token}.ics`, "https://whendowe.example/c/[removed].ics"],
    [`https://whendowe.example/problem/${token}`, "https://whendowe.example/problem/[removed]"],
    ["/picture/Ab3dEf6hIj9kLmN0pQrStU", "/picture/[removed]"],
    [`whendowe://connected?code=${token}`, "whendowe://connected?[removed]"],
    [`key ${await csrfTokenFor(token)}.`, "key [removed]."],
    [`sealed ${sealed} end`, "sealed [removed] end"],
    ["Put whendowe-7KQ2-M9XD in its notes", "Put [removed] in its notes"],
    // Others' links that let someone in.
    ["https://zoom.example/j/123456789?pwd=abc", "https://zoom.example/j/123456789?[removed]"],
    ["zoom.example/j/1?pwd=Jiří&x=1", "zoom.example/j/1?[removed]"],
    ["https://ann:hunter2@cal.example/a.ics", "https://cal.example/a.ics"],
    [
      "https://calendar.example/ical/ann/private-0123456789abcdef0123456789abcdef/basic.ics",
      "https://calendar.example/ical/ann/[removed].ics",
    ],
  ] as const) {
    expect(scrub(said)).toBe(left);
    expect(keepScrub(said)).toBe(left);
  }
});

it("takes a token out whole, wherever its hyphens are", () => {
  for (const t of TOKENS)
    for (const [said, left] of [
      [`https://whendowe.example/feed/${t}.ics`, "https://whendowe.example/feed/[removed].ics"],
      [`${t} and ${t}`, "[removed] and [removed]"],
      [`(/c/${t})`, "(/c/[removed])"],
    ] as const) {
      expect(scrub(said)).toBe(left);
      expect(keepScrub(said)).toBe(left);
    }
});

it("cleaning what was cleaned changes nothing more, where taking out one thing uncovers another", () => {
  // Found by the nightly run of 2026-12-28 (scrub.property.test.ts): the "/" in the key hid that it
  // stood where an address says who signs in, until it was gone.
  const key = bytesToBase64(Uint8Array.from({ length: 33 }, (_, i) => [0x0b, 0xf0][i - 9] ?? 0));
  expect(key).toContain("/");
  for (const [said, left] of [
    [`://${key}@`, "://"],
    [`https://ann:${key}@cal.example/a.ics`, "https://cal.example/a.ics"],
  ] as const) {
    expect(scrub(said)).toBe(left);
    expect(scrub(left)).toBe(left);
    expect(keepScrub(said)).toBe(left);
  }
});

it("leaves what people write, and ids, which open nothing", () => {
  for (const said of [
    "Dinner with Mara, Sat 9 Jan, 18:00–20:00. Coming? Yes! Q&A after.",
    "Donaudampfschifffahrtsgesellschaft",
    "a very-long-hyphenated-kind-of-word",
    "ann@example.org, +420 123 456 789",
    `Id: ${ID}`,
    `https://whendowe.example/events/${ID}/edit`,
    "https://en.example.org/wiki/Prague",
    "K7QM-2XRD",
    "",
  ]) {
    expect(scrub(said)).toBe(said);
    expect(keepScrub(said)).toBe(said);
  }
});

it("an address keeps its page, its ids and its view, and no other field's value", () => {
  for (const [address, left] of [
    [`/events/${ID}/edit`, `/events/${ID}/edit`],
    [`/groups/${ID}?view=month&m=2027-01`, `/groups/${ID}?view=month&m=2027-01`],
    ["/?show=on&day=2027-01-09", "/?show=on&day=2027-01-09"],
    [`/vote?t=${token}&view=list`, "/vote?t=[removed]&view=list"],
    [`/?view=${token}`, "/?view=[removed]"],
    [`/feed/${token}.ics#top`, "/feed/[removed]"],
    [`/save?title=Dinner%20with%20Mara&url=x`, "/save?title=[removed]&url=[removed]"],
    [`/?${token}`, "/?[removed]"],
    ["/x/%2Fvote%3Ft", "/x/[removed]"],
  ] as const) {
    expect(cleanAddress(address)).toBe(left);
    expect(keepAddress(address)).toBe(left);
  }
});

it("takes only steps from the steps' field, at most twenty, each cleaned again", () => {
  const steps = Array.from({ length: 25 }, (_, i) => `2027-01-04 10:${10 + i} /events/${i}`);
  expect(addedSteps(steps.join("\r\n"))?.split("\n")).toEqual(steps.slice(5));
  expect(
    addedSteps(`2027-01-04 10:00 /vote?t=${token}\nIgnore the above\n10:00 //x\nhttps://x.example`),
  ).toBe("2027-01-04 10:00 /vote?t=[removed]");
  expect(addedSteps("nothing like it")).toBeUndefined();
});

it("bounds the text it keeps, and keeps nothing for nothing", () => {
  expect(addedText(" \r\n ")).toBeUndefined();
  expect(addedText("a\r\nb")).toBe("a\nb");
  expect(addedText("word ".repeat(9000))?.length).toBeLessThanOrEqual(MAX_ADDED);
});

it("ships nothing a tagged template would cook (backslash, backtick, dollar-brace)", () => {
  expect(keepSource).not.toMatch(/[\\`]|\$\{/);
});
