// SPDX-License-Identifier: AGPL-3.0-or-later
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { describe, expect, it } from "vitest";
import { securityHeaders } from "../../src/web/csp.js";
import { failedPage, framesOf, missingPage, problemCode } from "../../src/web/failed-page.js";
import type { AppEnv } from "../../src/web/session.js";

// DESIGN §10 *Report a problem* (rc77 B1): a page that fails says so with a code, and the log has
// one line with the same code and nothing anyone typed.

const SECRET = "Dinner with Mara";
const PAGE = { headers: { Accept: "text/html,*/*" } };

function failing(thrown: () => Error) {
  const lines: string[] = [];
  const app = new Hono<AppEnv>();
  app.use(securityHeaders());
  app.use(async (_c, next) => next());
  const fail = () => {
    throw thrown();
  };
  app.get("/event/:id", fail);
  app.post("/event/:id", fail);
  app.onError(
    failedPage({
      now: () => "2026-12-25T20:00:00Z",
      version: "abc1234",
      log: (l) => lines.push(l),
    }),
  );
  return { app, lines };
}

describe("a page that fails", () => {
  it("shows the code that is in the log's one line", async () => {
    const { app, lines } = failing(() => new TypeError(SECRET));
    const res = await app.request("/event/ev-123?key=tok-456", PAGE);
    expect(res.status).toBe(500);
    const body = await res.text();
    expect(lines).toHaveLength(1);
    const line: unknown = JSON.parse(lines[0] ?? "");
    expect(line).toMatchObject({
      reason: "page_failed",
      at: "2026-12-25T20:00:00Z",
      method: "GET",
      page: "/event/:id",
      error: "TypeError",
      version: "abc1234",
    });
    const code = /<strong>([2-9A-Z]{4}-[2-9A-Z]{4})<\/strong>/.exec(body)?.[1];
    expect(code).toBeDefined();
    expect(line).toHaveProperty("code", code);
    expect(body).toContain("Try again");
  });

  it("puts neither the error's words, the id nor the query in the log or the page", async () => {
    // A message with a line that looks like the stack's own.
    const { app, lines } = failing(() => new Error(`${SECRET}\n    at ${SECRET} (tok-456)`));
    const res = await app.request("/event/ev-123?key=tok-456", PAGE);
    const seen = `${await res.text()}\n${lines.join("\n")}`;
    for (const secret of [SECRET, "ev-123", "tok-456"]) expect(seen).not.toContain(secret);
    expect(lines[0]).toContain("failed-page.test");
  });

  it("is kept nowhere and passes its address to no one, under the usual policy", async () => {
    const { app } = failing(() => new Error("x"));
    const res = await app.request("/event/1", PAGE);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
  });

  it("after a form, says to look first and offers no way to send it twice", async () => {
    const { app } = failing(() => new Error("x"));
    const res = await app.request("/event/1", { ...PAGE, method: "POST" });
    const body = await res.text();
    expect(body).toContain("may not have been saved");
    expect(body).not.toContain("Try again");
  });

  it("answers a script or the phone app in one line", async () => {
    const { app } = failing(() => new Error("x"));
    const res = await app.request("/event/1");
    expect(res.status).toBe(500);
    expect(await res.text()).toMatch(/^Something went wrong \([2-9A-Z]{4}-[2-9A-Z]{4}\)$/);
  });

  it("leaves a refusal made on purpose as it was", async () => {
    const { app, lines } = failing(() => new HTTPException(413, { message: "too large" }));
    const res = await app.request("/event/1", PAGE);
    expect(res.status).toBe(413);
    expect(lines).toEqual([]);
  });
});

describe("where it failed", () => {
  it("trusts no stack that doesn't hold the message whole", () => {
    const error = new Error("one");
    // Read once, the stack is written: with the first message, not the later one.
    expect(framesOf(error)).not.toEqual([]);
    error.message = SECRET;
    expect(framesOf(error)).toEqual([]);
  });
});

it("a code is eight letters nobody mistakes for others", () => {
  for (let i = 0; i < 200; i += 1)
    expect(problemCode()).toMatch(/^[2-9A-HJKMNP-TV-Z]{4}-[2-9A-HJKMNP-TV-Z]{4}$/);
});

describe("an address with no page", () => {
  const app = new Hono<AppEnv>();
  app.notFound(missingPage);

  it("says so on a page of its own, with a way back and without the address", async () => {
    const res = await app.request("/evnt/ev-123", PAGE);
    expect(res.status).toBe(404);
    const body = await res.text();
    expect(body).toContain("There’s nothing here");
    expect(body).toContain('<a href="/">Go to the start page</a>');
    expect(body).not.toContain("ev-123");
  });

  it("stays one line for anything that isn't a page", async () => {
    const res = await app.request("/feed/x.ics");
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("404 Not Found");
  });
});
