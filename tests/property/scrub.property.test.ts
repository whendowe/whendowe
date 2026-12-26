// SPDX-License-Identifier: AGPL-3.0-or-later
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { expect, test } from "vitest";
import { bytesToBase64, bytesToBase64Url } from "../../src/crypto/base64.js";
import { uuidv7 } from "../../src/ids.js";
import { cleanAddress, scrub } from "../../src/people/scrub.js";
import { propertySettings } from "./budget.js";
import { keepAddress, keepScrub } from "./keep-script.js";

// What a problem report never holds (DESIGN §10 *Report a problem*, rc77 B4): whatever is around
// it, a token doesn't survive, in text or in an address; cleaning twice changes nothing; and the
// browser's script answers exactly as the server does, so what is shown is what is kept.

const bytes = (tc: hegel.TestCase, size: number) =>
  tc.draw(gs.binary({ minSize: size, maxSize: size }));

/** A link's, a session's, a form's or the app's token; a sealed field; both as the app makes them. */
function drawToken(tc: hegel.TestCase): string {
  return tc.draw(gs.booleans())
    ? bytesToBase64Url(bytes(tc, 32))
    : bytesToBase64(bytes(tc, tc.draw(gs.integers({ minValue: 33, maxValue: 200 }))));
}

const AROUND = [
  "",
  " ",
  "\n",
  "/",
  "?t=",
  "&c=",
  "#",
  "@",
  "://",
  "=",
  ".ics",
  "-",
  "https://whendowe.example/vote?t=",
  "https://whendowe.example/feed/",
  "https://ann:",
  "Dinner with Mára, ",
  "(",
];
const drawPart = (tc: hegel.TestCase): string =>
  tc.draw(gs.booleans()) ? tc.draw(gs.sampledFrom(AROUND)) : tc.draw(gs.text({ maxSize: 12 }));
const drawParts = (tc: hegel.TestCase): string =>
  Array.from({ length: tc.draw(gs.integers({ minValue: 0, maxValue: 5 })) }, () =>
    drawPart(tc),
  ).join("");

/** Whether twenty letters of the token in a row are left. */
function leaks(out: string, token: string): boolean {
  for (let i = 0; i + 20 <= token.length; i += 1)
    if (out.includes(token.slice(i, i + 20))) return true;
  return false;
}

test("a token never survives in text, whatever is around it", () =>
  hegel.test((tc) => {
    const token = drawToken(tc);
    const text = drawParts(tc) + token + drawParts(tc);
    const out = scrub(text);
    expect(leaks(out, token)).toBe(false);
    expect(scrub(out)).toBe(out);
    expect(keepScrub(text)).toBe(out);
  }, propertySettings));

test("nor in an address, where only a page's own view and ids stay", () =>
  hegel.test((tc) => {
    const token = bytesToBase64Url(bytes(tc, 32));
    const id = uuidv7(1_700_000_000_000, (n) => bytes(tc, n));
    const address = `/events/${id}/${drawParts(tc)}${token}${drawParts(tc)}?view=month&${drawParts(tc)}`;
    const out = cleanAddress(address);
    expect(leaks(out, token)).toBe(false);
    // Past any real length, nothing of it is kept.
    expect(out === "/[removed]" || out.startsWith(`/events/${id}/`)).toBe(true);
    expect(cleanAddress(out)).toBe(out);
    expect(keepAddress(address)).toBe(out);
  }, propertySettings));

test("the browser cleans any text and address as the server does", () =>
  hegel.test((tc) => {
    const text = tc.draw(gs.text({ maxSize: 80 })) + drawParts(tc);
    expect(keepScrub(text)).toBe(scrub(text));
    expect(scrub(scrub(text))).toBe(scrub(text));
    expect(keepAddress(text)).toBe(cleanAddress(text));
  }, propertySettings));
