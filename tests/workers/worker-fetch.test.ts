// SPDX-License-Identifier: AGPL-3.0-or-later
import { createExecutionContext, env } from "cloudflare:test";
import { expect, it } from "vitest";
import worker from "../../deploy/cloudflare/worker.js";
import { FORM_BODY_LIMIT } from "../../src/web/body-limit.js";
import { SIGN_IN_PATH } from "../../src/web/routes/auth.js";

// The Worker's own door, in workerd, set up as for development: what a request may send
// (src/web/body-limit.ts), as tests/unit/body-limit-node.test.ts for Node.

const HERE = "http://localhost:8787";
// With mail, the sign-in page shows again what was typed, so a form can be seen to arrive.
const settings = { ...env, MAIL_PROVIDER: "console" };
const ask = (request: Request) => worker.fetch(request, settings, createExecutionContext());

/** A form sent in pieces, so with no Content-Length unless one is made up. */
function pieces(parts: readonly string[], headers: Record<string, string> = {}) {
  const left = parts.map((p) => new TextEncoder().encode(p));
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = left.shift();
      if (next === undefined) controller.close();
      else controller.enqueue(next);
    },
  });
  return new Request(`${HERE}${SIGN_IN_PATH}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
    body,
  });
}

it("refuses a body past the limit, with no length or a false one", async () => {
  const chunk = "y".repeat(64 * 1024);
  const parts = Array.from({ length: (2 * FORM_BODY_LIMIT) / chunk.length }, () => chunk);
  const lengths: Record<string, string>[] = [{}, { "content-length": "5" }];
  for (const headers of lengths) {
    const res = await ask(pieces(parts, headers));
    expect(res.status).toBe(413);
    expect(await res.text()).toContain("That was too long to send");
  }
});

it("hands a form within the limit on whole", async () => {
  const res = await ask(pieces([`x=${"y".repeat(100_000)}`, "&email=not-", "an-address"]));
  expect(res.status).toBe(400);
  expect(await res.text()).toContain('value="not-an-address"');
});

it("refuses to answer at a real name while its links still start with localhost", async () => {
  // No PUBLIC_BASE_URL is set here (src/config.ts refuseLocalLinks).
  await expect(ask(new Request("https://dates.example.org/healthz"))).rejects.toThrow(
    /PUBLIC_BASE_URL/,
  );
  expect((await ask(new Request(`${HERE}/healthz`))).status).toBe(200);
});
