// SPDX-License-Identifier: AGPL-3.0-or-later
import { access, mkdir, open, readdir, rename, rm } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import type { ListCopies } from "../../src/privacy/list-copy.js";

// Where Node keeps the hourly copies of the deletion list (DESIGN §10, rc79 Q2):
// ERASED_LIST_DIR, a folder on another disk than the database. Files are mode 600, as a hash of
// an address can be found by trying addresses.

const isMissing = (error: unknown) =>
  typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";

export function folderCopies(dir: string): ListCopies {
  const has = async (name: string) => {
    try {
      await access(join(dir, name));
      return true;
    } catch (error) {
      // A folder that can't be read isn't one without the file.
      if (isMissing(error)) return false;
      throw error;
    }
  };
  return {
    has,
    async add(name, text) {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      // Whole, and on the disk, before it has the name that says so. This process is the only
      // writer, so nothing takes the name between the look and the rename.
      const part = join(dir, `${name}.part`);
      const file = await open(part, "w", 0o600);
      try {
        await file.writeFile(text);
        await file.sync();
      } finally {
        await file.close();
      }
      if (await has(name)) await rm(part, { force: true });
      else await rename(part, join(dir, name));
    },
    names: () => readdir(dir),
    remove: (name) => rm(join(dir, name), { force: true }),
  };
}

/** Whether the folder is the database's own, or in it: lost together, unless it is a mount. */
export function besideDatabase(dir: string, databaseUrl: string): boolean {
  if (!databaseUrl.startsWith("file:")) return false;
  const path = databaseUrl.slice("file:".length).replace(/^\/\/(?=\/)/, "");
  const from = relative(dirname(resolve(path)), resolve(dir));
  return from === "" || (from !== ".." && !from.startsWith("../") && !from.startsWith("/"));
}
