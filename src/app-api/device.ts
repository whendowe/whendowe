// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { type SqlStatement, type StoragePort, stmt } from "../db/port.js";
import { type RandomBytes, uuidv7 } from "../ids.js";
import { hashToken, issueToken } from "../people/tokens.js";
import { cutoff } from "../privacy/retention.js";
import { newCode, provesChallenge } from "./code.js";
import { MAX_PHONE_NAME } from "./contract.js";

// The phones let in to the calendar part of the app (DESIGN §10 rc74 *How the app is let in*).
// A phone is a row: first with a one-time code and the challenge the app gave, then, once the
// code came back with the secret behind that challenge, with a key. Code and key are random and
// kept only as SHA-256 hashes, as sessions are (people/tokens.ts). The key says which phone this
// is and nothing else: it is no session, and only routes/app-api.ts ever looks one up.

/** A key unused this long has ended, and the purge pass takes its phone away. */
export const PHONE_DAYS = 180;

/** Phones connected to one account at a time. */
export const MAX_PHONES = 10;

/** What a phone is called when it didn't say. */
export const A_PHONE = "A phone";

/**
 * A phone's name as it is kept: one line, cut to size. Controls, and the marks that turn text
 * around or hide in it, are dropped: it stands beside Disconnect, and must read as what it is.
 */
export function phoneName(text: string): string {
  const plain = text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, " ").trim();
  return [...plain].slice(0, MAX_PHONE_NAME).join("").trim() || A_PHONE;
}

const firstDay = (now: string) => cutoff(now, PHONE_DAYS).slice(0, 10);

/**
 * Start connecting a phone: a one-time code for the app, or null when the account has as many
 * phones as it may. A code asked for before and not used yet stops working, so an account never
 * has more than one waiting.
 */
export async function issueCode(
  storage: StoragePort,
  input: {
    readonly personId: string;
    readonly name: string;
    readonly challenge: string;
    readonly now: string;
    /** Where Connect was pressed: signing out there disconnects the phone (disconnectSignedOut). */
    readonly sessionId?: string;
    readonly randomBytes?: RandomBytes;
  },
): Promise<string | null> {
  const { code, hash, until } = await newCode(input.now, input.randomBytes);
  await storage.batch([
    stmt("DELETE FROM app_device WHERE person_id = ? AND key_hash IS NULL", input.personId),
    stmt(
      `INSERT INTO app_device
         (id, person_id, name, code_hash, challenge, code_until, created_at, session_id)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?
       WHERE (SELECT count(*) FROM app_device WHERE person_id = ?) < ?`,
      uuidv7(),
      input.personId,
      phoneName(input.name),
      hash,
      input.challenge,
      until,
      input.now,
      input.sessionId ?? null,
      input.personId,
      MAX_PHONES,
    ),
  ]);
  const made = await storage.query(stmt("SELECT 1 FROM app_device WHERE code_hash = ?", hash));
  return made.length === 1 ? code : null;
}

/**
 * The phone's key for its code, once; null for a code that is unknown, used or too old, or a
 * verifier that isn't the one behind its challenge. A wrong verifier writes nothing and leaves
 * the code as it was: another app that picked the code up can neither use it nor spoil it.
 */
export async function exchangeCode(
  storage: StoragePort,
  input: {
    readonly code: string;
    readonly verifier: string;
    readonly now: string;
    readonly randomBytes?: RandomBytes;
  },
): Promise<string | null> {
  const code = await hashToken(input.code);
  const [row] = await storage.query(
    stmt(
      "SELECT challenge FROM app_device WHERE code_hash = ? AND code_until > ?",
      code,
      input.now,
    ),
  );
  if (row === undefined) return null;
  const { challenge } = z.object({ challenge: z.string() }).parse(row);
  if (!(await provesChallenge(input.verifier, challenge))) return null;
  const { token, hash } = await issueToken(input.randomBytes);
  // One statement decides who used it: of two at once, the second finds no such code.
  const used = await storage.query(
    stmt(
      `UPDATE app_device SET key_hash = ?, used_on = ?,
              code_hash = NULL, challenge = NULL, code_until = NULL
       WHERE code_hash = ? AND code_until > ? RETURNING id`,
      hash,
      input.now.slice(0, 10),
      code,
      input.now,
    ),
  );
  return used.length === 1 ? token : null;
}

/** A phone whose key was shown: which one, and whose. */
export interface Phone {
  readonly id: string;
  readonly personId: string;
}

/**
 * The phone a key belongs to; null for one that is unknown, disconnected or unused too long.
 * Its first use in a day is written down, the only write using it makes.
 */
