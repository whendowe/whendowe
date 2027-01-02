// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { bytesToBase64, bytesToBase64Url } from "../crypto/base64.js";
import type { SqlStatement, StoragePort } from "../db/port.js";
import { asTypedInThread, asTypedOnEvent } from "./person.js";
import type { PictureType } from "./picture-file.js";

// rc68 (DESIGN §10 *An account's picture*): an account's photo, kept in the database and
// served at a random address. What is stored has already passed checkPicture
// (picture-file.ts), so it holds only what draws it. This module keeps, finds and removes
// it; the routes are src/web/routes/picture.ts and the account page.

/** The default for PICTURES_PER_ACCOUNT: the account's own and its groups' together. */
export const DEFAULT_PICTURES_PER_ACCOUNT = 20;

/** Where a picture is served; the id is its only permission (§10). */
export const PICTURE_PATH = "/picture";
export const pictureUrl = (id: string): string => `${PICTURE_PATH}/${id}`;

/** The account's own picture id for the person aliased `p` (§10, R4). */
const ACCOUNT_PICTURE_ID =
  "(SELECT pic.id FROM picture pic WHERE pic.person_id = p.id AND pic.group_id IS NULL)";

/**
 * rc68 R5: the picture shown for the person aliased `p` where `group` is the group in view (a
 * column or subquery, NULL outside any group): their picture in that group, nothing when they
 * chose "No picture here", and otherwise the account's. Someone not in that group is shown with
 * their account's, unless `kept` (a row's no_picture) says they left it hiding that one
 * (keepWithoutPicture). Private: callers use the constants below, so no SQL is built from input (§13).
 */
function pictureShownIn(group: string, kept = "0"): string {
  return `NULLIF(COALESCE(
    (SELECT CASE WHEN gm.no_picture = 1 THEN ''
              ELSE (SELECT gp.id FROM picture gp WHERE gp.person_id = gm.person_id AND gp.group_id = gm.group_id) END
       FROM group_member gm WHERE gm.group_id = ${group} AND gm.person_id = p.id),
    CASE WHEN ${kept} = 1 AND NOT EXISTS (SELECT 1 FROM group_member gm
      WHERE gm.group_id = ${group} AND gm.person_id = p.id) THEN '' END,
    ${ACCOUNT_PICTURE_ID}), '')`;
}

/** A group's members (`m` a group_member row): as each chose for that group. */
export const MEMBER_PICTURE_ID = pictureShownIn("m.group_id");

/**
 * An event's people (`ep` an event_participation row): as each chose for the event's group, and
 * none while they are shown as typed (rc82).
 */
export const PARTICIPANT_PICTURE_ID = `CASE WHEN ${asTypedOnEvent("ep")} THEN NULL ELSE ${pictureShownIn(
  "(SELECT e.group_id FROM canonical_event e WHERE e.id = ep.canonical_event_id)",
  "ep.no_picture",
)} END`;

/** A thread's members (`m` a plan_thread_member row): the same, for the thread's group. */
export const THREAD_MEMBER_PICTURE_ID = `CASE WHEN ${asTypedInThread("m")} THEN NULL ELSE ${pictureShownIn(
  "(SELECT t.group_id FROM plan_thread t WHERE t.id = m.thread_id)",
  "m.no_picture",
)} END`;

/**
 * When a membership ends, its picture and "No picture here" end with it, and the group's events
 * and questions so far stay. Whoever was shown there without their account's picture is then
 * shown with none, so it never appears beside a name they used there. Run these before the
 * membership goes.
 */
export function keepWithoutPicture(groupId: string, personId: string): SqlStatement[] {
  const hid = `EXISTS (SELECT 1 FROM group_member gm WHERE gm.group_id = ? AND gm.person_id = ?
      AND (gm.no_picture = 1 OR EXISTS (SELECT 1 FROM picture gp
             WHERE gp.person_id = gm.person_id AND gp.group_id = gm.group_id)))`;
  const params = [personId, groupId, groupId, personId];
  return [
    {
      sql: `UPDATE event_participation SET no_picture = 1 WHERE person_id = ?
              AND canonical_event_id IN (SELECT id FROM canonical_event WHERE group_id = ?) AND ${hid}`,
      params,
    },
    {
      sql: `UPDATE plan_thread_member SET no_picture = 1 WHERE person_id = ?
              AND thread_id IN (SELECT id FROM plan_thread WHERE group_id = ?) AND ${hid}`,
      params,
    },
  ];
}

