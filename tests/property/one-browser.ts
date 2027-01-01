// SPDX-License-Identifier: AGPL-3.0-or-later

import { createClient } from "@libsql/client";
import type { TokenCipher } from "../../src/crypto/tokens.js";
import type { SqlStatement, StoragePort } from "../../src/db/port.js";
import { sqliteStoragePort } from "../../src/db/sqlite.js";
import type { PublicGet } from "../../src/following/fetch.js";
import { HOLD_MS, runDueHeld } from "../../src/held.js";
import type { MailMessage } from "../../src/mail/port.js";
import type { CapabilityConfig } from "../../src/people/capability.js";
import type { AccountLimits } from "../../src/people/limits.js";
import { createApp, heldRunners } from "../../src/web/app.js";
import type { AuthDeps } from "../../src/web/routes/auth.js";
import { CONFIRM_PATH, SIGN_IN_PATH } from "../../src/web/routes/auth.js";
import { sessionCookie } from "../../src/web/session.js";
import { loadMigrationSql } from "../conftest.js";

// One browser against the whole app (DESIGN §13 rc18): it sends its cookie, keeps
// whatever a response sets, and counts every storage statement that writes. Shared by
// the route tests (tests/unit/accounts-routes.test.ts) and the accounts property.

export interface Browser {
  /** The session cookie, as `__Host-wdw_session=…`, or "" when none. */
  cookie: string;
  /** Every other cookie a response set, by name (the claim cookie, rc29). Paths aren't modelled. */
  readonly jar: Map<string, string>;
  /** Statements that wrote to storage, since the browser was made. */
  writes: number;
  readonly sent: MailMessage[];
  /** The storage behind the app, for acting "elsewhere" (another device, an expiry). */
  readonly storage: StoragePort;
  request(path: string, init?: RequestInit): Promise<Response>;
  /** Another browser (another phone) on the same instance: same app, storage and mail; its own cookies. */
  another(): Browser;
  /**
   * The scheduled pass for held actions (rc46), as the cron runs it: by default once their
   * minute is up from the clock's now. Returns how many ran.
   */
  pass(at?: string): Promise<number>;
}

const writing = (s: SqlStatement) => !/^\s*SELECT\b/i.test(s.sql);

