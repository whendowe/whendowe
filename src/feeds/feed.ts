// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import type { TokenCipher } from "../crypto/tokens.js";
import type { StoragePort } from "../db/port.js";
import { readable } from "../events/range.js";
import type { RandomBytes } from "../ids.js";
import { type CalendarAs, calendarAsSchema, visibilitySchema } from "../people/group.js";
import { hashToken, issueToken } from "../people/tokens.js";
import { exdatesOf } from "../recurrence.js";
import type { FeedEntry } from "./ics.js";

// Feed links and what a feed holds (DESIGN §10 rc34 *Calendar feeds*). A feed is a
// secret link, one per person per feed: their own, or a group's. Like every token here,
// it is looked up by its SHA-256; it is also kept encrypted, only so its owner can be
// shown it again. It never expires; making a new one replaces it, and the old link is
// dead from then on. Who is in a feed is worked out each time it is read, so removing
// someone from an event takes it out of their feeds with no write to any feed.

/** A cancelled event stays this long, as CANCELLED, so calendars that have it drop it. */
export const FEED_CANCELLED_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Which feed: a person's own (`groupId` null) or their feed of one group. */
export interface FeedScope {
  readonly personId: string;
  readonly groupId: string | null;
  /**
   * rc40 (G3): leave out what this person asked to keep out of their calendar. True for their
   * own feeds and their synced Google calendar; false where the event still counts for them
   * (their busy times) or the view is someone else's (a group calendar link they keep).
   */
  readonly ownCalendar?: boolean;
}

/** A resolved link: whose feed, and the group's name for a group's feed. */
export interface ResolvedFeed extends FeedScope {
  readonly groupName: string | null;
}

/**
 * Make this person's link to a feed, replacing any they had (the old one stops
 * working at once). A group's feed only for a member of it: null otherwise.
 */
export async function issueFeedLink(
  storage: StoragePort,
  cipher: TokenCipher,
  input: FeedScope & { readonly now: string; readonly randomBytes?: RandomBytes },
): Promise<string | null> {
  const { token, hash } = await issueToken(input.randomBytes);
  const enc = await cipher.encrypt(token);
  await storage.batch([
    {
      sql: `DELETE FROM feed_token WHERE kind = 'feed' AND person_id = ? AND group_id IS ?`,
      params: [input.personId, input.groupId],
    },
    {
      // The membership is checked in the same statement that writes, so a link can't be
      // made for a group someone has just left.
      sql: `INSERT INTO feed_token (token_hash, token_enc, person_id, group_id, created_at)
            SELECT ?, ?, ?, ?, ?
            WHERE ? IS NULL
               OR EXISTS (SELECT 1 FROM group_member WHERE group_id = ? AND person_id = ?)`,
      params: [
        hash,
        enc,
        input.personId,
        input.groupId,
        input.now,
        input.groupId,
        input.groupId,
        input.personId,
      ],
    },
  ]);
  const written = await storage.query({
    sql: "SELECT 1 AS present FROM feed_token WHERE token_hash = ?",
    params: [hash],
  });
  return written.length === 1 ? token : null;
}

/**
 * A kept link, to show again: only the one its row opens by, so a value from anywhere else is never
 * shown, and nothing once the key it was kept under is gone. The link itself works either way.
 */
async function keptLink(
  cipher: TokenCipher,
  row: { readonly token_hash: string; readonly token_enc: string },
): Promise<string | null> {
  try {
    const token = await cipher.decrypt(row.token_enc);
    return (await hashToken(token)) === row.token_hash ? token : null;
  } catch {
    return null;
  }
}

/** This person's link to a feed, to show them again; null if they have none that can be. */
export async function shownFeedLink(
  storage: StoragePort,
  cipher: TokenCipher,
  scope: FeedScope,
): Promise<string | null> {
  const rows = await storage.query({
    sql: "SELECT token_hash, token_enc FROM feed_token WHERE kind = 'feed' AND person_id = ? AND group_id IS ?",
    params: [scope.personId, scope.groupId],
  });
  const row = z.object({ token_hash: z.string(), token_enc: z.string() }).safeParse(rows[0]);
  return row.success ? keptLink(cipher, row.data) : null;
}

