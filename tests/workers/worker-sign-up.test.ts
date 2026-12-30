// SPDX-License-Identifier: AGPL-3.0-or-later
import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { expect, it } from "vitest";
import worker from "../../deploy/cloudflare/worker.js";
import { SIGN_IN_PATH } from "../../src/web/routes/auth.js";

// SIGN_UP reaches the app through the Worker's settings (DESIGN §10 rc80), and what goes on after
// the answer is finished by the platform. A file of its own: a Worker reads its settings once.

const HERE = "http://localhost:8787";
const settings = { ...env, MAIL_PROVIDER: "console", SIGN_UP: "invited" };

it("gives an address nobody named the answer everyone gets, and makes it no link", async () => {
  const page = await worker.fetch(
    new Request(`${HERE}${SIGN_IN_PATH}`),
    settings,
    createExecutionContext(),
  );
  expect(await page.text()).toContain("This instance is for people someone here has added.");

  const ctx = createExecutionContext();
  const res = await worker.fetch(
    new Request(`${HERE}${SIGN_IN_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "email=worker-stranger%40example.org",
    }),
    settings,
    ctx,
  );
  expect(res.status).toBe(200);
  expect(await res.text()).toContain("If someone here has added this address");
  await waitOnExecutionContext(ctx);
  const { results } = await env.DB.prepare("SELECT 1 FROM login_token WHERE email = ?")
    .bind("worker-stranger@example.org")
    .all();
  expect(results).toEqual([]);
});
