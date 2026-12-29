// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";

// What the phone app and an instance say to each other (DESIGN §10 rc74 *An app for the phone*):
// one description, imported by the server and by the app. Only zod is imported here, no
// platform's code and nothing else of the server's, so a phone app can bundle it.
//
//   GET  /app/connect        a page: shows what the phone will be able to do; connectQuerySchema
//   POST /app/connect        the page's own form; hands a one-time code to the app, by its link
//   POST /api/app/key        the code and the secret behind its challenge, for the key
//   GET  /api/app/events     your events, and which of what this phone added still stand
//   POST /api/app/saved      what was added on the phone, saved
//   GET  /app/continue       a page: Continue in the app; continueQuerySchema
//   POST /app/continue       the page's own form; hands a one-time code to the app, by its link
//   POST /app/session        the code and the secret behind its challenge, for a session's cookie
//
// The two under Your events take `Authorization: Bearer <key>` and never a cookie. An object may gain a field
// later, which an older app leaves alone (zod drops it); none is renamed or removed.

export const CONNECT_PATH = "/app/connect";
export const KEY_PATH = "/api/app/key";
export const APP_EVENTS_PATH = "/api/app/events";
export const APP_SAVED_PATH = "/api/app/saved";

// --- Connecting ---------------------------------------------------------------------------

/**
 * The app's links the code comes back on, by build: `<link>?code=<code>`. The request names the
 * build, never the link, so a code can't be sent anywhere else. `dev` is for test builds, and is
 * answered 400 by an instance that doesn't let them in (APP_TEST_BUILDS, off unless set).
 */
export const APP_LINKS = {
  release: "whendowe://connected",
  dev: "whendowe-dev://connected",
} as const;

export const appBuildSchema = z.enum(["release", "dev"]);
export type AppBuild = z.infer<typeof appBuildSchema>;

/** As long as a phone's name gets; the page cuts a longer one. */
export const MAX_PHONE_NAME = 60;

/** 32 random bytes or a SHA-256, base64url without padding: a key, a code, a challenge. */
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/**
 * GET /app/connect's query. `challenge` is PKCE's S256 (RFC 7636): the base64url SHA-256 of a
 * verifier the app makes for this one connection and keeps to itself until POST /api/app/key.
 */
export const connectQuerySchema = z.object({
  challenge: token,
  /** What the phone calls itself; the person can change it on the page. */
  name: z.string().optional(),
  build: appBuildSchema.default("release"),
});

/** What the app's link carries back. The code is good once, for CODE_SECONDS. */
export const connectedSchema = z.object({ code: token });
export const CODE_SECONDS = 120;

/** POST /api/app/key: 200 with the key, once; 400 `code` for a code that is no good, whyever. */
export const keyRequestSchema = z.object({
  code: token,
  verifier: z.string().regex(/^[A-Za-z0-9\-._~]{43,128}$/),
});
export const keyResponseSchema = z.object({
  key: token,
  /**
   * Whose account it is, as a mark that says nothing about them: the same each time the same
   * account is connected on the same instance, and otherwise another. So the app can tell
   * connecting again from connecting somebody else, and keep or drop what it remembers.
   */
  account: token,
});

// --- Signing the app in ------------------------------------------------------------------
//
// Google refuses to sign anyone in on a page inside an app, so that happens in the phone's
// browser, which comes back signed in. The app makes a new verifier and opens GET /app/continue
// in the browser; signed out, it asks to sign in first, Google included. Its button hands a code
// to the app by a link of its own, which is never a code for a calendar key, nor the other way.
//
// The app then sends POST /app/session FROM A PAGE OF THE INSTANCE in its web view, or by a
// client that shares the web view's cookies: the answer signs that cookie jar in, beside the
// accounts already in it. The session is in the cookie alone (HttpOnly), never in the body.

export const CONTINUE_PATH = "/app/continue";
export const SESSION_PATH = "/app/session";

/** The app's links this code comes back on, by build: `<link>?code=<code>` (connectedSchema). */
export const APP_SIGN_IN_LINKS = {
  release: "whendowe://signed-in",
  dev: "whendowe-dev://signed-in",
} as const;

