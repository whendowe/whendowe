// SPDX-License-Identifier: AGPL-3.0-or-later
import type { MiddlewareHandler } from "hono";
import { html } from "./layout.js";
import type { AppEnv } from "./session.js";

// The link to what this instance does with people's data (PRIVACY_URL, DESIGN §13), at the foot of
// every page: also the ones somebody without an account answers on, and the one that failed. Put
// there as the step marks are (steps.ts), so that no page can forget it. Without the setting there
// is no link: what an instance does with data is for whoever runs it to say.

export function privacyLink(url: string): MiddlewareHandler<AppEnv> {
  const foot = html`<footer class="wd-foot"><a href="${url}">Privacy</a></footer>
`.value;
  return async (c, next) => {
    await next();
    if (!(c.res.headers.get("Content-Type") ?? "").startsWith("text/html")) return;
    const body = await c.res.text();
    // The last one: what people write is escaped, so the page's own end is the only one there is.
    const end = body.lastIndexOf("</body>");
    c.res = new Response(
      end === -1 ? body : `${body.slice(0, end)}${foot}${body.slice(end)}`,
      c.res,
    );
  };
}
