// SPDX-License-Identifier: AGPL-3.0-or-later

// The background sync is a convenience: without it the calendar syncs when the app is opened. So
// whatever goes wrong with it is written to the phone's log, and the app opens all the same.

type Background = typeof import("./background");

function wrong(what: string, error: unknown): void {
  console.error(`background sync: ${what}: ${error instanceof Error ? error.stack : error}`);
}

let background: Background | null | undefined;

/** Load it, which says to Android what to run. Called first thing, from index.ts. */
export function loadBackgroundSync(): Background | null {
  if (background !== undefined) return background;
  try {
    // Not an import: one that throws would take everything that imports it along.
    const loaded: Background = require("./background");
    background = loaded;
  } catch (error) {
    wrong("not available", error);
    background = null;
  }
  return background;
}

export async function setBackgroundSync(on: boolean): Promise<void> {
  try {
    await loadBackgroundSync()?.setBackgroundSync(on);
  } catch (error) {
    wrong(on ? "not turned on" : "not turned off", error);
  }
}
