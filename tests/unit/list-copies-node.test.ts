// SPDX-License-Identifier: AGPL-3.0-or-later
import { mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { besideDatabase, folderCopies } from "../../deploy/node/list-copies.js";

// The folder the deletion list is copied to (DESIGN §10 rc79 Q2), beyond what it shares with a
// bucket (tests/contract/list-copy.suite.ts).

const NAME = "erased-2026-12-27T21Z.json";
const dirs: string[] = [];
async function scratch(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "whendowe-"));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

it("is made if it isn't there, and only its owner reads what is in it", async () => {
  const dir = join(await scratch(), "other", "lists");
  const copies = folderCopies(dir);
  expect(await copies.has(NAME)).toBe(false);
  await copies.add(NAME, "a list");
  expect(await copies.has(NAME)).toBe(true);
  expect((await stat(dir)).mode & 0o777).toBe(0o700);
  expect((await stat(join(dir, NAME))).mode & 0o777).toBe(0o600);
});

it("half a file left by a crash is no copy, and the next one takes its place", async () => {
  const dir = await scratch();
  await writeFile(join(dir, `${NAME}.part`), '{"whendowe":"erased-l');
  const copies = folderCopies(dir);
  expect(await copies.has(NAME)).toBe(false);
  await copies.add(NAME, "a list");
  expect(await readdir(dir)).toEqual([NAME]);
});

it("a place that can't be read fails, rather than looking empty", async () => {
  const dir = await scratch();
  await writeFile(join(dir, "file"), "not a folder");
  const copies = folderCopies(join(dir, "file"));
  await expect(copies.has(NAME)).rejects.toThrow();
  await expect(copies.add(NAME, "a list")).rejects.toThrow();
});

it("knows a folder that would be lost with the database", () => {
  const db = "file:/data/whendowe.db";
  expect(besideDatabase("/data", db)).toBe(true);
  expect(besideDatabase("/data/lists", db)).toBe(true);
  expect(besideDatabase("/data/../data/", db)).toBe(true);
  expect(besideDatabase("/data", "file:///data/whendowe.db")).toBe(true);
  expect(besideDatabase("data/lists", "file:data/whendowe.db")).toBe(true);
  expect(besideDatabase("/lists", db)).toBe(false);
  expect(besideDatabase("/data-lists", db)).toBe(false);
  expect(besideDatabase("/", db)).toBe(false);
  expect(besideDatabase("/data", ":memory:")).toBe(false);
});
