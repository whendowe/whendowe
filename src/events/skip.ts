// SPDX-License-Identifier: AGPL-3.0-or-later
import { Temporal } from "temporal-polyfill";
import type { SqlStatement, StoragePort } from "../db/port.js";
import { MAX_OCCURRENCES, upcomingOccurrences } from "../recurrence.js";
import {
  type CanonicalEvent,
  type EventAccess,
  findEventForParticipant,
  reackStatement,
} from "./event.js";

// Skipping one date of what repeats (DESIGN §10 rc79 *A calendar of your own*): kept in the
// event's `exdates`, which every list, feed and copy leaves out (recurrence.ts exdatesOf). Whoever
// may change the event may skip a date or put it back, for everyone on it. It is a change to when
// the event is, so a revision, a line in its history, and those who agreed are asked again (rc13).

/** The most dates of one event that can be skipped: each is written in every feed and copy. */
export const MAX_SKIPPED = 200;

/** One date of a series on its own wall clock; a whole day's as dates. */
export interface SeriesDate {
  /** "2027-01-05": how a form names it, as a rule has one date a day at most. */
  readonly day: string;
  readonly startLocal: string;
  readonly endLocal: string;
  readonly skipped: boolean;
}

const wallNow = (event: CanonicalEvent, now: string) =>
  Temporal.Instant.from(now)
    .toZonedDateTimeISO(event.tzid ?? "UTC")
    .toPlainDateTime()
    .toString();

const isSkipped = (event: CanonicalEvent, day: string) =>
  event.exdates.some((d) => d.startsWith(day));

/** A series' dates that aren't over, in order, until `on` of them are on, with the skipped between. */
export function nextDates(event: CanonicalEvent, now: string, on: number): SeriesDate[] {
  if (event.rrule === null) return [];
  const local = (t: string) => (event.allDay ? t.slice(0, 10) : t);
  const dates: SeriesDate[] = [];
  let left = on;
  for (const o of upcomingOccurrences(
    { ...event, exdates: [] },
    wallNow(event, now),
    on + event.exdates.length,
  )) {
    if (left === 0) break;
    const day = o.startLocal.slice(0, 10);
    const skipped = isSkipped(event, day);
    dates.push({ day, startLocal: local(o.startLocal), endLocal: local(o.endLocal), skipped });
    if (!skipped) left--;
  }
  return dates;
}

/** The start of its date on `day`, skipped or not; null when it has none, or that one is over. */
function startOn(event: CanonicalEvent, day: string, now: string): string | null {
  let before: string;
  try {
    const date = Temporal.PlainDate.from(day, { overflow: "reject" });
    if (date.toString() !== day) return null;
    before = `${date.add({ days: 1 }).toString()}T00:00`;
  } catch {
    return null;
  }
  if (event.rrule === null) return null;
  const last = upcomingOccurrences(
    { ...event, exdates: [] },
    wallNow(event, now),
    MAX_OCCURRENCES,
    before,
  ).at(-1)?.startLocal;
  return last?.startsWith(day) === true ? last : null;
}

export type SkipResult =
  | "done"
  | "forbidden"
  /** Not on any more, or changed meanwhile, so that it may have no such date. */
  | "closed"
  /** No date of it to come. */
  | "invalid"
  | "full";

/** Skip one date, or put it back. Asking for what is already so writes nothing and is done. */
export async function setSkipped(
  storage: StoragePort,
  access: EventAccess,
  input: { readonly day: string; readonly skipped: boolean; readonly now: string },
): Promise<SkipResult> {
  const { event, participation } = access;
  const { day, skipped, now } = input;
  if (participation.editTier !== "edit") return "forbidden";
  if (event.status !== "scheduled") return "closed";
  const start = startOn(event, day, now);
  if (start === null) return "invalid";
  if (isSkipped(event, day) === skipped) return "done";
  if (skipped && event.exdates.length >= MAX_SKIPPED) return "full";

  // One statement, so two editors skipping different dates at once both do. Only while it is the
  // series this page was drawn from, and only when it changes something.
  const same = "id = ? AND status = 'scheduled' AND start_local = ? AND rrule = ?";
  const series = [event.id, event.startLocal, event.rrule];
  const write: SqlStatement = skipped
    ? {
        sql: `UPDATE canonical_event
              SET exdates = json_insert(exdates, '$[#]', ?), revision = revision + 1, updated_at = ?
              WHERE ${same} AND NOT EXISTS (SELECT 1 FROM json_each(canonical_event.exdates)
                                            WHERE substr(value, 1, 10) = ?)`,
        params: [start, now, ...series, day],
      }
    : {
        sql: `UPDATE canonical_event
              SET exdates = (SELECT json_group_array(value) FROM json_each(canonical_event.exdates)
                             WHERE substr(value, 1, 10) <> ?),
                  revision = revision + 1, updated_at = ?
              WHERE ${same} AND EXISTS (SELECT 1 FROM json_each(canonical_event.exdates)
                                        WHERE substr(value, 1, 10) = ?)`,
        params: [day, now, ...series, day],
      };
  await storage.batch([
    write,
    {
      sql: `INSERT INTO change_log (canonical_event_id, revision, actor, source, diff, created_at)
            SELECT ?, (SELECT revision FROM canonical_event WHERE id = ?), ?, 'ui', ?, ?
            WHERE changes() = 1`,
      params: [
        event.id,
        event.id,
        participation.personId,
        JSON.stringify({
          skipped: skipped ? { before: null, after: day } : { before: day, after: null },
        }),
        now,
      ],
    },
    reackStatement(event.id),
  ]);
  const after = await findEventForParticipant(storage, event.id, participation.personId);
  return after !== null && isSkipped(after.event, day) === skipped ? "done" : "closed";
}
