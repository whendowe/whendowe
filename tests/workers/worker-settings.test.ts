// SPDX-License-Identifier: AGPL-3.0-or-later
import { createExecutionContext, env } from "cloudflare:test";
import { expect, it } from "vitest";
import worker from "../../deploy/cloudflare/worker.js";

// The Worker answers nothing with settings that are unsafe on a real address (src/config.ts
// refuseUnsafe). A file of its own: a Worker reads its settings once.

it("answers nothing while sign-in links would be printed into a real instance's log", async () => {
  const base = "https://dates.example.org";
  const settings = { ...env, PUBLIC_BASE_URL: base, MAIL_PROVIDER: "console" };
  await expect(
    worker.fetch(new Request(`${base}/healthz`), settings, createExecutionContext()),
  ).rejects.toThrow(/MAIL_PROVIDER/);
});
