// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { createApp } from "../../src/web/app.js";

it("serves the hello page", async () => {
  const res = await createApp().request("/");
  expect(res.status).toBe(200);
  const body = await res.text();
  expect(body).toContain("WhenDoWe");
  // rc62: what WhenDoWe is, in one line; the milestone label is gone.
  expect(body).toContain(
    "<p>Agree on a date with the people you do things with, without anyone installing anything.</p>",
  );
  expect(body).not.toContain("MVP-1");
});

it("serves a health check", async () => {
  const res = await createApp().request("/healthz");
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
});
