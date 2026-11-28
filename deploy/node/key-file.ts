// SPDX-License-Identifier: AGPL-3.0-or-later
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

// The key calendar feeds and followed links are kept under (rc34), on Node, when
// TOKEN_ENCRYPTION_KEY isn't set (DESIGN §10 rc60 *Running without email*): generated on first
// start into KEY_FILE, mode 600, and read on every start after. It lives in a volume of its own,
// so a copy of the database never holds the safe and its combination together (§13). Nothing
// here puts the key into a log or an error.

/** A key's length: AES-256-GCM, as TOKEN_ENCRYPTION_KEY (src/config.ts). */
const KEY_BYTES = 32;

export type KeyFileResult =
  | { readonly ok: true; readonly key: string; readonly made: boolean }
  | { readonly ok: false; readonly reason: "unwritable" | "malformed" };

function newKey(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(KEY_BYTES))).toString("base64");
}

async function readKey(path: string): Promise<KeyFileResult> {
  const key = (await readFile(path, "utf8")).trim();
  return Buffer.from(key, "base64").length === KEY_BYTES && /^[A-Za-z0-9+/]+=*$/.test(key)
    ? { ok: true, key, made: false }
    : { ok: false, reason: "malformed" };
}

/**
 * The key in `path`, made there first if there is none. `wx` creates it only if absent, so two
 * starts at once agree on one key: the second reads what the first wrote.
 */
export async function keyFromFile(path: string): Promise<KeyFileResult> {
  try {
    return await readKey(path);
  } catch (error) {
    if (!isMissing(error)) return { ok: false, reason: "unwritable" };
  }
  const key = newKey();
  try {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    await writeFile(path, `${key}\n`, { flag: "wx", mode: 0o600 });
    return { ok: true, key, made: true };
  } catch (error) {
    if (isExisting(error)) {
      try {
        return await readKey(path);
      } catch {
        return { ok: false, reason: "unwritable" };
      }
    }
    return { ok: false, reason: "unwritable" };
  }
}

function codeOf(error: unknown): unknown {
  return typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
}
const isMissing = (error: unknown) => codeOf(error) === "ENOENT";
const isExisting = (error: unknown) => codeOf(error) === "EEXIST";
