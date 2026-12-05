// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Hono } from "hono";
import { base64ToBytes } from "../../crypto/base64.js";
import { SPACE_GROTESK_BASE64, SPACE_GROTESK_FILE } from "../fonts/space-grotesk.js";
import type { AppEnv } from "../session.js";

// The self-hosted font (DESIGN §10 *One look*, rc64): Space Grotesk, served from the app's own
// bytes at an address named by their hash, so it can be cached for a year and never goes stale.
// Nothing is fetched from elsewhere, at run time or build time.

export const FONTS_PATH = "/fonts";

/** Where the page shell links the font from. */
export const SPACE_GROTESK_URL = `${FONTS_PATH}/${SPACE_GROTESK_FILE}`;

/** The font's bytes, decoded once, on first use. */
let bytes: Uint8Array<ArrayBuffer> | null = null;
function spaceGrotesk(): Uint8Array<ArrayBuffer> {
  if (bytes === null) {
    const decoded = base64ToBytes(SPACE_GROTESK_BASE64);
    bytes = new Uint8Array(decoded);
  }
  return bytes;
}

/**
 * Registered before the session middleware (app.ts), so serving a font reads no cookie and
 * touches no storage. Any other name under /fonts is a 404: there is one font file.
 */
export function registerFontRoutes(app: Hono<AppEnv>): void {
  app.get(`${FONTS_PATH}/:file`, (c) => {
    if (c.req.param("file") !== SPACE_GROTESK_FILE) return c.notFound();
    return c.body(spaceGrotesk(), 200, {
      "Content-Type": "font/woff2",
      "Cache-Control": "public, max-age=31536000, immutable",
    });
  });
}
