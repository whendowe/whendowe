// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import type { SqlStatement, StoragePort } from "../db/port.js";
import { uuidv7 } from "../ids.js";
import { isSuppressed } from "../privacy/suppression.js";
import {
  type EditTier,
  editTierSchema,
  type GroupMembership,
  type Visibility,
  visibilitySchema,
} from "./group.js";
import { counted, LimitReachedError, type Making } from "./limits.js";
import { findOrCreatePerson, normalizeEmail, type Shown, shownAs } from "./person.js";
import { hashToken, issueToken } from "./tokens.js";

// Group invites (MVP-1 slice D2).
//
// An invite is ALSO a sign-in. The link went to that exact address, so following it
// proves ownership just as a magic link does — one click to join, rather than an
// invite email followed by a separate sign-in email. The trade-off, stated plainly:
// an unused invite is a sign-in link for that address for INVITE_TTL_MS (7 days, vs
// 15 minutes for a magic link). Mitigations: single use, hash-only storage, built from
// PUBLIC_BASE_URL, and the accept page names the group, the inviter and the account.

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Per-group invites per rolling day — bounds a runaway form and the mail budget. */
export const INVITES_PER_GROUP_PER_DAY = 50;

// The tiers live in group.ts (a group member's defaults), and are re-exported here for the
// modules that have always imported them from invites.
export { type EditTier, editTierSchema, type Visibility, visibilitySchema } from "./group.js";

export type CreateInviteResult =
  | {
      readonly ok: true;
      readonly token: string;
      readonly email: string;
      readonly expiresAt: string;
    }
  | {
      readonly ok: false;
      readonly reason: "not_organizer" | "already_member" | "rate_limited" | "unreachable";
    }
  /** rc82: the inviter named as many new addresses as they can in a day. */
  | { readonly ok: false; readonly reason: "full"; readonly why: LimitReachedError };

function shift(iso: string, ms: number): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) throw new Error("invalid `now`");
  return new Date(t + ms).toISOString();
}

/**
 * Invite an address into a group. Only an organizer may, and the caller must hold the
 * PROVEN membership (from findGroupForMember) — there is no way to call this with a
 * bare group id.
 */
export async function createInvite(
  storage: StoragePort,
  membership: GroupMembership,
  input: {
    readonly email: string;
    readonly invitedBy: string;
    readonly editTier: EditTier;
    readonly visibility: Visibility;
    /** rc82: what naming this address counts (./known.ts); absent, it isn't counted. */
    readonly naming?: Making | undefined;
    readonly now: string;
    readonly newId?: () => string;
  },
): Promise<CreateInviteResult> {
  if (membership.role !== "organizer") return { ok: false, reason: "not_organizer" };
  const email = normalizeEmail(input.email);
  const groupId = membership.group.id;
  // An opt-out from the inviter, the group or everyone (rc24): refused, without saying which.
  if (await isSuppressed(storage, email, { senderId: input.invitedBy, groupId }))
    return { ok: false, reason: "unreachable" };

  const existing = await storage.query({
    sql: `SELECT 1 AS present FROM group_member m JOIN person p ON p.id = m.person_id
          WHERE m.group_id = ? AND p.email = ?`,
    params: [groupId, email],
  });
  // Check-then-insert, deliberately not atomic: the only race is two organizers
  // inviting someone who joins in between, which yields one redundant invite —
  // harmless, because acceptInvite keeps an existing membership as it is.
  if (existing.length > 0) return { ok: false, reason: "already_member" };

  const { token, hash } = await issueToken();
  const expiresAt = shift(input.now, INVITE_TTL_MS);
  // Rate limit and insert as ONE statement, the same reservation shape as the mail cap
  // and login requests: concurrent submissions cannot each see room.
  const id = (input.newId ?? (() => uuidv7()))();
  const write: SqlStatement = {
    sql: `INSERT INTO group_invite
            (id, group_id, email, token_hash, invited_by, edit_tier, visibility, expires_at, created_at)
          SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
          WHERE (SELECT count(*) FROM group_invite WHERE group_id = ? AND created_at > ?) < ?`,
    params: [
      id,
      groupId,
      email,
      hash,
      input.invitedBy,
      input.editTier,
      input.visibility,
      expiresAt,
      input.now,
      groupId,
      shift(input.now, -24 * 60 * 60 * 1000),
      INVITES_PER_GROUP_PER_DAY,
    ],
  };
  try {
    await counted(storage, input.naming, (count) => storage.batch([write, ...count]), {
      sql: "EXISTS (SELECT 1 FROM group_invite WHERE id = ?)",
      params: [id],
    });
  } catch (error) {
    if (error instanceof LimitReachedError) return { ok: false, reason: "full", why: error };
    throw error;
  }
  const rows = await storage.query({
    sql: "SELECT 1 AS present FROM group_invite WHERE id = ?",
    params: [id],
  });
  return rows.length === 0
    ? { ok: false, reason: "rate_limited" }
    : { ok: true, token, email, expiresAt };
}

