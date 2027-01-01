// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { type StoragePort, stmt } from "../db/port.js";
import { PARTY_RULE } from "../events/event.js";
import { shownEmailSql } from "../events/participation.js";
import { memberEmailSql } from "../plans/thread.js";
import type { AccountLimits, Making } from "./limits.js";
import {
  asTypedInThread,
  asTypedOnEvent,
  findPersonByEmail,
  type Given,
  nameInThread,
  nameOnEvent,
  normalizeEmail,
  type Shown,
  shownAs,
  shownRowSchema,
} from "./person.js";

// Who you already know (DESIGN §10 *Asking when*, the people picker, rc48): everyone you share
// a group, an event or a thread with now. They are suggested where you name people, each shown
// as they are shown in the place you most recently shared — a handle, and an address only where
// they show it there (rc21), or where you typed it yourself (rc62). An event counts only where
// you see who takes part (FULL, and rc69's guest list), and never one its page refuses you (a
// proposal between others, PARTY_RULE): what you may not see on its page, the picker doesn't
// show either. Guests and former members have no address to send to, so they are never suggested.
//
// Choosing a suggestion puts a person id in a form, never an address. When the form is sent,
// knownAddresses checks again that you still share somewhere with them, so no other id works.

export type PlaceKind = "group" | "event" | "thread";

export interface Place {
  readonly kind: PlaceKind;
  readonly id: string;
  readonly name: string;
  /** rc82: as they are shown there: someone may go by one name in a group and another elsewhere. */
  readonly shown: Shown;
}

export interface KnownPerson {
  readonly personId: string;
  /** As they are shown in the place you most recently shared: where their line names them. */
  readonly shown: Shown;
  /** Every place you share, most recent first. What may be named together: lineOf. */
  readonly places: readonly Place[];
}

const rowSchema = shownRowSchema.extend({
  kind: z.enum(["group", "event", "thread"]),
  place_id: z.string(),
  place_name: z.string(),
  person_id: z.string(),
  /** rc82: 1 while they are shown there as typed. */
  as_typed: z.number(),
  at: z.string(),
});

// Someone with an address to send to: not a guest, not a former member's tombstone (rc21).
const SENDABLE = "p.guest_at IS NULL AND p.email NOT LIKE '%.invalid'";

const IN_GROUPS = `SELECT 'group' AS kind, g.id AS place_id, g.name AS place_name, o.person_id,
    p.email, p.display_name, o.handle, o.show_email, NULL AS added_by, 0 AS as_typed, MAX(o.joined_at, mine.joined_at) AS at
  FROM group_member mine
  JOIN person_group g ON g.id = mine.group_id
  JOIN group_member o ON o.group_id = mine.group_id AND o.person_id <> mine.person_id
  JOIN person p ON p.id = o.person_id
  WHERE mine.person_id = ? AND ${SENDABLE}`;

// rc69 (§10 *Who sees who's coming*): on an event whose guest list this person may
// not see, only its editors are named to them, so only its editors count here (seesEveryone).
const NAMED_ON_EVENT = `(o.edit_tier = 'edit' OR ep.edit_tier = 'edit' OR e.people_shown = 'everyone'
    OR (e.people_shown = 'answered' AND ep.attendance IN ('going', 'maybe')))`;

// Functions, so that they read the rules when called, whichever module loads first.
const inEvents =
  () => `SELECT 'event' AS kind, e.id AS place_id, e.title AS place_name, o.person_id,
    p.email, ${nameOnEvent("o", "p")} AS display_name, o.handle, ${shownEmailSql("o")} AS show_email,
    o.added_by, ${asTypedOnEvent("o")} AS as_typed,
    MAX(o.created_at, ep.created_at) AS at
  FROM event_participation ep
  JOIN canonical_event e ON e.id = ep.canonical_event_id
  JOIN event_participation o ON o.canonical_event_id = ep.canonical_event_id
    AND o.person_id <> ep.person_id
  JOIN person p ON p.id = o.person_id
  WHERE ep.person_id = ? AND ep.visibility = 'FULL' AND o.visibility <> 'HIDDEN' AND ${SENDABLE}
    AND ${PARTY_RULE} AND ${NAMED_ON_EVENT}`;

const inThreads =
  () => `SELECT 'thread' AS kind, t.id AS place_id, t.name AS place_name, o.person_id,
    p.email, ${nameInThread("o", "p")} AS display_name, o.handle,
    ${memberEmailSql("o")} AS show_email, o.added_by, ${asTypedInThread("o")} AS as_typed,
    MAX(o.created_at, mine.created_at) AS at
  FROM plan_thread_member mine
  JOIN plan_thread t ON t.id = mine.thread_id
  JOIN plan_thread_member o ON o.thread_id = mine.thread_id AND o.person_id <> mine.person_id
  JOIN person p ON p.id = o.person_id
  WHERE mine.person_id = ? AND ${SENDABLE}`;

type Row = z.infer<typeof rowSchema>;

async function sharedRows(storage: StoragePort, me: string): Promise<Row[]> {
  const sets = await Promise.all(
    [IN_GROUPS, inEvents(), inThreads()].map((sql) => storage.query(stmt(sql, me))),
  );
  return sets.flat().map((r) => rowSchema.parse(r));
}