/** The feed a link opens, or null: unknown, replaced, or a group its person has left. */
export async function resolveFeed(
  storage: StoragePort,
  token: string,
): Promise<ResolvedFeed | null> {
  const rows = await storage.query({
    sql: `SELECT f.person_id, f.group_id, g.name AS group_name
          FROM feed_token f LEFT JOIN person_group g ON g.id = f.group_id
          WHERE f.token_hash = ? AND f.kind = 'feed'
            AND (f.group_id IS NULL OR EXISTS
                 (SELECT 1 FROM group_member m WHERE m.group_id = f.group_id AND m.person_id = f.person_id))`,
    params: [await hashToken(token)],
  });
  const row = z
    .object({
      person_id: z.string(),
      group_id: z.string().nullable(),
      group_name: z.string().nullable(),
    })
    .safeParse(rows[0]);
  if (!row.success) return null;
  return {
    personId: row.data.person_id,
    groupId: row.data.group_id,
    groupName: row.data.group_name,
  };
}

/**
 * rc69: the event's line as the reader of `ep` is shown it — a constant SQL fragment over the
 * aliases `e` and `ep`; null without a reader (a shared question link, which is DETAILS). Everyone who sees the title may see the line; at
 * `BUSY`, only someone shown it (`shows_line`, an editor's lever per person).
 */
const LINE_SHOWN = `CASE WHEN ep.visibility <> 'BUSY' OR ep.shows_line = 1 THEN e.busy_line END`;

const entryRowSchema = z.object({
  id: z.string(),
  revision: z.number(),
  updated_at: z.string(),
  status: z.enum(["scheduled", "cancelled"]),
  visibility: visibilitySchema.exclude(["HIDDEN"]),
  title: z.string(),
  description: z.string().nullable(),
  location: z.string().nullable(),
  all_day: z.number(),
  start_local: z.string(),
  end_local: z.string(),
  tzid: z.string().nullable(),
  rrule: z.string().nullable(),
  exdates: z.string(),
  busy_line: z.string().nullable(),
});

/**
 * What a feed holds (§10 rc34): agreed events this person takes part in and may see,
 * at their own tier, and those cancelled in the last FEED_CANCELLED_DAYS. A group's
 * feed is the same, only for events made from that group. Open questions never are.
 */
export async function feedEntries(
  storage: StoragePort,
  scope: FeedScope,
  input: { readonly now: string; readonly eventUrl: (id: string) => string },
): Promise<FeedEntry[]> {
  const since = new Date(Date.parse(input.now) - FEED_CANCELLED_DAYS * DAY_MS).toISOString();
  const rows = await storage.query({
    sql: `SELECT e.id, e.revision, e.updated_at, e.status, ep.visibility, e.title, e.description,
                 e.location, e.all_day, e.start_local, e.end_local, e.tzid, e.rrule, e.exdates,
                 ${LINE_SHOWN} AS busy_line,
                 ep.calendar_as, ep.own_line,
                 gm.calendar_as AS group_calendar_as, gm.own_line AS group_own_line
          FROM canonical_event e
            JOIN event_participation ep ON ep.canonical_event_id = e.id AND ep.person_id = ?
            LEFT JOIN group_member gm ON gm.group_id = e.group_id AND gm.person_id = ep.person_id
          WHERE ep.visibility <> 'HIDDEN' AND e.deleted_at IS NULL
            AND (e.status = 'scheduled' OR (e.status = 'cancelled' AND e.updated_at >= ?))
            AND (? IS NULL OR e.group_id = ?)
            AND (? = 0 OR ep.in_calendar = 1)
          ORDER BY e.start_local, e.id`,
    params: [
      scope.personId,
      since,
      scope.groupId,
      scope.groupId,
      scope.ownCalendar === true ? 1 : 0,
    ],
  });
  return rows.flatMap((raw) => {
    const entry = toEntry(raw, input.eventUrl);
    if (!readable(entry)) return [];
    if (scope.ownCalendar !== true) return entry;
    const own = ownRowSchema.parse(raw);
    return asInOwnCalendar(entry, {
      eventAs: own.calendar_as,
      eventLine: own.own_line,
      groupAs: own.group_calendar_as,
      groupLine: own.group_own_line,
    });
  });
}

const ownRowSchema = z.object({
  calendar_as: calendarAsSchema.nullable(),
  own_line: z.string().nullable(),
  group_calendar_as: calendarAsSchema.nullable(),
  group_own_line: z.string().nullable(),
});

/**
 * An entry as it goes into its reader's OWN feed and Google calendar (DESIGN §10 rc69, *In my
 * calendar as*): the event's own choice, else the group's default (the event's group, if they
 * are in it), else as their tier shows it. A line is theirs for the event, else theirs for the
 * group, else the event's line as they are shown it, else Busy. It only ever shows less: a line
 * or Busy is a BUSY entry, with no place, notes or link. Never applied to someone else's view.
 */