/**
 * What following an invite proves. Emailed, the address is theirs. Copied (rc60, an instance
 * without mail), only that the inviter gave it to them: so it signs in someone who has never
 * signed in only while their account holds nothing the inviter didn't put there.
 */
export interface CopiedInvite {
  /** The addresses the configuration names as operators: never signed in by a copied invite. */
  readonly operators: readonly string[];
}

/**
 * SQL, 1 or 0: whether person `a` holds something that inviter `i.invited_by` didn't give them,
 * besides group `i.group_id`: a place on an event or a question, unless the inviter typed their
 * address there (`added_by`) and still edits the one or is in the other; another group; an
 * answer someone lets them read; a part in running the instance. Unknown counts as not given.
 */
const HOLDS_MORE = `(
  EXISTS (SELECT 1 FROM event_participation ep WHERE ep.person_id = a.id AND NOT EXISTS
    (SELECT 1 FROM event_participation g WHERE g.canonical_event_id = ep.canonical_event_id
       AND g.person_id = i.invited_by AND g.person_id = ep.added_by AND g.edit_tier = 'edit'))
  OR EXISTS (SELECT 1 FROM plan_thread_member tm WHERE tm.person_id = a.id AND NOT EXISTS
    (SELECT 1 FROM plan_thread_member g WHERE g.thread_id = tm.thread_id
       AND g.person_id = i.invited_by AND g.person_id = tm.added_by))
  OR EXISTS (SELECT 1 FROM group_member gm WHERE gm.person_id = a.id AND gm.group_id <> i.group_id)
  OR EXISTS (SELECT 1 FROM answer_reader ar WHERE ar.reader_person_id = a.id)
  OR EXISTS (SELECT 1 FROM account_capability ac WHERE ac.person_id = a.id)
  OR EXISTS (SELECT 1 FROM directory_curator dc WHERE dc.person_id = a.id)
  OR EXISTS (SELECT 1 FROM instance_operator io WHERE io.person_id = a.id))`;

const peekSchema = z.object({
  group_name: z.string(),
  group_id: z.string(),
  invited_by: z.string(),
  inviter_email: z.string(),
  inviter_name: z.string().nullable(),
  inviter_handle: z.string().nullable(),
  inviter_show_email: z.number().nullable(),
  email: z.string(),
  newcomer: z.number(),
});

export interface InvitePreview {
  readonly groupName: string;
  /** As the group sees the inviter (DESIGN §10 rc21). */
  readonly inviter: Shown;
  /** The address invited. */
  readonly email: string;
  /**
   * Whether that address has never signed in: only then does accepting sign it in (rc42), and
   * by a copied invite only if the account holds nothing from anyone else (HOLDS_MORE).
   */
  readonly newcomer: boolean;
}

