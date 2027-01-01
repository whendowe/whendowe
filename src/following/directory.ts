// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { type SqlStatement, type StoragePort, stmt } from "../db/port.js";
import { uuidv7 } from "../ids.js";
import { type CapabilityConfig, isOperator } from "../people/capability.js";
import { findOrCreatePerson } from "../people/person.js";
import { isKeptOperator } from "../people/setup.js";
import { unfollowedSweep } from "../privacy/purge.js";
import { isPrivateAddress } from "./link.js";

// The instance's directory of public calendars (DESIGN §10 rc71 *Around here*). It lists
// calendars, never people and never anyone's answers. A calendar is listed by its organizer
// (with a code: organizer.ts) or suggested by a member and approved by a curator; nothing is crawled.
// Curators are the operators and the people they name. The log, for curators only, says what
// was listed, declined or removed, by whom and when — never who asked for a removal, and never
// who suggested what: a suggestion's maker is kept only while it waits.

/** A member's suggestions waiting at once, at most (rc71). */
export const MAX_WAITING = 10;
/** Topics a listing has, at most (rc71), and how long each is. */
export const MAX_TOPICS = 3;
export const MAX_TOPIC = 30;
/** A listing's name and area, at most this long. */
export const MAX_LISTING_NAME = 200;
export const MAX_AREA = 100;

const topicsSchema = z.array(z.string()).max(MAX_TOPICS);
const addedBySchema = z.enum(["organizer", "member"]);
const actionSchema = z.enum(["listed", "approved", "declined", "removed", "changed"]);
const actorSchema = z.enum(["curator", "organizer"]);

/** What a listing says about its calendar: shown as data everywhere (§13). */
export interface ListingFields {
  readonly name: string;
  readonly area: string | null;
  readonly topics: readonly string[];
}

export type FieldsProblem = "no-name" | "name-too-long" | "area-too-long" | "topics";

/**
 * A listing's fields as typed: a name, an area, and topics separated by commas — trimmed,
 * topics lowercased and each once. Pure.
 */
export function listingFields(input: {
  readonly name: string;
  readonly area: string;
  readonly topics: string;
}):
  | { readonly ok: true; readonly fields: ListingFields }
  | { readonly ok: false; readonly problem: FieldsProblem } {
  const name = input.name.trim();
  if (name === "") return { ok: false, problem: "no-name" };
  if (name.length > MAX_LISTING_NAME) return { ok: false, problem: "name-too-long" };
  const area = input.area.trim();
  if (area.length > MAX_AREA) return { ok: false, problem: "area-too-long" };
  const topics = [
    ...new Set(
      input.topics
        .split(",")
        .map((t) => t.trim().toLowerCase())
        .filter((t) => t !== ""),
    ),
  ];
  if (topics.length > MAX_TOPICS || topics.some((t) => t.length > MAX_TOPIC))
    return { ok: false, problem: "topics" };
  return { ok: true, fields: { name, area: area === "" ? null : area, topics } };
}

/** A stored topics column; anything that isn't a short list of strings reads as none. */
export function readTopics(raw: string): readonly string[] {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return [];
  }
  const parsed = topicsSchema.safeParse(value);
  return parsed.success ? parsed.data : [];
}

// ---------------------------------------------------------------------------
// Curators
// ---------------------------------------------------------------------------

/** Whether this account curates the directory: an operator (rc43, rc60), or named as a curator. */
export async function isCurator(
  storage: StoragePort,
  config: CapabilityConfig,
  me: { readonly personId: string; readonly email: string },
): Promise<boolean> {
  if (isOperator(config, me.email) || (await isKeptOperator(storage, me.personId))) return true;
  const rows = await storage.query(
    stmt("SELECT 1 AS one FROM directory_curator WHERE person_id = ?", me.personId),
  );
  return rows.length > 0;
}

/** The curators an operator named, by address, for the operator page. */
export async function listCurators(
  storage: StoragePort,
): Promise<{ readonly personId: string; readonly email: string }[]> {
  return (
    await storage.query(
      stmt(
        `SELECT p.id, p.email FROM directory_curator d JOIN person p ON p.id = d.person_id
         ORDER BY p.email`,
      ),
    )
  ).map((r) => {
    const x = z.object({ id: z.string(), email: z.string() }).parse(r);
    return { personId: x.id, email: x.email };
  });
}

