// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";

// The emoji of an event, a question, a group, a followed calendar or a saved event (DESIGN §10
// *A picture and an emoji*, rc84): exactly one, or none. What one emoji is, is Unicode's own list
// (RGI_Emoji), so a flag, a skin tone and several joined into one each count as one.

// The `v` flag is newer than the language level the sources are checked at, so this isn't a literal.
const WHOLE_EMOJI = String.raw`^\p{RGI_Emoji}$`;
const ONE = new RegExp(WHOLE_EMOJI, "v");
const SEGMENTS = new Intl.Segmenter("en", { granularity: "grapheme" });
/** Asks for the picture rather than the character: some keyboards leave it out. */
const AS_PICTURE = "️";

/** The one emoji a text is, or null. "❤" without its picture mark is taken, and given it. */
export function oneEmoji(text: string): string | null {
  const typed = text.trim();
  return [typed, typed + AS_PICTURE].find((t) => ONE.test(t)) ?? null;
}

/**
 * The emoji a name begins with, and the name without it: "🧗 climbing" is 🧗 and "climbing". A
 * name that is nothing but an emoji keeps it, as a name can't be empty.
 */
export function leadingEmoji(name: string): {
  readonly emoji: string | null;
  readonly name: string;
} {
  const typed = name.trim();
  // The first character alone: what is joined to an emoji is part of it, or it isn't one.
  const [first] = SEGMENTS.segment(typed);
  const rest = typed.slice(first?.segment.length ?? 0).trim();
  return first !== undefined && rest !== "" && ONE.test(first.segment)
    ? { emoji: first.segment, name: rest }
    : { emoji: null, name: typed };
}

/** A letter, as most names begin with, is never an emoji: told apart without looking further. */
const LETTER = /^[A-Za-z\u00C0-\u024F]/;

/**
 * What something is marked with, and its name beside that (rc84 E2): its own emoji, else, in a name
 * from a calendar (`sourced`), the one that name begins with, else its group's or its calendar's.
 * A name that begins with the emoji drawn is drawn without it; as stored, it stays whole.
 */
export function marked(input: {
  readonly name: string;
  readonly own: string | null;
  readonly sourced: boolean;
  readonly inherited: string | null;
}): { readonly emoji: string | null; readonly name: string } {
  const { name, own, sourced, inherited } = input;
  const first = LETTER.test(name) ? { emoji: null, name } : leadingEmoji(name);
  const emoji = own ?? (sourced ? first.emoji : null) ?? inherited;
  return { emoji, name: emoji !== null && first.emoji === emoji ? first.name : name };
}

export const NOT_ONE_EMOJI = "The emoji has to be one emoji, like 🧗, or empty.";

/** An emoji as a form sends it: exactly one, or none when it is left empty; anything else is refused. */
export const emojiSchema = z
  .string()
  .nullable()
  .transform((text, ctx) => {
    if (text === null || text.trim() === "") return null;
    const emoji = oneEmoji(text);
    if (emoji !== null) return emoji;
    ctx.addIssue({ code: "custom", message: NOT_ONE_EMOJI });
    return z.NEVER;
  });