export function asInOwnCalendar(
  entry: FeedEntry,
  own: {
    readonly eventAs: CalendarAs | null;
    readonly eventLine: string | null;
    readonly groupAs: CalendarAs | null;
    readonly groupLine: string | null;
  },
): FeedEntry {
  const as = own.eventAs ?? own.groupAs ?? "as_is";
  if (as === "as_is") return entry;
  const busy = { ...entry, visibility: "BUSY" as const, url: null };
  return as === "busy"
    ? { ...busy, busyLine: null }
    : { ...busy, busyLine: own.eventLine ?? own.groupLine ?? entry.busyLine };
}

function toEntry(raw: unknown, eventUrl: ((id: string) => string) | null): FeedEntry {
  const r = entryRowSchema.parse(raw);
  return {
    id: r.id,
    revision: r.revision,
    updatedAt: r.updated_at,
    status: r.status,
    visibility: r.visibility,
    title: r.title,
    description: r.description,
    location: r.location,
    allDay: r.all_day === 1,
    startLocal: r.start_local,
    endLocal: r.end_local,
    tzid: r.tzid,
    rrule: r.rrule,
    exdates: exdatesOf(r.exdates, { startLocal: r.start_local, rrule: r.rrule }),
    url: r.visibility === "BUSY" || eventUrl === null ? null : eventUrl(r.id),
    busyLine: r.busy_line,
  };
}

/**
 * What a guest's link shows once its question is decided (§10 rc62): the events the accepted
 * options became, as they are now, cancelled ones included so the link can say so (rc73). A
 * vote link is one person's, so at their own tier, and nothing they no longer take part in or
 * may not see; a shared link (rc25) has no person behind it, so DETAILS, never above. No URL:
 * the link is the guest's way in.
 */
export async function decidedEntries(
  storage: StoragePort,
  input: { readonly threadId: string; readonly personId: string | null },
): Promise<FeedEntry[]> {
  const rows = await storage.query({
    sql: `SELECT DISTINCT e.id, e.revision, e.updated_at, e.status,
                 CASE WHEN ? IS NULL THEN 'DETAILS' ELSE ep.visibility END AS visibility,
                 e.title, e.description, e.location, e.all_day, e.start_local, e.end_local,
                 e.tzid, e.rrule, e.exdates,
                 ${LINE_SHOWN} AS busy_line
          FROM plan p
            JOIN plan_event pe ON pe.plan_id = p.id
            JOIN canonical_event e ON e.id = pe.canonical_event_id
            LEFT JOIN event_participation ep ON ep.canonical_event_id = e.id AND ep.person_id = ?
          WHERE p.thread_id = ? AND p.status = 'accepted' AND e.status IN ('scheduled', 'cancelled')
            AND e.deleted_at IS NULL AND (? IS NULL OR ep.visibility <> 'HIDDEN')
          ORDER BY e.start_local, e.id`,
    params: [input.personId, input.personId, input.threadId, input.personId],
  });
  return rows.map((raw) => toEntry(raw, null)).filter(readable);
}

/** Which feeds a person has, for their export (§10 rc34): never the tokens. */
export async function listFeeds(
  storage: StoragePort,
  personId: string,
): Promise<{ readonly group: string | null; readonly createdAt: string }[]> {
  const rows = await storage.query({
    sql: `SELECT g.name AS group_name, f.created_at FROM feed_token f
            LEFT JOIN person_group g ON g.id = f.group_id
          WHERE f.kind = 'feed' AND f.person_id = ? ORDER BY f.created_at`,
    params: [personId],
  });
  return rows.map((raw) => {
    const r = z.object({ group_name: z.string().nullable(), created_at: z.string() }).parse(raw);
    return { group: r.group_name, createdAt: r.created_at };
  });
}

// --- Group calendar links (DESIGN §10 rc36) ---------------------------------------------
//
// A group's schedule for people outside it: grandparents, a babysitter, a band's website.
// Each link is labelled, has a tier (details, line — rc69 — or busy only), and is kept by an organizer
// (person_id): it never shows more than its keeper sees. When the keeper stops being an
// organizer — they leave or are erased — the link moves to the organizer who remains or
// takes over. As many as wanted; only organizers make, replace and stop them.

export const sharedTierSchema = z.enum(["DETAILS", "LINE", "BUSY"]);
export type SharedTier = z.infer<typeof sharedTierSchema>;

/** How a group calendar link's tier is named on the page and in the export (rc36, rc69). */
export const TIER_WORDS: Record<SharedTier, string> = {
  DETAILS: "details",
  LINE: "a line instead of busy",
  BUSY: "busy only",
};

