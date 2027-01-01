// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { type StoragePort, stmt } from "../db/port.js";
import { type RandomBytes, uuidv7 } from "../ids.js";
import { CODE_DAYS, unfollowedSweep } from "../privacy/purge.js";
import { keptPrivate, type ListingFields, logRow, MAX_WAITING, readTopics } from "./directory.js";
import { CODE_ALPHABET } from "./read.js";

// An organizer adds their calendar to the instance's directory (DESIGN §10 rc71 *Around here*,
// D3). Anyone can say they organize a calendar, so they show it: the directory gives them a
// code to put in the calendar's description, or in any event's, and when a fetch finds it there
// the calendar is listed at once as added by its organizer — no curator is asked. A code goes
// after CODE_DAYS unfound. The organizer changes the listing's name, area and topics, and
// removes it (directory.ts removeOwnListing), at any time.

/** How long a code waits to be found (rc71); kept with the retention pass that ends it. */
export { CODE_DAYS };

const defaultRandomBytes: RandomBytes = (length) => crypto.getRandomValues(new Uint8Array(length));

/**
 * A new code, `whendowe-7KQ2-M9XD`: eight of CODE_ALPHABET, each from the CSPRNG without bias
 * (a byte beyond the alphabet's last whole multiple is drawn again).
 */
export function newCode(randomBytes: RandomBytes = defaultRandomBytes): string {
  const n = CODE_ALPHABET.length;
  const limit = 256 - (256 % n);
  let out = "";
  while (out.length < 8) {
    for (const b of randomBytes(16)) {
      if (b >= limit || out.length >= 8) continue;
      out += CODE_ALPHABET[b % n];
    }
  }
  return `whendowe-${out.slice(0, 4)}-${out.slice(4)}`;
}

const isoMinus = (now: string, days: number) =>
  new Date(Date.parse(now) - days * 24 * 60 * 60 * 1000).toISOString();

export type ClaimResult =
  | {
      readonly ok: true;
      readonly requestId: string;
      readonly calendarId: string;
      readonly code: string;
      /** Never fetched yet: worth reading at once, so the page can say what it found. */
      readonly fetchNow: boolean;
    }
  | { readonly ok: false; readonly reason: "yours" | "too-many" | "private" };

/**
 * Ask for a code for a calendar (`url`, already a followable https: address) you organize. One
 * code per calendar and person: asking again keeps the code, takes the new name, area and topics
 * and starts its days again. Refused when you added it already, and when you have MAX_WAITING
 * codes waiting for other calendars, or where it is kept private (keptPrivate). A calendar listed by a member can be claimed: once the code
 * is found it is the organizer's. One listed by another organizer stays theirs (claimFound).
 */