export async function browser(
  options: {
    now?: () => string;
    /** A send that fails: the error to throw for it, or null to deliver. */
    mailFails?: (m: MailMessage) => Error | null;
    /** The instance's token cipher, for calendar feed links (rc34); none by default. */
    feedCipher?: TokenCipher;
    /** The instance's capabilities (rc43); everything for everyone by default. */
    capabilities?: CapabilityConfig;
    /** Followed calendars' GET (rc56/rc57); none by default, so a follow waits for the pass. */
    publicGet?: PublicGet;
    /** rc60: an instance that sends no email; it sends by default. */
    noMail?: boolean;
    /** rc71: INSTANCE_CONTACT; none by default. */
    contact?: string;
    /** rc80: SIGN_UP; anyone makes an account by default. */
    signUp?: "open" | "invited";
    /** rc80: what one account can make in a day; the defaults, unless given. */
    limits?: AccountLimits;
    /** rc74: APP_TEST_BUILDS; test builds of the phone app are refused by default. */
    appTestBuilds?: boolean;
  } = {},
): Promise<Browser> {
  const client = createClient({ url: ":memory:" });
  for (const sql of await loadMigrationSql()) await client.executeMultiple(sql);
  const inner = sqliteStoragePort(client);
  let writes = 0;
  const storage: StoragePort = {
    query: (s) => {
      if (writing(s)) writes += 1;
      return inner.query(s);
    },
    batch: (stmts) => {
      writes += stmts.filter(writing).length;
      return inner.batch(stmts);
    },
  };
  const sent: MailMessage[] = [];
  const now = options.now ?? (() => new Date().toISOString());
  const auth: AuthDeps = {
    storage,
    mail: {
      send: (m) => {
        const error = options.mailFails?.(m) ?? null;
        if (error !== null) return Promise.reject(error);
        sent.push(m);
        return Promise.resolve();
      },
    },
    publicBaseUrl: "https://whendowe.example",
    secureCookies: true,
    now,
    ...(options.feedCipher === undefined ? {} : { feedCipher: options.feedCipher }),
    ...(options.capabilities === undefined ? {} : { capabilities: options.capabilities }),
    ...(options.noMail === undefined ? {} : { noMail: options.noMail }),
    ...(options.contact === undefined ? {} : { contact: options.contact }),
    ...(options.signUp === undefined ? {} : { signUp: options.signUp }),
    ...(options.limits === undefined ? {} : { limits: options.limits }),
    ...(options.appTestBuilds === undefined ? {} : { appTestBuilds: options.appTestBuilds }),
  };
  const app = createApp({
    auth,
    ...(options.publicGet === undefined ? {} : { publicGet: options.publicGet }),
  });
  const runners = heldRunners(auth);
  const open = (): Browser => {
    const b: Browser = {
      cookie: "",
      jar: new Map(),
      get writes() {
        return writes;
      },
      set writes(n) {
        writes = n;
      },
      sent,
      storage: inner,
      another: open,
      pass: (at) =>
        runDueHeld(storage, runners, at ?? new Date(Date.parse(now()) + HOLD_MS).toISOString()),
      async request(path, init = {}) {
        const headers = new Headers(init.headers);
        const cookies = [b.cookie, ...[...b.jar].map(([k, v]) => `${k}=${v}`)].filter(
          (x) => x !== "",
        );
        if (cookies.length > 0) headers.set("cookie", cookies.join("; "));
        const res = await app.request(path, { ...init, headers });
        for (const set of res.headers.getSetCookie()) {
          const value = set.split(";")[0] ?? "";
          const [name = "", ...rest] = value.split("=");
          const v = rest.join("=");
          if (name === sessionCookie(true)) b.cookie = v === "" ? "" : value;
          else if (v === "" || /max-age=0\b/i.test(set)) b.jar.delete(name);
          else b.jar.set(name, v);
        }
        return res;
      },
    };
    return b;
  };
  return open();
}

/**
 * A page's words with its times as they read: without the marks each carries for the reader's
 * clock (rc73), which tests/unit/whose-clock.test.ts checks.
 */
export const written = (page: string): string => page.replace(/<\/?time\b[^>]*>/g, "");

export const post = (fields: Record<string, string>): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams(fields).toString(),
});

/** Request a sign-in link for an address, and open it in this browser. */
export async function addAccount(b: Browser, email: string): Promise<Response> {
  await b.request(SIGN_IN_PATH, post({ email }));
  const link = new URL(/https?:\/\/\S+/.exec(b.sent.at(-1)?.text ?? "")?.[0] ?? "");
  return b.request(CONFIRM_PATH, post({ t: link.searchParams.get("t") ?? "" }));
}

/**
 * Give the active account a handle (DESIGN §10 rc21): what others see instead of its
 * address. Tests use the part of the address before @, so "adam@example.org" is "adam".
 */
export async function nameActive(b: Browser, email: string): Promise<void> {
  const { csrf } = await home(b);
  await b.request("/account", post({ csrf, handle: email.split("@")[0] ?? "" }));
}

/** The home page as this browser sees it: the account in use, the others, its CSRF. */
export async function home(b: Browser) {
  const text = await (await b.request("/")).text();
  const switches = text.matchAll(
    /name="session" value="([^"]+)" \/>\s*<input type="hidden" name="back"[^>]*>(?:(?!<\/form>)[\s\S])*?<button type="submit">Switch<span class="wd-sr"> to ([^<]+)/g,
  );
  return {
    text,
    active: /<summary>.*?<strong>([^<]+)<\/strong>/s.exec(text)?.[1] ?? null,
    others: [...switches].map((m) => ({ sessionId: m[1] ?? "", email: m[2] ?? "" })),
    csrf: /name="csrf" value="([^"]+)"/.exec(text)?.[1] ?? "",
  };
}

export const tokensIn = (cookie: string) =>
  cookie
    .slice(sessionCookie(true).length + 1)
    .split(".")
    .filter(Boolean);