/** Who a link is for, as its organizers name it: "Grandparents". */
export const sharedLabelSchema = z
  .string()
  .trim()
  .min(1, "Say who the link is for.")
  .max(40, "Keep it under 40 characters.");

export interface SharedLink {
  /** The row's key, for the forms that replace or stop it; never the link itself. */
  readonly hash: string;
  readonly label: string;
  readonly tier: SharedTier;
  readonly createdAt: string;
  readonly keeperId: string;
  /** Who made it; null once they are erased (a former member). */
  readonly madeBy: string | null;
}

/** A resolved group calendar link: the group, its keeper, and what it shows. */
export interface ResolvedSharedLink {
  readonly groupId: string;
  readonly groupName: string;
  readonly keeperId: string;
  readonly tier: SharedTier;
}

const IS_ORGANIZER = `EXISTS (SELECT 1 FROM group_member
  WHERE group_id = ? AND person_id = ? AND role = 'organizer')`;

/** Make a link to a group's calendar; null unless the maker is one of its organizers. */
export async function makeSharedLink(
  storage: StoragePort,
  cipher: TokenCipher,
  input: {
    readonly groupId: string;
    readonly organizerId: string;
    readonly label: string;
    readonly tier: SharedTier;
    readonly now: string;
    readonly randomBytes?: RandomBytes;
  },
): Promise<string | null> {
  const label = sharedLabelSchema.parse(input.label);
  const tier = sharedTierSchema.parse(input.tier);
  const { token, hash } = await issueToken(input.randomBytes);
  const enc = await cipher.encrypt(token);
  await storage.batch([
    {
      sql: `INSERT INTO feed_token
              (token_hash, token_enc, person_id, group_id, created_at, kind, label, tier, made_by)
            SELECT ?, ?, ?, ?, ?, 'shared', ?, ?, ?
            WHERE ${IS_ORGANIZER}`,
      params: [
        hash,
        enc,
        input.organizerId,
        input.groupId,
        input.now,
        label,
        tier,
        input.organizerId,
        input.groupId,
        input.organizerId,
      ],
    },
  ]);
  return (await written(storage, hash)) ? token : null;
}

async function written(storage: StoragePort, hash: string): Promise<boolean> {
  const rows = await storage.query({
    sql: "SELECT 1 AS present FROM feed_token WHERE token_hash = ?",
    params: [hash],
  });
  return rows.length === 1;
}

/**
 * A new link in place of one that got out: same label, tier and keeper, made by whoever asks
 * for it, so a maker who has left the group isn't said to know the new one. The old link
 * answers 404 from then on. Null unless an organizer asks for a link of this group.
 */
export async function replaceSharedLink(
  storage: StoragePort,
  cipher: TokenCipher,
  input: {
    readonly groupId: string;
    readonly organizerId: string;
    readonly hash: string;
    readonly now: string;
    readonly randomBytes?: RandomBytes;
  },
): Promise<string | null> {
  const { token, hash } = await issueToken(input.randomBytes);
  const enc = await cipher.encrypt(token);
  await storage.batch([
    {
      sql: `INSERT INTO feed_token
              (token_hash, token_enc, person_id, group_id, created_at, kind, label, tier, made_by)
            SELECT ?, ?, person_id, group_id, ?, 'shared', label, tier, ?
            FROM feed_token
            WHERE token_hash = ? AND group_id = ? AND kind = 'shared' AND ${IS_ORGANIZER}`,
      params: [
        hash,
        enc,
        input.now,
        input.organizerId,
        input.hash,
        input.groupId,
        input.groupId,
        input.organizerId,
      ],
    },
    {
      sql: `DELETE FROM feed_token WHERE token_hash = ? AND group_id = ? AND kind = 'shared'
              AND changes() = 1`,
      params: [input.hash, input.groupId],
    },
  ]);
  return (await written(storage, hash)) ? token : null;
}

/** Stop sharing: the link is gone. False unless an organizer stops a link of this group. */
export async function stopSharedLink(
  storage: StoragePort,
  input: { readonly groupId: string; readonly organizerId: string; readonly hash: string },
): Promise<boolean> {
  const gone = await storage.query({
    sql: `DELETE FROM feed_token WHERE token_hash = ? AND group_id = ? AND kind = 'shared'
            AND ${IS_ORGANIZER}
          RETURNING token_hash`,
    params: [input.hash, input.groupId, input.groupId, input.organizerId],
  });
  return gone.length === 1;
}