/** A picture id: 128 random bits, base64url, 22 characters. New on every upload. */
export function newPictureId(): string {
  return bytesToBase64Url(crypto.getRandomValues(new Uint8Array(16)));
}

/** What a picture id looks like; anything else is not looked up. */
export const PICTURE_ID = /^[A-Za-z0-9_-]{22}$/;

const typeSchema = z.enum(["image/jpeg", "image/png", "image/webp"]);

export type Kept = { readonly kind: "kept"; readonly id: string } | { readonly kind: "full" };

/**
 * Keep this as the account's picture, replacing the one it had, under a new id. Refused
 * when the account already holds `limit` pictures other than its own picture: replacing
 * never needs a free place, adding does. One statement, so two uploads at once can't both
 * take the last place.
 */
export async function keepAccountPicture(
  storage: StoragePort,
  personId: string,
  picture: { readonly type: PictureType; readonly bytes: Uint8Array },
  input: { readonly now: string; readonly limit: number; readonly id?: string },
): Promise<Kept> {
  const id = input.id ?? newPictureId();
  await storage.batch([
    {
      sql: `INSERT INTO picture (id, person_id, group_id, type, bytes, created_at)
            SELECT ?, ?, NULL, ?, ?, ?
            WHERE (SELECT count(*) FROM picture WHERE person_id = ? AND group_id IS NOT NULL) < ?
            ON CONFLICT (person_id) WHERE group_id IS NULL
            DO UPDATE SET id = excluded.id, type = excluded.type, bytes = excluded.bytes,
                          created_at = excluded.created_at`,
      params: [id, personId, picture.type, picture.bytes, input.now, personId, input.limit],
    },
  ]);
  const rows = await storage.query({ sql: "SELECT 1 FROM picture WHERE id = ?", params: [id] });
  return rows.length === 1 ? { kind: "kept", id } : { kind: "full" };
}

/**
 * rc68 R5: keep this as the person's picture in one group they are in, replacing the one they
 * had there, under a new id; "No picture here" goes with it. Refused, as the account's is, when
 * the account already holds `limit` pictures besides this group's. The caller has checked the
 * membership; the foreign key refuses a picture for a group they aren't in anyway.
 */
export async function keepGroupPicture(
  storage: StoragePort,
  personId: string,
  groupId: string,
  picture: { readonly type: PictureType; readonly bytes: Uint8Array },
  input: { readonly now: string; readonly limit: number; readonly id?: string },
): Promise<Kept> {
  const id = input.id ?? newPictureId();
  await storage.batch([
    {
      sql: `INSERT INTO picture (id, person_id, group_id, type, bytes, created_at)
            SELECT ?, ?, ?, ?, ?, ?
            WHERE (SELECT count(*) FROM picture
                   WHERE person_id = ? AND (group_id IS NULL OR group_id <> ?)) < ?
            ON CONFLICT (person_id, group_id) WHERE group_id IS NOT NULL
            DO UPDATE SET id = excluded.id, type = excluded.type, bytes = excluded.bytes,
                          created_at = excluded.created_at`,
      params: [
        id,
        personId,
        groupId,
        picture.type,
        picture.bytes,
        input.now,
        personId,
        groupId,
        input.limit,
      ],
    },
    {
      sql: `UPDATE group_member SET no_picture = 0
            WHERE group_id = ? AND person_id = ? AND EXISTS (SELECT 1 FROM picture WHERE id = ?)`,
      params: [groupId, personId, id],
    },
  ]);
  const rows = await storage.query({ sql: "SELECT 1 FROM picture WHERE id = ?", params: [id] });
  return rows.length === 1 ? { kind: "kept", id } : { kind: "full" };
}

/** How someone is pictured in one group: the account's picture, the group's own, or none. */
export type GroupPicture =
  | { readonly kind: "account" }
  | { readonly kind: "own"; readonly id: string }
  | { readonly kind: "none" };

/** Their choice in a group they are in; null when they aren't in it. */
export async function groupPicture(
  storage: StoragePort,
  personId: string,
  groupId: string,
): Promise<GroupPicture | null> {
  const rows = await storage.query({
    sql: `SELECT m.no_picture,
                 (SELECT gp.id FROM picture gp WHERE gp.person_id = m.person_id AND gp.group_id = m.group_id) AS own_id
          FROM group_member m WHERE m.group_id = ? AND m.person_id = ?`,
    params: [groupId, personId],
  });
  if (rows[0] === undefined) return null;
  const r = z.object({ no_picture: z.number(), own_id: z.string().nullable() }).parse(rows[0]);
  if (r.no_picture === 1) return { kind: "none" };
  return r.own_id === null ? { kind: "account" } : { kind: "own", id: r.own_id };
}

