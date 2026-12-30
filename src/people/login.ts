// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import type { StoragePort } from "../db/port.js";
import { uuidv7 } from "../ids.js";
import { normalizeEmail } from "./person.js";
import { type InvitedOnly, MAY_SIGN_IN, maySignInParams } from "./sign-up.js";
import { hashToken, issueToken } from "./tokens.js";

// Magic-link login (DESIGN §13 token-link rules): single-purpose, short-lived,
// single-use. Sign-up and sign-in are the same flow — the first consumed link for an
// address creates its person (person.ts), and REQUESTING a link creates nothing, so
// typos and strangers leave no accounts behind.

/** Long enough to switch to a mail app; short enough that a stale link is useless. */
export const LOGIN_TOKEN_TTL_MS = 15 * 60 * 1000;

/**
 * Per-address requests allowed in the rate-limit window. Past them, one more is allowed whenever no
 * emailed link still works, so whoever asked before, the wait is never longer than a link lasts.
 */
export const LOGIN_REQUESTS_PER_WINDOW = 5;
export const LOGIN_RATE_WINDOW_MS = 60 * 60 * 1000;

function plusMs(iso: string, ms: number): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) throw new Error("invalid `now`");
  return new Date(t + ms).toISOString();
}

export type IssueResult =
  | {
      readonly ok: true;
      readonly token: string;
      readonly email: string;
      readonly expiresAt: string;
    }
  /** `refused`: under `invitedOnly`, and either too many links or nobody named the address. */
  | { readonly ok: false; readonly reason: "rate_limited" | "refused" };

/**
 * Issue a login token for an address, if it is under its rate limit, or no emailed link of its
 * own works any more: "use the newest one" is then always something they can do.
 *
 * The rate limit and the insert are ONE statement (… WHERE recent count < limit
 * RETURNING id), the same reservation shape as the mail cap: concurrent requests
 * cannot each see room. It protects the person's inbox from being flooded by someone
 * else typing their address, and the mail cap from one address eating the budget.
 */
export async function issueLoginToken(
  storage: StoragePort,
  rawEmail: string,
  options: {
    readonly now: string;
    readonly newId?: () => string;
    /** rc30: the guest whose answers using this link moves to the address (L2). */
    readonly guestId?: string | undefined;
    /** rc51: the page to land on once the link is used; the caller checks it is local. */
    readonly next?: string | undefined;
    /** rc80: only for an address that was named, checked in the statement that writes it. */
    readonly invitedOnly?: InvitedOnly | undefined;
  },
): Promise<IssueResult> {
  const email = normalizeEmail(rawEmail);
  const { token, hash } = await issueToken();
  const expiresAt = plusMs(options.now, LOGIN_TOKEN_TTL_MS);
  const windowStart = plusMs(options.now, -LOGIN_RATE_WINDOW_MS);
  const rows = await storage.query({
    sql: `INSERT INTO login_token (id, token_hash, email, expires_at, created_at, guest_id, next_path)
          SELECT ?, ?, ?, ?, ?, ?, ?
          WHERE ((SELECT count(*) FROM login_token WHERE email = ? AND created_at > ?) < ?
              OR NOT EXISTS (SELECT 1 FROM login_token WHERE email = ? AND via IS NULL
                               AND consumed_at IS NULL AND expires_at > ?))
            AND ${MAY_SIGN_IN}
          RETURNING id`,
    params: [
      (options.newId ?? (() => uuidv7()))(),
      hash,
      email,
      expiresAt,
      options.now,
      options.guestId ?? null,
      options.next ?? null,
      email,
      windowStart,
      LOGIN_REQUESTS_PER_WINDOW,
      email,
      options.now,
      ...maySignInParams(email, options.now, options.invitedOnly),
    ],
  });
  return rows.length === 0
    ? { ok: false, reason: options.invitedOnly === undefined ? "rate_limited" : "refused" }
    : { ok: true, token, email, expiresAt };
}

const linkSchema = z.object({
  email: z.string(),
  guest_id: z.string().nullable(),
  next_path: z.string().nullable(),
  via: z.string().nullable(),
});

/**
 * What a used login link proves: its address, the guest it moves there, if any (rc30), and
 * the page that asked for it (rc51), unchecked — the caller checks it is local.
 */
export interface UsedLoginLink {
  readonly email: string;
  readonly guestId: string | null;
  readonly next: string | null;
  /**
   * rc60: `console` when a shell in the container made it, `device` when the account made it
   * on its own page (Sign in on another device); absent when it was mailed.
   */
  readonly via?: "console" | "device";
}

/**
 * Consume a login token: the email it proves, or null.
 *
 * ONE statement — UPDATE … WHERE unconsumed AND unexpired RETURNING email — so a
 * link clicked twice at once (a double-click, or a mail scanner racing the human)
 * succeeds exactly once. Null for unknown, used and expired alike: the caller has no
 * need to know which, and telling an attacker would only help them.
 */
export async function consumeLoginToken(
  storage: StoragePort,
  token: string,
  options: { readonly now: string },
): Promise<string | null> {
  return (await consumeLoginLink(storage, token, options))?.email ?? null;
}

/** consumeLoginToken, with what the link carries (rc30, rc51). The same single statement. */
export async function consumeLoginLink(
  storage: StoragePort,
  token: string,
  options: { readonly now: string },
): Promise<UsedLoginLink | null> {
  const rows = await storage.query({
    sql: `UPDATE login_token SET consumed_at = ?
          WHERE token_hash = ? AND consumed_at IS NULL AND expires_at > ?
          RETURNING email, guest_id, next_path, via`,
    params: [options.now, await hashToken(token), options.now],
  });
  if (rows[0] === undefined) return null;
  const row = linkSchema.parse(rows[0]);
  return {
    email: row.email,
    guestId: row.guest_id,
    next: row.next_path,
    ...(row.via === "console" || row.via === "device" ? { via: row.via } : {}),
  };
}

/**
 * The address a still-valid token would sign in as, WITHOUT consuming it.
 *
 * Backs the GET confirm page: email security scanners open links automatically, so
 * a GET that consumed the token would burn people's links before they click. GET
 * shows "Sign in as …? [Continue]"; only the POST consumes, and only from that page
 * (web/page-mark.ts), which names whose account it is: so nobody is signed in to
 * someone ELSE's account without having been shown it.
 */
export async function peekLoginToken(
  storage: StoragePort,
  token: string,
  options: { readonly now: string },
): Promise<string | null> {
  return (await peekLoginLink(storage, token, options))?.email ?? null;
}

/** peekLoginToken, with the guest whose answers the link offers to move (rc30). Reads only. */
export async function peekLoginLink(
  storage: StoragePort,
  token: string,
  options: { readonly now: string },
): Promise<{ readonly email: string; readonly guestId: string | null } | null> {
  const rows = await storage.query({
    sql: `SELECT email, guest_id FROM login_token
          WHERE token_hash = ? AND consumed_at IS NULL AND expires_at > ?`,
    params: [await hashToken(token), options.now],
  });
  if (rows[0] === undefined) return null;
  const row = linkSchema.pick({ email: true, guest_id: true }).parse(rows[0]);
  return { email: row.email, guestId: row.guest_id };
}
