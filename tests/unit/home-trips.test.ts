// SPDX-License-Identifier: AGPL-3.0-or-later
import { createClient } from "@libsql/client";
import { expect, it } from "vitest";
import type { StoragePort } from "../../src/db/port.js";
import { sqliteStoragePort } from "../../src/db/sqlite.js";
import { issueLoginToken } from "../../src/people/login.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { createPollThread } from "../../src/plans/plan.js";
import { createApp } from "../../src/web/app.js";
import { CONFIRM_PATH } from "../../src/web/routes/auth.js";
import { loadMigrationSql } from "../conftest.js";
import { post } from "../property/one-browser.js";

// Home asks the database the same number of times however many questions are open. Each asking
// waits on the network where the database is D1, so one more for every question is a page that
// gets slower the more someone uses it.

const NOW = "2101-10-01T10:00:00.000Z";

async function homeWith(questions: number): Promise<{ asked: number; text: string }> {
  const client = createClient({ url: ":memory:" });
  for (const sql of await loadMigrationSql()) await client.executeMultiple(sql);
  const inner = sqliteStoragePort(client);
  let asked = 0;
  const storage: StoragePort = {
    query: (s) => {
      asked += 1;
      return inner.query(s);
    },
    batch: (all) => {
      asked += 1;
      return inner.batch(all);
    },
  };
  const app = createApp({
    auth: {
      storage,
      mail: { send: () => Promise.resolve() },
      publicBaseUrl: "https://whendowe.example",
      secureCookies: true,
      now: () => NOW,
    },
  });
  const ann = await findOrCreatePerson(inner, "ann@example.org", { now: NOW });
  const bea = await findOrCreatePerson(inner, "bea@example.org", { now: NOW });
  for (let i = 0; i < questions; i += 1)
    await createPollThread(inner, {
      // Some she asks, and some she is asked.
      creatorId: i % 2 === 0 ? ann.id : bea.id,
      group: null,
      fields: {
        title: `Dinner ${i}.`,
        description: null,
        location: null,
        allDay: true,
        tzid: null,
      },
      candidates: [
        { startLocal: "2101-11-21", endLocal: "2101-11-22" },
        { startLocal: "2101-11-22", endLocal: "2101-11-23" },
      ],
      people: [ann.id, bea.id].filter((p) => p !== (i % 2 === 0 ? ann.id : bea.id)),
      now: NOW,
    });
  const issued = await issueLoginToken(inner, "ann@example.org", { now: NOW });
  if (!issued.ok) throw new Error("no link");
  const signedIn = await app.request(CONFIRM_PATH, post({ t: issued.token }));
  const cookie = signedIn.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  asked = 0;
  const text = await (await app.request("/", { headers: { cookie } })).text();
  return { asked, text };
}

it("asks the database no more with many open questions than with two", async () => {
  const two = await homeWith(2);
  const many = await homeWith(12);
  expect(many.asked).toBe(two.asked);
  for (let i = 0; i < 12; i += 1) expect(many.text).toContain(`Dinner ${i}.`);
});