function curatorChange(
  id: string,
  personId: string,
  action: "granted" | "revoked",
  actorId: string,
  now: string,
): SqlStatement {
  return stmt(
    `INSERT INTO capability_change (id, person_id, capability, action, actor_id, created_at)
     VALUES (?, ?, 'curate', ?, ?, ?)`,
    id,
    personId,
    action,
    actorId,
    now,
  );
}

/**
 * Name a curator by address, creating the person if there is none yet, as a grant does — and
 * logged as a grant is (rc71). Naming one already named changes nothing and logs nothing.
 */
export async function nameCurator(
  storage: StoragePort,
  input: {
    readonly email: string;
    readonly actorId: string;
    readonly now: string;
    readonly newId?: () => string;
  },
): Promise<"named" | "already"> {
  const person = await findOrCreatePerson(storage, input.email, { now: input.now });
  const done = await storage.query(
    stmt(
      `INSERT INTO directory_curator (person_id, created_at) VALUES (?, ?)
       ON CONFLICT DO NOTHING RETURNING person_id`,
      person.id,
      input.now,
    ),
  );
  if (done.length === 0) return "already";
  await storage.batch([
    curatorChange((input.newId ?? uuidv7)(), person.id, "granted", input.actorId, input.now),
  ]);
  return "named";
}

/** Stop someone being a curator. Logged; one who isn't changes nothing. */
export async function removeCurator(
  storage: StoragePort,
  input: {
    readonly personId: string;
    readonly actorId: string;
    readonly now: string;
    readonly newId?: () => string;
  },
): Promise<"removed" | "absent"> {
  const done = await storage.query(
    stmt("DELETE FROM directory_curator WHERE person_id = ? RETURNING person_id", input.personId),
  );
  if (done.length === 0) return "absent";
  await storage.batch([
    curatorChange((input.newId ?? uuidv7)(), input.personId, "revoked", input.actorId, input.now),
  ]);
  return "removed";
}

// ---------------------------------------------------------------------------
// Suggesting
// ---------------------------------------------------------------------------

export type SuggestResult =
  | {
      readonly ok: true;
      readonly requestId: string;
      readonly calendarId: string;
      /** Never fetched yet: the curator should see what it holds, so it is fetched at once. */
      readonly fetchNow: boolean;
    }
  /** `private` (rc82): a private address, or one this member follows just for themselves. */
  | { readonly ok: false; readonly reason: "listed" | "waiting" | "too-many" | "private" };

/** rc82: whether `url` isn't for the directory: a private address, or followed by them privately. */
export async function keptPrivate(
  storage: StoragePort,
  personId: string,
  url: string,
): Promise<boolean> {
  if (isPrivateAddress(url)) return true;
  const rows = await storage.query(
    stmt(
      `SELECT 1 FROM calendar_follow f JOIN followed_calendar c ON c.id = f.calendar_id
       WHERE c.url = ? AND f.person_id = ? AND f.private = 1`,
      url,
      personId,
    ),
  );
  return rows.length > 0;
}

const calendarRowSchema = z.object({ id: z.string(), fetched_at: z.string().nullable() });

/**
 * A member suggests a calendar (`url`, already a followable https: address, link.ts). It waits
 * for a curator. Refused when it is listed already, when a suggestion for it waits already
 * (anyone's), or when this member has MAX_WAITING waiting.
 */
