// SPDX-License-Identifier: AGPL-3.0-or-later

// What a problem report never holds, ticked or not (DESIGN §10 *Report a problem*, rc77 B4): what
// lets someone in. Whatever a report adds passes through here on the server, wherever it came
// from: the page's words, the event's own text, the addresses of the steps. The tab's script
// (src/web/clean-script.ts) does the same before it shows the reporter anything, so what they are
// shown is what is kept; tests/unit/scrub.test.ts holds the two to the same answers.
//
// Every secret here is random and long: links, sessions, form keys and app codes are 43 letters
// (tokens.ts), a picture's address 22, a sealed field base64. So a long run that doesn't read as
// a word goes, and so does everything after a "?" in an address, short or long, whoever's it is:
// a meeting's link lets someone in too. An id (a UUID) opens nothing, and stays.

export const REMOVED = "[removed]";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A run of twenty or more: no id, and too mixed, or too long in capitals, to be a word. */
const secretRun = (run: string): string =>
  !UUID.test(run) &&
  (/[0-9_]|[a-z][A-Z]/.test(run) || (run.length >= 32 && !/^[A-Z]?[a-z-]+$/.test(run)))
    ? REMOVED
    : run;

/** "https://…?anything" without what is after the "?", or after a "#". */
function withoutQuery(word: string): string {
  const at = word.indexOf("://");
  const cut = at === -1 ? -1 : word.slice(at).search(/[?#]./);
  return cut === -1 ? word : `${word.slice(0, at + cut)}?${REMOVED}`;
}

/**
 * A run of forty or more, "/" counted in, as base64 and a path have it. A path of words and ids
 * stays; otherwise it ends at the first piece that is neither, so no end of a token is left over.
 */
function longRun(run: string): string {
  const pieces = run.split("/");
  const plain = /^([A-Za-z]{0,19}|[a-z-]+|[0-9]{1,12})$/;
  if (pieces.every((p) => UUID.test(p) || plain.test(p)) && !run.slice(2).includes("//"))
    return run;
  const bad = pieces.findIndex((p) => !UUID.test(p) && !/^[a-z]{0,12}$/.test(p));
  return [...pieces.slice(0, Math.max(0, bad)), REMOVED].join("/");
}

/** One pass over the text. What it takes out can leave something for another to find. */
function scrubOnce(text: string): string {
  return (
    text
      // Who an address signs in as: https://name:password@…
      .replace(/:\/\/[^ \t\n\r/]*@/g, "://")
      .replace(/[^ \t\n\r]+/g, withoutQuery)
      .replace(/[?#&;][A-Za-z0-9_.%-]+=[^ \t\n\r]*/g, `?${REMOVED}`)
      .replace(/[A-Za-z0-9+/_-]{40,}={0,2}/g, longRun)
      // An organizer's code (following/organizer.ts).
      .replace(/whendowe-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}/gi, REMOVED)
      .replace(/[A-Za-z0-9_-]{20,}/g, secretRun)
  );
}

/**
 * Text without anything that lets someone in. Doing it twice changes nothing more: it goes on until
 * a pass changes nothing, so what the tab showed is what the server keeps. It ends, as each change
 * takes something out for good.
 */
export function scrub(text: string): string {
  let out = scrubOnce(text);
  for (let last = text; out !== last; ) {
    last = out;
    out = scrubOnce(last);
  }
  return out;
}

/** What an address may say after its "?": which view of a page, never a link's or a search's. */
const SHOWN = ["show", "view", "m", "day", "weeks", "on", "clashes", "known", "around", "took"];
const MAX_ADDRESS = 500;

/** An address on this instance, "/events/…?view=month", with only what is known to be harmless. */
export function cleanAddress(address: string): string {
  const whole = address.split("#")[0] ?? "";
  const at = whole.indexOf("?");
  const path = (at === -1 ? whole : whole.slice(0, at))
    .split("/")
    .map((s) => (UUID.test(s) || /^([A-Za-z0-9._~-]{0,19}|[a-z-]*)$/.test(s) ? s : REMOVED))
    .join("/");
  const query = (at === -1 ? "" : whole.slice(at + 1))
    .split("&")
    .filter((part) => part !== "")
    .map((part) => {
      const [name = "", ...rest] = part.split("=");
      if (!/^[a-z_]{1,20}$/.test(name)) return REMOVED;
      const value = rest.join("=");
      return `${name}=${SHOWN.includes(name) && /^[A-Za-z0-9-]{0,19}$/.test(value) ? value : REMOVED}`;
    })
    .join("&");
  const out = query === "" ? path : `${path}?${query}`;
  return out.length > MAX_ADDRESS ? `/${REMOVED}` : out;
}
