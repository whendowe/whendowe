// SPDX-License-Identifier: AGPL-3.0-or-later
import { Temporal } from "temporal-polyfill";
import { z } from "zod";
import { type StoragePort, stmt } from "../db/port.js";
import { canSee } from "../events/participation.js";
import { feedEntries } from "../feeds/feed.js";
import { BUSY_SUMMARY, type FeedEntry } from "../feeds/ics.js";
import { formatRRule, parseRRule } from "../recurrence.js";
import type { AppEvent, EventsResponse } from "./contract.js";
import type { Phone } from "./device.js";

// GET /api/app/events' answer (DESIGN §10 rc74): your own calendar feed's entries (rc34), at the
// same tier and with the same line or Busy (rc69), as the phone's calendar needs them; and which
// of the entries this phone added still stand. Only reads.

const instantOf = (local: string, zone: string) =>
  Temporal.PlainDateTime.from(local).toZonedDateTime(zone).toInstant();

/**
 * The rule as contract.ts promises it. Ours keeps UNTIL as a wall clock (recurrence.ts); a
 * phone's calendar reads one without a Z as if it were in UTC, and would lose or add a date.
 */
export function phoneRule(rrule: string, tzid: string | null): string {
  const { until, ...rule } = parseRRule(rrule);
  if (until === undefined) return formatRRule(rule);
  const bare = (s: string) => s.replaceAll(/[-:]/g, "");
  const end =
    tzid === null
      ? bare(until.slice(0, 10))
      : bare(instantOf(until, tzid).toString({ smallestUnit: "second" }));
  return `${formatRRule(rule)};UNTIL=${end}`;
}

/** A feed's entry for the phone: what its reader may not see is never in it. */
export function appEvent(e: FeedEntry): AppEvent {
  const sees = (part: Parameters<typeof canSee>[1]) => canSee(e.visibility, part);
  const zone = e.allDay ? null : e.tzid;
  const utc = (local: string) =>
    zone === null ? null : instantOf(local, zone).toString({ smallestUnit: "second" });
  return {
    id: e.id,
    status: e.status,
    title: sees("title") ? e.title : (e.busyLine ?? BUSY_SUMMARY),
    location: sees("location") ? e.location : null,
    description: sees("description") ? e.description : null,
    url: sees("title") ? e.url : null,
    allDay: e.allDay,
    startLocal: e.startLocal,
    endLocal: e.endLocal,
    tzid: zone,
    startUtc: utc(e.startLocal),
    endUtc: utc(e.endLocal),
    rrule: e.rrule === null ? null : phoneRule(e.rrule, zone),
    // §16: no code takes a date out of a series yet, so the feed has none to give either.
    removed: [],
  };
}

/** What this phone added that still stands: its saved event is there, and still its person's. */
async function standing(storage: StoragePort, phone: Phone) {
  const rows = await storage.query(
    stmt(
      `SELECT e.entry_id FROM app_entry e JOIN saved_event s ON s.id = e.saved_id
       WHERE e.device_id = ? AND s.person_id = ? ORDER BY e.entry_id`,
      phone.id,
      phone.personId,
    ),
  );
  return rows.map((r) => ({ entryId: z.string().parse(r.entry_id) }));
}

export async function phoneEvents(
  storage: StoragePort,
  phone: Phone,
  input: { readonly now: string; readonly eventUrl: (id: string) => string },
): Promise<EventsResponse> {
  const scope = { personId: phone.personId, groupId: null, ownCalendar: true };
  return {
    events: (await feedEntries(storage, scope, input)).map(appEvent),
    saved: await standing(storage, phone),
  };
}
