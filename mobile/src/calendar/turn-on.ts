// SPDX-License-Identifier: AGPL-3.0-or-later
import { CryptoDigestAlgorithm, digest, getRandomBytes, randomUUID } from "expo-crypto";
import { type Connecting, KEEP_MS, parseWaiting, startConnecting, waitingSchema } from "../connect";
import type { AppBuild } from "../contract";
import {
  forgetConnecting,
  getKept,
  keep,
  readConnecting,
  writeConnecting,
  writeKey,
} from "../keep";
import type { Kept } from "../kept";
import { askKey } from "../sync/api";
import { askPermission, makeCalendar, removeCalendar } from "./phone";
import { MAKER } from "./syncer";

// Turning the phone's calendar on (DESIGN §10 rc74): it works once an account is connected, so the
// instance's page is asked first and the calendar made when it has agreed. Somebody who leaves the
// page has turned nothing on, and there is no calendar that saves nothing.

/** The calendar, made if there is none, and kept in one go with what else is new. */
export async function makeIfNone(also: Partial<Kept> = {}): Promise<void> {
  if (getKept().calendar !== null) return keep(also);
  const calendar = await makeCalendar(MAKER);
  try {
    keep({ syncedAt: null, ...also, calendar });
  } catch (error) {
    // Without its id it could never be found again, so it doesn't stay.
    await removeCalendar(calendar, MAKER);
    throw error;
  }
}

/** The instance's page to open. What its answer needs is written down first, or nothing is asked. */
export async function askToConnect(
  origin: string,
  phone: string,
  build: AppBuild,
): Promise<Connecting["page"]> {
  const { verifier, page } = await startConnecting({
    origin,
    phone,
    build,
    randomBytes: getRandomBytes,
    sha256: async (text) =>
      new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, new TextEncoder().encode(text))),
  });
  await writeConnecting(JSON.stringify({ origin, verifier, until: Date.now() + KEEP_MS }));
  return page;
}

/** The page agreed: its code for the key, and the calendar with it. Only ever inside `alone`. */
export async function finishConnecting(origin: string, code: string): Promise<void> {
  const asked = parseWaiting(waitingSchema, await readConnecting(), origin, Date.now());
  // Or another instance was chosen while this waited its turn: the key would be the wrong one's.
  if (asked === null || getKept().instance !== origin)
    throw new Error("this phone didn't ask to be connected here, or long ago");
  await forgetConnecting();
  const { key, account } = await askKey(origin, code, asked.verifier);
  await writeKey(key);
  const connection = { account: `${origin} ${account}`, id: randomUUID(), ended: false };
  try {
    if (getKept().calendar === null && (await askPermission()) !== "granted")
      throw new Error("Android didn't let the app make the calendar");
    await makeIfNone({ connection });
  } catch (error) {
    // The instance has this phone as connected, and so it is: only the calendar is left to make.
    keep({ connection });
    throw error;
  }
}