export async function suggest(
  storage: StoragePort,
  input: {
    readonly personId: string;
    readonly url: string;
    readonly fields: ListingFields;
    readonly now: string;
    readonly newId?: () => string;
  },
): Promise<SuggestResult> {
  const newId = input.newId ?? uuidv7;
  const [count] = await storage.query(
    stmt(
      "SELECT COUNT(*) AS n FROM directory_request WHERE person_id = ? AND kind = 'suggest'",
      input.personId,
    ),
  );
  if (z.object({ n: z.number() }).parse(count).n >= MAX_WAITING)
    return { ok: false, reason: "too-many" };
  if (await keptPrivate(storage, input.personId, input.url))
    return { ok: false, reason: "private" };
  const requestId = newId();
  // One batch: the calendar's row and the suggestion together, so a refused suggestion leaves
  // at most a calendar nobody wants, which the next sweep takes (purge.ts unfollowedSweep).
  await storage.batch([
    stmt(
      "INSERT INTO followed_calendar (id, url, created_at) VALUES (?, ?, ?) ON CONFLICT (url) DO NOTHING",
      newId(),
      input.url,
      input.now,
    ),
    stmt(
      `INSERT INTO directory_request (id, kind, calendar_id, person_id, name, area, topics, created_at)
       SELECT ?, 'suggest', c.id, ?, ?, ?, ?, ? FROM followed_calendar c
       WHERE c.url = ? AND NOT EXISTS (SELECT 1 FROM directory_listing l WHERE l.calendar_id = c.id)
       ON CONFLICT DO NOTHING`,
      requestId,
      input.personId,
      input.fields.name,
      input.fields.area,
      JSON.stringify(input.fields.topics),
      input.now,
      input.url,
    ),
  ]);
  const [cal] = await storage.query(
    stmt("SELECT id, fetched_at FROM followed_calendar WHERE url = ?", input.url),
  );
  const c = calendarRowSchema.parse(cal);
  const made = await storage.query(
    stmt("SELECT 1 AS one FROM directory_request WHERE id = ?", requestId),
  );
  if (made.length > 0)
    return { ok: true, requestId, calendarId: c.id, fetchNow: c.fetched_at === null };
  const listed = await storage.query(
    stmt("SELECT 1 AS one FROM directory_listing WHERE calendar_id = ?", c.id),
  );
  // A row made only for this refused suggestion goes now rather than at the next sweep.
  await storage.batch([unfollowedSweep()]);
  return { ok: false, reason: listed.length > 0 ? "listed" : "waiting" };
}

/** A member's own waiting suggestion, as they see it. */
export interface YourSuggestion {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly createdAt: string;
}

export async function yourSuggestions(
  storage: StoragePort,
  personId: string,
): Promise<YourSuggestion[]> {
  return (
    await storage.query(
      stmt(
        `SELECT r.id, r.name, c.url, r.created_at FROM directory_request r
         JOIN followed_calendar c ON c.id = r.calendar_id
         WHERE r.person_id = ? AND r.kind = 'suggest' ORDER BY r.created_at, r.id`,
        personId,
      ),
    )
  ).map((r) => {
    const x = z
      .object({ id: z.string(), name: z.string(), url: z.string(), created_at: z.string() })
      .parse(r);
    return { id: x.id, name: x.name, url: x.url, createdAt: x.created_at };
  });
}

/** Withdraw a suggestion or a code of yours (rc71 D3). False when there was no such one of yours. */
export async function withdraw(
  storage: StoragePort,
  personId: string,
  requestId: string,
): Promise<boolean> {
  const done = await storage.query(
    stmt(
      "DELETE FROM directory_request WHERE id = ? AND person_id = ? RETURNING id",
      requestId,
      personId,
    ),
  );
  if (done.length === 0) return false;
  await storage.batch([unfollowedSweep()]);
  return true;
}

// ---------------------------------------------------------------------------
// Curating
// ---------------------------------------------------------------------------

/** A suggestion as a curator sees it: who made it, and what the calendar holds so far. */
export interface Waiting extends ListingFields {
  readonly id: string;
  readonly calendarId: string;
  readonly url: string;
  /** The calendar's own name, from its feed, once fetched. */
  readonly calendarName: string | null;
  readonly status: "ok" | "unreadable" | "refused";
  readonly fetchedAt: string | null;
  /** Events kept from it: the next KEEP_DAYS days (rc56, rc72). */
  readonly events: number;
  readonly suggestedBy: string;
  readonly createdAt: string;
}

const statusSchema = z.enum(["ok", "unreadable", "refused"]);

