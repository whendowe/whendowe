// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { type StoragePort, stmt } from "../db/port.js";
import { createEvent, eventFieldsSchema } from "../events/event.js";
import { resolveInvitees, typedOf } from "../events/participation.js";
import { PollInputError } from "../events/poll.js";
import { uuidv7 } from "../ids.js";
import { findGroupForMember, type GroupMembership, listMembers } from "../people/group.js";
import { knownAddresses, namingOf } from "../people/known.js";
import { type AccountLimits, counted, refuseWhenFull } from "../people/limits.js";
import { normalizeEmail } from "../people/person.js";
import { ASK_DRAFT_KEEP_DAYS } from "../privacy/retention.js";

export { ASK_DRAFT_KEEP_DAYS };

import { MAX_OPTION_EVENTS, MAX_OPTIONS, questionThreadStatements } from "./plan.js";
import { questionBy } from "./thread.js";

// An unsent Ask when question (DESIGN §10 *Asking when*, rc46, slice A2). The page saves the
// whole question on every change; nobody but its author can see it. Asking turns it into a
// thread with its options on the table (questionThreadStatements) and removes the draft: it is
// claimed in one statement first, so it is asked once, never twice.

/** Most addresses one question names, as the poll form. */
export const MAX_ASK_EMAILS = 50;

const eventSchema = z.object({
  allDay: z.boolean(),
  startLocal: z.string().max(19),
  endLocal: z.string().max(19),
  /** (rc49) Its identity, from when it was made; "+ Like A" copies it with the event. */
  sid: z.string().max(64).optional(),
  /** (rc49) Its own name; none is the question's title. */
  title: z.string().max(200).nullable().optional(),
});

/** A draft's body, as stored: zod-checked on every read, and on every save. */
export const askBodySchema = z.object({
  title: z.string().max(200),
  /** rc84: as typed; asking checks it is one emoji (drafts from before: none). */
  emoji: z.string().max(200).nullable().optional(),
  location: z.string().max(200).nullable(),
  note: z.string().max(2000).nullable(),
  tzid: z.string().max(64).nullable(),
  /** In order: their letters follow it. Each is one event, or several ("+ and"). */
  options: z.array(z.array(eventSchema).max(MAX_OPTION_EVENTS)).max(MAX_OPTIONS),
  /** People named by address, as typed; a group's people come from the group. */
  emails: z.array(z.string().max(320)).max(MAX_ASK_EMAILS),
  /** rc62: the name given beside an address, by the address as typed (drafts from before: none). */
  names: z.record(z.string().max(320), z.string().max(40)).optional(),
  /**
   * (rc48) People chosen from the suggestions: a person id, never an address, and the group
   * they were added with. Asking checks again that the author still shares somewhere with each.
   */
  people: z
    .array(z.object({ id: z.string().max(64), from: z.string().max(64).nullable() }))
    .max(MAX_ASK_EMAILS)
    .optional(),
  /** What a day tapped on the calendar becomes (rc46): a time and length, or all day. */
  defaults: z
    .object({ from: z.string().max(5).nullable(), hours: z.number().int().min(1).max(12) })
    .optional(),
});
export type AskBody = z.infer<typeof askBodySchema>;

export const EMPTY_ASK: AskBody = {
  title: "",
  location: null,
  note: null,
  tzid: null,
  options: [],
  emails: [],
};

export interface AskDraft {
  readonly id: string;
  readonly groupId: string | null;
  readonly body: AskBody;
  readonly updatedAt: string;
}

const rowSchema = z.object({
  id: z.string(),
  group_id: z.string().nullable(),
  body: z.string(),
  updated_at: z.string(),
});

function toDraft(raw: unknown): AskDraft | null {
  const r = rowSchema.parse(raw);
  let json: unknown;
  try {
    json = JSON.parse(r.body);
  } catch {
    return null;
  }
  const body = askBodySchema.safeParse(json);
  return body.success
    ? { id: r.id, groupId: r.group_id, body: body.data, updatedAt: r.updated_at }
    : null;
}

