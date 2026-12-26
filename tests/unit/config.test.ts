// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import {
  loadConfig,
  refuseLocalLinks,
  refuseUnsafe,
  requireGoogleOAuth,
} from "../../src/config.js";

// Base64 of 32 zero bytes: the shape TOKEN_ENCRYPTION_KEY demands. Obviously not
// a real key — if this fixture were the wrong length the "accepts" test below fails.
const VALID_KEY = `${"A".repeat(43)}=`;

const GOOGLE_ENV = {
  GOOGLE_CLIENT_ID: "test-client-id.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "test-client-secret",
  GOOGLE_REDIRECT_URI: "http://localhost:8080/oauth/google/callback",
  TOKEN_ENCRYPTION_KEY: VALID_KEY,
};

it("applies defaults for an empty environment", () => {
  const config = loadConfig({});
  expect(config.PORT).toBe(8080);
  expect(config.DATABASE_URL).toBe("file:data/whendowe.db");
  expect(config.LOG_LEVEL).toBe("info");
});

it("coerces PORT from string", () => {
  expect(loadConfig({ PORT: "3000" }).PORT).toBe(3000);
});

it("rejects an invalid PORT loudly", () => {
  expect(() => loadConfig({ PORT: "not-a-port" })).toThrow();
  expect(() => loadConfig({ PORT: "70000" })).toThrow();
});

it("starts without a version, whatever is written there instead of one", () => {
  expect(loadConfig({ APP_VERSION: "main-0a1b2c3" }).APP_VERSION).toBe("main-0a1b2c3");
  for (const wrong of ["", "a version", "v".repeat(65)])
    expect(loadConfig({ APP_VERSION: wrong }).APP_VERSION).toBeUndefined();
});

it("rejects an invalid LOG_LEVEL loudly", () => {
  expect(() => loadConfig({ LOG_LEVEL: "verbose" })).toThrow();
});

// --- Google OAuth (DESIGN.md §12) + token encryption key (§13) ---

it("boots with no Google credentials at all", () => {
  // The M0 hello-page targets and an instance with nothing connected yet are
  // both legitimate states; absent credentials must not fail the parse.
  const config = loadConfig({});
  expect(config.GOOGLE_CLIENT_ID).toBeUndefined();
  expect(config.TOKEN_ENCRYPTION_KEY).toBeUndefined();
});

it("accepts a fully configured Google environment", () => {
  const config = loadConfig(GOOGLE_ENV);
  expect(requireGoogleOAuth(config)).toEqual(GOOGLE_ENV);
});

it("requireGoogleOAuth names every missing key at once", () => {
  const config = loadConfig({});
  expect(() => requireGoogleOAuth(config)).toThrow(
    /GOOGLE_CLIENT_ID.*GOOGLE_CLIENT_SECRET.*GOOGLE_REDIRECT_URI.*TOKEN_ENCRYPTION_KEY/,
  );
});

it("requireGoogleOAuth reports only the keys actually missing", () => {
  const config = loadConfig({ ...GOOGLE_ENV, GOOGLE_CLIENT_SECRET: undefined });
  expect(() => requireGoogleOAuth(config)).toThrow(/GOOGLE_CLIENT_SECRET/);
  expect(() => requireGoogleOAuth(config)).not.toThrow(/GOOGLE_CLIENT_ID/);
});

it("rejects a redirect URI with a missing or non-http scheme", () => {
  // "localhost:8080/cb" parses — as protocol "localhost:". Bare z.url() takes it.
  expect(() => loadConfig({ ...GOOGLE_ENV, GOOGLE_REDIRECT_URI: "localhost:8080/cb" })).toThrow();
  expect(() => loadConfig({ ...GOOGLE_ENV, GOOGLE_REDIRECT_URI: "javascript:alert(1)" })).toThrow();
});

it("rejects a redirect URI that does not parse as a URL at all", () => {
  expect(() => loadConfig({ ...GOOGLE_ENV, GOOGLE_REDIRECT_URI: "" })).toThrow();
  expect(() => loadConfig({ ...GOOGLE_ENV, GOOGLE_REDIRECT_URI: "://nope" })).toThrow();
});

it("rejects a token key that is valid base64 but not 32 bytes", () => {
  expect(() => loadConfig({ ...GOOGLE_ENV, TOKEN_ENCRYPTION_KEY: "AAAA" })).toThrow();
});

it("rejects a token key that is not base64 at all", () => {
  expect(() => loadConfig({ ...GOOGLE_ENV, TOKEN_ENCRYPTION_KEY: "not base64 !!!" })).toThrow();
});