/** GET /app/continue's query: as connecting's, and no name, as a session has none. */
export const continueQuerySchema = connectQuerySchema.omit({ name: true });

/**
 * POST /app/session, as `Content-Type: application/json` and nothing else. 200 with the cookie;
 * 400 `code`; 409 `full` when four accounts are signed in there already, the most a cookie holds:
 * the code is still good, so signing out of one and sending it again works.
 */
export const sessionRequestSchema = keyRequestSchema;
export const sessionResponseSchema = z.object({ signedIn: z.literal(true) });

// --- Your events --------------------------------------------------------------------------

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const wallClock = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
const instant = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);

/**
 * One of your events as your own calendar feed has it (rc34), at the tier you see it and with
 * your line or Busy where you chose that (rc69): `title` is what to show, whichever it is, and
 * what you may not see is null. Text is other people's: plain text, never markup.
 *
 * A REPEATING EVENT comes as one entry, not as its dates: its first date in `startLocal` and
 * `endLocal`, and `rrule`, for the phone's calendar to repeat, so one event is one entry there
 * however long it runs. `rrule` is RFC 5545's value without "RRULE:", holding only
 * FREQ (DAILY, WEEKLY, MONTHLY, YEARLY), INTERVAL, BYDAY, and COUNT or UNTIL. It repeats by the
 * wall clock in `tzid`. UNTIL is as RFC 5545 wants it beside a zone: an instant in UTC
 * ("20270131T225959Z"), or a bare date for an all-day event. Dates taken out of it are
 * `removed`, each the start it would have had, written as `startLocal` is. Nothing takes one out
 * yet (§16: a series changes as a whole), so it is always empty now; an app honours it all the
 * same (EXDATE), as an instance that fills it can't wait for the app to be updated.
 *
 * Two answers are the same event by `id`, and it has changed when any field here has: there is
 * no version number to go by, since your tier or your line changes it without one.
 */
export const appEventSchema = z.object({
  id: z.string(),
  /** Cancelled ones stay listed for 30 days, as in the feed. */
  status: z.enum(["scheduled", "cancelled"]),
  title: z.string(),
  location: z.string().nullable(),
  description: z.string().nullable(),
  /** Its page on the instance; null where you see only that you're busy. */
  url: z.string().nullable(),
  allDay: z.boolean(),
  /** All day: the first day, and the day AFTER the last. Else the wall clock in `tzid`. */
  startLocal: z.union([day, wallClock]),
  endLocal: z.union([day, wallClock]),
  /** An IANA zone, "Europe/Prague"; null for all day. */
  tzid: z
    .string()
    .regex(/^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/)
    .nullable(),
  /** The same two as instants in UTC, so no app has to work out a zone; null for all day. */
  startUtc: instant.nullable(),
  endUtc: instant.nullable(),
  rrule: z
    .string()
    .regex(
      /^FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)(;INTERVAL=\d+)?(;BYDAY=[-,0-9A-Z]+)?(;COUNT=\d+|;UNTIL=\d{8}(T\d{6}Z)?)?$/,
    )
    .nullable(),
  removed: z.array(z.union([day, wallClock])),
  /** What you answered about coming, where you did (rc79 E3). An older instance never says. */
  coming: z.enum(["going", "maybe", "not_going"]).optional(),
});
export type AppEvent = z.infer<typeof appEventSchema>;

/**
 * The phone's own id for an entry someone added there: a random UUID (v4), made once and never used
 * for another. An account's entries are told apart by it alone, whichever phone sent them, so it is
 * never a row's number or anything else another phone could come to as well.
 *
 * Entries belong to the account, not to the connection: disconnected and connected again to the
 * same account (`account` in keyResponseSchema), a phone keeps the ids it has and finds in `saved`
 * what still stands. An instance forgets one that is gone only once its event's day is past.
 */
export const entryIdSchema = z.uuid({ version: "v4" });