export async function waitingSuggestions(storage: StoragePort): Promise<Waiting[]> {
  return (
    await storage.query(
      stmt(
        `SELECT r.id, r.calendar_id, r.name, r.area, r.topics, r.created_at, c.url,
                c.name AS calendar_name, c.status, c.fetched_at, p.email,
                (SELECT COUNT(*) FROM followed_event e WHERE e.calendar_id = c.id) AS events
         FROM directory_request r
           JOIN followed_calendar c ON c.id = r.calendar_id
           JOIN person p ON p.id = r.person_id
         WHERE r.kind = 'suggest' ORDER BY r.created_at, r.id`,
      ),
    )
  ).map((r) => {
    const x = z
      .object({
        id: z.string(),
        calendar_id: z.string(),
        name: z.string(),
        area: z.string().nullable(),
        topics: z.string(),
        created_at: z.string(),
        url: z.string(),
        calendar_name: z.string().nullable(),
        status: statusSchema,
        fetched_at: z.string().nullable(),
        email: z.string(),
        events: z.number(),
      })
      .parse(r);
    return {
      id: x.id,
      calendarId: x.calendar_id,
      name: x.name,
      area: x.area,
      topics: readTopics(x.topics),
      url: x.url,
      calendarName: x.calendar_name,
      status: x.status,
      fetchedAt: x.fetched_at,
      events: x.events,
      suggestedBy: x.email,
      createdAt: x.created_at,
    };
  });
}

export function logRow(
  id: string,
  input: {
    readonly action: z.infer<typeof actionSchema>;
    readonly actor: z.infer<typeof actorSchema>;
    readonly actorId: string;
    readonly now: string;
  },
  from: "request" | "claim" | "listing",
  key: string,
): SqlStatement {
  // The calendar's link and the listing's name, copied: the log outlives both. A claim is logged
  // only once the listing is its maker's (organizer.ts claimFound).
  const source = {
    request:
      "FROM directory_request x JOIN followed_calendar c ON c.id = x.calendar_id WHERE x.id = ?",
    claim: `FROM directory_request x JOIN followed_calendar c ON c.id = x.calendar_id
       JOIN directory_listing l ON l.calendar_id = x.calendar_id AND l.organizer_id = x.person_id
       WHERE x.id = ?`,
    listing:
      "FROM directory_listing x JOIN followed_calendar c ON c.id = x.calendar_id WHERE x.calendar_id = ?",
  }[from];
  return stmt(
    `INSERT INTO directory_log (id, at, action, actor, actor_id, calendar_url, name)
     SELECT ?, ?, ?, ?, ?, c.url, x.name ${source}`,
    id,
    input.now,
    input.action,
    input.actor,
    input.actorId,
    key,
  );
}

/** Approve a waiting suggestion: listed as suggested by a member, its maker forgotten. */
export async function approve(
  storage: StoragePort,
  input: {
    readonly requestId: string;
    readonly curatorId: string;
    readonly now: string;
    readonly newId?: () => string;
  },
): Promise<"approved" | "missing"> {
  const found = await storage.query(
    stmt(
      "SELECT 1 AS one FROM directory_request WHERE id = ? AND kind = 'suggest'",
      input.requestId,
    ),
  );
  if (found.length === 0) return "missing";
  const at = {
    action: "approved",
    actor: "curator",
    actorId: input.curatorId,
    now: input.now,
  } as const;
  await storage.batch([
    stmt(
      `INSERT INTO directory_listing (calendar_id, name, area, topics, added_by, organizer_id, listed_at)
       SELECT calendar_id, name, area, topics, 'member', NULL, ? FROM directory_request WHERE id = ?
       ON CONFLICT DO NOTHING`,
      input.now,
      input.requestId,
    ),
    logRow((input.newId ?? uuidv7)(), at, "request", input.requestId),
    stmt("DELETE FROM directory_request WHERE id = ?", input.requestId),
  ]);
  return "approved";
}

/** Decline a waiting suggestion. Its maker is forgotten; the calendar goes if nobody wants it. */
export async function decline(
  storage: StoragePort,
  input: {
    readonly requestId: string;
    readonly curatorId: string;
    readonly now: string;
    readonly newId?: () => string;
  },
): Promise<"declined" | "missing"> {
  const found = await storage.query(
    stmt(
      "SELECT 1 AS one FROM directory_request WHERE id = ? AND kind = 'suggest'",
      input.requestId,
    ),
  );
  if (found.length === 0) return "missing";
  const at = {
    action: "declined",
    actor: "curator",
    actorId: input.curatorId,
    now: input.now,
  } as const;
  await storage.batch([
    logRow((input.newId ?? uuidv7)(), at, "request", input.requestId),
    stmt("DELETE FROM directory_request WHERE id = ?", input.requestId),
    unfollowedSweep(),
  ]);
  return "declined";
}

