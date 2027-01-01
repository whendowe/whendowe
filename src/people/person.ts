// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import type { StoragePort } from "../db/port.js";
import { uuidv7 } from "../ids.js";

// People (DESIGN §10 rc7). One person per verified email address: the identity key
// shared by every login method, so a later "Sign in with Google" (MVP-4) with the same
// address lands on the same person.

export interface Person {
  readonly id: string;
  readonly email: string;
  readonly displayName: string | null;
  readonly createdAt: string;
}

const emailSchema = z.email();

/**
 * Trimmed and lowercased. Strictly, the local part of an address is case-sensitive
 * (RFC 5321), but no mainstream provider treats it so, and treating "Ann@x.org" and
 * "ann@x.org" as two people would split one human into two accounts. Lowercasing is
 * the practical choice and is applied at every boundary that takes an address.
 */
export function normalizeEmail(raw: string): string {
  const email = raw.trim().toLowerCase();
  // `.invalid` can never be a real address (RFC 6761), and it is what tombstones of erased
  // people carry (§10 rc21): refusing it here means nobody can sign in as, invite or add one.
  if (!emailSchema.safeParse(email).success || email.endsWith(".invalid")) {
    throw new Error("not a valid email address");
  }
  return email;
}

const personRowSchema = z.object({
  id: z.string(),
  email: z.string(),
  display_name: z.string().nullable(),
  created_at: z.string(),
});

function toPerson(row: unknown): Person {
  const r = personRowSchema.parse(row);
  return { id: r.id, email: r.email, displayName: r.display_name, createdAt: r.created_at };
}

export async function findPersonById(storage: StoragePort, id: string): Promise<Person | null> {
  const rows = await storage.query({
    sql: "SELECT id, email, display_name, created_at FROM person WHERE id = ?",
    params: [id],
  });
  return rows[0] === undefined ? null : toPerson(rows[0]);
}

export async function findPersonByEmail(
  storage: StoragePort,
  email: string,
): Promise<Person | null> {
  const rows = await storage.query({
    sql: "SELECT id, email, display_name, created_at FROM person WHERE email = ?",
    params: [normalizeEmail(email)],
  });
  return rows[0] === undefined ? null : toPerson(rows[0]);
}

/**
 * The person for a verified address, created on first sight.
 *
 * INSERT … ON CONFLICT DO NOTHING then SELECT: two first logins racing for the same
 * new address both insert-or-skip against UNIQUE(email) and both read the single
 * row that won. A select-then-insert would let both see "absent" and one would fail.
 * Called after an address is proven (a consumed magic link), or when an event's editor
 * adds an address to it (DESIGN rc15, §2: a person exists with zero connections). Never
 * on a sign-in REQUEST: asking for a link creates no one.
 */
export async function findOrCreatePerson(
  storage: StoragePort,
  rawEmail: string,
  options: { readonly now: string; readonly newId?: () => string },
): Promise<Person> {
  const email = normalizeEmail(rawEmail);
  await storage.batch([
    {
      sql: `INSERT INTO person (id, email, created_at) VALUES (?, ?, ?)
            ON CONFLICT(email) DO NOTHING`,
      params: [(options.newId ?? (() => uuidv7()))(), email, options.now],
    },
  ]);
  const person = await findPersonByEmail(storage, email);
  if (person === null) {
    throw new Error("person vanished between insert and read");
  }
  return person;
}

// --- How a person appears to others (DESIGN §10 rc21 *Privacy basics*) -----------------
//
// Others see a HANDLE, never an address, unless the person turned on "show my email" in
// that one group, event or thread (§16: never show an address to anyone but its owner
// otherwise). Queries return Shown, not raw addresses, so a view can't leak what it was
// never given.

/** SQL: an answer came from the person's own email or signed in, never by a copied link (rc42). */
const byThemselves = (via: string) => `coalesce(${via}, '') IN ('session', 'mailed')`;

/** SQL: they and whoever typed their address are both in the group of `of` (an event or a thread). */
const bothIn = (of: string, alias: string) =>
  `JOIN group_member tm ON tm.group_id = ${of}.group_id AND tm.person_id = ${alias}.person_id
      JOIN group_member ta ON ta.group_id = ${of}.group_id AND ta.person_id = ${alias}.added_by
        AND ta.person_id <> tm.person_id`;

/**
 * rc82 (§10 *Someone you add by typing an address*): whether someone is still shown on an event as
 * they were typed, as a SQL expression over their participation `alias`: whoever added them typed
 * their address, and they have neither answered there nor chosen a name there. Not where both are
 * in the event's group, which knows them by their own name. False with no row.
 */
export const asTypedOnEvent = (alias: string): string =>
  `(${alias}.added_by IS NOT NULL AND NOT ${byThemselves(`${alias}.attendance_via`)}
    AND NOT ${byThemselves(`${alias}.response_state_via`)}
    AND NOT EXISTS (SELECT 1 FROM canonical_event te ${bothIn("te", alias)}
      WHERE te.id = ${alias}.canonical_event_id))`;

