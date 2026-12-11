// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { bytesToBase64, bytesToBase64Url } from "../crypto/base64.js";
import type { StoragePort } from "../db/port.js";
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

/**
 * rc68 R4: the account's picture id for the person aliased `p`, read by the lists that draw a
 * picture beside a name (§10 "Where others see it"): a group's members, an event's Taking
 * part, a thread's members on the answer pages. A constant, never built from input (§13).
 */
export const ACCOUNT_PICTURE_ID =
  "(SELECT pic.id FROM picture pic WHERE pic.person_id = p.id AND pic.group_id IS NULL)";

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

/** Remove the account's picture, if it has one. Its address answers 404 from now on. */
export async function removeAccountPicture(storage: StoragePort, personId: string): Promise<void> {
  await storage.batch([
    { sql: "DELETE FROM picture WHERE person_id = ? AND group_id IS NULL", params: [personId] },
  ]);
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

/** A picture's bytes by its id, for serving; null when there is none (or never was). */
export async function pictureById(
  storage: StoragePort,
  id: string,
): Promise<{ readonly type: PictureType; readonly bytes: Uint8Array } | null> {
  if (!PICTURE_ID.test(id)) return null;
  const rows = await storage.query({
    sql: "SELECT type, bytes FROM picture WHERE id = ?",
    params: [id],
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
  const id = await accountPictureId(storage, personId);
  const picture = id === null ? null : await pictureById(storage, id);
  return picture === null ? null : `data:${picture.type};base64,${bytesToBase64(picture.bytes)}`;
}