const sharedRowSchema = z.object({
  token_hash: z.string(),
  token_enc: z.string(),
  label: z.string(),
  tier: sharedTierSchema,
  created_at: z.string(),
  person_id: z.string(),
  made_by: z.string().nullable(),
});

/** A group's links, oldest first: every member may see that they exist (rc36). */
export async function listSharedLinks(
  storage: StoragePort,
  groupId: string,
): Promise<SharedLink[]> {
  return (await sharedRows(storage, groupId)).map((r) => ({
    hash: r.token_hash,
    label: r.label,
    tier: r.tier,
    createdAt: r.created_at,
    keeperId: r.person_id,
    madeBy: r.made_by,
  }));
}

async function sharedRows(storage: StoragePort, groupId: string) {
  const rows = await storage.query({
    sql: `SELECT token_hash, token_enc, label, tier, created_at, person_id, made_by
          FROM feed_token WHERE group_id = ? AND kind = 'shared'
          -- Links made in one moment tie on created_at; rowid is the order they were made.
          ORDER BY created_at, rowid`,
    params: [groupId],
  });
  return rows.map((raw) => sharedRowSchema.parse(raw));
}

/**
 * The links themselves, by row, for the group's organizers to see again (the route checks). One
 * that can't be shown is left out; its organizers can still replace or stop it.
 */
export async function shownSharedLinks(
  storage: StoragePort,
  cipher: TokenCipher,
  groupId: string,
): Promise<ReadonlyMap<string, string>> {
  const shown = new Map<string, string>();
  for (const r of await sharedRows(storage, groupId)) {
    const token = await keptLink(cipher, r);
    if (token !== null) shown.set(r.token_hash, token);
  }
  return shown;
}

/** The group calendar a link opens, or null: unknown, stopped, or its keeper no organizer. */
export async function resolveSharedLink(
  storage: StoragePort,
  token: string,
): Promise<ResolvedSharedLink | null> {
  const rows = await storage.query({
    sql: `SELECT f.group_id, g.name AS group_name, f.person_id, f.tier
          FROM feed_token f JOIN person_group g ON g.id = f.group_id
          WHERE f.token_hash = ? AND f.kind = 'shared'
            AND EXISTS (SELECT 1 FROM group_member m WHERE m.group_id = f.group_id
                          AND m.person_id = f.person_id AND m.role = 'organizer')`,
    params: [await hashToken(token)],
  });
  const row = z
    .object({
      group_id: z.string(),
      group_name: z.string(),
      person_id: z.string(),
      tier: sharedTierSchema,
    })
    .safeParse(rows[0]);
  if (!row.success) return null;
  return {
    groupId: row.data.group_id,
    groupName: row.data.group_name,
    keeperId: row.data.person_id,
    tier: row.data.tier,
  };
}

/**
 * What a group calendar link shows (rc36): the group's agreed events its keeper takes
 * part in and may see, each at the lower of the link's tier and the keeper's — never
 * notes, never a link to a page only members can open. You can't publish what you can't see.
 */
export async function sharedEntries(
  storage: StoragePort,
  link: ResolvedSharedLink,
  now: string,
): Promise<FeedEntry[]> {
  const entries = await feedEntries(
    storage,
    { personId: link.keeperId, groupId: link.groupId },
    { now, eventUrl: () => "" },
  );
  return entries.map((e) => ({
    ...e,
    // rc69: a LINE link shows what a BUSY one does, with the event's line in place of "Busy".
    visibility: link.tier === "DETAILS" && e.visibility !== "BUSY" ? "DETAILS" : "BUSY",
    url: null,
    // Never more than the keeper is shown: their entry's line is already theirs (LINE_SHOWN).
    busyLine: link.tier === "BUSY" ? null : e.busyLine,
  }));
}

/** The group calendar links a person keeps, for their export (rc36): never the links. */
export async function listKeptLinks(
  storage: StoragePort,
  personId: string,
): Promise<{ readonly group: string; readonly label: string; readonly tier: SharedTier }[]> {
  const rows = await storage.query({
    sql: `SELECT g.name AS group_name, f.label, f.tier FROM feed_token f
            JOIN person_group g ON g.id = f.group_id
          WHERE f.kind = 'shared' AND f.person_id = ? ORDER BY f.created_at, f.rowid`,
    params: [personId],
  });
  return rows.map((raw) => {
    const r = z
      .object({ group_name: z.string(), label: z.string(), tier: sharedTierSchema })
      .parse(raw);
    return { group: r.group_name, label: r.label, tier: r.tier };
  });
}
