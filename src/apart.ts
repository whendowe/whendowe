// SPDX-License-Identifier: AGPL-3.0-or-later

// Work that must not stop other work: a pass over many accounts, calendars or events, where
// one that throws may throw every time. Its failure is told to whoever runs the pass; the
// rest goes on.

/** Told of each failure. What it logs is failureKind, never the error's message (§13/§14). */
export type Failed = (error: unknown) => void;

/** Run one piece; undefined if it failed. With nobody to tell, the failure is thrown. */
export async function apart<T>(
  failed: Failed | undefined,
  work: () => Promise<T>,
): Promise<T | undefined> {
  try {
    return await work();
  } catch (error) {
    if (failed === undefined) throw error;
    failed(error);
    return undefined;
  }
}

/**
 * An error for the log (§14): its kind only. Its message could carry anything — a statement,
 * a response body — so it is not logged.
 */
export function failureKind(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}
