// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { type StoragePort, stmt } from "../db/port.js";
import { gaveUp } from "./decide.js";

// An event Google refused for a day (DESIGN §10 *Restoring, and a calendar that can't be
// reached*, rc79 Q3): it is left alone until it changes, and its page says so to the person
// whose calendar it is.

const row = z.object({
  state: z.string(),
  failing_since: z.string().nullable(),
  failing_hash: z.string().nullable(),
  updated_at: z.string(),
  provider_event_id: z.string().nullable(),
  calendar_since: z.string().nullable(),
});

/**
 * What their Google calendar has in place of this event: `missing`, it was never put there;
 * `old`, how it was before its last change; `still`, there though it should be gone. Null when
 * nothing was given up on, or no calendar is connected.
 */
export async function leftAlone(
  storage: StoragePort,
  eventId: string,
  personId: string,
): Promise<"missing" | "old" | "still" | null> {
  const [found] = await storage.query(
    stmt(
      `SELECT p.state, p.failing_since, p.failing_hash, p.updated_at, p.provider_event_id,
              c.failing_since AS calendar_since
         FROM projection p JOIN calendar_connection c ON c.id = p.calendar_connection_id
        WHERE p.canonical_event_id = ? AND c.owner_id = ? AND c.provider = 'google'
          AND c.status = 'active' AND p.failing_since IS NOT NULL`,
      eventId,
      personId,
    ),
  );
  if (found === undefined) return null;
  const p = row.parse(found);
  const copy = { state: p.state, failingSince: p.failing_since, updatedAt: p.updated_at };
  if (!gaveUp(copy, p.calendar_since)) return null;
  if (p.failing_hash === "") return "still";
  return p.provider_event_id === null ? "missing" : "old";
}
