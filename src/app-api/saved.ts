// SPDX-License-Identifier: AGPL-3.0-or-later
import { ZodError, z } from "zod";
import { type SqlStatement, type StoragePort, stmt } from "../db/port.js";
import { type EventFields, ownEventStatements } from "../events/event.js";
import { type CheckedSaved, checkSaved, withLink } from "../following/saved.js";
import { uuidv7 } from "../ids.js";
import { addDays } from "../plans/weeks.js";
import { addedEventSchema, type SavedResult, type savedRequestSchema } from "./contract.js";
import type { Phone } from "./device.js";

// POST /api/app/saved (DESIGN §10 rc74): what was added to the phone's WhenDoWe calendar, as
// events saved from a page are (rc61, following/saved.ts): the same checks, the same row. What
// is new is app_entry, which says what each entry became, so that the same one again updates it,
// and one gone to or removed since is never brought back. It is kept for the person, by the random
// id the phone made: a phone connected again finds its entries, and nobody else's are ever read or
// written. That row outlives the saved event and holds nothing about it but the day it was over.
//
// rc79 E3: one sent as `yours` is an event of theirs at once, and its row as if it had been saved
// and gone to: so the same one sent again makes no second, and the phone takes it as it takes that.
//
// A request is read, planned and written whole: two reads and one batch of a few statements,
// however many entries it has, as a Worker may only ask the database so often in one request.
// The plan is what taking the entries one by one, in order, would come to. What it assumed is
// checked again as it is written, by the keys and the unique index; if anything moved meanwhile
// the batch fails whole, and it is read and planned again.

/** Entries one person's phones may add: a bound on what a key can write, far past real use. */
export const MAX_ADDED = 2000;

/** Tries before giving up: each failure means another request got in between. */
const TRIES = 4;

type Entry = z.infer<typeof savedRequestSchema>["entries"][number];

/** An entry as it was sent, checked. */
interface Sent {
  readonly entryId: string;
  readonly checked: CheckedSaved | Refused;
  readonly yours: boolean;
}

/** A saved event, by its columns. */
const savedRow = z.object({
  id: z.string(),
  title: z.string(),
  location: z.string().nullable(),
  description: z.string().nullable(),
  url: z.string().nullable(),
  start_local: z.string(),
  end_local: z.string(),
  tzid: z.string().nullable(),
  all_day: z.number(),
});
type SavedRow = z.infer<typeof savedRow>;

const rowOf = (id: string, { fields, url }: CheckedSaved): SavedRow => ({
  id,
  title: fields.title,
  location: fields.location,
  description: fields.description,
  url,
  start_local: fields.startLocal,
  end_local: fields.endLocal,
  tzid: fields.tzid,
  all_day: fields.allDay ? 1 : 0,
});

/** What makes two saved events one (rc61's unique index): the page and the start; else null. */
const pageOf = (r: SavedRow) => (r.url === null ? null : JSON.stringify([r.url, r.start_local]));

/** What was there before: the entries sent before, and their person's events they may meet. */
interface Before {
  /** The saved event each entry is; null when that is gone. An entry not here is new. */
  readonly links: ReadonlyMap<string, string | null>;
  /** Until when each is kept. */
  readonly until: ReadonlyMap<string, string>;
  readonly rows: readonly SavedRow[];
  /** Entries this person's phones have added, all told. */
  readonly added: number;
}

const COUNT_ADDED = "(SELECT count(*) FROM app_entry c WHERE c.person_id = ?)";

/** Its fields as an event of their own, with its link kept, unless the notes have it already. */
function yoursOf({ fields, url }: CheckedSaved): EventFields {
  const { description } = fields;
  // The address as it is kept may have gained a slash at its end.
  const has = url !== null && (description ?? "").includes(url.replace(/\/$/, ""));
  return has ? fields : { ...fields, description: withLink(description, url) };
}

/** The first day the purge pass counts an event as over (purge.ts SAVED_OVER), and takes it. */
const keepUntil = (r: SavedRow) => {
  const day = r.end_local.slice(0, 10);
  return r.all_day === 1 ? day : addDays(day, 1);
};