/** The same of a question, over their plan_thread_member row `alias`. */
export const asTypedInThread = (alias: string): string =>
  `(${alias}.added_by IS NOT NULL AND NOT EXISTS (SELECT 1 FROM plan_vote tv
      JOIN plan tp ON tp.id = tv.plan_id
    WHERE tp.thread_id = ${alias}.thread_id AND tv.person_id = ${alias}.person_id
      AND ${byThemselves("tv.answered_via")})
    AND NOT EXISTS (SELECT 1 FROM plan_thread tt ${bothIn("tt", alias)}
      WHERE tt.id = ${alias}.thread_id))`;

/** Their account's name, for shownAs: nothing while they are shown as typed. */
export const nameOnEvent = (alias: string, person: string): string =>
  `CASE WHEN ${asTypedOnEvent(alias)} THEN NULL ELSE ${person}.display_name END`;
export const nameInThread = (alias: string, person: string): string =>
  `CASE WHEN ${asTypedInThread(alias)} THEN NULL ELSE ${person}.display_name END`;

/**
 * Their handle on an event, for what names people who may have gone since, where `alias` is a LEFT
 * JOIN: with no row, the name they were removed under while still shown as typed (rc82).
 */
export const handleOnceOnEvent = (alias: string, eventId: string, personId: string): string =>
  `CASE WHEN ${alias}.person_id IS NOT NULL THEN ${alias}.handle ELSE
    (SELECT rc.shown_as FROM event_participant_change rc
     WHERE rc.canonical_event_id = ${eventId} AND rc.person_id = ${personId} AND rc.action = 'removed'
     ORDER BY rc.created_at DESC, rc.id DESC LIMIT 1) END`;

/** A person as others see them in one container: a name, and an address only if shown. */
export interface Shown {
  readonly name: string;
  readonly email: string | null;
  /**
   * rc68: their picture's id, drawn before the name where people are listed (§10 *An
   * account's picture*); absent without one, and wherever the query doesn't read it.
   */
  readonly pictureId?: string;
}

/** The columns every "who" query reads alongside a person: theirs, and their row here. */
export const shownRowSchema = z.object({
  email: z.string(),
  /** Their account's; NULL too while they are shown as typed (rc82: nameOnEvent, nameInThread). */
  display_name: z.string().nullable(),
  /** NULL for someone with no row in this container (a removed participant in history). */
  handle: z.string().nullable(),
  show_email: z.number().nullable(),
  /**
   * rc62: who typed this person's address here, while the name here is still theirs to give;
   * NULL where it never was (a group, someone who joined by themselves, a row from before). The
   * person's own id where nobody is to be shown the address (rc82, Given).
   */
  added_by: z.string().nullable(),
  /** rc68: read only by the lists that draw pictures (picture.ts: MEMBER_PICTURE_ID and the like); absent elsewhere. */
  picture_id: z.string().nullable().default(null),
});

export type ShownRow = z.infer<typeof shownRowSchema>;

/**
 * A person as `viewerId` sees them in one container (§10 rc21, rc62). The person's own names
 * come first: their handle here (or a group nickname copied in), then their account's. Then
 * the name the person who added them gave, then a guest name. Their address only if shown —
 * or, to whoever typed it, until the person has a name of their own: it shows them nothing new.
 * rc82: someone whose address was typed has their account's name and picture here only once they
 * have answered here themselves, so adding an address never says whether it has an account.
 */
export function shownAs(
  personId: string,
  row: z.input<typeof shownRowSchema>,
  containerId: string,
  viewerId: string | null,
): Shown {
  // While added_by is set, the handle here is the adder's name, not the person's (rc62).
  const own = row.added_by === null ? row.handle : null;
  const given = row.added_by === null ? null : row.handle;
  const name = own ?? row.display_name ?? given ?? guestName(containerId, personId);
  const typed = row.added_by !== null && row.added_by === viewerId && row.display_name === null;
  const email = row.show_email === 1 || typed ? row.email : null;
  const pictureId = row.picture_id ?? null;
  return pictureId === null ? { name, email } : { name, email, pictureId };
}

/**
 * "Guest 4821": someone with no handle yet, who has never signed in. Stable for one person
 * in one container, and different in another, so it can't follow them between the two.
 * FNV-1a is enough: this is a label, not a secret, and nothing of the address goes in.
 */
