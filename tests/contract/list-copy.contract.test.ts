// SPDX-License-Identifier: AGPL-3.0-or-later
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@libsql/client";
import { afterEach } from "vitest";
import { folderCopies } from "../../deploy/node/list-copies.js";
import { sqliteStoragePort } from "../../src/db/sqlite.js";
import { loadMigrationSql } from "../conftest.js";
import { runListCopyContract } from "./list-copy.suite.js";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

// The copies in a folder, of a list kept by the Node/libsql driver.
runListCopyContract(
  async () => {
    const client = createClient({ url: ":memory:" });
    for (const sql of await loadMigrationSql()) await client.executeMultiple(sql);
    return sqliteStoragePort(client);
  },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "whendowe-lists-"));
    dirs.push(dir);
    return {
      copies: folderCopies(dir),
      read: (name) => readFile(join(dir, name), "utf8"),
      put: (name, text) => writeFile(join(dir, name), text),
    };
  },
);
