// SPDX-License-Identifier: AGPL-3.0-or-later
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { KEY_PATH, keyRequestSchema, type Refusal } from "../../app-api/contract.js";
import { exchangeCode } from "../../app-api/device.js";
import type { StoragePort } from "../../db/port.js";
import type { AppEnv } from "../session.js";

// What the phone app itself calls (DESIGN §10 rc74), as src/app-api/contract.ts describes it.
// Registered ahead of the session (app.ts), so no cookie is read or set here: the key in
// `Authorization: Bearer` is the only way in, and with no cookie there is no CSRF to guard. The
// other way round, nothing outside this file looks at that header, so a key opens no page.
//
// Nothing is logged, and a refusal says which kind it is and nothing of what was sent. Answers
// are `private, no-store`: they are somebody's calendar, so nothing in between may keep them,
// nor the phone's own HTTP cache. A 304 needs no cache: the app keeps the ETag with its list.

export interface AppApiDeps {
  readonly storage: StoragePort;
  readonly now: () => string;
}

const KEY_BODY_LIMIT = 4 * 1024;

function refuse(c: Context, status: 400 | 401 | 404 | 413 | 422, error: Refusal) {
  if (status === 401) c.header("WWW-Authenticate", "Bearer");
  return c.json({ error }, status);
}

const limited = (maxSize: number) =>
  bodyLimit({ maxSize, onError: (c) => refuse(c, 413, "too_large") });

/** The body as JSON; undefined, which no schema takes, when it isn't any. */
const jsonOf = (c: Context): Promise<unknown> => c.req.json<unknown>().catch(() => undefined);

export function registerAppApiRoutes(app: Hono<AppEnv>, deps: AppApiDeps): void {
  const api = new Hono();
  api.use("/api/app/*", async (c, next) => {
    c.header("Cache-Control", "private, no-store");
    await next();
  });

  api.post(KEY_PATH, limited(KEY_BODY_LIMIT), async (c) => {
    const body = keyRequestSchema.safeParse(await jsonOf(c));
    if (!body.success) return refuse(c, 422, "body");
    const key = await exchangeCode(deps.storage, { ...body.data, now: deps.now() });
    return key === null ? refuse(c, 400, "code") : c.json({ key });
  });

  api.all("/api/app/*", (c) => refuse(c, 404, "not_found"));
  app.route("/", api);
}
