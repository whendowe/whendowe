// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { type StoragePort, stmt } from "../db/port.js";
import { MAX_STEPS } from "./problem-tab.js";
import { cleanAddress, scrub } from "./scrub.js";
import { hashToken } from "./tokens.js";

// What a reporter ticked to add to a problem report (DESIGN §10 *Report a problem*, rc77 B4): the
// page's words, the event it is about and the exact addresses. None of it is there unless ticked; whatever lets someone in is taken out here, whoever sent it (scrub.ts).
// It lives with the report and goes with it. Only its reporter changes it, signed in.

/** Characters of each: what a long page says, and an event with its history. */
export const MAX_ADDED = 20_000;

const text = z.string().min(1).max(MAX_ADDED);
export const addedSchema = z.strictObject({
  /** The page's words, as they were on the screen. */
  page: text.optional(),
  /** The event, question or group, as its reporter may see it (src/web/problem-about.ts). */
  about: text.optional(),
  /** The last pages with their addresses, a line each: "2027-01-04 10:00 /events/…". */
  where: text.optional(),
});
export type Added = z.infer<typeof addedSchema>;
export type AddedKind = keyof Added;

/** Text to add, without anything that lets someone in; undefined when nothing is left of it. */
export function addedText(raw: string): string | undefined {
  const clean = scrub(
    raw
      .slice(0, 2 * MAX_ADDED)
      .replace(/\r\n?/g, "\n")
      .trim(),
  )
    .slice(0, MAX_ADDED)
    .trim();
  return clean === "" ? undefined : clean;
}

/** The steps' lines a tab sent, each a time and an address on this instance; no other line. */
export function addedSteps(raw: string): string | undefined {
  const lines = raw
    .slice(0, 2 * MAX_ADDED)
    .split(/[\r\n]+/)
    .flatMap((line) => {
      const [, at, address] = /^(\d{4}-\d\d-\d\d \d\d:\d\d) (\/\S*)$/.exec(line.trim()) ?? [];
      return at === undefined || address === undefined ? [] : [`${at} ${cleanAddress(address)}`];
    });
  return lines.length === 0 ? undefined : lines.slice(-MAX_STEPS).join("\n");
}

export interface Section {
  readonly kind: AddedKind;
  readonly title: string;
  readonly text: string;
}

/** What was added, in the order the page and the text show it. */
export function sectionsOf(added: Added): readonly Section[] {
  const all = [
    { kind: "about", title: "What it is about", text: added.about },
    { kind: "page", title: "The page, as their browser sent it", text: added.page },
    { kind: "where", title: "Where they were, as their browser sent it (UTC)", text: added.where },
  ] as const;
  return all.flatMap((s) => (s.text === undefined ? [] : [{ ...s, text: s.text }]));
}

/** One report: the one a link opens, or, for an operator, one of the list (problem-list.ts). */
export type Which = { readonly token: string } | { readonly id: string };
const whichReport = async (which: Which) =>
  "token" in which
    ? ({ is: "r.token_hash = ?", value: await hashToken(which.token) } as const)
    : ({ is: "r.id = ?", value: which.id } as const);

/** What was added to a report; nothing for one that isn't there. */
export async function findAdded(storage: StoragePort, which: Which, now: string): Promise<Added> {
  const { is, value } = await whichReport(which);
  const [row] = await storage.query(
    stmt(`SELECT r.added FROM problem_report r WHERE ${is} AND r.expires_at > ?`, value, now),
  );
  return addedSchema.parse(JSON.parse(z.string().nullish().parse(row?.added) ?? "{}"));
}

/**
 * Add to one's own report, or take out of it what is null; the rest stays as it is, in one
 * statement, so two changes at once both count. False when the link opens none of theirs.
 */
export async function changeAdded(
  storage: StoragePort,
  token: string,
  personId: string,
  change: { readonly [K in AddedKind]?: string | null | undefined },
  now: string,
): Promise<boolean> {
  const { page, about, where } = change;
  for (const t of [page, about, where]) if (t != null) text.parse(t);
  const rows = await storage.query(
    stmt(
      `UPDATE problem_report SET added = json_patch(coalesce(added, '{}'), ?)
       WHERE token_hash = ? AND person_id = ? AND expires_at > ? RETURNING id`,
      JSON.stringify({ page, about, where }),
      await hashToken(token),
      personId,
      now,
    ),
  );
  return rows.length > 0;
}

/** What a person added to one of their reports, for their export. */
export function exportAdded(added: string | null): Record<string, unknown> {
  const words = sectionsOf(addedSchema.parse(JSON.parse(added ?? "{}")));
  return words.length === 0
    ? {}
    : { you_added: Object.fromEntries(words.map((s) => [s.title, s.text])) };
}
