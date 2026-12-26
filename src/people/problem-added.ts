// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { bytesToBase64 } from "../crypto/base64.js";
import { type StoragePort, stmt } from "../db/port.js";
import { uuidv7 } from "../ids.js";
import type { PictureType } from "./picture-file.js";
import { MAX_STEPS } from "./problem-tab.js";
import { cleanAddress, scrub } from "./scrub.js";
import { hashToken } from "./tokens.js";

// What a reporter ticked to add to a problem report (DESIGN §10 *Report a problem*, rc77 B4): the
// page's words, the event it is about, the exact addresses, and up to three pictures. None of it
// is there unless ticked; whatever lets someone in is taken out here, whoever sent it (scrub.ts).
// It lives with the report and goes with it. Only its reporter changes it, signed in.

/** Characters of each: what a long page says, and an event with its history. */
export const MAX_ADDED = 20_000;
export const MAX_PICTURES = 3;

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

/** What was added to a report, its pictures by their ids, oldest first. */
export async function findAdded(
  storage: StoragePort,
  which: Which,
  now: string,
): Promise<{ readonly added: Added; readonly pictures: readonly string[] }> {
  const { is, value } = await whichReport(which);
  const [row] = await storage.query(
    stmt(`SELECT r.added FROM problem_report r WHERE ${is} AND r.expires_at > ?`, value, now),
  );
  const pictures = await storage.query(
    stmt(
      `SELECT p.id FROM problem_picture p JOIN problem_report r ON r.id = p.report_id
       WHERE ${is} AND r.expires_at > ? ORDER BY p.id`,
      value,
      now,
    ),
  );
  return {
    added: addedSchema.parse(JSON.parse(z.string().nullish().parse(row?.added) ?? "{}")),
    pictures: pictures.map((p) => z.string().parse(p.id)),
  };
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

export interface NewPicture {
  readonly type: PictureType;
  /** As checkPicture (picture-file.ts) returns them: only what draws it. */
  readonly bytes: Uint8Array;
}

/**
 * Keep pictures with one's own report: all of them or none. False, and none kept, when the
 * report would have more than three, or its reporter's reports together more than `limit`.
 */
export async function keepPictures(
  storage: StoragePort,
  token: string,
  personId: string,
  pictures: readonly NewPicture[],
  input: { readonly now: string; readonly limit: number },
): Promise<boolean> {
  const hash = await hashToken(token);
  const ids = pictures.map((_, i) => uuidv7(Date.parse(input.now) + i));
  // Each counts itself and those still to come, and needs the one before it: all pass or none.
  await storage.batch(
    pictures.map((p, i) =>
      stmt(
        `INSERT INTO problem_picture (id, report_id, type, data)
         SELECT ?, r.id, ?, ? FROM problem_report r
         WHERE r.token_hash = ? AND r.person_id = ? AND r.expires_at > ?
           AND (SELECT count(*) FROM problem_picture p WHERE p.report_id = r.id) + ? <= ?
           AND (SELECT count(*) FROM problem_picture p JOIN problem_report o ON o.id = p.report_id
                WHERE o.person_id = r.person_id) + ? <= ?
           AND (? = 0 OR EXISTS (SELECT 1 FROM problem_picture p WHERE p.id = ?))`,
        ids[i] ?? "",
        p.type,
        p.bytes,
        hash,
        personId,
        input.now,
        pictures.length - i,
        MAX_PICTURES,
        pictures.length - i,
        input.limit,
        i,
        ids[i - 1] ?? "",
      ),
    ),
  );
  const kept = await storage.query(
    stmt("SELECT 1 FROM problem_picture WHERE id = ?", ids.at(-1) ?? ""),
  );
  return kept.length === 1;
}

/** Take a picture out of one's own report; false when there is no such picture of theirs. */
export async function dropPicture(
  storage: StoragePort,
  token: string,
  personId: string,
  id: string,
): Promise<boolean> {
  const rows = await storage.query(
    stmt(
      `DELETE FROM problem_picture WHERE id = ? AND report_id IN
         (SELECT id FROM problem_report WHERE token_hash = ? AND person_id = ?) RETURNING id`,
      id,
      await hashToken(token),
      personId,
    ),
  );
  return rows.length > 0;
}

const pictureRow = z.object({
  type: z.enum(["image/jpeg", "image/png", "image/webp"]),
  data: z.instanceof(Uint8Array),
});

/** One picture of this report; null for any other. */
export async function findPicture(
  storage: StoragePort,
  which: Which,
  id: string,
  now: string,
): Promise<NewPicture | null> {
  const { is, value } = await whichReport(which);
  const [row] = await storage.query(
    stmt(
      `SELECT p.type, p.data FROM problem_picture p JOIN problem_report r ON r.id = p.report_id
       WHERE p.id = ? AND ${is} AND r.expires_at > ?`,
      id,
      value,
      now,
    ),
  );
  if (row === undefined) return null;
  const { type, data } = pictureRow.parse(row);
  return { type, bytes: data };
}

/** What a person added to one of their reports, for their export: pictures as `data:` URLs. */
export async function exportAdded(
  storage: StoragePort,
  reportId: string,
  added: string | null,
): Promise<Record<string, unknown>> {
  const rows = await storage.query(
    stmt("SELECT type, data FROM problem_picture WHERE report_id = ? ORDER BY id", reportId),
  );
  const pictures = rows
    .map((r) => pictureRow.parse(r))
    .map((p) => `data:${p.type};base64,${bytesToBase64(p.data)}`);
  const words = sectionsOf(addedSchema.parse(JSON.parse(added ?? "{}")));
  return {
    ...(words.length === 0
      ? {}
      : { you_added: Object.fromEntries(words.map((s) => [s.title, s.text])) }),
    ...(pictures.length === 0 ? {} : { your_pictures: pictures }),
  };
}
