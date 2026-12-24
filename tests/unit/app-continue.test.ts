// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { keyResponseSchema } from "../../src/app-api/contract.js";
import { stmt } from "../../src/db/port.js";
import { createPkcePair } from "../../src/oauth/pkce.js";
import { eraseAccount, requestDeletion } from "../../src/privacy/erasure.js";
import { retentionPass } from "../../src/privacy/purge.js";
import { toAppPolicy } from "../../src/web/csp.js";
import { ACCOUNT_PATH } from "../../src/web/layout.js";
import {
  CONFIRM_PATH,
  SIGN_IN_PATH,
  SIGN_OUT_ALL_PATH,
  SIGN_OUT_PATH,
} from "../../src/web/routes/auth.js";
import { SIGN_OUT_ELSEWHERE_PATH } from "../../src/web/routes/sessions.js";
import { addAccount, type Browser, browser, home, post } from "../property/one-browser.js";

// Continue in the app (DESIGN §10 rc74): signed in in the phone's browser, a page hands the app
// a one-time code for a session of its own. A session is the whole account, so: no code by a
// GET, none without the page's own form, one use, two minutes, only for the app that asked, and
// never the calendar key's kind of code, nor the other way round.

const NOW = "2027-01-04T10:00:00.000Z";
const path = (q: Record<string, string>) => `/app/continue?${new URLSearchParams(q)}`;
const json = (body: unknown, type = "application/json"): RequestInit => ({
  method: "POST",
  headers: { "content-type": type },
  body: JSON.stringify(body),
});

const logged: unknown[] = [];
beforeEach(() => {
  logged.length = 0;
  for (const m of ["log", "info", "warn", "error", "debug"] as const)
    vi.spyOn(console, m).mockImplementation((...args: unknown[]) => {
      logged.push(args);
    });
});
afterEach(() => {
  vi.restoreAllMocks();
  expect(logged).toEqual([]);
});

async function signedIn(clock = { now: NOW }) {
  const b = await browser({ now: () => clock.now, appTestBuilds: true });
  await addAccount(b, "ann@example.org");
  return { b, csrf: (await home(b)).csrf };
}

const codes = (b: Browser) => b.storage.query(stmt("SELECT * FROM app_sign_in"));
const sessions = async (b: Browser) =>
  (await b.storage.query(stmt("SELECT via FROM session WHERE revoked_at IS NULL ORDER BY id"))).map(
    (r) => r.via,
  );

async function ask(b: Browser, csrf: string, to = "/app/continue", build = "release") {
  const pair = await createPkcePair();
  const res = await b.request(to, post({ csrf, challenge: pair.challenge, build }));
  expect(res.status).toBe(303);
  const location = res.headers.get("location") ?? "";
  return { ...pair, location, code: new URL(location).searchParams.get("code") ?? "" };
}

const answer = async (res: Response) => [res.status, await res.json()];
const BAD = [400, { error: "code" }];

it("says plainly what it does and for whom, and a GET makes no code", async () => {
  const { b } = await signedIn();
  const { challenge } = await createPkcePair();
  const before = b.writes;
  const res = await b.request(path({ challenge }));
  const text = await res.text();
  expect(text).toContain("<h1>Sign the app in as ann@example.org?</h1>");
  expect(text).toContain("signed in to your whole account");
  expect(res.headers.get("content-security-policy")).toBe(toAppPolicy(["release", "dev"]).header);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  expect(b.writes).toBe(before);
  expect(await codes(b)).toEqual([]);
});

it("signed out, it signs in first and comes back; what isn't the app's makes nothing", async () => {
  const { b, csrf } = await signedIn();
  const { challenge } = await createPkcePair();
  const out = b.another();
  const to = (await out.request(path({ challenge }))).headers.get("location") ?? "";
  const next = new URL(to, "https://x.example").searchParams.get("next") ?? "";
  await out.request(SIGN_IN_PATH, post({ email: "bob@example.org", next }));
  const link = new URL(/https?:\/\/\S+/.exec(b.sent.at(-1)?.text ?? "")?.[0] ?? "");
  const landed = await out.request(CONFIRM_PATH, post({ t: link.searchParams.get("t") ?? "" }));
  const page = await (await out.request(landed.headers.get("location") ?? "")).text();
  expect(page).toContain("Sign the app in as bob@example.org?");

  for (const q of [{}, { challenge: "x" }, { challenge, build: "https://evil.example" }] as Record<
    string,
    string
  >[]) {
    expect((await b.request(path(q))).status).toBe(400);
    expect((await b.request("/app/continue", post({ csrf, ...q }))).status).toBe(400);
  }
  expect((await b.request("/app/continue", post({ challenge }))).status).toBe(403);
  const stranger = await b.another().request("/app/continue", post({ csrf, challenge }));
  expect(stranger.headers.get("location")).toContain(SIGN_IN_PATH);
  expect(await codes(b)).toEqual([]);
});

