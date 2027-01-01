// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import type { SqlStatement, StoragePort } from "../db/port.js";
import { uuidv7 } from "../ids.js";
import { counted, LimitReachedError, type Making } from "../people/limits.js";
import { normalizeEmail } from "../people/person.js";
import type { EventAccess } from "./event.js";
import { ADDS_PER_EVENT_PER_DAY, maySuggest } from "./participation.js";

// Guests suggest, the organizers invite (DESIGN §10 rc69 *Bringing someone*, slice V6). On an
// event whose guests suggest, whoever answered Going or Maybe names someone; the suggestion
// waits on the event's page for its editors only. The person suggested hears nothing until an
// editor invites them, and nothing at all if not: a declined suggestion leaves no trace for them.
// It holds an address someone else typed, for someone who agreed to nothing, so it lives only
// until an editor decides, and goes with the event and with whoever suggested it (the foreign
// keys). It is in nobody's export.

const DAY_MS = 24 * 60 * 60 * 1000;

export interface Suggestion {
  readonly id: string;
  readonly email: string;
  /** The name the guest gave, as the people picker asks; null when none. */
  readonly name: string | null;
  /**
   * Chosen by name from the people the guest knows, not typed. Then nobody here typed `email`,
   * so it is for inviting them alone, and shown to no one (rc21, rc62).
   */
  readonly picked: boolean;
  readonly suggestedBy: string;
  readonly createdAt: string;
}

export type SuggestResult =
  | "suggested"
  | "forbidden"
  | "already"
  | "again"
  | "rate_limited"
  /** rc82: the guest named as many new addresses as they can in a day. */
  | LimitReachedError;

const rowSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string().nullable(),
  picked: z.number(),
  suggested_by: z.string(),
  created_at: z.string(),
});

/**
 * Suggest someone (rc69 V6). Refused unless this guest may (`maySuggest`); "again" when they
 * suggested the address before, "already" when it is taking part or another guest did — which
 * tells who is on the event, so the page says it only to someone who sees that. Each suggestion counts toward the event's adds
 * per day, with the adds themselves, so a guest can't flood its editors. One statement, so two
 * at once can't both take the last place.
 */
export async function suggestGuest(
  storage: StoragePort,
  access: EventAccess,
  input: {
    readonly email: string;
    readonly name: string | null;
    /** Chosen by name from the people they know, not typed. */
    readonly picked?: boolean;
    /** rc82: what naming this address counts (people/known.ts); absent, it isn't counted. */
    readonly naming?: Making | undefined;
    readonly now: string;
    readonly newId?: () => string;
  },
): Promise<SuggestResult> {
  if (!maySuggest(access.event, access.participation)) return "forbidden";
  const email = normalizeEmail(input.email);
  const eventId = access.event.id;
  const taking = await storage.query({
    sql: `SELECT NULL AS suggested_by FROM event_participation ep JOIN person p ON p.id = ep.person_id
          WHERE ep.canonical_event_id = ? AND p.email = ?
          UNION ALL SELECT suggested_by FROM guest_suggestion WHERE canonical_event_id = ? AND email = ?`,
    params: [eventId, email, eventId, email],
  });
  if (taking.some((r) => r.suggested_by === access.participation.personId)) return "again";
  if (taking.length > 0) return "already";
  const id = (input.newId ?? (() => uuidv7()))();
  const since = new Date(Date.parse(input.now) - DAY_MS).toISOString();
  const write: SqlStatement = {
    sql: `INSERT INTO guest_suggestion (id, canonical_event_id, email, name, picked, suggested_by, created_at)
            SELECT ?, ?, ?, ?, ?, ?, ?
            WHERE (SELECT count(*) FROM event_participant_change
                   WHERE canonical_event_id = ? AND action = 'added' AND created_at > ?)
                + (SELECT count(*) FROM guest_suggestion
                   WHERE canonical_event_id = ? AND created_at > ?) < ?
            ON CONFLICT (canonical_event_id, email) DO NOTHING`,
    params: [
      id,
      eventId,
      email,
      input.name,
      input.picked === true ? 1 : 0,
      access.participation.personId,
      input.now,
      eventId,
      since,
      eventId,
      since,
      ADDS_PER_EVENT_PER_DAY,
    ],
  };
  try {
    await counted(storage, input.naming, (count) => storage.batch([write, ...count]), {
      sql: "EXISTS (SELECT 1 FROM guest_suggestion WHERE id = ?)",
      params: [id],
    });
  } catch (error) {
    if (error instanceof LimitReachedError) return error;
    throw error;
  }
  const made = await storage.query({
    sql: "SELECT 1 FROM guest_suggestion WHERE id = ?",
    params: [id],
  });
  return made.length === 1 ? "suggested" : "rate_limited";
}

/** The suggestions waiting on an event, oldest first — for its editors only; [] for anyone else. */
export async function listSuggestions(
  storage: StoragePort,
  access: EventAccess,
): Promise<Suggestion[]> {
  if (access.participation.editTier !== "edit") return [];
  const rows = await storage.query({
    sql: `SELECT id, email, name, picked, suggested_by, created_at FROM guest_suggestion
          WHERE canonical_event_id = ? ORDER BY created_at, id`,
    params: [access.event.id],
  });
  return rows.map((raw) => {
    const r = rowSchema.parse(raw);
    return {
      id: r.id,
      email: r.email,
      name: r.name,
      picked: r.picked === 1,
      suggestedBy: r.suggested_by,
      createdAt: r.created_at,
    };
  });
}

/**
 * An editor decides a suggestion: it is deleted either way, and returned so that Invite can add
 * the person (as an editor adds anyone). Null when it is gone already, or isn't this event's,
 * or the viewer isn't an editor.
 */
export async function decideSuggestion(
  storage: StoragePort,
  access: EventAccess,
  id: string,
): Promise<Suggestion | null> {
  if (access.participation.editTier !== "edit") return null;
  const found = (await listSuggestions(storage, access)).find((s) => s.id === id) ?? null;
  if (found === null) return null;
  await storage.batch([
    {
      sql: "DELETE FROM guest_suggestion WHERE id = ? AND canonical_event_id = ?",
      params: [id, access.event.id],
    },
  ]);
  return found;
}
