// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from "node:crypto";
import { runInNewContext } from "node:vm";
import { describe, expect, test } from "vitest";
import { continueQuerySchema, sessionRequestSchema } from "../../src/contract";
import {
  asksForGoogleCalendar,
  parsePending,
  saidIn,
  sessionScript,
  signInCodeIn,
  signInNext,
  startSigningIn,
} from "../../src/sign-in";

const ORIGIN = "https://w.example";
const CODE = "c".repeat(43);
const VERIFIER = "v".repeat(43);
const NOW = 1_000_000;
const start = () =>
  startSigningIn({
    origin: ORIGIN,
    next: "/save",
    build: "dev",
    now: NOW,
    randomBytes: (n) => new Uint8Array(n).fill(7),
    sha256: async (text) => new Uint8Array(createHash("sha256").update(text).digest()),
  });

test("the instance's sign-in page is known, and where it leads after", () => {
  const next = (link: string) => signInNext(link, ORIGIN);
  expect(next(`${ORIGIN}/auth/sign-in`)).toBe("/");
  const connect = "/app/connect?challenge=x&name=Pixel%209&build=dev";
  expect(next(`${ORIGIN}/auth/sign-in?next=${encodeURIComponent(connect)}`)).toBe(connect);
  for (const away of ["//evil.example/", "/\\evil.example", "https://evil.example/", "save", ""])
    expect(next(`${ORIGIN}/auth/sign-in?next=${encodeURIComponent(away)}`)).toBe("/");
  for (const other of [
    `${ORIGIN}/`,
    `${ORIGIN}/auth/confirm?t=x`,
    `${ORIGIN}/auth/sign-in/x`,
    "https://w.example.evil.test/auth/sign-in",
    "http://w.example/auth/sign-in",
    "not a link",
  ])
    expect(next(other)).toBeNull();
});

test("Google asking for a calendar is told from Google signing somebody in", () => {
  const at = (scope: string, host = "accounts.google.com") =>
    `https://${host}/o/oauth2/v2/auth?${new URLSearchParams({ scope })}`;
  expect(asksForGoogleCalendar(at("openid https://www.googleapis.com/auth/calendar.events"))).toBe(
    true,
  );
  expect(asksForGoogleCalendar(at("openid email"))).toBe(false);
  expect(asksForGoogleCalendar(at("x/auth/calendar", "accounts.google.com.evil.test"))).toBe(false);
  expect(asksForGoogleCalendar("nothing")).toBe(false);
});

test("the browser gets the challenge, and the secret stays", async () => {
  const { pending, page } = await start();
  const url = new URL(page);
  expect(url.origin + url.pathname).toBe(`${ORIGIN}/app/continue`);
  expect(continueQuerySchema.parse(Object.fromEntries(url.searchParams))).toEqual({
    challenge: createHash("sha256").update(pending.verifier).digest("base64url"),
    build: "dev",
  });
  expect(page).not.toContain(pending.verifier);
});

test("what was kept counts for an hour, for its own instance, and only whole", async () => {
  const { pending } = await start();
  const text = JSON.stringify(pending);
  expect(parsePending(text, ORIGIN, NOW + 3_599_999)).toEqual(pending);
  expect(parsePending(text, ORIGIN, NOW + 3_600_000)).toBeNull();
  expect(parsePending(text, "https://other.example", NOW)).toBeNull();
  for (const bad of [null, "", "{", "{}"]) expect(parsePending(bad, ORIGIN, NOW)).toBeNull();
});

test("a code is taken from this build's own link, and from nothing else", () => {
  expect(signInCodeIn(`whendowe-dev://signed-in?code=${CODE}`, "dev")).toBe(CODE);
  for (const link of [
    `whendowe://signed-in?code=${CODE}`,
    `whendowe-dev://connected?code=${CODE}`,
    `https://w.example/signed-in?code=${CODE}`,
    "whendowe-dev://signed-in?code=short",
    "whendowe-dev://signed-in",
  ])
    expect(signInCodeIn(link, "dev")).toBeNull();
});

describe("in the page", () => {
  async function run(answer: { ok: boolean; status: number } | Error, at = ORIGIN) {
    const asked: { path: string; init: RequestInit }[] = [];
    const messages: string[] = [];
    runInNewContext(sessionScript(ORIGIN, CODE, VERIFIER), {
      window: { ReactNativeWebView: { postMessage: (m: string) => messages.push(m) } },
      location: { origin: at },
      AbortController,
      setTimeout: () => 0,
      fetch: async (path: string, init: RequestInit) => {
        asked.push({ path, init });
        if (answer instanceof Error) throw answer;
        return answer;
      },
    });
    await new Promise((done) => setTimeout(done, 0));
    return { asked, said: messages.map(saidIn) };
  }

  test("the code and its secret, as the instance takes them, to it alone", async () => {
    const { asked, said } = await run({ ok: true, status: 200 });
    expect(said).toEqual(["done"]);
    expect(asked).toHaveLength(1);
    expect(asked[0]?.path).toBe("/app/session");
    expect(asked[0]?.init).toMatchObject({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      redirect: "error",
    });
    expect(sessionRequestSchema.parse(JSON.parse(String(asked[0]?.init.body)))).toEqual({
      code: CODE,
      verifier: VERIFIER,
    });
  });

  test("how it went, whichever way", async () => {
    expect((await run({ ok: false, status: 409 })).said).toEqual(["full"]);
    expect((await run({ ok: false, status: 400 })).said).toEqual(["refused"]);
    expect((await run({ ok: false, status: 500 })).said).toEqual(["failed"]);
    expect((await run(new Error("offline"))).said).toEqual(["failed"]);
  });

  test("on any other page it sends nothing", async () => {
    expect(await run({ ok: true, status: 200 }, "null")).toEqual({ asked: [], said: ["failed"] });
  });

  test("other messages are not an answer", () => {
    for (const m of ["", "x", "null", '{"signIn":"yes"}', '{"origin":"https://w.example"}'])
      expect(saidIn(m)).toBeNull();
  });
});
