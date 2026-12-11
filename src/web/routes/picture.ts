// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Hono } from "hono";
import type { StoragePort } from "../../db/port.js";
import { PICTURE_PATH, pictureById } from "../../people/picture.js";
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
