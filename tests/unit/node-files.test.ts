// SPDX-License-Identifier: AGPL-3.0-or-later
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@libsql/client";
import { afterEach, expect, it } from "vitest";
import { removeSetupLinkFile, runCli } from "../../deploy/node/cli.js";
import { keyFromFile } from "../../deploy/node/key-file.js";
import { loadConfig } from "../../src/config.js";
import { sqliteStoragePort } from "../../src/db/sqlite.js";
import { disabledMailPort } from "../../src/mail/port.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { createSession, resolveAccounts } from "../../src/people/session.js";
import { createApp } from "../../src/web/app.js";
import { SETUP_PATH } from "../../src/web/routes/setup.js";
import { loadMigrationSql } from "../conftest.js";

// Out of the box on Node (DESIGN §10 rc60 *Running without email*, slice 4): the key that
// makes itself into a file of its own, SETUP_LINK_FILE, and the files a self-hoster runs —
// the compose file that runs the published image, and an image whose user is not root.

const dirs: string[] = [];
async function scratch(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "whendowe-"));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

const modeOf = async (path: string) => (await stat(path)).mode & 0o777;

it("the key is made on first start, mode 600 in a directory it makes, and read the same after", async () => {
  const path = join(await scratch(), "keys", "token-key");
  const first = await keyFromFile(path);
  if (!first.ok) throw new Error(first.reason);
  expect(first.made).toBe(true);
  expect(Buffer.from(first.key, "base64")).toHaveLength(32);
  expect(await readFile(path, "utf8")).toBe(`${first.key}\n`);
  expect(await modeOf(path)).toBe(0o600);
  expect(await keyFromFile(path)).toEqual({ ok: true, key: first.key, made: false });
  // Accepted where TOKEN_ENCRYPTION_KEY is.
  expect(loadConfig({ TOKEN_ENCRYPTION_KEY: first.key }).TOKEN_ENCRYPTION_KEY).toBe(first.key);
});

it("two starts at once agree on one key", async () => {
  const path = join(await scratch(), "token-key");
  const [a, b] = await Promise.all([keyFromFile(path), keyFromFile(path)]);
  if (!a?.ok || !b?.ok) throw new Error("no key");
  expect(a.key).toBe(b.key);
  expect([a.made, b.made].filter(Boolean)).toHaveLength(1);
});

it("a key file that isn't a key, or a place it can't be written, is refused, never replaced", async () => {
  const dir = await scratch();
  for (const bad of ["short", `${Buffer.alloc(31).toString("base64")}\n`, "!!!!"]) {
    await writeFile(join(dir, "bad"), bad);
    expect(await keyFromFile(join(dir, "bad"))).toEqual({ ok: false, reason: "malformed" });
    expect(await readFile(join(dir, "bad"), "utf8")).toBe(bad);
  }
  await writeFile(join(dir, "file"), "not a directory");
  expect(await keyFromFile(join(dir, "file", "token-key"))).toEqual({
    ok: false,
    reason: "unwritable",
  });
  expect(await keyFromFile(dir)).toEqual({ ok: false, reason: "unwritable" });
});

async function instance(setupLinkFile?: string) {
  const client = createClient({ url: ":memory:" });
  for (const sql of await loadMigrationSql()) await client.executeMultiple(sql);
  const storage = sqliteStoragePort(client);
  const config = loadConfig({
    PUBLIC_BASE_URL: "http://localhost:8080",
    ...(setupLinkFile === undefined ? {} : { SETUP_LINK_FILE: setupLinkFile }),
  });
  const printed: string[] = [];
  const cli = (...args: string[]) =>
    runCli(args, {
      storage,
      config,
      now: () => new Date().toISOString(),
      out: (text) => printed.push(text),
    });
  return { storage, config, printed, cli };
}

