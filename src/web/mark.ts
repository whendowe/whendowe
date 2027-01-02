// SPDX-License-Identifier: AGPL-3.0-or-later
import { type Html, html } from "./layout.js";

// The mark (DESIGN §10 *A picture and an emoji*, rc84 E2): the emoji in a ring of its calendar's
// colour, before a name and on a day of the month; yours has the ink's ring. With no emoji it is
// the dot it always was. One function and one piece of style for every place that has one. It says
// nothing its words don't, so screen readers pass over it. The ring clips what is in it, so that a
// small picture can take the emoji's place.

export interface Marked {
  readonly emoji: string | null;
  /** A followed calendar's colour, "f3"; null is yours, in ink. */
  readonly colour: string | null;
  /** It clashes with something of yours. */
  readonly dim?: boolean;
  /** It isn't on: an outline. */
  readonly off?: boolean;
  /** Drawn only on a phone, or only where there is more room than in its day (onPhone). */
  readonly only?: "wd-narrow" | "wd-wide" | undefined;
}

export function markOf(m: Marked): Html {
  const look = `${m.colour === null ? "" : ` fc-${m.colour}`}${m.dim === true ? " dim" : ""}${m.off === true ? " off" : ""}${m.only === undefined ? "" : ` ${m.only}`}`;
  return m.emoji === null
    ? html`<i class="dot${look}"></i>`
    : html`<i class="mk${look}" aria-hidden="true">${m.emoji}</i>`;
}

/** What a mark takes of the narrowest phone's day, in px, as what's on's script counts it too. */
const WIDTH = { emoji: 20, dot: 8, letter: 14 } as const;
const DAY_WIDTH = 42;
const GAP = 2;

/**
 * Which of a day's marks are drawn on a phone, by their place, when `most` are drawn elsewhere: all
 * of them where they fit, else the first with an emoji alone, with how many more. Dots and letters
 * with no emoji among them are as they were (rc72).
 */
export function onPhone(marks: readonly (keyof typeof WIDTH)[], most: number): readonly number[] {
  const emoji = marks.indexOf("emoji");
  const wide = marks.reduce((sum, k) => sum + WIDTH[k] + GAP, -GAP);
  return emoji < 0 || (marks.length <= most && wide <= DAY_WIDTH)
    ? marks.slice(0, most).map((_, i) => i)
    : [emoji];
}

/** The mark's look, inside a page's own style. */
export const MARK_CSS = html`
  .mk { box-sizing: border-box; display: inline-grid; place-items: center; width: 22px; height: 22px; overflow: hidden; margin-right: 6px;
    border: 1.5px solid var(--fc, var(--fg)); border-radius: 50%; background: color-mix(in srgb, var(--fc, var(--fg)) 14%, var(--paper));
    color: var(--fg); font: 400 12px/1 system-ui, sans-serif; vertical-align: middle; }
  .when .mk, .one > li > .mk { position: relative; top: -1px; }
  .mk.off { border-style: dashed; background: none; }
  .dim.mk, .clash .mk, .mk.off { opacity: .5; }`;
