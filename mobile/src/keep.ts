// SPDX-License-Identifier: AGPL-3.0-or-later
import { File, Paths } from "expo-file-system";
import { type Kept, parseKept } from "./kept";

// The app's own file, in storage no other app can read.
const file = () => new File(Paths.document, "kept.json");

export function readKept(): Kept {
  const kept = file();
  return parseKept(kept.exists ? kept.textSync() : null);
}

/** Written whole beside the old one and moved over it: a stop half-way leaves the old one. */
export function writeKept(kept: Kept): void {
  const next = new File(Paths.document, "kept.json.new");
  next.create({ overwrite: true });
  next.writeSync(JSON.stringify(kept));
  next.moveSync(file(), { overwrite: true });
}