/** Start a draft, asked of a group if one is given (its membership proven here). */
export async function startAskDraft(
  storage: StoragePort,
  input: {
    readonly authorId: string;
    readonly groupId: string | null;
    readonly now: string;
    readonly newId?: () => string;
  },
): Promise<AskDraft | null> {
  if (
    input.groupId !== null &&
    (await findGroupForMember(storage, input.groupId, input.authorId)) === null
  )
    return null;
  const id = (input.newId ?? uuidv7)();
  await storage.batch([
    stmt(
      `INSERT INTO ask_draft (id, author_id, group_id, body, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      id,
      input.authorId,
      input.groupId,
      JSON.stringify(EMPTY_ASK),
      input.now,
      input.now,
    ),
  ]);
  return { id, groupId: input.groupId, body: EMPTY_ASK, updatedAt: input.now };
}

/** The author's own draft, or null: nobody else's is ever found, whatever its id. */
export async function findAskDraft(
  storage: StoragePort,
  input: { readonly id: string; readonly authorId: string },
): Promise<AskDraft | null> {
  const [row] = await storage.query(
    stmt(
      "SELECT id, group_id, body, updated_at FROM ask_draft WHERE id = ? AND author_id = ?",
      input.id,
      input.authorId,
    ),
  );
  return row === undefined ? null : toDraft(row);
}

/** Save the whole question: one write, the body checked first. False when it isn't theirs. */
export async function saveAskDraft(
  storage: StoragePort,
  input: {
    readonly id: string;
    readonly authorId: string;
    readonly body: AskBody;
    readonly now: string;
  },
): Promise<boolean> {
  const body = askBodySchema.parse(input.body);
  const saved = await storage.query(
    stmt(
      `UPDATE ask_draft SET body = ?, updated_at = ? WHERE id = ? AND author_id = ?
       RETURNING id`,
      JSON.stringify(body),
      input.now,
      input.id,
      input.authorId,
    ),
  );
  return saved.length > 0;
}

/** The author's unsent questions, most recently touched first, for home. */
export async function listAskDrafts(storage: StoragePort, authorId: string): Promise<AskDraft[]> {
  return (
    await storage.query(
      stmt(
        `SELECT id, group_id, body, updated_at FROM ask_draft WHERE author_id = ?
         ORDER BY updated_at DESC, id DESC`,
        authorId,
      ),
    )
  ).flatMap((r) => {
    const d = toDraft(r);
    return d === null ? [] : [d];
  });
}

/** Throw the draft away: only the author's. */
export async function discardAskDraft(
  storage: StoragePort,
  input: { readonly id: string; readonly authorId: string },
): Promise<boolean> {
  const gone = await storage.query(
    stmt(
      "DELETE FROM ask_draft WHERE id = ? AND author_id = ? RETURNING id",
      input.id,
      input.authorId,
    ),
  );
  return gone.length > 0;
}

/**
 * Ask it (rc46): the thread, its options on the table and its people, and the draft gone, in
 * one batch. The draft's checks are made again here — the group still theirs, the times
 * valid, the addresses not opted out — and any refusal throws as the poll form's do.
 */
export async function askDraft(
  storage: StoragePort,
  input: {
    readonly id: string;
    readonly authorId: string;
    readonly now: string;
    readonly newId?: () => string;
    /** rc80: how many a day; absent, it isn't counted. */
    readonly limits?: AccountLimits | undefined;
  },
): Promise<{ readonly threadId: string; readonly planIds: readonly string[] } | null> {
  const draft = await findAskDraft(storage, input);
  if (draft === null) return null;
  const group =
    draft.groupId === null
      ? null
      : await findGroupForMember(storage, draft.groupId, input.authorId);
  if (draft.groupId !== null && group === null) return null;
  const q = await question(storage, { ...input, group, body: draft.body });
  const done = await claimed(storage, draft, input.authorId, () =>
    counted(storage, questionBy(input.authorId, input), (count) =>
      storage.batch([...count, ...q.statements]),
    ),
  );
  return done === null ? null : { threadId: q.threadId, planIds: q.planIds };
}

/**
 * Ask a question at once, with no draft (rc62's "Who's coming?": Ask them, and Share in a
 * group chat): the same checks and the same thread as asking a draft, from no group.
 */
export async function askNow(
  storage: StoragePort,
  input: {
    readonly authorId: string;
    readonly body: AskBody;
    readonly now: string;
    readonly newId?: () => string;
    /** rc80: how many a day; absent, it isn't counted. */
    readonly limits?: AccountLimits | undefined;
  },
): Promise<{ readonly threadId: string; readonly planIds: readonly string[] }> {
  const q = await question(storage, {
    ...input,
    group: null,
    body: askBodySchema.parse(input.body),
  });
  await counted(storage, questionBy(input.authorId, input), (count) =>
    storage.batch([...count, ...q.statements]),
  );
  return { threadId: q.threadId, planIds: q.planIds };
}

/** The statements that ask a body, from its group (already proven the author's), checked. */
async function question(
  storage: StoragePort,
  input: {
    readonly authorId: string;
    readonly group: GroupMembership | null;
    readonly body: AskBody;
    readonly now: string;
    readonly newId?: () => string;
    readonly limits?: AccountLimits | undefined;
  },
): ReturnType<typeof questionThreadStatements> {
  const { body, group } = input;
  // rc80: ahead of the people below, since a refused question creates no one.
  await refuseWhenFull(storage, questionBy(input.authorId, input));
  const bad = body.emails.filter((e) => {
    try {
      normalizeEmail(e);
      return false;
    } catch {
      return true;
    }
  });
  if (bad.length > 0) throw new PollInputError(`Not an email address: ${bad.join(", ")}`);
  const chosen = (body.people ?? []).map((p) => p.id);
  const addresses = await knownAddresses(storage, input.authorId, chosen);
  if (chosen.some((id) => !addresses.has(id)))
    throw new PollInputError(
      "Someone chosen is no longer someone you share a group, event or question with: remove them first.",
    );
  const rows = [
    // rc62: an address typed, with the name given beside it; someone picked was not typed.
    ...body.emails.map((email) => ({
      email,
      editTier: "view" as const,
      visibility: "FULL" as const,
      typed: { name: body.names?.[email] ?? null },
    })),
    // rc82: with the name given, where they are known only by that.
    ...[...addresses.values()].map((known) => ({
      ...known,
      editTier: "view" as const,
      visibility: "FULL" as const,
    })),
  ];
  const by = { personId: input.authorId, now: input.now, limits: input.limits };
  const naming = await namingOf(
    storage,
    by,
    rows.map((r) => r.email),
  );
  const people = await resolveInvitees(storage, rows, {
    now: input.now,
    from: { senderId: input.authorId, groupId: group?.group.id ?? null },
    naming: naming.all,
  });
  return questionThreadStatements(storage, {
    creatorId: input.authorId,
    group,
    fields: {
      title: body.title,
      emoji: body.emoji ?? null,
      location: body.location,
      description: body.note,
      tzid: body.tzid,
    },
    options: body.options,
    people: people.map((p) => p.personId),
    typed: typedOf(people),
    now: input.now,
    ...(input.newId === undefined ? {} : { newId: input.newId }),
  });
}

/**
 * Claim the draft in one statement, only once every check has passed, then write: two presses
 * at once make one thread or event — the second finds nothing to claim. If the write then
 * fails, the draft is put back. Null when there was nothing to claim.
 */
async function claimed<T>(
  storage: StoragePort,
  draft: AskDraft,
  authorId: string,
  write: () => Promise<T>,
): Promise<T | null> {
  const [row] = await storage.query(
    stmt(
      "DELETE FROM ask_draft WHERE id = ? AND author_id = ? RETURNING created_at",
      draft.id,
      authorId,
    ),
  );
  if (row === undefined) return null;
  try {
    return await write();
  } catch (error) {
    await storage.batch([
      stmt(
        `INSERT INTO ask_draft (id, author_id, group_id, body, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        draft.id,
        authorId,
        draft.groupId,
        JSON.stringify(draft.body),
        String(row.created_at),
        draft.updatedAt,
      ),
    ]);
    throw error;
  }
}

