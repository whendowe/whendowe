// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { type SqlStatement, type StoragePort, stmt } from "../db/port.js";
import { reapplyErasures } from "./erasure.js";

// Restoring a backup without bringing deleted people back (DESIGN §10 rc21 *the backup tail*).
//
// The erasure ledger is in the database, so a restore rolls it back too, and what was deleted
// since the backup is missing from it: exactly what has to be deleted again. So the operator
// takes the list out before the restore, and gives it back after, before the instance serves
// (README *Restoring a backup*; deploy/node/cli.ts and deploy/cloudflare/erased.ts run these).
//
// The list also holds which accounts are waiting out their 7 days. Rolled back, a request made
// since the backup would be forgotten, and an account someone chose to keep since would be
// erased on the old day. And it holds who asked for no more email (rc24, rc79), or a restore
// would start it again. No address, name or content is in it: ids, times, the hash of the emailed
// link, so that link still works, and the hashes opt-outs are kept by. Whoever tries addresses
// can tell whether one of those is theirs, so the file is kept as carefully as a backup.

const erasedSchema = z.object({
  kind: z.enum(["person", "event", "group", "thread"]),
  id: z.string().min(1),
  erased_at: z.iso.datetime(),
});

const waitingSchema = z.object({
  person_id: z.string().min(1),
  requested_at: z.iso.datetime(),
  erase_after: z.iso.datetime(),
  token_hash: z.string().min(1),
  suppress: z.union([z.literal(0), z.literal(1)]),
  calendar_copies: z.enum(["remove", "keep", "calendar"]),
});

const optedOutSchema = z.object({
  address_hash: z.string().min(1),
  scope: z.enum(["all", "group", "person"]),
  scope_id: z.string(),
  created_at: z.iso.datetime(),
});

const listSchema = z.object({
  whendowe: z.literal("erased-list"),
  taken_at: z.iso.datetime(),
  erased: z.array(erasedSchema),
  waiting: z.array(waitingSchema),
  opted_out: z.array(optedOutSchema),
});

export type ErasedList = z.infer<typeof listSchema>;

/**
 * Everything deleted in the ledger's 35 days, the accounts waiting to be, and the opt-outs. Reads
 * only.
 */
export async function erasedList(storage: StoragePort, now: string): Promise<ErasedList> {
  const erased = await storage.query(
    stmt("SELECT kind, id, erased_at FROM erasure_ledger ORDER BY erased_at, kind, id"),
  );
  const waiting = await storage.query(
    stmt(`SELECT person_id, requested_at, erase_after, token_hash, suppress, calendar_copies
          FROM account_deletion ORDER BY erase_after, person_id`),
  );
  const opted_out = await storage.query(
    stmt(`SELECT address_hash, scope, scope_id, created_at FROM mail_suppression
          ORDER BY created_at, address_hash, scope, scope_id`),
  );
  return listSchema.parse({ whendowe: "erased-list", taken_at: now, erased, waiting, opted_out });
}

/** The list as read back from its file, or null if that isn't one, whole. */
export function parseErasedList(text: string): ErasedList | null {
  try {
    return listSchema.parse(JSON.parse(text));
  } catch {
    return null;
  }
}

/**
 * End every way in that a restored database holds. A backup brings back sessions signed out since,
 * phones disconnected since, and links and codes already used, and nothing says which those are.
 * So all of them end: everyone signs in again, connects their phone again, and is invited again
 * if they hadn't joined yet. The accounts and what is in them are untouched.
 */
export async function signOutEveryone(storage: StoragePort): Promise<void> {
  await storage.batch([
    stmt("DELETE FROM session"),
    stmt("DELETE FROM app_device"),
    stmt("DELETE FROM app_sign_in"),
    stmt("DELETE FROM login_token"),
    stmt("DELETE FROM setup_token"),
    // An invite signs a newcomer in (rc42), so an unused one is a way in too.
    stmt("DELETE FROM group_invite WHERE accepted_at IS NULL"),
  ]);
}

/** Rows written per batch. */
const CHUNK = 100;

/**
 * Sign everyone out of a restored database, give it the list back, then delete again all it
 * brought back. The signing out is first, so that it holds even if the rest stops. Safe to run
 * again, so one that stopped part-way is finished by another. Returns how many accounts,
 * events, groups and plans were deleted again, and how many accounts are waiting.
 */
export async function eraseAgain(
  storage: StoragePort,
  list: ErasedList,
  now: string,
): Promise<{ readonly erased: number; readonly waiting: number }> {
  await signOutEveryone(storage);
  const rows = list.erased.map((r) =>
    stmt(
      "INSERT INTO erasure_ledger (kind, id, erased_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING",
      r.kind,
      r.id,
      r.erased_at,
    ),
  );
  for (let i = 0; i < rows.length; i += CHUNK) await storage.batch(rows.slice(i, i + CHUNK));
  const waiting: SqlStatement[] = [
    // Whoever isn't waiting in the list chose to keep their account since the backup.
    stmt("DELETE FROM account_deletion WHERE requested_at <= ?", list.taken_at),
    // An account made since the backup isn't there to wait.
    ...list.waiting.map((w) =>
      stmt(
        `INSERT INTO account_deletion
           (person_id, requested_at, erase_after, token_hash, suppress, calendar_copies)
         SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM person WHERE id = ?)
         ON CONFLICT DO NOTHING`,
        w.person_id,
        w.requested_at,
        w.erase_after,
        w.token_hash,
        w.suppress,
        w.calendar_copies,
        w.person_id,
      ),
    ),
  ];
  await storage.batch(waiting);
  // Before erasing: an opt-out from someone, or from a group, goes when they do.
  const optOuts: SqlStatement[] = [
    // One that isn't in the list was taken back since the backup.
    stmt("DELETE FROM mail_suppression WHERE created_at <= ?", list.taken_at),
    ...list.opted_out.map((o) =>
      stmt(
        `INSERT INTO mail_suppression (address_hash, scope, scope_id, created_at)
         VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`,
        o.address_hash,
        o.scope,
        o.scope_id,
        o.created_at,
      ),
    ),
  ];
  for (let i = 0; i < optOuts.length; i += CHUNK) await storage.batch(optOuts.slice(i, i + CHUNK));
  const erased = await reapplyErasures(storage, now);
  const [left] = await storage.query(stmt("SELECT count(*) AS n FROM account_deletion"));
  return { erased, waiting: z.object({ n: z.number() }).parse(left).n };
}