it("the app that asked gets a session of its own, once; the browser keeps its own", async () => {
  const { b, csrf } = await signedIn();
  const { code, verifier, location } = await ask(b, csrf);
  expect(location).toBe(`whendowe://signed-in?code=${code}`);
  expect(JSON.stringify(await codes(b))).not.toContain(code);
  const app = b.another();
  const res = await app.request("/app/session", json({ code, verifier }));
  const set = res.headers.get("set-cookie") ?? "";
  expect(await answer(res)).toEqual([200, { signedIn: true }]);
  for (const part of ["HttpOnly", "Secure", "SameSite=Lax"]) expect(set).toContain(part);
  expect((await home(app)).active).toBe("ann@example.org");
  expect(app.cookie).not.toBe(b.cookie);
  expect(await sessions(b)).toEqual(["magic", "app"]);
  expect(await (await b.request(ACCOUNT_PATH)).text()).toContain(
    "in the WhenDoWe app, by Continue",
  );

  const again = b.another();
  expect(await answer(await again.request("/app/session", json({ code, verifier })))).toEqual(BAD);
  expect(again.cookie).toBe("");
  // Signing out in the app ends the app's alone.
  await app.request(SIGN_OUT_PATH, post({ csrf: (await home(app)).csrf }));
  expect((await home(b)).active).toBe("ann@example.org");
  expect(await sessions(b)).toEqual(["magic"]);
  expect((await ask(b, csrf, "/app/continue", "dev")).location).toMatch(
    /^whendowe-dev:\/\/signed-in/,
  );
});

it("is useless to another app, too late, replaced, or in two hands at once", async () => {
  const clock = { now: NOW };
  const { b, csrf } = await signedIn(clock);
  const app = b.another();
  const session = (code: string, verifier: string) =>
    app.request("/app/session", json({ code, verifier }));
  const mine = await ask(b, csrf);
  const other = await createPkcePair();
  const before = b.writes;
  expect(await answer(await session(mine.code, other.verifier))).toEqual(BAD);
  expect(await answer(await session(other.challenge, mine.verifier))).toEqual(BAD);
  expect(b.writes).toBe(before);
  // It asked again: the first code is dead.
  const newer = await ask(b, csrf);
  expect(await answer(await session(mine.code, mine.verifier))).toEqual(BAD);
  clock.now = "2027-01-04T10:02:00.000Z";
  expect(await answer(await session(newer.code, newer.verifier))).toEqual(BAD);
  expect(app.cookie).toBe("");
  const last = await ask(b, csrf);
  const both = await Promise.all([1, 2].map(() => b.another().request("/app/session", json(last))));
  expect(both.map((r) => r.status).sort()).toEqual([200, 400]);
  expect(await sessions(b)).toEqual(["magic", "app"]);
});

it("a code for the calendar gives no session, and a code for a session no key", async () => {
  const { b, csrf } = await signedIn();
  const app = b.another();
  const calendar = await ask(b, csrf, "/app/connect");
  const whole = await ask(b, csrf);
  const swapped = async (to: string, { code, verifier }: { code: string; verifier: string }) =>
    answer(await app.request(to, json({ code, verifier })));
  expect(await swapped("/app/session", calendar)).toEqual(BAD);
  expect(await swapped("/api/app/key", whole)).toEqual(BAD);
  expect(app.cookie).toBe("");
  // Neither try used it up, and a key is no session.
  const res = await app.request("/api/app/key", json(calendar));
  const { key } = keyResponseSchema.parse(await res.json());
  expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const bearer = { method: "POST", headers: { authorization: `Bearer ${key}` } };
  expect((await app.request("/app/session", bearer)).status).toBe(422);
  expect((await app.request("/app/session", json(whole))).status).toBe(200);
});