/**
 * One option of one event, and nobody to ask (DESIGN §10 *Asking when*, rc50): no addresses,
 * nobody chosen, and no group with anyone else in it. Asking it makes the event at once and
 * tells nobody; anything else is a question.
 */
export async function makesEvent(
  storage: StoragePort,
  draft: AskDraft,
  authorId: string,
): Promise<boolean> {
  const { body } = draft;
  const [only, ...more] = body.options;
  // One time given: the blank one a new question starts with is not yet a time.
  if (only?.length !== 1 || more.length > 0 || only[0]?.startLocal === "") return false;
  if (body.emails.length > 0 || (body.people ?? []).length > 0) return false;
  if (draft.groupId === null) return true;
  const group = await findGroupForMember(storage, draft.groupId, authorId);
  if (group === null) return false;
  return (await listMembers(storage, group)).every((m) => m.personId === authorId);
}

/**
 * Ask a draft that makes an event (rc50): the event is made as the event form makes one, from
 * the draft's group if it has one, and the draft is gone. Null for a draft that isn't the
 * author's, or doesn't make an event (asked as a question instead).
 */
export async function askAsEvent(
  storage: StoragePort,
  input: {
    readonly id: string;
    readonly authorId: string;
    readonly now: string;
    readonly newId?: () => string;
    /** rc80: how many a day; absent, it isn't counted. */
    readonly limits?: AccountLimits | undefined;
  },
): Promise<{ readonly eventId: string } | null> {
  const draft = await findAskDraft(storage, input);
  if (draft === null || !(await makesEvent(storage, draft, input.authorId))) return null;
  const group =
    draft.groupId === null
      ? null
      : await findGroupForMember(storage, draft.groupId, input.authorId);
  const { body } = draft;
  const [e] = body.options[0] ?? [];
  if (e === undefined) return null;
  // Fully valid before the draft is claimed: a refused one stays as it was.
  const fields = eventFieldsSchema.parse({
    title: e.title?.trim() || body.title,
    emoji: body.emoji ?? null,
    location: body.location,
    description: body.note,
    tzid: body.tzid,
    allDay: e.allDay,
    startLocal: e.startLocal,
    endLocal: e.endLocal,
  });
  const event = await claimed(storage, draft, input.authorId, () =>
    createEvent(storage, {
      creatorId: input.authorId,
      group,
      fields,
      now: input.now,
      limits: input.limits,
      ...(input.newId === undefined ? {} : { newId: input.newId }),
    }),
  );
  return event === null ? null : { eventId: event.id };
}
