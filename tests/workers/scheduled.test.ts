// SPDX-License-Identifier: AGPL-3.0-or-later
import { createExecutionContext, createScheduledController, env } from "cloudflare:test";
import { expect, it } from "vitest";
import worker from "../../deploy/cloudflare/worker.js";
import { d1StoragePort } from "../../src/db/d1.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { requestDeletion } from "../../src/privacy/erasure.js";

// The cron handler in workerd: one piece that fails leaves the rest to run, and the run is then
// reported to the platform as failed, in words that say nothing of what it was about.

it("a failing piece fails the run, but only once everything else has run", async () => {
  const storage = d1StoragePort(env.DB);
  const ann = await findOrCreatePerson(storage, "cron-ann@example.org", {
    now: "2026-01-01T10:00:00.000Z",
  });
  await requestDeletion(storage, ann.id, "2026-01-01T10:00:00.000Z");
  // Held actions, the first piece, can't be read.
  const DB: D1Database = {
    prepare: (sql) => {
      if (sql.includes("taken_at IS NULL AND due_at")) throw new Error("cron-ann@example.org");
      return env.DB.prepare(sql);
    },
    batch: (statements) => env.DB.batch(statements),
    exec: (sql) => env.DB.exec(sql),
    withSession: (from) => env.DB.withSession(from),
    dump: () => env.DB.dump(),
  };
  const controller = createScheduledController({
    scheduledTime: new Date("2026-01-09T10:01:00.000Z"),
    cron: "* * * * *",
  });
  await expect(
    worker.scheduled(controller, { ...env, DB }, createExecutionContext()),
  ).rejects.toThrow(/^minute_pass_failed$/);
  const left = await env.DB.prepare("SELECT 1 FROM person WHERE id = ?").bind(ann.id).all();
  expect(left.results).toEqual([]);
});