it("never puts a secret value into a config error message (§13)", () => {
  // Boot-time config errors get logged. A zod error that echoes the rejected
  // input would put the client secret / token key straight into the log.
  const secret = "SUPERSECRET-client-secret-value";
  const key = "SUPERSECRET-token-key-value";
  let message = "";
  try {
    loadConfig({ ...GOOGLE_ENV, GOOGLE_CLIENT_SECRET: secret, TOKEN_ENCRYPTION_KEY: key });
  } catch (error) {
    message = error instanceof Error ? error.message : String(error);
  }
  expect(message).not.toBe("");
  expect(message).not.toContain(secret);
  expect(message).not.toContain(key);
});

it("takes an email address or an http(s) link as the instance's contact (rc71), and nothing else", () => {
  expect(loadConfig({ INSTANCE_CONTACT: "dsa@example.org" }).INSTANCE_CONTACT).toBe(
    "dsa@example.org",
  );
  expect(loadConfig({ INSTANCE_CONTACT: "https://example.org/contact" }).INSTANCE_CONTACT).toBe(
    "https://example.org/contact",
  );
  expect(loadConfig({}).INSTANCE_CONTACT).toBeUndefined();
  for (const bad of ["javascript:alert(1)", "someone", "example.org/contact"])
    expect(() => loadConfig({ INSTANCE_CONTACT: bad }), bad).toThrow();
});

// --- settings that are unsafe on a real address ---

const refused = (env: Record<string, string>) => {
  try {
    refuseUnsafe(loadConfig(env));
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};
const REAL = "https://dates.example.org";

it("refuses to print sign-in links into the log of an instance at an https address", () => {
  const message = refused({ PUBLIC_BASE_URL: REAL, MAIL_PROVIDER: "console" });
  expect(message).toMatch(/MAIL_PROVIDER .* Set it to cloudflare .* or to disabled/);
  expect(message).not.toContain("dates.example.org");
});

it("refuses links to somewhere else once Google sends people back to an https address", () => {
  const google = { GOOGLE_REDIRECT_URI: `${REAL}/oauth/google/callback` };
  const elsewhere: Record<string, string>[] = [
    {},
    { PUBLIC_BASE_URL: "http://127.0.0.1:8080" },
    { PUBLIC_BASE_URL: "http://dates.example.org" },
  ];
  for (const base of elsewhere) {
    const message = refused({ ...google, ...base });
    expect(message).toMatch(/PUBLIC_BASE_URL .* Set it to the https address people open\./);
    expect(message).not.toMatch(/dates\.example|127\.0|localhost/);
  }
  expect(refused({ ...google, PUBLIC_BASE_URL: REAL })).toBeNull();
});

it("starts with everything a developer, a home network or an instance without mail uses", () => {
  const fine: Record<string, string>[] = [
    {}, // npm run dev:node, dev:cf
    { ...GOOGLE_ENV, MAIL_PROVIDER: "console", PUBLIC_BASE_URL: "http://localhost:8080" }, // .env.example
    { MAIL_PROVIDER: "console", PUBLIC_BASE_URL: "https://localhost:8787" },
    { MAIL_PROVIDER: "console", PUBLIC_BASE_URL: "http://192.168.1.20:8080" },
    { MAIL_PROVIDER: "disabled", PUBLIC_BASE_URL: "http://10.0.2.2:8080", APP_TEST_BUILDS: "on" }, // the emulator job
    { PUBLIC_BASE_URL: REAL }, // no mail provider (rc60)
    { PUBLIC_BASE_URL: REAL, APP_TEST_BUILDS: "on" }, // where the app is tested
    { PUBLIC_BASE_URL: REAL, MAIL_PROVIDER: "cloudflare" },
  ];
  for (const env of fine) expect(refused(env), JSON.stringify(Object.keys(env))).toBeNull();
});

it("a Worker reached at a real name refuses to hand out links to this machine", () => {
  const at = (servedAt: string, env: Record<string, string> = {}) => {
    refuseLocalLinks(loadConfig(env), servedAt);
  };
  expect(() => at(`${REAL}/healthz`)).toThrow(/PUBLIC_BASE_URL .* Set it to/);
  expect(() => at(`${REAL}/healthz`)).not.toThrow(/dates\.example|localhost/);
  expect(() => at(`${REAL}/`, { PUBLIC_BASE_URL: REAL })).not.toThrow();
  // wrangler dev: here, over https too, and from a phone on the same network.
  for (const here of ["http://localhost:8787/", "https://localhost:8787/", "http://[::1]:8787/"])
    expect(() => at(here)).not.toThrow();
  for (const near of ["http://192.168.1.20:8787/", "https://192.168.1.20:8787/"])
    expect(() => at(near)).not.toThrow();
});
