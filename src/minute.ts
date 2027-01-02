// SPDX-License-Identifier: AGPL-3.0-or-later
import { apart, type Failed, failureKind } from "./apart.js";
import type { StoragePort } from "./db/port.js";
import type { PublicGet } from "./following/fetch.js";
import { followingPass, followLog } from "./following/follow.js";
import { type HeldRunners, runDueHeld } from "./held.js";
import { purgeDeleted } from "./privacy/deleting.js";
import { type CalendarGrants, eraseDue } from "./privacy/erasure.js";
import { copyList, type ListCopies } from "./privacy/list-copy.js";
import { retentionPass } from "./privacy/purge.js";
import { isRetentionMinute } from "./privacy/retention.js";

// The scheduled pass, each minute (DESIGN §6, §10 rc21/rc22): the Worker's cron and the Node
// server's timer both run this, so the two can't drift. Each piece stands alone: one that
// throws is logged as `<piece>_failed` with the error's kind — never its message, an id or
// anything it was about (§13/§14) — and the rest still run. With nothing due, reads only (§16).

export interface MinuteWork {
  readonly storage: StoragePort;
  readonly runners: HeldRunners;
  readonly calendars: CalendarGrants | undefined;
  /** The minute's reconnect emails (rc40). */
  readonly mailReconnects: (
    at: string,
  ) => Promise<{ readonly sent: number; readonly failed: number }>;
  /** Tick the connections that are due (MVP-4 G2): Durable Objects on Workers, a loop on Node. */
  readonly pushTicks: (at: string) => Promise<void>;
  readonly publicGet: PublicGet;
  /** Where the deletion list is copied each hour (rc79 Q2); undefined: nowhere is set. */
  readonly listCopies?: ListCopies | undefined;
  /** Where the lines go; the console unless a test listens. */
  readonly out?: { log(line: string): void; error(line: string): void };
}

/** Run the minute's work; the reasons of what failed, one for each failure, none if all went well. */
export async function minutePass(work: MinuteWork, at: string): Promise<readonly string[]> {
  const { storage, out = console } = work;
  const failures: string[] = [];
  const say = (line: Readonly<Record<string, unknown>>) => out.log(JSON.stringify(line));
  const failing =
    (reason: string): Failed =>
    (error) => {
      failures.push(reason);
      out.error(JSON.stringify({ reason, error: failureKind(error) }));
    };
  const piece = (reason: string, run: (failed: Failed) => Promise<void>) => {
    const failed = failing(reason);
    return apart(failed, () => run(failed));
  };

  // rc46: actions held their minute, first — someone is waiting on them.
  await piece("held_failed", async () => {
    const ran = await runDueHeld(storage, work.runners, at);
    if (ran > 0) say({ reason: "held_ran", count: ran });
  });
  // rc79 E2: events deleted long enough ago that Undo is over.
  await piece("deleting_failed", async (failed) => {
    const gone = await purgeDeleted(storage, at, failed);
    if (gone > 0) say({ reason: "events_deleted", count: gone });
  });
  // Accounts whose 7 days are over, bounded per run.
  await piece("erasure_failed", async (failed) => {
    const erased = await eraseDue(storage, { now: at, calendars: work.calendars, failed });
    if (erased > 0) say({ reason: "accounts_erased", count: erased });
  });
  // rc79: the deletion list outside the database, a new file each hour.
  const { listCopies } = work;
  if (listCopies !== undefined)
    await piece("list_copy_failed", async () => {
      await copyList(storage, listCopies, at);
    });
  if (isRetentionMinute(at))
    await piece("retention_failed", async (failed) => {
      const r = await retentionPass(storage, at, failed);
      if (r.questions + r.events + r.plans + r.sweeps + r.told + r.people > 0)
        say({ reason: "retention_purged", ...r });
    });
  // rc40: one email to each account Google stopped answering for, the minute after the tick
  // that found it.
  await piece("reconnect_mail_failed", async () => {
    const mailed = await work.mailReconnects(at);
    if (mailed.sent + mailed.failed > 0) say({ reason: "reconnect_mailed", ...mailed });
  });
  await piece("push_ticks_failed", () => work.pushTicks(at));
  // rc56: the followed calendars whose turn it is, each in its own minute of six hours.
  await piece("following_failed", async (failed) => {
    for (const { calendarId, refreshed } of await followingPass(
      storage,
      work.publicGet,
      at,
      failed,
    )) {
      const line = followLog(calendarId, refreshed);
      if (line !== null) say(line);
    }
  });
  return failures;
}
