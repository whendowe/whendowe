// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Context } from "hono";
import { matchedRoutes } from "hono/route";

/** An address no route has. */
export const NO_PAGE = "no page";

/** The address as the routes write it, "/event/:id": the last match that is a page, not a "*". */
export function pagePattern(c: Context): string {
  return (
    matchedRoutes(c)
      .map((r) => r.path)
      .filter((path) => !path.includes("*"))
      .at(-1) ?? NO_PAGE
  );
}
