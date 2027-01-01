// SPDX-License-Identifier: AGPL-3.0-or-later
import { createExecutionContext, env } from "cloudflare:test";
import { expect, it } from "vitest";
import worker from "../../deploy/cloudflare/worker.js";

// What one account can make reaches the Worker's settings too (DESIGN §10 rc80): a wrong value of
// each is refused, so none is left unread. A file of its own: a Worker reads its settings once.

it("answers nothing while a limit is no number, naming each", async () => {
  const names = [
    "EVENTS_PER_ACCOUNT_PER_DAY",
    "QUESTIONS_PER_ACCOUNT_PER_DAY",
    "GROUPS_PER_ACCOUNT_PER_DAY",
    "NEW_ADDRESSES_PER_ACCOUNT_PER_DAY",
    "FOLLOWS_PER_OWNER",
  ];
  const settings = { ...env, ...Object.fromEntries(names.map((n) => [n, "many"])) };
  const error = await worker
    .fetch(new Request("http://localhost:8787/healthz"), settings, createExecutionContext())
    .catch((e: unknown) => e);
  for (const name of names) expect(String(error)).toContain(name);
});