export async function phoneOf(
  storage: StoragePort,
  key: string,
  now: string,
): Promise<Phone | null> {
  const [row] = await storage.query(
    stmt(
      "SELECT id, person_id, used_on FROM app_device WHERE key_hash = ? AND used_on >= ?",
      await hashToken(key),
      firstDay(now),
    ),
  );
  if (row === undefined) return null;
  const r = z.object({ id: z.string(), person_id: z.string(), used_on: z.string() }).parse(row);
  const today = now.slice(0, 10);
  if (r.used_on < today)
    await storage.batch([
      stmt("UPDATE app_device SET used_on = ? WHERE id = ? AND used_on < ?", today, r.id, today),
    ]);
  return { id: r.id, personId: r.person_id };
}

/**
 * An account as the app may know it (contract.ts `account`): a hash of its id, itself random, so
 * it says nothing about whose it is and matches no id seen anywhere else.
 */
export const accountMark = (personId: string): Promise<string> =>
  hashToken(`app-account:v1:${personId}`);

/** A connected phone, for the account page and the export; never its key. */
export interface ConnectedPhone {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly usedOn: string;
}

/** The phones connected to an account, newest first. */
export async function listPhones(
  storage: StoragePort,
  personId: string,
  now: string,
): Promise<ConnectedPhone[]> {
  const rows = await storage.query(
    stmt(
      `SELECT id, name, created_at, used_on FROM app_device
       WHERE person_id = ? AND key_hash IS NOT NULL AND used_on >= ?
       ORDER BY created_at DESC, id DESC`,
      personId,
      firstDay(now),
    ),
  );
  return rows.map((raw) => {
    const r = z
      .object({
        id: z.string(),
        name: z.string(),
        created_at: z.string(),
        used_on: z.string(),
      })
      .parse(raw);
    return {
      id: r.id,
      name: r.name,
      createdAt: r.created_at,
      usedOn: r.used_on,
    };
  });
}

/**
 * Disconnect one of your phones: its key ends at once, and its name goes. What it saved stays
 * saved, and what became of each entry stays known (app_entry), for the phone to be connected again
 * without adding anything twice.
 */
export async function disconnectPhone(
  storage: StoragePort,
  personId: string,
  id: string,
): Promise<void> {
  await storage.batch([
    stmt("DELETE FROM app_device WHERE id = ? AND person_id = ?", id, personId),
  ]);
}

/**
 * Signing a phone out disconnects its calendar: the phone Connect was pressed on in that sign-in.
 * A sign-in ends by itself after 30 days and the calendar goes on, so signing the app out also
 * takes the account's phones that no sign-in stands for any more: one of them may be this one.
 * Signing out anywhere else leaves phones as they are.
 */
export async function disconnectSignedOut(
  storage: StoragePort,
  signedOut: { readonly personId: string; readonly sessionId: string; readonly now: string },
): Promise<void> {
  const { personId, sessionId, now } = signedOut;
  await storage.batch([
    stmt(
      `DELETE FROM app_device WHERE person_id = ? AND (session_id = ? OR (
         EXISTS (SELECT 1 FROM session o WHERE o.id = ? AND o.person_id = ? AND o.via = 'app')
         AND NOT EXISTS (SELECT 1 FROM session s WHERE s.id = app_device.session_id
                           AND s.revoked_at IS NULL AND s.expires_at > ?)))`,
      personId,
      sessionId,
      sessionId,
      personId,
      now,
    ),
  ]);
}

/** Signed in again as the same account in the same place: its phone goes with the new sign-in. */
export const samePhoneStatement = (from: string, to: string): SqlStatement =>
  stmt("UPDATE app_device SET session_id = ? WHERE session_id = ?", to, from);

/** Every phone of an account but the one connected in this session, and any code still waiting. */
export const disconnectOthersStatement = (personId: string, sessionId: string): SqlStatement =>
  stmt(
    "DELETE FROM app_device WHERE person_id = ? AND (session_id IS NULL OR session_id <> ? OR key_hash IS NULL)",
    personId,
    sessionId,
  );

/** Disconnect every phone of an account: when its deletion is asked for, and with it. */
export const disconnectAllStatement = (personId: string): SqlStatement =>
  stmt("DELETE FROM app_device WHERE person_id = ?", personId);

/**
 * The phones whose time is up: unused for PHONE_DAYS, or never finished connecting, a day after
 * the code ran out. A constant fragment, taking `phonesOverParams`.
 */
export const PHONES_OVER = "(used_on < ? OR (key_hash IS NULL AND code_until < ?))";
export const phonesOverParams = (now: string) => [firstDay(now), cutoff(now, 1)] as const;
