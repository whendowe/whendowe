// SPDX-License-Identifier: AGPL-3.0-or-later
import { readdir, readFile } from "node:fs/promises";
import { createClient } from "@libsql/client";
import { expect, it } from "vitest";

// D1 refuses a LIKE or GLOB pattern longer than 50 bytes, at the moment it is used. Neither SQLite
// nor the local D1 the workers tests run on does, so a migration can pass here and stop a deploy.

const MIGRATIONS = new URL("../../migrations/", import.meta.url);
const D1_PATTERN_BYTES = 50;
const read = async (name: string) => readFile(new URL(name, MIGRATIONS), "utf8");
const names = async () => (await readdir(MIGRATIONS)).filter((f) => f.endsWith(".sql")).sort();

it("no migration has a pattern longer than D1 takes", async () => {
  const long: string[] = [];
  for (const name of await names())
    for (const [, pattern = ""] of (await read(name)).matchAll(
      /\b(?:LIKE|GLOB)\s+'((?:[^']|'')*)'/gi,
    ))
      if (new TextEncoder().encode(pattern).length > D1_PATTERN_BYTES)
        long.push(`${name}: ${pattern}`);
  expect(long).toEqual([]);
});

it("0070 makes a person's follows of Google's private addresses private, and no others", async () => {
  const db = createClient({ url: ":memory:" });
  const all = await names();
  const at = all.findIndex((n) => n.startsWith("0070_"));
  for (const name of all.slice(0, at)) await db.executeMultiple(await read(name));
  const urls = {
    secret: "https://calendar.google.com/calendar/ical/ann%40example.org/private-0a1b/basic.ics",
    old: "https://www.google.com/calendar/ical/ann%40example.org/private-0a1b/basic.ics",
    public: "https://calendar.google.com/calendar/ical/club%40example.org/public/basic.ics",
    elsewhere: "https://club.example/calendar/ical/x/private-0a1b/basic.ics",
  };
  const now = "2101-10-01T10:00:00.000Z";
  await db.execute({
    sql: "INSERT INTO person (id, email, created_at) VALUES ('ann', 'ann@example.org', ?)",
    args: [now],
  });
  await db.execute({
    sql: "INSERT INTO person_group (id, name, created_by, created_at) VALUES ('g', 'Table', 'ann', ?)",
    args: [now],
  });
  for (const [id, url] of Object.entries(urls)) {
    await db.execute({
      sql: "INSERT INTO followed_calendar (id, url, created_at) VALUES (?, ?, ?)",
      args: [id, url, now],
    });
    await db.execute({
      sql: "INSERT INTO calendar_follow (id, calendar_id, person_id, colour, created_at) VALUES (?, ?, 'ann', 'f1', ?)",
      args: [`mine-${id}`, id, now],
    });
  }
  await db.execute({
    sql: "INSERT INTO calendar_follow (id, calendar_id, group_id, colour, created_at) VALUES ('ours', 'secret', 'g', 'f1', ?)",
    args: [now],
  });
  await db.executeMultiple(await read(all[at] ?? ""));
  const kept = await db.execute("SELECT id FROM calendar_follow WHERE private = 1 ORDER BY id");
  expect(kept.rows.map((r) => r.id)).toEqual(["mine-old", "mine-secret"]);
});