it("no other site can send it: only JSON is taken, and no preflight is answered", async () => {
  const { b, csrf } = await signedIn();
  const { code, verifier } = await ask(b, csrf);
  const app = b.another();
  const refused = [422, { error: "body" }];
  for (const type of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data", ""])
    expect(await answer(await app.request("/app/session", json({ code, verifier }, type)))).toEqual(
      refused,
    );
  expect(await answer(await app.request("/app/session", post({ code, verifier })))).toEqual(
    refused,
  );
  expect(await answer(await app.request("/app/session", json({ code })))).toEqual(refused);
  const pre = await app.request("/app/session", { method: "OPTIONS" });
  expect([pre.status, pre.headers.get("access-control-allow-origin")]).toEqual([404, null]);
  const big = json({ code, verifier, more: "x".repeat(5000) });
  expect((await app.request("/app/session", big)).status).toBe(413);
  expect(app.cookie).toBe("");
});

it("joins the accounts already in the app, and a full one can make room and try again", async () => {
  const { b, csrf } = await signedIn();
  const app = b.another();
  for (const who of ["bob", "cat", "dan", "eve"]) await addAccount(app, `${who}@example.org`);
  const { code, verifier } = await ask(b, csrf);
  const send = () => app.request("/app/session", json({ code, verifier }));
  expect(await answer(await send())).toEqual([409, { error: "full" }]);
  await app.request(SIGN_OUT_PATH, post({ csrf: (await home(app)).csrf }));
  expect((await send()).status).toBe(200);
  const now = await home(app);
  expect(now.active).toBe("ann@example.org");
  expect(now.others).toHaveLength(3);
});

it("a waiting code goes when the account's deletion is asked for, with it, and with time", async () => {
  const { b, csrf } = await signedIn();
  const [row] = await b.storage.query(stmt("SELECT id FROM person"));
  const personId = String(row?.id);
  const { code, verifier } = await ask(b, csrf);
  await requestDeletion(b.storage, personId, NOW);
  expect(await answer(await b.another().request("/app/session", json({ code, verifier })))).toEqual(
    BAD,
  );
  await addAccount(b, "ann@example.org");
  await ask(b, (await home(b)).csrf);
  await retentionPass(b.storage, "2027-01-05T10:01:00.000Z");
  expect(await codes(b)).toHaveLength(1);
  await retentionPass(b.storage, "2027-01-05T10:03:00.000Z");
  expect(await codes(b)).toEqual([]);
  await addAccount(b, "ann@example.org");
  await ask(b, (await home(b)).csrf);
  await eraseAccount(b.storage, personId, { now: NOW });
  expect(await codes(b)).toEqual([]);
});

it("the account page ends the app's session from the browser", async () => {
  const { b, csrf } = await signedIn();
  const app = b.another();
  await app.request("/app/session", json(await ask(b, csrf)));
  expect((await home(app)).active).toBe("ann@example.org");
  const page = await (await b.request(ACCOUNT_PATH)).text();
  const row = /<li>[^<]*in the WhenDoWe app[\s\S]*?<\/li>/.exec(page)?.[0] ?? "";
  const session = /name="session" value="([^"]+)"/.exec(row)?.[1] ?? "";
  await b.request(SIGN_OUT_ELSEWHERE_PATH, post({ csrf, session }));
  expect((await home(app)).active).toBeNull();
  expect((await home(b)).active).toBe("ann@example.org");
});

it("any signing out ends a code still waiting, for whoever signed out and nobody else", async () => {
  for (const path of [SIGN_OUT_PATH, SIGN_OUT_ALL_PATH, SIGN_OUT_ELSEWHERE_PATH]) {
    const { b, csrf } = await signedIn();
    const bob = b.another();
    await addAccount(bob, "bob@example.org");
    const mine = await ask(b, csrf);
    const bobs = await ask(bob, (await home(bob)).csrf);
    await b.request(path, post({ csrf, session: "some-other-session" }));
    const app = b.another();
    expect(await answer(await app.request("/app/session", json(mine))), path).toEqual(BAD);
    expect((await app.request("/app/session", json(bobs))).status, path).toBe(200);
  }
});
