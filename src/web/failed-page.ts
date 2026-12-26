// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { TokenCipher } from "../crypto/tokens.js";
import { daysAfter, sealFacts } from "../people/problem.js";
import { type Html, html, PROBLEM_PATH, renderPage, type Viewer } from "./layout.js";
import { aboutPath, pagePattern } from "./page-pattern.js";
import { type AppEnv, viewerOf } from "./session.js";

// A page that failed (DESIGN §10 *Report a problem*, rc77 B1): a page that says so with a short
// code, and one log line with the same code. An error's own message may quote what someone typed
// or a token, so it is never logged or shown (§13, §14); neither is the address, only its pattern.

/** No 0/O, 1/I/L or U: what is read aloud or copied by hand. Thirty characters, about 39 bits. */
const LETTERS = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
const MAX_FRAMES = 8;

/** "K7QM-2XRD". It finds a line in the log and opens nothing, so it needn't be unguessable. */
export function problemCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const letters = [...bytes].map((b) => LETTERS.charAt(b % LETTERS.length)).join("");
  return `${letters.slice(0, 4)}-${letters.slice(4)}`;
}

/**
 * Where in the code: the stack's own lines, after the message is cut off, since a message can
 * hold line breaks and lines that look like the stack's. A stack without its message whole is
 * not trusted at all.
 */
export function framesOf(error: Error): readonly string[] {
  const stack = error.stack ?? "";
  const at = stack.indexOf(error.message);
  if (at === -1) return [];
  return stack
    .slice(at + error.message.length)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("at "))
    .slice(0, MAX_FRAMES);
}

export interface FailedLine {
  readonly reason: "page_failed";
  readonly code: string;
  readonly at: string;
  readonly method: string;
  readonly page: string;
  readonly error: string;
  readonly version: string;
  readonly where: readonly string[];
}

/** The header as on any page; without it if what failed was finding out who is looking. */
function viewerIfKnown(c: Context<AppEnv>): Viewer | null {
  return c.get("signedIn") === undefined || c.get("accounts") === undefined ? null : viewerOf(c);
}

/** A person's browser asks for a page; a script, a feed reader or the phone app's own calls don't. */
const wantsPage = (c: Context): boolean => (c.req.header("Accept") ?? "").includes("text/html");

/** Hono's notFound: an address no route has, or one a route says isn't there for you. */
export function missingPage(c: Context<AppEnv>): Response {
  if (!wantsPage(c)) return c.text("404 Not Found", 404);
  return c.html(
    renderPage(
      "Not found",
      html`<h1>There’s nothing here</h1>
<p>The address may be mistyped, or what it was for is gone.</p>
<p><a href="/">Go to the start page</a></p>`,
      viewerIfKnown(c),
    ),
    404,
  );
}

export interface FailedPageOptions {
  readonly now: () => string;
  readonly version?: string | undefined;
  readonly log?: (line: string) => void;
  /** Report this problem (B2); absent on an app without sign-in, which keeps no reports. */
  readonly report?: { readonly cipher?: TokenCipher | undefined };
}

/**
 * Report this problem: what the report needs, sealed into the form, so that nothing is stored
 * unless it is sent. With no key only the code goes, and only someone signed in can report.
 */
async function reportForm(
  line: FailedLine,
  viewer: Viewer | null,
  report: FailedPageOptions["report"],
  path: string,
): Promise<Html | string> {
  if (report === undefined || (report.cipher === undefined && viewer === null)) return "";
  const facts = { page: line.page, at: line.at, code: line.code, version: line.version };
  const field =
    report.cipher === undefined
      ? html`<input type="hidden" name="code" value="${line.code}" />`
      : html`<input type="hidden" name="details" value="${await sealFacts(report.cipher, {
          facts: { ...facts, browser: "not known", calendar: null },
          until: daysAfter(line.at, 1),
        })}" />`;
  // What the report may be about (B4), for the reporter to add or not; nothing is kept of it.
  const about = viewer === null ? null : aboutPath(path);
  return html`<form method="post" action="${PROBLEM_PATH}">${field}${about === null ? "" : html`<input type="hidden" name="about" value="${about}" />`}<button type="submit">Report this problem</button></form>`;
}

/** Hono's onError: every error no route answered itself. */
export function failedPage(options: FailedPageOptions) {
  const log = options.log ?? ((line: string) => console.error(line));
  return async (error: Error, c: Context<AppEnv>): Promise<Response> => {
    // A refusal a middleware made on purpose (a body too large) is an answer, not a failure.
    if (error instanceof HTTPException) return error.getResponse();
    const code = problemCode();
    const line: FailedLine = {
      reason: "page_failed",
      code,
      at: options.now(),
      method: c.req.method,
      page: pagePattern(c),
      error: error.constructor.name,
      version: options.version ?? "unknown",
      where: framesOf(error),
    };
    log(JSON.stringify(line));
    // The address may be a link that lets someone in: nothing keeps it or passes it on.
    c.header("Cache-Control", "private, no-store");
    c.header("Referrer-Policy", "no-referrer");
    if (!wantsPage(c)) return c.text(`Something went wrong (${code})`, 500);
    const viewer = viewerIfKnown(c);
    const reading = c.req.method === "GET" || c.req.method === "HEAD";
    return c.html(
      renderPage(
        "Something went wrong",
        html`<h1>Something went wrong</h1>
<p>It’s our fault, not yours.</p>
${
  reading
    ? html`<p><a href="">Try again</a></p>`
    : html`<p>What you sent may not have been saved. Look before you send it again.</p>
<p><a href="/">Go to the start page</a></p>`
}
${await reportForm(line, viewer, options.report, c.req.path).catch(() => "")}
<p class="muted">If it keeps happening, tell whoever runs this WhenDoWe. This code helps them find it: <span style="white-space:nowrap"><strong>${code}</strong></span></p>`,
        viewer,
      ),
      500,
    );
  };
}
