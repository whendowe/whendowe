// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { type StoragePort, stmt } from "../db/port.js";
import { factsSchema, type Report, reportRow } from "./problem.js";

// The reports as the instance's operators see them (DESIGN §10 *Report a problem*, rc77 B3), by
// id: a report's link is not kept, only its hash. Never who sent one, which the form promises.

/** The most the list shows; every report is gone after thirty days anyway. */
export const MAX_LISTED = 100;

export interface ListedReport {
  readonly id: string;
  readonly at: string;
  /** The page's pattern, or null when it isn't known. */
  readonly page: string | null;
  /** The failed page's code; null: reported from the menu. */
  readonly code: string | null;
}

const listedRow = z
  .object({ id: z.string(), facts: z.string(), created_at: z.string() })
  .transform((r): ListedReport => {
    const { page, code } = factsSchema.parse(JSON.parse(r.facts));
    return { id: r.id, at: r.created_at, page, code };
  });

/** The latest first. All are kept equally long, so the last to end is the last sent. */
export async function recentReports(storage: StoragePort, now: string): Promise<ListedReport[]> {
  const rows = await storage.query(
    stmt(
      `SELECT id, facts, created_at FROM problem_report
       WHERE expires_at > ? ORDER BY expires_at DESC, id DESC LIMIT ?`,
      now,
      MAX_LISTED,
    ),
  );
  return rows.map((r) => listedRow.parse(r));
}

export async function reportById(
  storage: StoragePort,
  id: string,
  now: string,
): Promise<Report | null> {
  const [row] = await storage.query(
    stmt(
      `SELECT person_id, words, facts, created_at, expires_at FROM problem_report
       WHERE id = ? AND expires_at > ?`,
      id,
      now,
    ),
  );
  return row === undefined ? null : reportRow.parse(row);
}