export async function claim(
  storage: StoragePort,
  input: {
    readonly personId: string;
    readonly url: string;
    readonly fields: ListingFields;
    readonly now: string;
    readonly newId?: () => string;
    readonly newCode?: () => string;
  },
): Promise<ClaimResult> {
  const newId = input.newId ?? uuidv7;
  const [count] = await storage.query(
    stmt(
      `SELECT COUNT(*) AS n FROM directory_request r JOIN followed_calendar c ON c.id = r.calendar_id
       WHERE r.person_id = ? AND r.kind = 'claim' AND c.url != ?`,
      input.personId,
      input.url,
    ),
  );
  if (z.object({ n: z.number() }).parse(count).n >= MAX_WAITING)
    return { ok: false, reason: "too-many" };
  if (await keptPrivate(storage, input.personId, input.url))
    return { ok: false, reason: "private" };
  await storage.batch([
    stmt(
      "INSERT INTO followed_calendar (id, url, created_at) VALUES (?, ?, ?) ON CONFLICT (url) DO NOTHING",
      newId(),
      input.url,
      input.now,
    ),
    stmt(
      `INSERT INTO directory_request (id, kind, calendar_id, person_id, name, area, topics, code, created_at)
       SELECT ?, 'claim', c.id, ?, ?, ?, ?, ?, ? FROM followed_calendar c
       WHERE c.url = ? AND NOT EXISTS (
         SELECT 1 FROM directory_listing l WHERE l.calendar_id = c.id AND l.organizer_id = ?)
       ON CONFLICT (calendar_id, person_id) WHERE kind = 'claim' DO UPDATE
       SET name = excluded.name, area = excluded.area, topics = excluded.topics,
           created_at = excluded.created_at`,
      newId(),
      input.personId,
      input.fields.name,
      input.fields.area,
      JSON.stringify(input.fields.topics),
      (input.newCode ?? newCode)(),
      input.now,
      input.url,
      input.personId,
    ),
  ]);
  const [row] = await storage.query(
    stmt(
      `SELECT r.id, r.code, c.id AS calendar_id, c.fetched_at
       FROM followed_calendar c LEFT JOIN directory_request r
         ON r.calendar_id = c.id AND r.person_id = ? AND r.kind = 'claim'
       WHERE c.url = ?`,
      input.personId,
      input.url,
    ),
  );
  const x = z
    .object({
      id: z.string().nullable(),
      code: z.string().nullable(),
      calendar_id: z.string(),
      fetched_at: z.string().nullable(),
    })
    .parse(row);
  if (x.id === null || x.code === null) {
    await storage.batch([unfollowedSweep()]);
    return { ok: false, reason: "yours" };
  }
  return {
    ok: true,
    requestId: x.id,
    calendarId: x.calendar_id,
    code: x.code,
    fetchNow: x.fetched_at === null,
  };
}

/**
 * A fetch found `codes` in a calendar (read.ts codesIn): when one is a waiting code for it, the
 * calendar is listed as added by its organizer — the code's owner — at once, logged, and the
 * code is used up. A suggestion waiting for it is dropped: it is listed now. A calendar another
 * organizer has listed stays theirs, whoever's code is in it: the code waits, and counts once a
 * curator has removed that listing. With no code that counts among them, this only reads.
 */
export async function claimFound(
  storage: StoragePort,
  input: {
    readonly calendarId: string;
    readonly codes: readonly string[];
    readonly now: string;
    readonly newId?: () => string;
  },
): Promise<"listed" | "none"> {
  if (input.codes.length === 0) return "none";
  const [row] = await storage.query(
    stmt(
      `SELECT r.id, r.person_id FROM directory_request r
       WHERE r.kind = 'claim' AND r.calendar_id = ? AND r.created_at >= ?
         AND r.code IN (SELECT value FROM json_each(?))
         AND NOT EXISTS (
           SELECT 1 FROM directory_listing l
           WHERE l.calendar_id = r.calendar_id AND l.organizer_id != r.person_id)
       ORDER BY r.created_at, r.id LIMIT 1`,
      input.calendarId,
      isoMinus(input.now, CODE_DAYS),
      JSON.stringify(input.codes),
    ),
  );
  if (row === undefined) return "none";
  const found = z.object({ id: z.string(), person_id: z.string() }).parse(row);
  const at = {
    action: "listed",
    actor: "organizer",
    actorId: found.person_id,
    now: input.now,
  } as const;
  // The listing first, which another organizer's refuses; the rest only where it is now this
  // organizer's, so one listed by someone else since the read above changes nothing.
  await storage.batch([
    stmt(
      `INSERT INTO directory_listing (calendar_id, name, area, topics, added_by, organizer_id, listed_at)
       SELECT calendar_id, name, area, topics, 'organizer', person_id, ? FROM directory_request
       WHERE id = ?
       ON CONFLICT (calendar_id) DO UPDATE
       SET name = excluded.name, area = excluded.area, topics = excluded.topics,
           added_by = 'organizer', organizer_id = excluded.organizer_id,
           listed_at = excluded.listed_at
       WHERE directory_listing.organizer_id IS NULL
          OR directory_listing.organizer_id = excluded.organizer_id`,
      input.now,
      found.id,
    ),
    logRow((input.newId ?? uuidv7)(), at, "claim", found.id),
    stmt(
      `DELETE FROM directory_request
       WHERE calendar_id = ? AND (id = ? OR kind = 'suggest') AND EXISTS (
         SELECT 1 FROM directory_listing l WHERE l.calendar_id = ? AND l.organizer_id = ?)`,
      input.calendarId,
      found.id,
      input.calendarId,
      found.person_id,
    ),
  ]);
  const listed = await storage.query(
    stmt(
      "SELECT 1 AS one FROM directory_listing WHERE calendar_id = ? AND organizer_id = ?",
      input.calendarId,
      found.person_id,
    ),
  );
  return listed.length > 0 ? "listed" : "none";
}