it("setup-link also writes SETUP_LINK_FILE, mode 600, replacing it whole; without it, no file", async () => {
  const file = join(await scratch(), "setup-link");
  const h = await instance(file);
  expect(await h.cli("setup-link")).toBe(0);
  const printed = /https?:\/\/\S+/.exec(h.printed.at(-1) ?? "")?.[0] ?? "";
  expect(printed).toContain(`http://localhost:8080${SETUP_PATH}?t=`);
  expect(await readFile(file, "utf8")).toBe(`${printed}\n`);
  expect(await modeOf(file)).toBe(0o600);
  expect(h.printed.at(-1)).toContain(`It is also in ${file}.\n`);
  expect(h.printed.at(-1)?.endsWith(`It is also in ${file}.\n`)).toBe(true);

  expect(await h.cli("setup-link")).toBe(0);
  const second = /https?:\/\/\S+/.exec(h.printed.at(-1) ?? "")?.[0] ?? "";
  expect(second).not.toBe(printed);
  expect(await readFile(file, "utf8")).toBe(`${second}\n`);
  await expect(stat(`${file}.part`)).rejects.toThrow();

  await removeSetupLinkFile(file);
  await expect(stat(file)).rejects.toThrow();
  await removeSetupLinkFile(file); // already gone: nothing to do

  const plain = await instance();
  expect(await plain.cli("setup-link")).toBe(0);
  expect(plain.printed.at(-1)).not.toContain("It is also in");
});

it("claiming the instance tells the deployment, once, so it can remove the file", async () => {
  const h = await instance();
  let claimed = 0;
  const app = createApp({
    auth: {
      storage: h.storage,
      mail: disabledMailPort,
      publicBaseUrl: h.config.PUBLIC_BASE_URL,
      secureCookies: false,
      now: () => new Date().toISOString(),
      onClaimed: () => {
        claimed += 1;
        return Promise.resolve();
      },
    },
  });
  await h.cli("setup-link");
  const t = new URL(/https?:\/\/\S+/.exec(h.printed.at(-1) ?? "")?.[0] ?? "").searchParams.get("t");
  const form = (fields: Record<string, string>): RequestInit => ({
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  });
  // A refused claim (no name) and a wrong link don't count.
  await app.request(SETUP_PATH, form({ t: t ?? "", name: "", email: "ann@example.org" }));
  await app.request(SETUP_PATH, form({ t: "x".repeat(43), name: "Ann", email: "a@example.org" }));
  expect(claimed).toBe(0);
  const ok = await app.request(
    SETUP_PATH,
    form({ t: t ?? "", name: "Ann", email: "ann@example.org" }),
  );
  expect(ok.status).toBe(303);
  expect(claimed).toBe(1);
});

it("the compose file runs a released image with the data and the key in volumes of their own", async () => {
  const compose = await readFile("deploy/node/docker-compose.yml", "utf8");
  expect(compose).toMatch(/^ {4}image: ghcr\.io\/whendowe\/whendowe:\d+\.\d+\.\d+$/m);
  expect(compose).not.toContain("build:");
  expect(compose).toContain('PUBLIC_BASE_URL: "http://localhost:8080"');
  expect(compose).toContain("- whendowe-data:/data");
  expect(compose).toContain("- whendowe-keys:/keys");
  expect(compose).toMatch(/^volumes:\n {2}whendowe-data:\n {2}whendowe-keys:\n$/m);
  const dev = await readFile("deploy/node/compose.dev.yml", "utf8");
  expect(dev).toContain("dockerfile: deploy/node/Dockerfile");
  expect(dev).toContain("- whendowe-keys:/keys");
});