export function guestName(containerId: string, personId: string): string {
  let h = 0x811c9dc5;
  for (const ch of `${containerId}:${personId}`) {
    h ^= ch.codePointAt(0) ?? 0;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `Guest ${1000 + (h % 9000)}`;
}

/** The name someone is added under, until they answer there or choose one (rc62, rc82). */
export interface Given {
  /** The name given, if any. */
  readonly name: string | null;
  /**
   * rc82: picked, not typed, by someone who knows them only as another typed them: whoever adds
   * them isn't shown the address.
   */
  readonly picked?: boolean;
}

/** What `added_by` holds for them: the adder, or the person's own id, so no one is shown it. */
export const addedBy = (given: Given, adderId: string, personId: string): string =>
  given.picked === true ? personId : adderId;

/** The people added under a name given them, by person id. */
export type Typed = ReadonlyMap<string, Given>;

/** A handle: what others see. Trimmed, 1–40 characters, no control characters. */
export const handleSchema = z
  .string()
  .trim()
  .min(1, "Choose a name.")
  .max(40, "Keep it under 40 characters.")
  // biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting them is the point
  .refine((v) => !/[\u0000-\u001f\u007f]/.test(v), "Use letters, numbers and spaces.");

/** Set the account's handle: the default name in every container (§10 rc21). */
export async function setAccountHandle(
  storage: StoragePort,
  personId: string,
  handle: string,
): Promise<void> {
  await storage.batch([
    {
      sql: "UPDATE person SET display_name = ? WHERE id = ?",
      params: [handleSchema.parse(handle), personId],
    },
  ]);
}

/** Where someone appears: a group, an event or a plan thread (§10 rc21). */
export interface Container {
  readonly kind: "group" | "event" | "thread";
  readonly id: string;
}

// One fixed statement per kind: the table is chosen by a switch over constants, never
// by building SQL from input (§13). On an event or a thread, a handle the person sets is
// theirs from then on, so `added_by` goes (rc62); setting none keeps the name the adder gave.
const KEEP_GIVEN = `handle = CASE WHEN ? IS NULL AND added_by IS NOT NULL THEN handle ELSE ? END,
                    added_by = CASE WHEN ? IS NULL THEN added_by ELSE NULL END, show_email = ?`;

const APPEARANCE_UPDATE: Readonly<Record<Container["kind"], string>> = {
  group:
    "UPDATE group_member SET handle = ?, show_email = ? WHERE group_id = ? AND person_id = ? RETURNING person_id",
  event: `UPDATE event_participation SET ${KEEP_GIVEN} WHERE canonical_event_id = ? AND person_id = ? RETURNING person_id`,
  thread: `UPDATE plan_thread_member SET ${KEEP_GIVEN} WHERE thread_id = ? AND person_id = ? RETURNING person_id`,
};

const APPEARANCE_READ: Readonly<Record<Container["kind"], string>> = {
  group: `SELECT p.email, p.display_name AS account_name, p.display_name, x.handle, x.show_email, NULL AS added_by
          FROM group_member x JOIN person p ON p.id = x.person_id
          WHERE x.group_id = ? AND x.person_id = ?`,
  event: `SELECT p.email, p.display_name AS account_name, ${nameOnEvent("x", "p")} AS display_name,
            x.handle, x.show_email, x.added_by
          FROM event_participation x JOIN person p ON p.id = x.person_id
          WHERE x.canonical_event_id = ? AND x.person_id = ?`,
  thread: `SELECT p.email, p.display_name AS account_name, ${nameInThread("x", "p")} AS display_name,
             x.handle, x.show_email, x.added_by
           FROM plan_thread_member x JOIN person p ON p.id = x.person_id
           WHERE x.thread_id = ? AND x.person_id = ?`,
};

export interface Appearance {
  /** This container's own handle; null means the account's (or, rc62, the name the adder gave). */
  readonly handle: string | null;
  readonly accountHandle: string | null;
  readonly showEmail: boolean;
  /** As the others see them. */
  readonly shown: Shown;
}

/** How a member appears in a container, for their own settings form and for mail they cause. */
export async function appearanceIn(
  storage: StoragePort,
  container: Container,
  personId: string,
): Promise<Appearance | null> {
  const rows = await storage.query({
    sql: APPEARANCE_READ[container.kind],
    params: [container.id, personId],
  });
  if (rows[0] === undefined) return null;
  const r = shownRowSchema.extend({ account_name: z.string().nullable() }).parse(rows[0]);
  return {
    handle: r.added_by === null ? r.handle : null,
    accountHandle: r.account_name,
    showEmail: r.show_email === 1,
    // As the others see them: nobody else typed their address here.
    shown: shownAs(personId, r, container.id, null),
  };
}

/**
 * Set how a member appears in one container. An empty handle means "use my account's".
 * Returns false when they are not a member of it (the caller has already checked access;
 * this is the backstop).
 */
export async function setAppearance(
  storage: StoragePort,
  container: Container,
  personId: string,
  input: { readonly handle: string; readonly showEmail: boolean },
): Promise<boolean> {
  const handle = input.handle.trim() === "" ? null : handleSchema.parse(input.handle);
  const rows = await storage.query({
    sql: APPEARANCE_UPDATE[container.kind],
    params:
      container.kind === "group"
        ? [handle, input.showEmail ? 1 : 0, container.id, personId]
        : [handle, handle, handle, input.showEmail ? 1 : 0, container.id, personId],
  });
  return rows.length > 0;
}
