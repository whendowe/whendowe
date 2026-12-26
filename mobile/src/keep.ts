// SPDX-License-Identifier: AGPL-3.0-or-later
import { File, Paths } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import { type Kept, parseKept } from "./kept";
import { type Memory, memorySchema } from "./sync/memory";

// The app's own files, in storage no other app can read, and the calendar's key, which Android
// encrypts with one that never leaves the phone.

function readText(name: string): string | null {
  const file = new File(Paths.document, name);
  return file.exists ? file.textSync() : null;
}
/** Written whole beside the old one and moved over it: a stop half-way leaves the old one. */
function writeText(name: string, text: string): void {
  const next = new File(Paths.document, `${name}.new`);
  next.create({ overwrite: true });
  next.writeSync(text);
  next.moveSync(new File(Paths.document, name), { overwrite: true });
}

const KEPT = "kept.json";
let kept: Kept | null = null;
const told = new Set<() => void>();

/** One copy for the whole app, so the screens and a sync in the background see the same. */
export function getKept(): Kept {
  kept ??= parseKept(readText(KEPT));
  return kept;
}
export function keep(change: Partial<Kept>): void {
  const next = { ...getKept(), ...change };
  // The file first: what couldn't be written is not then shown as kept.
  writeText(KEPT, JSON.stringify(next));
  kept = next;
  for (const tell of told) tell();
}
export function onKept(tell: () => void): () => void {
  told.add(tell);
  return () => told.delete(tell);
}

const MEMORY = "memory.json";

/**
 * What the sync remembers of this calendar; null when it never synced. A file that can't be read
 * is an error, not an empty one: forgetting would send again what was sent.
 */
export function readMemory(calendar: string): Memory | null {
  const text = readText(MEMORY);
  if (text === null) return null;
  const { calendar: whose, ...memory } = memorySchema
    .extend({ calendar: memorySchema.shape.account })
    .parse(JSON.parse(text));
  return whose === calendar ? memory : null;
}
export function writeMemory(calendar: string, memory: Memory): void {
  writeText(MEMORY, JSON.stringify({ ...memory, calendar }));
}

const KEY = "calendar-key";
export const readKey = () => SecureStore.getItemAsync(KEY);
export const writeKey = (key: string) => SecureStore.setItemAsync(KEY, key);
export const forgetKey = () => SecureStore.deleteItemAsync(KEY);

/** A connecting the instance's page was opened for (connect.ts). */
const CONNECTING = "connecting";
export const readConnecting = () => SecureStore.getItemAsync(CONNECTING);
export const writeConnecting = (text: string) => SecureStore.setItemAsync(CONNECTING, text);
export const forgetConnecting = () => SecureStore.deleteItemAsync(CONNECTING);

/** A sign-in the browser was opened for (sign-in.ts). */
const PENDING = "signing-in";
export const readPending = () => SecureStore.getItemAsync(PENDING);
export const writePending = (text: string) => SecureStore.setItemAsync(PENDING, text);
export const forgetPending = () => SecureStore.deleteItemAsync(PENDING);
