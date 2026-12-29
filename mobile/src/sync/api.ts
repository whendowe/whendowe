// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type AddedEvent,
  APP_EVENTS_PATH,
  APP_SAVED_PATH,
  type EventsResponse,
  eventsResponseSchema,
  KEY_PATH,
  keyResponseSchema,
  refusalSchema,
  type SavedResult,
  savedResponseSchema,
} from "../contract";
import { Ended } from "./run";

/** What is added on the phone becomes: a maybe in What's on, or an event of yours (rc79 E3). */
export type AddAs = "maybe" | "yours";

// The calls contract.ts describes. No cookie goes with them, a redirect is an error, so the key
// is never sent on to another address, and nothing of what is sent or answered is logged.

const TIMEOUT_MS = 30_000;

async function call(
  get: typeof fetch,
  url: string,
  init: { method: "GET" | "POST"; key?: string; body?: unknown },
): Promise<Response> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), TIMEOUT_MS);
  try {
    return await get(url, {
      method: init.method,
      headers: {
        Accept: "application/json",
        ...(init.key === undefined ? {} : { Authorization: `Bearer ${init.key}` }),
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      credentials: "omit",
      redirect: "error",
      signal: stop.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function taken(answer: Response): Promise<Response> {
  // In the instance's own words: a 401 of something in between says nothing of the key.
  if (answer.status === 401) {
    const said = refusalSchema.safeParse(await answer.json().catch(() => null));
    if (said.success && said.data.error === "key")
      throw new Ended("the instance no longer knows this phone");
  }
  if (!answer.ok) throw new Error(`the instance answered ${answer.status}`);
  return answer;
}

/** The key for the code the page gave, once. */
export async function askKey(
  origin: string,
  code: string,
  verifier: string,
  get: typeof fetch = fetch,
): Promise<{ readonly key: string; readonly account: string }> {
  const answer = await call(get, origin + KEY_PATH, { method: "POST", body: { code, verifier } });
  return keyResponseSchema.parse(await (await taken(answer)).json());
}

export function instanceOf(origin: string, key: string, get: typeof fetch = fetch) {
  return {
    events: async (): Promise<EventsResponse> => {
      const answer = await call(get, origin + APP_EVENTS_PATH, { method: "GET", key });
      return eventsResponseSchema.parse(await (await taken(answer)).json());
    },
    save: async (
      entries: readonly { readonly entryId: string; readonly event: AddedEvent }[],
      as: AddAs,
    ): Promise<readonly SavedResult[]> => {
      const body = { entries: entries.map((e) => ({ ...e, as })) };
      const answer = await call(get, origin + APP_SAVED_PATH, { method: "POST", key, body });
      return savedResponseSchema.parse(await (await taken(answer)).json()).results;
    },
  };
}