/**
 * Remove a listing, at once. Whoever follows the calendar keeps following it; everyone's
 * "Not for this calendar" for it goes with it; the calendar goes if nobody wants it any more.
 */
export async function removeListing(
  storage: StoragePort,
  input: {
    readonly calendarId: string;
    readonly curatorId: string;
    readonly now: string;
    readonly newId?: () => string;
  },
): Promise<"removed" | "missing"> {
  const found = await storage.query(
    stmt("SELECT 1 AS one FROM directory_listing WHERE calendar_id = ?", input.calendarId),
  );
  if (found.length === 0) return "missing";
  return removing(storage, input.calendarId, {
    action: "removed",
    actor: "curator",
    actorId: input.curatorId,
    now: input.now,
    id: (input.newId ?? uuidv7)(),
  });
}

/** rc71 D3: an organizer removes their own listing, at any time; as a curator's removal does. */
export async function removeOwnListing(
  storage: StoragePort,
  input: {
    readonly calendarId: string;
    readonly organizerId: string;
    readonly now: string;
    readonly newId?: () => string;
  },
): Promise<"removed" | "missing"> {
  const found = await storage.query(
    stmt(
      "SELECT 1 AS one FROM directory_listing WHERE calendar_id = ? AND organizer_id = ?",
      input.calendarId,
      input.organizerId,
    ),
  );
  if (found.length === 0) return "missing";
  return removing(storage, input.calendarId, {
    action: "removed",
    actor: "organizer",
    actorId: input.organizerId,
    now: input.now,
    id: (input.newId ?? uuidv7)(),
  });
}

async function removing(
  storage: StoragePort,
  calendarId: string,
  at: {
    readonly action: "removed";
    readonly actor: z.infer<typeof actorSchema>;
    readonly actorId: string;
    readonly now: string;
    readonly id: string;
  },
): Promise<"removed"> {
  await storage.batch([
    logRow(at.id, at, "listing", calendarId),
    stmt("DELETE FROM directory_listing WHERE calendar_id = ?", calendarId),
    stmt("DELETE FROM directory_hidden WHERE calendar_id = ?", calendarId),
    unfollowedSweep(),
  ]);
  return "removed";
}

/** A calendar in the directory, as everyone signed in sees it. */
export interface Listing extends ListingFields {
  readonly calendarId: string;
  readonly url: string;
  readonly addedBy: "organizer" | "member";
  readonly status: "ok" | "unreadable" | "refused";
}

/** Every listing, by name. */
export async function listings(storage: StoragePort): Promise<Listing[]> {
  return (
    await storage.query(
      stmt(
        `SELECT l.calendar_id, l.name, l.area, l.topics, l.added_by, c.url, c.status
         FROM directory_listing l JOIN followed_calendar c ON c.id = l.calendar_id
         ORDER BY l.name COLLATE NOCASE, l.calendar_id`,
      ),
    )
  ).map((r) => {
    const x = z
      .object({
        calendar_id: z.string(),
        name: z.string(),
        area: z.string().nullable(),
        topics: z.string(),
        added_by: addedBySchema,
        url: z.string(),
        status: statusSchema,
      })
      .parse(r);
    return {
      calendarId: x.calendar_id,
      name: x.name,
      area: x.area,
      topics: readTopics(x.topics),
      addedBy: x.added_by,
      url: x.url,
      status: x.status,
    };
  });
}

/** One line of the curators' log. */
export interface LogLine {
  readonly at: string;
  readonly action: z.infer<typeof actionSchema>;
  readonly actor: z.infer<typeof actorSchema>;
  /** The curator or organizer, while their account lasts. */
  readonly actorEmail: string | null;
  readonly url: string;
  readonly name: string;
}