/**
 * Back to the account's picture in this group, or no picture here. Either way the group's own
 * picture, if there was one, is removed: its address answers 404 and it frees a place.
 */
export async function chooseGroupPicture(
  storage: StoragePort,
  personId: string,
  groupId: string,
  choice: "account" | "none",
): Promise<void> {
  await storage.batch([
    {
      sql: "DELETE FROM picture WHERE person_id = ? AND group_id = ?",
      params: [personId, groupId],
    },
    {
      sql: "UPDATE group_member SET no_picture = ? WHERE group_id = ? AND person_id = ?",
      params: [choice === "none" ? 1 : 0, groupId, personId],
    },
  ]);
}

/** Remove the account's picture, if it has one. Its address answers 404 from now on. */
export async function removeAccountPicture(storage: StoragePort, personId: string): Promise<void> {
  await storage.batch([
    { sql: "DELETE FROM picture WHERE person_id = ? AND group_id IS NULL", params: [personId] },
  ]);
}

/**
 * rc68 R6: every picture the person has, the account's and each group's, removed at once — how
 * an operator answers a report of an offensive picture. Their addresses answer 404 from now on,
 * and where the person's name is shown, their initial comes back. A group's "no picture here"
 * stays as they chose it. How many there were, for the operator's notice.
 */
export async function removeEveryPicture(storage: StoragePort, personId: string): Promise<number> {
  const rows = await storage.query({
    sql: "SELECT count(*) AS n FROM picture WHERE person_id = ?",
    params: [personId],
  });
  await storage.batch([{ sql: "DELETE FROM picture WHERE person_id = ?", params: [personId] }]);
  return z.number().parse(rows[0]?.n);
}

/** The account's picture id, or null when it has none. */
export async function accountPictureId(
  storage: StoragePort,
  personId: string,
): Promise<string | null> {
  const rows = await storage.query({
    sql: "SELECT id FROM picture WHERE person_id = ? AND group_id IS NULL",
    params: [personId],
  });
  return rows[0] === undefined ? null : z.string().parse(rows[0].id);
}

/**
 * A picture's bytes by its id, for serving; null when there is none (or never was). An account's,
 * or one on top of something and its small copy (rc84, events/cover.ts): each id is its own.
 */
export async function pictureById(
  storage: StoragePort,
  id: string,
): Promise<{ readonly type: PictureType; readonly bytes: Uint8Array } | null> {
  if (!PICTURE_ID.test(id)) return null;
  const rows = await storage.query({
    sql: `SELECT type, bytes FROM picture WHERE id = ?
          UNION ALL SELECT type, bytes FROM cover WHERE id = ?
          UNION ALL SELECT small_type, small FROM cover WHERE small_id = ?`,
    params: [id, id, id],
  });
  const row = rows[0];
  if (row === undefined) return null;
  const bytes = row.bytes;
  if (!(bytes instanceof Uint8Array)) throw new TypeError("a picture's bytes are not bytes");
  return { type: typeSchema.parse(row.type), bytes };
}

/** The account's picture as a `data:` URL, for the export (§10 *Privacy basics*); or null. */
export async function accountPictureDataUrl(
  storage: StoragePort,
  personId: string,
): Promise<string | null> {
  return dataUrlOf(storage, await accountPictureId(storage, personId));
}

/**
 * rc68 R5: for the export, how the account is pictured in one group: "account" (its own picture
 * there), "none", or the group's picture as a `data:` URL.
 */
export async function groupPictureForExport(
  storage: StoragePort,
  personId: string,
  groupId: string,
): Promise<string> {
  const chosen = await groupPicture(storage, personId, groupId);
  if (chosen === null || chosen.kind === "account") return "account";
  if (chosen.kind === "none") return "none";
  return (await dataUrlOf(storage, chosen.id)) ?? "account";
}

async function dataUrlOf(storage: StoragePort, id: string | null): Promise<string | null> {
  const picture = id === null ? null : await pictureById(storage, id);
  return picture === null ? null : `data:${picture.type};base64,${bytesToBase64(picture.bytes)}`;
}
