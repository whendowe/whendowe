// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { type SqlStatement, type StoragePort, stmt } from "../db/port.js";
import type { RandomBytes } from "../ids.js";
import { withdrawDeviceLinkStatement } from "../people/setup.js";
import { hashToken } from "../people/tokens.js";
import { newCode, provesChallenge } from "./code.js";
import { disconnectOthersStatement } from "./device.js";

// Continue in the app (DESIGN §10 rc74 *Everything the website does, the app does*): a one-time
// code that signs the app in to the whole account. It works as a phone's code does (code.ts), and
// is kept in a table of its own, so neither kind can be exchanged for what the other gives.

/** A code that signs the app in as this person. One made before and not used stops working. */
export async function issueSignInCode(
  storage: StoragePort,
  input: {
    readonly personId: string;
    readonly challenge: string;
    readonly now: string;
    readonly randomBytes?: RandomBytes;
  },
): Promise<string> {
  const { code, hash, until } = await newCode(input.now, input.randomBytes);
  await storage.batch([
    stmt(
      `INSERT INTO app_sign_in (person_id, code_hash, challenge, code_until) VALUES (?, ?, ?, ?)
       ON CONFLICT (person_id) DO UPDATE SET code_hash = excluded.code_hash,
         challenge = excluded.challenge, code_until = excluded.code_until`,
      input.personId,
      hash,
      input.challenge,
      until,
    ),
  ]);
  return code;
}

interface Shown {
  readonly code: string;
  readonly verifier: string;
  readonly now: string;
}

/**
 * Whom a code would sign in, without using it; null for one that is unknown, used or too old, or
 * a verifier that isn't the one behind its challenge.
 */
export async function peekSignIn(storage: StoragePort, shown: Shown): Promise<string | null> {
  const [row] = await storage.query(
    stmt(
      "SELECT person_id, challenge FROM app_sign_in WHERE code_hash = ? AND code_until > ?",
      await hashToken(shown.code),
      shown.now,
    ),
  );
  if (row === undefined) return null;
  const r = z.object({ person_id: z.string(), challenge: z.string() }).parse(row);
  return (await provesChallenge(shown.verifier, r.challenge)) ? r.person_id : null;
}

/** Use a code, once: of two at once, the second finds none. Null as peekSignIn's is. */
export async function takeSignIn(storage: StoragePort, shown: Shown): Promise<string | null> {
  if ((await peekSignIn(storage, shown)) === null) return null;
  const [row] = await storage.query(
    stmt(
      "DELETE FROM app_sign_in WHERE code_hash = ? AND code_until > ? RETURNING person_id",
      await hashToken(shown.code),
      shown.now,
    ),
  );
  return row === undefined ? null : z.string().parse(row.person_id);
}

/**
 * Signing out, anywhere, also ends what would still sign these people in: a code waiting for the
 * app, and a link for another device. Somebody ending what is signed in as them doesn't mean
 * anything to be let in after it.
 */
export async function dropWaitingSignIns(
  storage: StoragePort,
  personIds: readonly string[],
  now: string,
): Promise<void> {
  await storage.batch(personIds.flatMap((id) => dropWaitingSignInStatements(id, now)));
}

export const dropWaitingSignInStatements = (personId: string, now: string): SqlStatement[] => [
  dropSignInStatement(personId),
  withdrawDeviceLinkStatement(personId, now),
];

/**
 * Sign out everywhere else: every session of the account but the one it is asked from, every phone
 * but the one connected in that session, and what would still sign someone in. For someone who
 * thinks another person is signed in as them, so nothing is left to end one by one.
 */
export async function signOutElsewhere(
  storage: StoragePort,
  from: { readonly personId: string; readonly sessionId: string; readonly now: string },
): Promise<void> {
  const { personId, sessionId, now } = from;
  await storage.batch([
    stmt(
      "UPDATE session SET revoked_at = ? WHERE person_id = ? AND id <> ? AND revoked_at IS NULL",
      now,
      personId,
      sessionId,
    ),
    disconnectOthersStatement(personId, sessionId),
    ...dropWaitingSignInStatements(personId, now),
  ]);
}

/** A person's code that is still waiting goes: with their account, or its asked-for deletion. */
export const dropSignInStatement = (personId: string): SqlStatement =>
  stmt("DELETE FROM app_sign_in WHERE person_id = ?", personId);