/** The curators' log, newest first. */
export async function directoryLog(storage: StoragePort, limit = 200): Promise<LogLine[]> {
  return (
    await storage.query(
      stmt(
        `SELECT g.at, g.action, g.actor, p.email, g.calendar_url, g.name
         FROM directory_log g LEFT JOIN person p ON p.id = g.actor_id
         ORDER BY g.at DESC, g.id DESC LIMIT ?`,
        limit,
      ),
    )
  ).map((r) => {
    const x = z
      .object({
        at: z.string(),
        action: actionSchema,
        actor: actorSchema,
        email: z.string().nullable(),
        calendar_url: z.string(),
        name: z.string(),
      })
      .parse(r);
    return {
      at: x.at,
      action: x.action,
      actor: x.actor,
      actorEmail: x.email,
      url: x.calendar_url,
      name: x.name,
    };
  });
}

// ---------------------------------------------------------------------------
// Around here (D4)
// ---------------------------------------------------------------------------

/** A listed calendar in someone's Around here: one they don't follow, shown by its listing. */
export interface AroundHere {
  readonly calendarId: string;
  readonly name: string;
  readonly url: string;
}

/**
 * The one check (§10 rc71): a listing is in this person's Around here when its calendar can be
 * read, they haven't said Not for this calendar, and neither they nor a group of theirs follows
 * it — a followed one is simply theirs, never shown twice. Binds the person three times.
 */
const AROUND_HERE = `SELECT l.calendar_id, l.name, c.url
       FROM directory_listing l JOIN followed_calendar c ON c.id = l.calendar_id
       WHERE c.status = 'ok'
         AND NOT EXISTS (SELECT 1 FROM directory_hidden h
                         WHERE h.calendar_id = l.calendar_id AND h.person_id = ?)
         AND NOT EXISTS (SELECT 1 FROM calendar_follow f
                         LEFT JOIN group_member m ON m.group_id = f.group_id AND m.person_id = ?
                         WHERE f.calendar_id = l.calendar_id
                           AND (f.person_id = ? OR m.person_id IS NOT NULL))`;

const aroundHereSchema = z.object({ calendar_id: z.string(), name: z.string(), url: z.string() });
const aroundHereOf = (r: unknown): AroundHere => {
  const x = aroundHereSchema.parse(r);
  return { calendarId: x.calendar_id, name: x.name, url: x.url };
};

/** Every calendar in this person's Around here. Reads only, and counts nothing. */
export async function aroundHere(storage: StoragePort, personId: string): Promise<AroundHere[]> {
  return (
    await storage.query(stmt(`${AROUND_HERE} ORDER BY l.calendar_id`, personId, personId, personId))
  ).map(aroundHereOf);
}

/** One calendar, when it is in this person's Around here; otherwise null. */
export async function aroundHereCalendar(
  storage: StoragePort,
  personId: string,
  calendarId: string,
): Promise<AroundHere | null> {
  const [row] = await storage.query(
    stmt(`${AROUND_HERE} AND l.calendar_id = ?`, personId, personId, personId, calendarId),
  );
  return row === undefined ? null : aroundHereOf(row);
}

/** Not for this calendar: hidden from this person's Around here, for them only. Listed ones only. */
export async function hideFromAroundHere(
  storage: StoragePort,
  personId: string,
  calendarId: string,
): Promise<boolean> {
  const done = await storage.query(
    stmt(
      `INSERT INTO directory_hidden (person_id, calendar_id)
       SELECT ?, calendar_id FROM directory_listing WHERE calendar_id = ?
       ON CONFLICT DO NOTHING RETURNING calendar_id`,
      personId,
      calendarId,
    ),
  );
  return done.length > 0;
}

/** Show a calendar in this person's Around here again. */
export async function showInAroundHere(
  storage: StoragePort,
  personId: string,
  calendarId: string,
): Promise<void> {
  await storage.batch([
    stmt(
      "DELETE FROM directory_hidden WHERE person_id = ? AND calendar_id = ?",
      personId,
      calendarId,
    ),
  ]);
}

/** The calendars this person hid from their Around here. */
export async function hiddenFromAroundHere(
  storage: StoragePort,
  personId: string,
): Promise<ReadonlySet<string>> {
  const rows = await storage.query(
    stmt("SELECT calendar_id FROM directory_hidden WHERE person_id = ?", personId),
  );
  return new Set(rows.map((r) => z.object({ calendar_id: z.string() }).parse(r).calendar_id));
}
