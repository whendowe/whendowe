// SPDX-License-Identifier: AGPL-3.0-or-later
import type { StoragePort } from "../db/port.js";
import { uuidv7 } from "../ids.js";
import { findPersonByEmail, normalizeEmail, type Person } from "./person.js";

// Who can make an account (DESIGN §10 rc80): anyone, or, with SIGN_UP=invited, whoever someone
// already on the instance named. Naming an address on an event or a question, or giving it a
// capability, makes its person (person.ts findOrCreatePerson), as signing in once did. An
// invitation to a group makes nobody until it is accepted, so an open one counts beside that.
// Nobody approves anyone: whoever is here names others.

/** SIGN_UP=invited, and who needs no naming: the addresses in OPERATOR_EMAILS, normalised. */
export interface InvitedOnly {
  readonly operators: readonly string[];
}

/** An invitation to a group still open for address `?`, at `?`. */
const INVITED = `EXISTS (SELECT 1 FROM group_invite
  WHERE email = ? AND accepted_at IS NULL AND expires_at > ?)`;

/** Whether address `?` may be sent a sign-in link: 1 for any, or one that was named. */
export const MAY_SIGN_IN = `(? = 1 OR EXISTS (SELECT 1 FROM person WHERE email = ?) OR ${INVITED})`;

/** MAY_SIGN_IN's parameters; with no `invitedOnly`, every address may. */
export function maySignInParams(
  email: string,
  now: string,
  invitedOnly: InvitedOnly | undefined,
): readonly (string | number)[] {
  const any = invitedOnly === undefined || invitedOnly.operators.includes(email);
  return [any ? 1 : 0, email, email, now];
}

/**
 * The person for an address proven another way than by our link (Sign in with Google), made if
 * the address was named; null if nobody did. Checked in the statement that makes them.
 */
export async function findOrMakeNamed(
  storage: StoragePort,
  rawEmail: string,
  options: { readonly now: string; readonly invitedOnly: InvitedOnly },
): Promise<Person | null> {
  const email = normalizeEmail(rawEmail);
  await storage.batch([
    {
      sql: `INSERT INTO person (id, email, created_at)
            SELECT ?, ?, ? WHERE ${MAY_SIGN_IN}
            ON CONFLICT(email) DO NOTHING`,
      params: [
        uuidv7(),
        email,
        options.now,
        ...maySignInParams(email, options.now, options.invitedOnly),
      ],
    },
  ]);
  return findPersonByEmail(storage, email);
}