async function readBefore(
  storage: StoragePort,
  phone: Phone,
  sent: readonly Sent[],
): Promise<Before> {
  const ids = JSON.stringify(sent.map((s) => s.entryId));
  const urls = JSON.stringify(
    sent.flatMap((s) => (typeof s.checked === "string" ? [] : (s.checked.url ?? []))),
  );
  const linked = await storage.query(
    stmt(
      `SELECT e.entry_id, e.keep_until, s.id AS saved_id, ${COUNT_ADDED} AS added
       FROM (SELECT 1) LEFT JOIN app_entry e
         ON e.person_id = ? AND e.entry_id IN (SELECT value FROM json_each(?))
       LEFT JOIN saved_event s ON s.id = e.saved_id AND s.person_id = ?`,
      phone.personId,
      phone.personId,
      ids,
      phone.personId,
    ),
  );
  const links = new Map<string, string | null>();
  const until = new Map<string, string>();
  let added = 0;
  for (const raw of linked) {
    const r = z
      .object({
        entry_id: z.string().nullable(),
        keep_until: z.string().nullable(),
        saved_id: z.string().nullable(),
        added: z.number(),
      })
      .parse(raw);
    added = r.added;
    if (r.entry_id === null || r.keep_until === null) continue;
    links.set(r.entry_id, r.saved_id);
    until.set(r.entry_id, r.keep_until);
  }
  const rows = await storage.query(
    stmt(
      `SELECT id, title, location, description, url, start_local, end_local, tzid, all_day
       FROM saved_event WHERE person_id = ?
         AND (id IN (SELECT value FROM json_each(?)) OR url IN (SELECT value FROM json_each(?)))`,
      phone.personId,
      JSON.stringify([...links.values()].filter((id) => id !== null)),
      urls,
    ),
  );
  return { links, until, rows: rows.map((r) => savedRow.parse(r)), added };
}

type Refused = "over" | "invalid";

/** The event as sent, checked as the save form's is; an empty place or description is none. */
function checkSent(event: unknown, now: string): CheckedSaved | Refused {
  try {
    const { location, description, ...rest } = addedEventSchema.parse(event);
    const text = (s: string | null) => (s === null || s.trim() === "" ? null : s);
    const sent = { ...rest, location: text(location), description: text(description) };
    return checkSaved(sent, now) ?? "over";
  } catch (error) {
    if (error instanceof ZodError) return "invalid";
    throw error;
  }
}

/** What to answer, and to write: nothing, when every entry already is as it was sent. */
interface Plan {
  readonly results: SavedResult[];
  readonly statements: SqlStatement[];
}

function planOf(phone: Phone, sent: readonly Sent[], before: Before, now: string): Plan {
  const were = new Map(before.rows.map((r) => [r.id, r]));
  const rows = new Map(were);
  const pages = new Map<string, string>();
  for (const r of before.rows) {
    const page = pageOf(r);
    if (page !== null) pages.set(page, r.id);
  }
  const links = new Map(before.links);
  /** New entries, each with until when it is kept: "" for one that is linked to a saved event below. */
  const added: (readonly [string, string])[] = [];
  const events: { readonly id: string; readonly fields: EventFields }[] = [];
  const left = new Set<string>();

  const place = (row: SavedRow) => {
    const old = rows.get(row.id);
    const from = old === undefined ? null : pageOf(old);
    if (from !== null && pages.get(from) === row.id) pages.delete(from);
    rows.set(row.id, row);
    const to = pageOf(row);
    if (to !== null) pages.set(to, row.id);
  };

  const results = sent.map(({ entryId, checked, yours }): SavedResult => {
    const link = links.get(entryId);
    // What became of it comes first: one that is gone stays gone, whatever is sent for it now.
    if (link === null) return { entryId, result: "gone" };
    if (typeof checked === "string") return { entryId, result: "refused", why: checked };
    if (link === undefined) {
      if (before.added + added.length >= MAX_ADDED)
        return { entryId, result: "refused", why: "full" };
      if (yours) {
        added.push([entryId, keepUntil(rowOf("", checked))]);
        events.push({ id: uuidv7(), fields: yoursOf(checked) });
        links.set(entryId, null);
        return { entryId, result: "gone" };
      }
      added.push([entryId, ""]);
    }
    const page = pageOf(rowOf("", checked));
    // One they have from the same page at the same start is the one it becomes, as saving a page
    // twice does; what it was goes, unless another entry is still that.
    const id = (page === null ? undefined : pages.get(page)) ?? link ?? uuidv7();
    if (link !== undefined && link !== id) left.add(link);
    links.set(entryId, id);
    place(rowOf(id, checked));
    return { entryId, result: "saved" };
  });

  const same = (a: SavedRow | undefined, b: SavedRow) =>
    a !== undefined && JSON.stringify(savedRow.parse(a)) === JSON.stringify(savedRow.parse(b));
  const made = [...rows.values()].filter((r) => !were.has(r.id));
  const changed = [...rows.values()].filter((r) => were.has(r.id) && !same(were.get(r.id), r));
  const linked = [...links].flatMap(([entry, id]) => {
    const row = id === null ? undefined : rows.get(id);
    return row === undefined ? [] : [[entry, row.id, keepUntil(row)] as const];
  });
  const relinked = linked.filter(
    ([entry, id, until]) => before.links.get(entry) !== id || before.until.get(entry) !== until,
  );
  return {
    results,
    statements: writes(phone, { added, events, made, changed, relinked, left: [...left] }, now),
  };
}