/** What a still-valid invite would do, WITHOUT using it (the GET page; mail scanners). */
export async function peekInvite(
  storage: StoragePort,
  token: string,
  now: string,
  copied?: CopiedInvite,
): Promise<InvitePreview | null> {
  const rows = await storage.query({
    sql: `SELECT g.name AS group_name, g.id AS group_id, i.invited_by, p.email AS inviter_email,
                 p.display_name AS inviter_name, m.handle AS inviter_handle,
                 m.show_email AS inviter_show_email, i.email,
                 NOT EXISTS (SELECT 1 FROM person a
                             WHERE a.email = i.email
                               AND (a.signed_in_at IS NOT NULL OR (? = 1 AND ${HOLDS_MORE}))) AS newcomer
          FROM group_invite i
          JOIN person_group g ON g.id = i.group_id
          JOIN person p ON p.id = i.invited_by
          LEFT JOIN group_member m ON m.group_id = i.group_id AND m.person_id = i.invited_by
          WHERE i.token_hash = ? AND i.accepted_at IS NULL AND i.expires_at > ?`,
    params: [copied === undefined ? 0 : 1, await hashToken(token), now],
  });
  if (rows[0] === undefined) return null;
  const r = peekSchema.parse(rows[0]);
  return {
    groupName: r.group_name,
    inviter: shownAs(
      r.invited_by,
      {
        email: r.inviter_email,
        display_name: r.inviter_name,
        handle: r.inviter_handle,
        show_email: r.inviter_show_email,
        added_by: null,
      },
      r.group_id,
      null,
    ),
    email: r.email,
    newcomer: r.newcomer === 1 && copied?.operators.includes(r.email) !== true,
  };
}

const acceptedSchema = z.object({
  id: z.string(),
  group_id: z.string(),
  email: z.string(),
  edit_tier: editTierSchema,
  visibility: visibilitySchema,
});

export interface AcceptedInvite {
  readonly groupId: string;
  readonly groupName: string;
  readonly personId: string;
  /**
   * The address had never signed in (rc42): the invite may sign it in. An account that has
   * signed in before is joined only, and by a copied invite so is one that holds something
   * from anyone but the inviter (HOLDS_MORE).
   */
  readonly newcomer: boolean;
}

/**
 * Use an invite: exactly once (UPDATE … WHERE unused AND unexpired RETURNING), then
 * create the person if new and add them as a member. Re-joining is harmless:
 * ON CONFLICT DO NOTHING keeps an existing membership, and its role, as it was.
 * Never signs anyone in: the caller does, and only a newcomer (rc42).
 */
export async function acceptInvite(
  storage: StoragePort,
  token: string,
  now: string,
  copied?: CopiedInvite,
): Promise<AcceptedInvite | null> {
  const rows = await storage.query({
    sql: `UPDATE group_invite SET accepted_at = ?
          WHERE token_hash = ? AND accepted_at IS NULL AND expires_at > ?
          RETURNING id, group_id, email, edit_tier, visibility`,
    params: [now, await hashToken(token), now],
  });
  if (rows[0] === undefined) return null;
  const invite = acceptedSchema.parse(rows[0]);
  const person = await findOrCreatePerson(storage, invite.email, { now });
  await storage.batch([
    {
      sql: `INSERT INTO group_member
              (group_id, person_id, role, default_edit_tier, default_visibility, joined_at)
            VALUES (?, ?, 'member', ?, ?, ?)
            ON CONFLICT(group_id, person_id) DO NOTHING`,
      params: [invite.group_id, person.id, invite.edit_tier, invite.visibility, now],
    },
  ]);
  const seen = await storage.query({
    sql: `SELECT g.name, a.signed_in_at IS NULL AND (? = 0 OR NOT ${HOLDS_MORE}) AS newcomer
          FROM group_invite i JOIN person_group g ON g.id = i.group_id JOIN person a ON a.id = ?
          WHERE i.id = ?`,
    params: [copied === undefined ? 0 : 1, person.id, invite.id],
  });
  const row = z.object({ name: z.string(), newcomer: z.number() }).parse(seen[0]);
  return {
    groupId: invite.group_id,
    groupName: row.name,
    personId: person.id,
    newcomer: row.newcomer === 1 && copied?.operators.includes(invite.email) !== true,
  };
}
