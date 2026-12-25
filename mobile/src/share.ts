// SPDX-License-Identifier: AGPL-3.0-or-later
import { LIMITS } from "./contract";
import { cut } from "./sync/convert";

// What another app shares (DESIGN §10 rc74 *In the share menu*): text, with a link in it or not.
// It is data from outside: one http(s) link and a line of plain text are taken from it, and they
// only fill in the instance's save form, which the person reads and sends or doesn't. Pure.

/** GET /save's address and its query (src/web/routes/save.ts). */
export const SAVE_PATH = "/save";
/** More than any title and link: what is after it is not looked at. */
const MOST = 10_000;

export interface Shared {
  readonly title: string | null;
  readonly link: string | null;
}

function linkIn(text: string): string | null {
  for (const [found] of text.matchAll(/https?:\/\/[^\s<>"]+/gi)) {
    // The end of a sentence is not the link's.
    const link = found.replace(/[).,;:!?\]'’”»]+$/, "");
    try {
      const url = new URL(link);
      const plain = url.username === "" && url.password === "" && url.hostname !== "";
      if (plain && url.href.length <= LIMITS.url) return url.href;
    } catch {
      // Not a link after all.
    }
  }
  return null;
}

/** From one code to another: controls, and the marks that turn text around or hide in it. */
const UNSEEN: readonly (readonly [number, number])[] = [
  [0x00, 0x1f],
  [0x7f, 0x9f],
  [0xad, 0xad],
  [0x200b, 0x200f],
  [0x2028, 0x202e],
  [0x2060, 0x206f],
  [0xfeff, 0xfeff],
];
/** The text with a space for each of those, but for its line ends. */
function plain(text: string): string {
  return [...text]
    .map((c) => {
      const code = c.codePointAt(0) ?? 0;
      return c !== "\n" && UNSEEN.some(([from, to]) => code >= from && code <= to) ? " " : c;
    })
    .join("");
}

/** The link and the title in a text; null when it has neither. */
export function sharedIn(shared: string): Shared | null {
  const text = shared.slice(0, MOST);
  const link = linkIn(text);
  // Every link goes from the title, also those that weren't taken.
  const words = plain(text.replace(/https?:\/\/\S*/gi, "\n"));
  const line = words
    .split("\n")
    .map((l) => l.replace(/^[\s\-–—:|·•]+|[\s\-–—:|·•]+$/gu, "").replace(/\s+/gu, " "))
    .find((l) => l !== "");
  const title = line === undefined ? null : cut(line, LIMITS.title).trim();
  if (link === null && title === null) return null;
  return { title, link };
}

/** The save form with those filled in. Opening it saves nothing. */
export function savePage(origin: string, { title, link }: Shared): string {
  const query = new URLSearchParams();
  if (title !== null) query.set("title", title);
  if (link !== null) query.set("url", link);
  return `${origin}${SAVE_PATH}?${query.toString()}`;
}