function writes(
  phone: Phone,
  w: {
    readonly added: readonly (readonly [string, string])[];
    readonly events: readonly { readonly id: string; readonly fields: EventFields }[];
    readonly made: readonly SavedRow[];
    readonly changed: readonly SavedRow[];
    /** Each entry, the saved event it is, and until when it is kept. */
    readonly relinked: readonly (readonly [string, string, string])[];
    readonly left: readonly string[];
  },
  now: string,
): SqlStatement[] {
  const out: SqlStatement[] = [];
  if (w.added.length > 0)
    // The count is taken here, where nothing can come between: past the limit there is no id to
    // insert, and the whole batch fails. So does an entry another request added meanwhile.
    out.push(
      stmt(
        `INSERT INTO app_entry (person_id, entry_id, keep_until)
         SELECT ?, CASE WHEN ${COUNT_ADDED} + ? <= ? THEN json_extract(value, '$[0]') END,
                json_extract(value, '$[1]')
         FROM json_each(?)`,
        phone.personId,
        phone.personId,
        w.added.length,
        MAX_ADDED,
        JSON.stringify(w.added),
      ),
    );
  out.push(...ownEventStatements(phone.personId, w.events, now));
  if (w.changed.length > 0) {
    const changed = JSON.stringify(w.changed);
    // Without their links first, so that events changing places never meet in the unique index.
    // Only ever an UPDATE: one gone to or removed a moment ago isn't there to change.
    out.push(
      stmt(
        `UPDATE saved_event SET url = NULL
         WHERE person_id = ? AND id IN (SELECT json_extract(value, '$.id') FROM json_each(?))`,
        phone.personId,
        changed,
      ),
      stmt(
        `UPDATE saved_event SET
           title = json_extract(j.value, '$.title'),
           location = json_extract(j.value, '$.location'),
           description = json_extract(j.value, '$.description'),
           url = json_extract(j.value, '$.url'),
           start_local = json_extract(j.value, '$.start_local'),
           end_local = json_extract(j.value, '$.end_local'),
           tzid = json_extract(j.value, '$.tzid'),
           all_day = json_extract(j.value, '$.all_day')
         FROM json_each(?) AS j
         WHERE saved_event.id = json_extract(j.value, '$.id') AND saved_event.person_id = ?`,
        changed,
        phone.personId,
      ),
    );
  }
  if (w.made.length > 0)
    out.push(
      stmt(
        `INSERT INTO saved_event
           (id, person_id, title, location, description, url, start_local, end_local, tzid,
            all_day, created_at)
         SELECT json_extract(value, '$.id'), ?, json_extract(value, '$.title'),
                json_extract(value, '$.location'), json_extract(value, '$.description'),
                json_extract(value, '$.url'), json_extract(value, '$.start_local'),
                json_extract(value, '$.end_local'), json_extract(value, '$.tzid'),
                json_extract(value, '$.all_day'), ?
         FROM json_each(?)`,
        phone.personId,
        now,
        JSON.stringify(w.made),
      ),
    );
  if (w.relinked.length > 0)
    out.push(
      stmt(
        `UPDATE app_entry SET keep_until = json_extract(j.value, '$[2]'), saved_id =
           (SELECT s.id FROM saved_event s
            WHERE s.id = json_extract(j.value, '$[1]') AND s.person_id = app_entry.person_id)
         FROM json_each(?) AS j
         WHERE app_entry.person_id = ? AND app_entry.entry_id = json_extract(j.value, '$[0]')`,
        JSON.stringify(w.relinked),
        phone.personId,
      ),
    );
  if (w.left.length > 0)
    out.push(
      stmt(
        `DELETE FROM saved_event WHERE person_id = ? AND id IN (SELECT value FROM json_each(?))
           AND NOT EXISTS (SELECT 1 FROM app_entry WHERE saved_id = saved_event.id)`,
        phone.personId,
        JSON.stringify(w.left),
      ),
    );
  return out;
}

/** Each entry by itself, in order: one refused changes nothing for the rest. */
export async function saveFromPhone(
  storage: StoragePort,
  phone: Phone,
  entries: readonly Entry[],
  now: string,
): Promise<SavedResult[]> {
  const sent = entries.map((e) => ({
    entryId: e.entryId,
    checked: checkSent(e.event, now),
    yours: e.as === "yours",
  }));
  for (let attempt = 1; ; attempt += 1) {
    const plan = planOf(phone, sent, await readBefore(storage, phone, sent), now);
    if (plan.statements.length === 0) return plan.results;
    try {
      await storage.batch(plan.statements);
      return plan.results;
    } catch (error) {
      if (attempt === TRIES) throw error;
    }
  }
}
