// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";

// What only the browser tab knows, for a problem report (DESIGN §10 *Report a problem*, rc77 B3):
// its window, and its last steps, kept there by the pages' script (src/web/steps.ts) and nowhere
// else until the report is sent. A step is a page's pattern, when, and how it was answered: never
// an address. An error is its kind and where in the page it was, never its own message, which may
// quote what someone typed.

export const MAX_STEPS = 20;
export const MAX_ERRORS = 5;

const second = z.iso.datetime({ precision: 0 });
/** A page's pattern, "/events/:id"; tabOf lets through only those the routes have. */
const pattern = z.string().max(200);
const size = z.int().min(0).max(100_000);

export const tabSchema = z.strictObject({
  width: size,
  height: size,
  dark: z.boolean(),
  /** The size of the page's text in pixels: 16, unless the browser is set to another. */
  text: size,
  zone: z
    .string()
    .regex(/^[A-Za-z0-9_+/-]{1,64}$/)
    .nullable(),
  /** The last one last. Answered with an HTTP status, or 0: a copy kept for reading offline. */
  steps: z
    .array(z.strictObject({ page: pattern, at: second, answered: z.int().min(0).max(599) }))
    .max(MAX_STEPS),
  /** Line 0: not known. */
  errors: z
    .array(
      z.strictObject({
        page: pattern,
        at: second,
        kind: z.string().regex(/^(?:[A-Za-z]{0,50}Error|another error)$/),
        line: size,
        column: size,
      }),
    )
    .max(MAX_ERRORS),
});
export type Tab = z.infer<typeof tabSchema>;

/**
 * What the form's script filled in, or undefined: nothing, as without scripts, or not in this
 * shape. A page the routes don't have is not named, so no address gets into a report.
 */
export function tabOf(field: unknown, isPage: (page: string) => boolean): Tab | undefined {
  if (typeof field !== "string" || field === "" || field.length > 8192) return undefined;
  try {
    const tab = tabSchema.parse(JSON.parse(field));
    const known = <T extends { readonly page: string }>(x: T): T =>
      isPage(x.page) ? x : { ...x, page: "another page" };
    return { ...tab, steps: tab.steps.map(known), errors: tab.errors.map(known) };
  } catch {
    return undefined;
  }
}

export interface TabLines {
  readonly facts: readonly (readonly [string, string])[];
  readonly steps: readonly string[];
  readonly errors: readonly string[];
}

/** "2026-12-25 20:00:07 UTC" */
const secondOf = (iso: string): string => `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC`;

/**
 * A tab in words, for the report's page and its text. The form, which is drawn before anything is
 * sent, has them from the same in its script (src/web/problem-tab.ts); a test holds the two equal.
 */
export function tabLines(t: Tab): TabLines {
  return {
    facts: [
      ["Window", `${t.width} by ${t.height}`],
      ["Colours", t.dark ? "dark" : "light"],
      ["Text size", `${t.text} px`],
      ...(t.zone === null ? [] : [["Time zone", t.zone] as const]),
    ],
    steps: t.steps.map(
      (s) =>
        `${secondOf(s.at)} · ${s.page} · ${s.answered === 0 ? "a copy kept on the device" : `answered ${s.answered}`}`,
    ),
    errors: t.errors.map(
      (e) =>
        `${secondOf(e.at)} · ${e.page} · ${e.kind}${e.line === 0 ? "" : `, line ${e.line}, column ${e.column}`}`,
    ),
  };
}

export const NO_TAB =
  "There are no steps, window size or time zone: the pages’ scripts weren’t running.";
export const NO_STEPS = "None were kept in the tab.";

/** The same as lines of the report's plain text. */
export function tabText(t: Tab | undefined): readonly string[] {
  if (t === undefined) return ["", NO_TAB];
  const { facts, steps, errors } = tabLines(t);
  const list = (lines: readonly string[]) => lines.map((line) => `- ${line}`);
  return [
    ...facts.map(([label, text]) => `${label}: ${text}`),
    "",
    "Last steps:",
    ...list(steps.length === 0 ? [NO_STEPS] : steps),
    ...(errors.length === 0 ? [] : ["", "Errors in the pages’ scripts:", ...list(errors)]),
  ];
}
