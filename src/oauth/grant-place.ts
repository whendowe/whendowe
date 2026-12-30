// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The place a person's Google tokens are bound to (crypto/tokens.ts): whose they are, and which of
 * the two, so that neither opens on somebody else's connection or as the other.
 */
export const grantPlace = (ownerId: string, which: "access" | "refresh"): string =>
  `google-${which}:${ownerId}`;
