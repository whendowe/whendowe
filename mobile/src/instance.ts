// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import { parseAddress } from "./address";

// Is it a WhenDoWe that answers at an address? Its web app manifest says so (rc66): every
// instance serves it to anyone, with no sign-in and nothing written.
const MANIFEST_PATH = "/app.webmanifest";
const manifest = z.object({ name: z.literal("WhenDoWe") });
const TIMEOUT_MS = 15_000;

export type Found =
  | { readonly ok: true; readonly origin: string }
  | { readonly ok: false; readonly why: "no-answer" | "not-whendowe" };

/**
 * Ask it. An instance may send the app on to another address of its own; the one that answered
 * is kept, if it is one the app may use.
 */
export async function findInstance(
  origin: string,
  allowHttp: boolean,
  get: typeof fetch = fetch,
): Promise<Found> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), TIMEOUT_MS);
  let answer: Response;
  try {
    answer = await get(origin + MANIFEST_PATH, { credentials: "omit", signal: stop.signal });
  } catch {
    return { ok: false, why: "no-answer" };
  } finally {
    clearTimeout(timer);
  }
  try {
    const said = manifest.safeParse(await answer.json());
    const at = parseAddress(answer.url === "" ? origin : answer.url, allowHttp);
    if (answer.ok && said.success && at.ok) return { ok: true, origin: at.origin };
  } catch {
    // Not JSON: something else answers there.
  }
  return { ok: false, why: "not-whendowe" };
}
