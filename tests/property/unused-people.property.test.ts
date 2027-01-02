// SPDX-License-Identifier: AGPL-3.0-or-later
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { createClient } from "@libsql/client";
import { getTableColumns, is } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { getTableConfig, SQLiteTable } from "drizzle-orm/sqlite-core";
import { expect, test } from "vitest";
import * as schema from "../../src/db/schema.js";
import { sqliteStoragePort } from "../../src/db/sqlite.js";
import { purgeUnusedPeople } from "../../src/privacy/purge.js";
import { loadMigrationSql } from "../conftest.js";
import { propertySettings } from "./budget.js";

// Nobody something still refers to is ever taken (DESIGN §10 *People who never signed up*). The
// places a person can be referred to from are read from the schema, so a table added later is
// tried here from the day it exists: if the pass doesn't know it, this fails.

const OLD = "2101-11-01T10:00:00.000Z";
const NOW = "2101-12-01T10:00:00.000Z";
const TODAY = "2101-12-01T09:00:00.000Z";

interface Place {
  readonly name: string;
  readonly table: SQLiteTable;
  readonly key: string;
  readonly value: (p: { readonly id: string; readonly email: string }) => string;
  readonly also?: Readonly<Record<string, string>>;
}

const tables: SQLiteTable[] = [];
for (const t of Object.values(schema)) if (is(t, SQLiteTable)) tables.push(t);

/** Every column with a foreign key to a person. */
const keyed: Place[] = tables.flatMap((table) => {
  const config = getTableConfig(table);
  return config.foreignKeys.flatMap((fk) => {
    const { columns, foreignTable } = fk.reference();
    if (getTableConfig(foreignTable).name !== "person") return [];
    return Object.entries(getTableColumns(table))
      .filter(([, column]) => columns.some((c) => c.name === column.name))
      .map(([key, column]) => ({
        name: `${config.name}.${column.name}`,
        table,
        key,
        value: (p: { readonly id: string }) => p.id,
      }));
  });
});

/** And those the schema can't say: ids without a key, ids inside JSON, and addresses. */
const unkeyed: Place[] = [
  { name: "connection", table: schema.calendarConnection, key: "ownerId", value: (p) => p.id },
  { name: "event owner", table: schema.canonicalEvent, key: "ownerId", value: (p) => p.id },
  { name: "event history", table: schema.changeLog, key: "actor", value: (p) => p.id },
  {
    name: "opt-out from them",
    table: schema.mailSuppression,
    key: "scopeId",
    value: (p) => p.id,
    also: { scope: "person" },
  },
  { name: "option for", table: schema.planEvent, key: "who", value: (p) => JSON.stringify([p.id]) },
  {
    name: "unsent question",
    table: schema.askDraft,
    key: "body",
    value: (p) => JSON.stringify({ people: [{ id: p.id, from: null }] }),
  },
  { name: "sign-in link", table: schema.loginToken, key: "email", value: (p) => p.email },
  { name: "invite", table: schema.groupInvite, key: "email", value: (p) => p.email },
  { name: "suggested", table: schema.guestSuggestion, key: "email", value: (p) => p.email },
];

const places = [...keyed, ...unkeyed];

/** A database where a row can stand alone: only whether someone is referred to matters here. */
async function world() {
  const client = createClient({ url: ":memory:" });
  for (const sql of await loadMigrationSql()) await client.executeMultiple(sql);
  await client.execute("PRAGMA foreign_keys = OFF");
  await client.execute("PRAGMA ignore_check_constraints = ON");
  const db = drizzle(client);
  let n = 0;
  return {
    port: sqliteStoragePort(client),
    close: () => client.close(),
    clear: async () => {
      for (const t of tables) await db.delete(t);
    },
    person: (p: {
      readonly id: string;
      readonly email: string;
      readonly createdAt: string;
      readonly signedInAt: string | null;
      readonly erasedAt: string | null;
    }) => db.insert(schema.person).values(p),
    refer: async (place: Place, p: { readonly id: string; readonly email: string }) => {
      const row: Record<string, unknown> = {};
      for (const [key, column] of Object.entries(getTableColumns(place.table))) {
        n += 1;
        if (column.notNull && !column.hasDefault)
          row[key] = column.dataType === "number" ? n : `filler-${n}`;
      }
      // Drawn twice, a place that holds one row a person still holds them.
      await db
        .insert(place.table)
        .values({ ...row, ...place.also, [place.key]: place.value(p) })
        .onConflictDoNothing();
    },
    left: async () =>
      (await db.select({ id: schema.person.id }).from(schema.person)).map((p) => p.id),
  };
}

const someone = (id: string) => ({
  id,
  email: `${id}@example.org`,
  createdAt: OLD,
  signedInAt: null,
  erasedAt: null,
});

test("each place a person can be referred to from keeps them, on its own", async () => {
  expect(keyed.length).toBeGreaterThan(60);
  const w = await world();
  await w.person(someone("nobody"));
  for (const place of places) {
    await w.person(someone(place.name));
    await w.refer(place, someone(place.name));
  }
  expect(await purgeUnusedPeople(w.port, NOW)).toBe(1);
  expect((await w.left()).sort()).toEqual(places.map((p) => p.name).sort());
  w.close();
});

test("whoever has a reference, an account or was only just added is never taken", async () => {
  const w = await world();
  await hegel.testAsync(
    async (tc) => {
      await w.clear();
      const int = (max: number) => tc.draw(gs.integers({ minValue: 0, maxValue: max }));
      const stay: string[] = [];
      for (let i = 0, people = 1 + int(5); i < people; i += 1) {
        const p = someone(`p${i}`);
        const signedIn = int(4) === 0;
        const former = int(4) === 0;
        const fresh = int(4) === 0;
        await w.person({
          ...p,
          createdAt: fresh ? TODAY : OLD,
          signedInAt: signedIn ? OLD : null,
          erasedAt: former ? OLD : null,
        });
        const references = int(2);
        for (let r = 0; r < references; r += 1) {
          const place = places[int(places.length - 1)];
          if (place === undefined) throw new Error("place");
          await w.refer(place, p);
        }
        if (signedIn || former || fresh || references > 0) stay.push(p.id);
      }
      await purgeUnusedPeople(w.port, NOW);
      expect((await w.left()).sort()).toEqual(stay.sort());
    },
    { ...propertySettings },
  );
  w.close();
});
