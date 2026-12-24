// SPDX-License-Identifier: AGPL-3.0-or-later
import type { RandomBytes } from "../ids.js";
import { codeChallengeFor, timingSafeEqual } from "../oauth/pkce.js";
import { issueToken } from "../people/tokens.js";
import { CODE_SECONDS } from "./contract.js";

// The one-time codes a page hands to the phone app (DESIGN §10 rc74): random, kept only as a
// hash, good for two minutes, and tied to the app that asked by PKCE (S256). What a code gives is
// decided by the table it is kept in, so one made for one thing is not found by another.

export interface NewCode {
  /** For the app's link; never stored. */
  readonly code: string;
  readonly hash: string;
  readonly until: string;
}

export async function newCode(now: string, randomBytes?: RandomBytes): Promise<NewCode> {
  const { token, hash } = await issueToken(randomBytes);
  const until = new Date(Date.parse(now) + CODE_SECONDS * 1000).toISOString();
  return { code: token, hash, until };
}

/** Whether this verifier is the secret behind the challenge, compared in constant time. */
export async function provesChallenge(verifier: string, challenge: string): Promise<boolean> {
  return timingSafeEqual(await codeChallengeFor(verifier), challenge);
}
