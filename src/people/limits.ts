// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import type { SqlStatement, StoragePort } from "../db/port.js";
import { uuidv7 } from "../ids.js";

// What one account can make (DESIGN §10 rc80): so many events, questions and groups in any 24
// hours, and so many new addresses named (rc82, people/known.ts namingOf), far above what a person does by hand. Counted by rows of their own (account_made), not by
// the things: one deleted, left or handed over was still made, and events a phone added, which
// have a limit of their own (app-api/saved.ts), aren't counted. A row says who, what kind, how
// many and when, never which, and goes after a day (privacy/purge.ts).
//
// The count is the first statement of the batch that makes the thing. Past the limit it has no id
// to insert, so the batch fails whole and nothing is made; two at once can't both see room.

export interface AccountLimits {
  readonly events: number;
  readonly questions: number;
  readonly groups: number;
  /** rc82: addresses named of people you share nothing with yet. */
  readonly addresses: number;
  /** Calendars followed at once, by a person or by a group (following/follow.ts). */
  readonly follows: number;
}

/** The settings' defaults (config.ts). */
export const DEFAULT_LIMITS: AccountLimits = {
  events: 100,
  questions: 50,
  groups: 10,
  addresses: 100,
  follows: 20,
};

/** What an account is about to make. With no `limits`, nothing is counted. */
export interface Making {
  readonly personId: string;
  readonly kind: "events" | "questions" | "groups" | "addresses";
  /** How many at once; one by default. */
  readonly n?: number;
  readonly now: string;
  readonly limits: AccountLimits | undefined;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const dayBefore = (now: string) => new Date(Date.parse(now) - DAY_MS).toISOString();

const at = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

function refusal(kind: Making["kind"], until: string | null): string {
  // Several are named at once, so there may be room for some of them.
  if (kind === "addresses")
    return `That is more new people than one account can add in a day.${until === null ? "" : ` There is room for them from ${at(until)}.`}`;
  return until === null
    ? `That is more ${kind} than one account can make in a day.`
    : `You've made as many ${kind} as one account can in a day. You can make more from ${at(until)}.`;
}

/** Past a limit: nothing was made. The message is for whoever asked. */
export class LimitReachedError extends Error {
  constructor(
    kind: Making["kind"],
    /** When there is room again; null when so many at once never fit. */
    readonly until: string | null,
  ) {
    super(refusal(kind, until));
    this.name = "LimitReachedError";
  }

  /** When there is room again, as a page says it, for someone whose limit it isn't. */
  get when(): string | null {
    return this.until === null ? null : at(this.until);
  }
}

/** Counts it, or fails the batch it is in. `only` holds it to what the batch really does. */
function countStatement(m: Making, limit: number, only?: SqlStatement): SqlStatement {
  const n = m.n ?? 1;
  return {
    sql: `INSERT INTO account_made (id, person_id, kind, n, created_at)
          SELECT CASE WHEN (SELECT coalesce(sum(n), 0) FROM account_made
                            WHERE person_id = ? AND kind = ? AND created_at > ?) + ? <= ?
                      THEN ? END, ?, ?, ?, ?
          WHERE ${only?.sql ?? "1 = 1"}`,
    params: [
      m.personId,
      m.kind,
      dayBefore(m.now),
      n,
      limit,
      uuidv7(),
      m.personId,
      m.kind,
      n,
      m.now,
      ...(only?.params ?? []),
    ],
  };
}

/** Throws when there is no room now, before anything is done on the way to making it. Reads only. */
export async function refuseWhenFull(storage: StoragePort, m: Making | undefined): Promise<void> {
  if (m?.limits === undefined) return;
  const rows = (
    await storage.query({
      sql: `SELECT n, created_at FROM account_made
            WHERE person_id = ? AND kind = ? AND created_at > ? ORDER BY created_at`,
      params: [m.personId, m.kind, dayBefore(m.now)],
    })
  ).map((r) => z.object({ n: z.number(), created_at: z.string() }).parse(r));
  let over = rows.reduce((sum, r) => sum + r.n, m.n ?? 1) - m.limits[m.kind];
  if (over <= 0) return;
  for (const r of rows) {
    over -= r.n;
    if (over <= 0)
      throw new LimitReachedError(
        m.kind,
        new Date(Date.parse(r.created_at) + DAY_MS).toISOString(),
      );
  }
  throw new LimitReachedError(m.kind, null);
}

/**
 * Make it, counted: `write` puts the statement it is given in its own batch, ahead of what it
 * makes. A LimitReachedError when that is what stopped it; any other failure as it was.
 */
export async function counted<T>(
  storage: StoragePort,
  m: Making | undefined,
  write: (count: readonly SqlStatement[]) => Promise<T>,
  only?: SqlStatement,
): Promise<T> {
  if (m?.limits === undefined) return write([]);
  try {
    return await write([countStatement(m, m.limits[m.kind], only)]);
  } catch (error) {
    await refuseWhenFull(storage, m);
    throw error;
  }
}

/** Its rows go with the account. */
export const forgetMadeStatement = (personId: string): SqlStatement => ({
  sql: "DELETE FROM account_made WHERE person_id = ?",
  params: [personId],
});

/** What is kept of it, for the account's export. */
export async function madeLately(
  storage: StoragePort,
  personId: string,
): Promise<{ readonly what: string; readonly how_many: number; readonly at: string }[]> {
  const rows = await storage.query({
    sql: "SELECT kind, n, created_at FROM account_made WHERE person_id = ? ORDER BY created_at, id",
    params: [personId],
  });
  return rows.map((row) => {
    const r = z.object({ kind: z.string(), n: z.number(), created_at: z.string() }).parse(row);
    return { what: r.kind, how_many: r.n, at: r.created_at };
  });
}
