// SPDX-License-Identifier: AGPL-3.0-or-later
import type { StoragePort } from "../db/port.js";
import { erasedList } from "./restore.js";

// The hourly copy of the deletion list outside the database (DESIGN §10 *Restoring, and a
// calendar that can't be reached*, rc79 Q2). `erased-list` takes the list out before a restore;
// with the database lost altogether there is nothing to take it from but these.
//
// One new file an hour, never written over: a database that came back empty would replace the
// only good list. What is in it, and why it is kept as carefully as a backup: restore.ts.

/** Somewhere other than the database: a folder on Node, an R2 bucket on Workers. */
export interface ListCopies {
  has(name: string): Promise<boolean>;
  /** Write a new file, whole or not at all; one of that name already there is left as it is. */
  add(name: string, text: string): Promise<void>;
  names(): Promise<readonly string[]>;
  remove(name: string): Promise<void>;
}

/** How long a copy is kept. */
export const COPY_DAYS = 7;

/**
 * The minutes of an hour in which its copy is made: the first of them, and the rest to try again
 * in, or for Node's timer, whose minutes drift and may miss one.
 */
const FROM_MINUTE = 20;
const TO_MINUTE = 29;

/**
 * Named by the hour (UTC) and nothing finer, so that whoever restores can ask for one by name:
 * Wrangler can't list a bucket. No colons, which some file systems refuse.
 */
export const copyName = (at: string): string =>
  `erased-${new Date(at).toISOString().slice(0, 13)}Z.json`;

/** When a copy was made, or null for a file that isn't one: it is never touched. */
function hourOf(name: string): number | null {
  const hour = /^erased-(\d{4}-\d{2}-\d{2}T\d{2})Z\.json$/.exec(name)?.[1];
  const at = hour === undefined ? Number.NaN : Date.parse(`${hour}:00:00.000Z`);
  return Number.isNaN(at) ? null : at;
}

/** Write this hour's copy if it is time and there is none, then delete those past their week. */
export async function copyList(
  storage: StoragePort,
  copies: ListCopies,
  at: string,
): Promise<boolean> {
  const minute = new Date(at).getUTCMinutes();
  if (minute < FROM_MINUTE || minute > TO_MINUTE) return false;
  const name = copyName(at);
  if (await copies.has(name)) return false;
  await copies.add(name, `${JSON.stringify(await erasedList(storage, at))}\n`);
  // Only once a new one is written: while that fails, the old ones are all there is.
  const oldest = Date.parse(at) - COPY_DAYS * 24 * 60 * 60 * 1000;
  for (const old of await copies.names()) {
    const hour = hourOf(old);
    if (hour !== null && hour < oldest) await copies.remove(old);
  }
  return true;
}

/** Said when an instance starts with nowhere to put the copies. */
export const NO_LIST_COPIES = {
  reason: "no_list_copies",
  message:
    "No copy of the deletion list is kept outside the database. If the database is lost, a backup brings back what was deleted after it. README, Restoring a backup.",
} as const;
