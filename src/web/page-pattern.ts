// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Context } from "hono";
import { matchedRoutes } from "hono/route";
import { EVENTS_PATH, GROUPS_PATH, PLANS_PATH } from "./layout.js";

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

const ID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const ABOUT = new RegExp(`^(${EVENTS_PATH}|${PLANS_PATH}|${GROUPS_PATH})/(${ID})(?:/|$)`);

/** Which event, question or group a path is a page of, or null for any other page (rc77 B4). */
export function aboutOf(path: string): { readonly kind: string; readonly id: string } | null {
  const [, kind, id] = ABOUT.exec(path) ?? [];
  return kind === undefined || id === undefined ? null : { kind, id };
}

/** The same as an address, "/events/<id>", whichever of its pages it was. */
export function aboutPath(path: string): string | null {
  const about = aboutOf(path);
  return about === null ? null : `${about.kind}/${about.id}`;
}