/**
 * GET /api/app/events. The whole list each time, with an ETag: sent back as `If-None-Match`, an
 * unchanged list answers 304 with no body. `saved` are the entries this account's phones
 * added that still stand in What's on; one the phone saved that isn't here was gone to, removed,
 * or is over, and one it doesn't know is another phone's, to leave alone.
 */
export const eventsResponseSchema = z.object({
  events: z.array(appEventSchema),
  saved: z.array(z.object({ entryId: entryIdSchema })),
});
export type EventsResponse = z.infer<typeof eventsResponseSchema>;

// --- What was added on the phone ----------------------------------------------------------

export const MAX_ENTRIES = 50;

/** The limits the save form has. The phone cuts to these: longer is refused, not cut, here. */
export const LIMITS = { title: 200, location: 500, description: 2000, url: 2000 } as const;

/**
 * An event added on the phone. It ends after it starts, and it doesn't repeat: of a repeating
 * one, send its first date. A `url` that isn't https: or http: is left out, not refused.
 */
export const addedEventSchema = z.object({
  title: z.string().trim().min(1).max(LIMITS.title),
  location: z.string().max(LIMITS.location).nullable(),
  description: z.string().max(LIMITS.description).nullable(),
  url: z.string().max(LIMITS.url).nullable(),
  allDay: z.boolean(),
  /** As appEventSchema has them; the seconds may be left out. */
  startLocal: z.string().max(19),
  endLocal: z.string().max(19),
  tzid: z.string().max(64).nullable(),
});
export type AddedEvent = z.infer<typeof addedEventSchema>;

/**
 * POST /api/app/saved. `event` is addedEventSchema, checked for each entry by itself, so one
 * that is no good never holds up the others; the app checks it with that before sending.
 *
 * `as` (rc79 E3) is what an entry becomes when it is sent for the first time: `maybe`, saved in
 * What's on, also when it is left out; or `yours`, an event of your own at once. That is answered
 * `gone`, as one gone to is: the event is in the list from then on, in the entry's place. What an
 * entry became isn't changed by sending it as the other. An older instance saves a maybe.
 */
export const savedRequestSchema = z.object({
  entries: z
    .array(
      z.object({
        entryId: entryIdSchema,
        event: z.unknown(),
        as: z.enum(["maybe", "yours"]).optional(),
      }),
    )
    .min(1)
    .max(MAX_ENTRIES),
});

/**
 * One result for each entry, in the order sent.
 *   saved    it stands in What's on, as sent: made now, or made before and brought up to date
 *   gone     it is an event of yours, made now or before; or it was saved before and has since
 *            been gone to, removed or is over: it stays so, and nothing was changed
 *   refused  nothing was changed. `over`: it has ended. `invalid`: it isn't an event as above.
 *            `full`: this account's phones have added as many as they may, between them
 */
export const savedResultSchema = z.discriminatedUnion("result", [
  z.object({ entryId: entryIdSchema, result: z.literal("saved") }),
  z.object({ entryId: entryIdSchema, result: z.literal("gone") }),
  z.object({
    entryId: entryIdSchema,
    result: z.literal("refused"),
    why: z.enum(["over", "invalid", "full"]),
  }),
]);
export type SavedResult = z.infer<typeof savedResultSchema>;
export const savedResponseSchema = z.object({ results: z.array(savedResultSchema) });

// --- Refusals -----------------------------------------------------------------------------

/**
 * Every refusal under /api/app/, and of POST /app/session, has this body and nothing more:
 *   400 code       the code is unknown, used or too old, or the verifier isn't its
 *   401 key        no key, or one that has ended (Disconnect, 180 days unused, the account's
 *                  deletion asked for): connect again
 *   404 not_found  no such address, or not by that method
 *   409 full       /app/session: four accounts are signed in there already
 *   413 too_large  the body is longer than any that would be taken
 *   422 body       the body isn't what is described above
 */
export const refusalSchema = z.object({
  error: z.enum(["code", "key", "not_found", "full", "too_large", "body"]),
});
export type Refusal = z.infer<typeof refusalSchema>["error"];
