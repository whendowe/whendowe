// SPDX-License-Identifier: AGPL-3.0-or-later
import { type Context, Hono, type MiddlewareHandler } from "hono";
import {
  APP_EVENTS_PATH,
  APP_SAVED_PATH,
  KEY_PATH,
  keyRequestSchema,
  type Refusal,
  savedRequestSchema,
} from "../../app-api/contract.js";
import { accountMark, exchangeCode, type Phone, phoneOf } from "../../app-api/device.js";
import { phoneEvents } from "../../app-api/events.js";
import { saveFromPhone } from "../../app-api/saved.js";
import type { StoragePort } from "../../db/port.js";
import { hashToken } from "../../people/tokens.js";
import { bodyLimit } from "../body-limit.js";
import { EVENTS_PATH } from "../layout.js";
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
  /** Absolute origin: the events' links. Never the Host header. */
  readonly publicBaseUrl: string;
  readonly now: () => string;
}

/** What a request here carries: the phone its key is for, never a session. */
type ApiEnv = { Variables: { phone: Phone } };

/** The longest body taken: 50 entries at their limits, every character three bytes or escaped. */
export const SAVED_BODY_LIMIT = 1024 * 1024;
/** A code and its verifier, with room to spare. */
export const CODE_BODY_LIMIT = 4 * 1024;

const BEARER = /^Bearer +([A-Za-z0-9_-]{43})$/i;

export function refuse(c: Context, status: 400 | 401 | 404 | 409 | 413 | 422, error: Refusal) {
  if (status === 401) c.header("WWW-Authenticate", "Bearer");
  return c.json({ error }, status);
}

export const limited = (maxSize: number) =>
  bodyLimit({ maxSize, onError: (c) => refuse(c, 413, "too_large") });

/** The body as JSON; undefined, which no schema takes, when it isn't any. */
export const jsonOf = (c: Context): Promise<unknown> =>
  c.req.json<unknown>().catch(() => undefined);

export function registerAppApiRoutes(app: Hono<AppEnv>, deps: AppApiDeps): void {
  const api = new Hono<ApiEnv>();
  api.use("/api/app/*", async (c, next) => {
    c.header("Cache-Control", "private, no-store");
    await next();
  });

  /** Only with a phone's key. It comes before anything else: without one, no body is read. */
  const withKey: MiddlewareHandler<ApiEnv> = async (c, next) => {
    const key = BEARER.exec(c.req.header("Authorization") ?? "")?.[1];
    const phone = key === undefined ? null : await phoneOf(deps.storage, key, deps.now());
    if (phone === null) return refuse(c, 401, "key");
    c.set("phone", phone);
    return next();
  };

  api.post(KEY_PATH, limited(CODE_BODY_LIMIT), async (c) => {
    const body = keyRequestSchema.safeParse(await jsonOf(c));
    if (!body.success) return refuse(c, 422, "body");
    const key = await exchangeCode(deps.storage, { ...body.data, now: deps.now() });
    const phone = key === null ? null : await phoneOf(deps.storage, key, deps.now());
    if (phone === null) return refuse(c, 400, "code");
    return c.json({ key, account: await accountMark(phone.personId) });
  });

  api.get(APP_EVENTS_PATH, withKey, async (c) => {
    const base = new URL(deps.publicBaseUrl);
    const body = JSON.stringify(
      await phoneEvents(deps.storage, c.get("phone"), {
        now: deps.now(),
        eventUrl: (id) => new URL(`${EVENTS_PATH}/${id}`, base).toString(),
      }),
    );
    const etag = `"${await hashToken(body)}"`;
    c.header("ETag", etag);
    // A proxy that compresses the answer makes its tag a weak one, W/"…": still the same list.
    const known = (c.req.header("If-None-Match") ?? "").split(",");
    if (known.some((t) => t.trim().replace(/^W\//, "") === etag)) return c.body(null, 304);
    c.header("Content-Type", "application/json");
    return c.body(body, 200);
  });

  api.post(APP_SAVED_PATH, withKey, limited(SAVED_BODY_LIMIT), async (c) => {
    const body = savedRequestSchema.safeParse(await jsonOf(c));
    if (!body.success) return refuse(c, 422, "body");
    const { entries } = body.data;
    return c.json({
      results: await saveFromPhone(deps.storage, c.get("phone"), entries, deps.now()),
    });
  });

  api.all("/api/app/*", (c) => refuse(c, 404, "not_found"));
  app.route("/", api);
}
