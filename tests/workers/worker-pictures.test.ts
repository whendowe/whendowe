// SPDX-License-Identifier: AGPL-3.0-or-later
import { createExecutionContext, env } from "cloudflare:test";
import { expect, it } from "vitest";
import worker from "../../deploy/cloudflare/worker.js";

// The Worker reads PICTURES_PER_ACCOUNT (DESIGN §10 rc68), as the Node deployment does: a value
// that isn't one is refused by name, not passed over for the default. That it reads every other
// setting too is checked by its type (WorkerSettings in worker.ts). A file of its own: a Worker
// reads its settings once.

it("reads how many pictures an account keeps", async () => {
  const settings = { ...env, PICTURES_PER_ACCOUNT: "none" };
  await expect(
    worker.fetch(new Request("http://localhost:8080/healthz"), settings, createExecutionContext()),
  ).rejects.toThrow(/PICTURES_PER_ACCOUNT/);
});