const newestFirst = (a: Row, b: Row) =>
  b.at.localeCompare(a.at) || a.kind.localeCompare(b.kind) || a.place_id.localeCompare(b.place_id);

/** Everyone you share a group, event or thread with now: one each, most recent first. */
export async function listKnownPeople(storage: StoragePort, me: string): Promise<KnownPerson[]> {
  const rows = (await sharedRows(storage, me)).sort(newestFirst);
  // Rows come newest first, so a person's first row is the place you most recently shared;
  // each place holds a person once (its primary key), so no place repeats.
  const byPerson = new Map<string, KnownPerson & { places: Place[] }>();
  for (const r of rows) {
    const shown = shownAs(r.person_id, r, r.place_id, me);
    const place: Place = { kind: r.kind, id: r.place_id, name: r.place_name, shown };
    const known = byPerson.get(r.person_id);
    if (known === undefined)
      byPerson.set(r.person_id, {
        personId: r.person_id,
        shown,
        places: [place],
      });
    else known.places.push(place);
  }
  return [...byPerson.values()];
}

/**
 * rc82: someone's line in the picker: how they are shown in the group it is narrowed to, or else in
 * the place you most recently shared, and only the places where they use that same name. A person
 * can keep two names apart, and a line that put both places beside one would join them.
 */
export function lineOf(
  k: KnownPerson,
  groupId: string | null = null,
): { readonly shown: Shown; readonly places: readonly string[] } {
  const there = k.places.find((p) => p.kind === "group" && p.id === groupId);
  const shown = there?.shown ?? k.shown;
  return {
    shown,
    places: k.places.filter((p) => p.shown.name === shown.name).map((p) => p.name),
  };
}

/** Someone chosen from the suggestions, to be added somewhere. */
export interface KnownAddress {
  readonly email: string;
  /** rc82: known to you only as they were typed: they are added under that name, until they answer. */
  readonly typed?: Given;
}

/** How `me` knows someone, from every place they share (newest first): undefined by their own name. */
function givenIn(rows: readonly Row[], me: string): Given | undefined {
  const [latest] = rows;
  if (latest === undefined || rows.some((r) => r.as_typed === 0)) return undefined;
  return { name: latest.handle, picked: !rows.some((r) => r.added_by === me) };
}

/**
 * rc82: for someone a guest suggested by picking them (rc69), the name they are invited under, if
 * the guest knows them only as typed. Where the guest no longer shares a place with them, that
 * can't be told any more, so they are added as someone with no name yet. Nobody is shown the
 * address: neither the guest nor the editor typed it here.
 */
export async function givenBySuggester(
  storage: StoragePort,
  suggesterId: string,
  email: string,
): Promise<Given | undefined> {
  const person = await findPersonByEmail(storage, email);
  const rows = (await sharedRows(storage, suggesterId))
    .filter((r) => r.person_id === person?.id)
    .sort(newestFirst);
  if (rows.length === 0) return { name: null, picked: true };
  const given = givenIn(rows, suggesterId);
  return given === undefined ? undefined : { ...given, picked: true };
}

/**
 * The addresses to send to, for ids chosen from the suggestions — only of people you still
 * share somewhere with. An id missing from the result is not someone you know: refuse it.
 * The addresses are for mail alone; they are never drawn on a page.
 */
export async function knownAddresses(
  storage: StoragePort,
  me: string,
  ids: readonly string[],
): Promise<Map<string, KnownAddress>> {
  const wanted = new Set(ids);
  const places = new Map<string, Row[]>();
  if (wanted.size === 0) return new Map();
  for (const r of (await sharedRows(storage, me)).sort(newestFirst))
    if (wanted.has(r.person_id)) places.set(r.person_id, [...(places.get(r.person_id) ?? []), r]);
  return new Map(
    [...places].flatMap(([id, rows]) => {
      const typed = givenIn(rows, me);
      return rows[0] === undefined
        ? []
        : [[id, { email: rows[0].email, ...(typed === undefined ? {} : { typed }) }] as const];
    }),
  );
}

/** What naming some addresses counts toward the day's new ones (rc82), all together or one by one. */
export interface Naming {
  readonly all: Making | undefined;
  readonly one: (email: string) => Making | undefined;
}

/**
 * rc82: of addresses `by` is about to name, those that count: of people they share no group, event
 * or question with now, and not their own. Nothing is said of whether an address has an account.
 */
export async function namingOf(
  storage: StoragePort,
  by: {
    readonly personId: string;
    readonly now: string;
    readonly limits: AccountLimits | undefined;
  },
  emails: readonly string[],
): Promise<Naming> {
  const fresh = new Set(by.limits === undefined ? [] : emails.map(normalizeEmail));
  if (fresh.size > 0) {
    for (const r of await sharedRows(storage, by.personId)) fresh.delete(r.email);
    const [me] = await storage.query(stmt("SELECT email FROM person WHERE id = ?", by.personId));
    fresh.delete(String(me?.email));
  }
  const making = (n: number): Making | undefined =>
    n === 0 ? undefined : { ...by, kind: "addresses", n };
  return { all: making(fresh.size), one: (e) => making(fresh.has(normalizeEmail(e)) ? 1 : 0) };
}
