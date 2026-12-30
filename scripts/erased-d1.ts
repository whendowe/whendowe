// SPDX-License-Identifier: AGPL-3.0-or-later
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { D1Database } from "@cloudflare/workers-types";
import { getPlatformProxy } from "wrangler";
import { d1StoragePort } from "../src/db/d1.js";
import type { StoragePort } from "../src/db/port.js";
import {
  eraseAgain,
  erasedList,
  parseErasedList,
  signOutEveryone,
} from "../src/privacy/restore.js";

// `erased-list` and `erase-again` for a D1 database (README *Restoring a backup*): what the
// commands in the Node image do, run from a checkout, since a Worker has no shell. It reaches
// the database through Wrangler's remote binding, with Wrangler's own login, so every write is
// the same parameterised statement and atomic batch the Worker would make.
//
//   npx tsx scripts/erased-d1.ts erased-list <database id> <file>
//   npx tsx scripts/erased-d1.ts erase-again <database id> <file>
//   npx tsx scripts/erased-d1.ts sign-out-everyone <database id>
//
// `--local` instead of an id: the database `npm run dev:cf` uses, to try it out.

const USAGE =
  "Usage: npx tsx scripts/erased-d1.ts <erased-list | erase-again> <database id | --local> <file>\n       npx tsx scripts/erased-d1.ts sign-out-everyone <database id | --local>\n";
const LOCAL_ID = "00000000-0000-0000-0000-000000000000"; // wrangler.jsonc's placeholder

async function withD1<T>(database: string, run: (storage: StoragePort) => Promise<T>): Promise<T> {
  const remote = database !== "--local";
  const dir = await mkdtemp(join(tmpdir(), "whendowe-erased-"));
  try {
    const configPath = join(dir, "wrangler.json");
    await writeFile(
      configPath,
      JSON.stringify({
        name: "whendowe-erased",
        compatibility_date: "2026-06-01",
        d1_databases: [
          {
            binding: "DB",
            database_name: "whendowe",
            database_id: remote ? database : LOCAL_ID,
            remote,
          },
        ],
      }),
    );
    const proxy = await getPlatformProxy<{ DB: D1Database }>({
      configPath,
      persist: remote ? false : { path: "deploy/cloudflare/.wrangler/state/v3" },
    });
    try {
      return await run(d1StoragePort(proxy.env.DB));
    } finally {
      await proxy.dispose();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const [command, database, file, ...rest] = process.argv.slice(2);
const now = new Date().toISOString();
if (command === "sign-out-everyone" && database !== undefined && file === undefined) {
  await withD1(database, signOutEveryone);
  console.log("Everyone is signed out.");
} else if (database === undefined || file === undefined || rest.length > 0) {
  process.stderr.write(USAGE);
  process.exitCode = 2;
} else if (command === "erased-list") {
  const list = await withD1(database, (storage) => erasedList(storage, now));
  // Never over a file that is there: after the restore, that would lose the list.
  await writeFile(file, `${JSON.stringify(list)}\n`, { mode: 0o600, flag: "wx" });
  console.log(`${list.erased.length} deleted, ${list.waiting.length} waiting: ${file}`);
} else if (command === "erase-again") {
  const list = parseErasedList(await readFile(file, "utf8"));
  if (list === null) {
    process.stderr.write("That file isn't a whole list from erased-list. Nothing was changed.\n");
    process.exitCode = 1;
  } else {
    const done = await withD1(database, (storage) => eraseAgain(storage, list, now));
    console.log(
      `Deleted again: ${done.erased}. Accounts waiting to be deleted: ${done.waiting}. Everyone is signed out.`,
    );
  }
} else {
  process.stderr.write(USAGE);
  process.exitCode = 2;
}