/** A code of yours, waiting to be found. */
export interface YourCode {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly code: string;
  /** When it goes unfound: CODE_DAYS after it was asked for. */
  readonly until: string;
  /** Another organizer has it listed: the code counts only once a curator removes that listing. */
  readonly taken: boolean;
}

export async function yourCodes(storage: StoragePort, personId: string): Promise<YourCode[]> {
  return (
    await storage.query(
      stmt(
        `SELECT r.id, r.name, c.url, r.code, r.created_at,
                EXISTS (SELECT 1 FROM directory_listing l
                        WHERE l.calendar_id = r.calendar_id AND l.organizer_id != r.person_id) AS taken
         FROM directory_request r JOIN followed_calendar c ON c.id = r.calendar_id
         WHERE r.person_id = ? AND r.kind = 'claim' ORDER BY r.created_at, r.id`,
        personId,
      ),
    )
  ).map((r) => {
    const x = z
      .object({
        id: z.string(),
        name: z.string(),
        url: z.string(),
        code: z.string(),
        created_at: z.string(),
        taken: z.number(),
      })
      .parse(r);
    return {
      id: x.id,
      name: x.name,
      url: x.url,
      code: x.code,
      until: isoMinus(x.created_at, -CODE_DAYS),
      taken: x.taken === 1,
    };
  });
}

/** A listing you added as its organizer. */
export interface YourListing extends ListingFields {
  readonly calendarId: string;
  readonly url: string;
}

export async function yourListings(storage: StoragePort, personId: string): Promise<YourListing[]> {
  return (
    await storage.query(
      stmt(
        `SELECT l.calendar_id, l.name, l.area, l.topics, c.url
         FROM directory_listing l JOIN followed_calendar c ON c.id = l.calendar_id
         WHERE l.organizer_id = ? ORDER BY l.name COLLATE NOCASE, l.calendar_id`,
        personId,
      ),
    )
  ).map((r) => {
    const x = z
      .object({
        calendar_id: z.string(),
        name: z.string(),
        area: z.string().nullable(),
        topics: z.string(),
        url: z.string(),
      })
      .parse(r);
    return {
      calendarId: x.calendar_id,
      name: x.name,
      area: x.area,
      topics: readTopics(x.topics),
      url: x.url,
    };
  });
}

/** The organizer changes their listing's name, area and topics; logged as changed. */
export async function changeOwnListing(
  storage: StoragePort,
  input: {
    readonly calendarId: string;
    readonly organizerId: string;
    readonly fields: ListingFields;
    readonly now: string;
    readonly newId?: () => string;
  },
): Promise<"changed" | "missing"> {
  const found = await storage.query(
    stmt(
      "SELECT 1 AS one FROM directory_listing WHERE calendar_id = ? AND organizer_id = ?",
      input.calendarId,
      input.organizerId,
    ),
  );
  if (found.length === 0) return "missing";
  const at = {
    action: "changed",
    actor: "organizer",
    actorId: input.organizerId,
    now: input.now,
  } as const;
  await storage.batch([
    stmt(
      `UPDATE directory_listing SET name = ?, area = ?, topics = ?
       WHERE calendar_id = ? AND organizer_id = ?`,
      input.fields.name,
      input.fields.area,
      JSON.stringify(input.fields.topics),
      input.calendarId,
      input.organizerId,
    ),
    logRow((input.newId ?? uuidv7)(), at, "listing", input.calendarId),
  ]);
  return "changed";
}
