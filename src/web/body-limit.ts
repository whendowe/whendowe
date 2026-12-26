// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Context, MiddlewareHandler } from "hono";
import { matchedRoutes } from "hono/route";
import { html, renderPage } from "./layout.js";

// How much a request may send. One check stands in front of every route (app.ts), so a new form
// has a limit without asking for one. A route that needs another says so where it is declared:
//
//   app.post(PATH, bodyLimit({ maxSize: MY_LIMIT, onError: (c) => … }), async (c) => { … })
//
// and the check in front then leaves the body to it. tests/unit/body-limit.test.ts walks every
// route and lists the ones with a limit of their own.
//
// It takes what Hono's own bodyLimit takes, but use this one: the check in front doesn't know
// Hono's, and Hono's believes Content-Length, counting only without one. Here the bytes are
// always counted as they are read; the header can only refuse a body sooner.

/**
 * The longest form taken. The largest honest one is Ask when: 10 options of 20 events with a
 * name each, 50 people with theirs and a note, at most 9 bytes a character once encoded. The
 * same test fills that form in and keeps this at least half as large again.
 */
export const FORM_BODY_LIMIT = 768 * 1024;

interface Limit {
  /** The most it takes, or how to tell for this request: who is signed in, not what it says. */
  readonly maxSize: number | ((c: Context) => number);
  /** What it answers past the limit: a 413, in the route's own words. */
  readonly onError: (c: Context) => Response | Promise<Response>;
}

/** The whole body, or null as soon as it passes the limit; the rest is never read. */
async function readUpTo(body: ReadableStream<Uint8Array>, maxSize: number) {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxSize) return null;
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.byteLength;
  }
  return all;
}

function counted({ maxSize: most, onError }: Limit): MiddlewareHandler {
  return async (c, next) => {
    const { body } = c.req.raw;
    if (!body) return next();
    const maxSize = typeof most === "number" ? most : most(c);
    if (Number(c.req.header("Content-Length") ?? 0) > maxSize) return onError(c);
    const read = await readUpTo(body, maxSize);
    if (read === null) return onError(c);
    c.req.raw = new Request(c.req.raw, { body: read });
    return next();
  };
}

/** The limits routes set for themselves, for the check in front to know them by. */
const own = new WeakSet<object>();

/** A route's own limit, larger or smaller than a form's. */
export function bodyLimit(options: Limit): MiddlewareHandler {
  const limit = counted(options);
  own.add(limit);
  return limit;
}

/** Said to anyone: it comes before the session is read, so the page names no account. */
const tooLong = (c: Context) =>
  c.html(
    renderPage(
      "Too long to send",
      html`<h1>That was too long to send</h1>
<p>Nothing was saved. Go back and make it shorter: what you wrote should still be there.</p>
<p><a href="/">Home</a></p>`,
      null,
    ),
    413,
  );

/** In front of every route: a form's limit, unless the route has its own. */
export function formLimit(): MiddlewareHandler {
  const limit = counted({ maxSize: FORM_BODY_LIMIT, onError: tooLong });
  return (c, next) => (matchedRoutes(c).some((r) => own.has(r.handler)) ? next() : limit(c, next));
}