it("the image runs as an unprivileged user that owns its two volumes", async () => {
  const lines = (await readFile("deploy/node/Dockerfile", "utf8")).split("\n");
  const users = lines.filter((l) => /^USER\s/.test(l));
  expect(users.at(-1)).toBe("USER node");
  const lastFrom = lines.findLastIndex((l) => l.startsWith("FROM "));
  const user = lines.lastIndexOf("USER node");
  expect(user).toBeGreaterThan(lastFrom);
  // Nothing after it switches back, and the volumes are made and handed over before it.
  expect(lines.slice(user + 1).some((l) => /^(USER|RUN)\s/.test(l))).toBe(false);
  expect(
    lines.some((l) => l.includes("chown node:node /data /keys")) &&
      lines.findIndex((l) => l.includes("chown node:node /data /keys")) < user,
  ).toBe(true);
  expect(lines).toContain("ENV DATABASE_URL=file:/data/whendowe.db KEY_FILE=/keys/token-key");
});

it("erased-list prints the list, and erase-again takes only a whole one", async () => {
  const client = createClient({ url: ":memory:" });
  for (const sql of await loadMigrationSql()) await client.executeMultiple(sql);
  const storage = sqliteStoragePort(client);
  await storage.batch([
    {
      sql: "INSERT INTO erasure_ledger (kind, id, erased_at) VALUES ('event', 'e-1', ?)",
      params: ["2026-11-01T10:00:00.000Z"],
    },
  ]);
  const run = async (command: string, piped = "") => {
    const said: string[] = [];
    const code = await runCli([command], {
      storage,
      config: loadConfig({}),
      now: () => "2026-11-02T10:00:00.000Z",
      out: (line) => said.push(line),
      input: () => Promise.resolve(piped),
    });
    return { code, said: said.join("") };
  };
  const list = await run("erased-list");
  expect(list.code).toBe(0);
  expect(JSON.parse(list.said)).toEqual({
    whendowe: "erased-list",
    taken_at: "2026-11-02T10:00:00.000Z",
    erased: [{ kind: "event", id: "e-1", erased_at: "2026-11-01T10:00:00.000Z" }],
    waiting: [],
    opted_out: [],
  });
  await storage.batch([{ sql: "DELETE FROM erasure_ledger", params: [] }]);
  for (const bad of ["", "{}", list.said.slice(0, -10)]) {
    expect(await run("erase-again", bad)).toEqual({
      code: 1,
      said: "That isn't a whole list from erased-list. Nothing was changed.\n",
    });
  }
  expect(JSON.parse((await run("erased-list")).said).erased).toEqual([]);
  expect((await run("erase-again", list.said)).code).toBe(0);
  expect((await run("erased-list")).said).toBe(list.said);
  client.close();
});

it("sign-out-everyone, for a restore with no list, is a command in the image too", async () => {
  const client = createClient({ url: ":memory:" });
  for (const sql of await loadMigrationSql()) await client.executeMultiple(sql);
  const storage = sqliteStoragePort(client);
  const now = "2026-11-02T10:00:00.000Z";
  const ann = await findOrCreatePerson(storage, "ann@example.org", { now });
  const { token } = await createSession(storage, ann.id, { now, via: "magic" });
  const said: string[] = [];
  const code = await runCli(["sign-out-everyone"], {
    storage,
    config: loadConfig({}),
    now: () => now,
    out: (line) => said.push(line),
  });
  expect({ code, said }).toEqual({ code: 0, said: ["Everyone is signed out.\n"] });
  expect(await resolveAccounts(storage, [token], { now })).toEqual([]);
  client.close();
  const dockerfile = await readFile("deploy/node/Dockerfile", "utf8");
  expect(dockerfile).toContain(
    "migrate.js && exec node /app/dist/deploy/node/cli.js sign-out-everyone",
  );
  expect(dockerfile).toMatch(/chmod 755 .*\/usr\/local\/bin\/sign-out-everyone$/m);
});

it("the image has the commands for restoring a backup, and migrates before it erases again", async () => {
  const dockerfile = await readFile("deploy/node/Dockerfile", "utf8");
  expect(dockerfile).toContain("cli.js erased-list");
  expect(dockerfile).toContain("migrate.js && exec node /app/dist/deploy/node/cli.js erase-again");
});
