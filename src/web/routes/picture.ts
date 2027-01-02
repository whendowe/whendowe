// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Hono } from "hono";
import type { StoragePort } from "../../db/port.js";
import { PICTURE_PATH, pictureById } from "../../people/picture.js";
import {
  checkPicture,
  PICTURE_MAX_BYTES,
  PICTURE_REFUSALS,
  type PictureType,
} from "../../people/picture-file.js";
import type { AppEnv } from "../session.js";

// rc68 (DESIGN §10 *An account's picture*): a stored picture, served by the instance. The
// random id in the path is the only permission: it is written only where the name is shown
// to someone allowed to see it, and changes on every upload. So no session is read here (the
// answer links have none, rc12), and like a token the path is never logged (§14): no request
// line is, on either target. The upload and remove POSTs live on the account page.

/** The picture's own headers: it is an image and nothing else, for this site only. */
const HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'",
  "Cross-Origin-Resource-Policy": "same-origin",
} as const;

/**
 * Registered before the session middleware (app.ts), as the font is: one read by id, no
 * cookie. Its bytes never change under an id, so a browser keeps it for a week; a removed or
 * replaced one answers 404, which is never kept.
 */
export function registerPictureRoutes(app: Hono<AppEnv>, storage: StoragePort): void {
  app.get(`${PICTURE_PATH}/:id`, async (c) => {
    const picture = await pictureById(storage, c.req.param("id"));
    if (picture === null) return c.body(null, 404, { ...HEADERS, "Cache-Control": "no-store" });
    return c.body(new Uint8Array(picture.bytes), 200, {
      ...HEADERS,
      "Content-Type": picture.type,
      "Cache-Control": "private, max-age=604800, immutable",
    });
  });
}

/** A multipart body carries the file and the form's other fields: room for those, no more. */
export const UPLOAD_BODY_LIMIT = PICTURE_MAX_BYTES + 16 * 1024;

/** The most a small copy may be (rc84): the browser's own is a tenth of it. */
const SMALL_MAX_BYTES = 128 * 1024;
const SMALL_MAX_SIDE = 640;
/** A picture on top of something, and its small copy, with the form's other fields. */
export const COVER_BODY_LIMIT = UPLOAD_BODY_LIMIT + SMALL_MAX_BYTES;

/**
 * The small copy the page's script sent beside the whole (rc84), checked the same. Null when there
 * is none, or it isn't a small picture: the whole one is then used in its place.
 */
export async function receivedSmall(form: Readonly<Record<string, unknown>>) {
  const file = form.small;
  if (!(file instanceof File) || file.size === 0 || file.size > SMALL_MAX_BYTES) return null;
  const checked = checkPicture(new Uint8Array(await file.arrayBuffer()));
  return checked.ok && Math.max(checked.width, checked.height) <= SMALL_MAX_SIDE
    ? { type: checked.type, bytes: checked.bytes }
    : null;
}

/** Said when the account holds as many pictures as the instance allows (§10 *A bound*). */
export const PICTURES_FULL =
  "Your account already keeps as many pictures as this instance allows, counting your groups'. Remove one of them to add this one.";

/** And said when it has put as many on top of events (rc84). */
export const COVERS_FULL =
  "You've added as many pictures to events as this instance lets one account keep. Remove one from another event to add this one.";

/**
 * The picture a form's `picture` field holds, checked and with its metadata removed
 * (picture-file.ts); or why it is refused, as the page should say it. The account page and a
 * group's take it the same way.
 */
export async function receivedPicture(
  form: Readonly<Record<string, unknown>>,
): Promise<
  | { readonly ok: true; readonly type: PictureType; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly why: string }
> {
  const file = form.picture;
  if (!(file instanceof File) || file.size === 0) {
    return { ok: false, why: "Choose a photo to upload first." };
  }
  const checked = checkPicture(new Uint8Array(await file.arrayBuffer()));
  return checked.ok
    ? { ok: true, type: checked.type, bytes: checked.bytes }
    : { ok: false, why: PICTURE_REFUSALS[checked.reason] };
}
