// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  APP_EVENTS_PATH,
  APP_LINKS,
  CONTINUE_PATH,
  KEY_PATH,
  keyResponseSchema,
  SESSION_PATH,
} from "../../src/app-api/contract.js";
import { listPhones, MAX_PHONES } from "../../src/app-api/device.js";
import { stmt } from "../../src/db/port.js";
import { createPkcePair } from "../../src/oauth/pkce.js";
import { CONTENT_SECURITY_POLICY, toAppPolicy } from "../../src/web/csp.js";
import { ACCOUNT_PATH } from "../../src/web/layout.js";
import { DISCONNECT_PHONE_PATH } from "../../src/web/routes/app-connect.js";
import {
  CONFIRM_PATH,
  SIGN_IN_PATH,
  SIGN_OUT_ALL_PATH,
  SIGN_OUT_PATH,
} from "../../src/web/routes/auth.js";
import { SIGN_OUT_ELSEWHERE_PATH } from "../../src/web/routes/sessions.js";
import { sessionCookie } from "../../src/web/session.js";
import { addAccount, type Browser, browser, home, post } from "../property/one-browser.js";

// Connecting a phone (DESIGN §10 rc74): the page that says what it will be able to do, the code
// that goes to the app and nowhere else, its exchange for a key, and Disconnect.

const NOW = "2027-01-04T10:00:00.000Z";
const path = (q: Record<string, string>) => `/app/connect?${new URLSearchParams(q)}`;
const json = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});
const codeIn = (res: Response) =>
  /^whendowe(?:-dev)?:\/\/connected\?code=([A-Za-z0-9_-]{43})$/.exec(
    res.headers.get("location") ?? "",
  )?.[1] ?? "";

const logs = (["log", "info", "warn", "error", "debug"] as const).map((m) => ({ m, lines: [""] }));
beforeEach(() => {
  for (const l of logs) {
    l.lines = [];
    vi.spyOn(console, l.m).mockImplementation((...args: unknown[]) => {
      l.lines.push(args.map(String).join(" "));
    });
  }
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const l of logs) expect(l.lines).toEqual([]);
});

async function signedIn(clock = { now: NOW }, appTestBuilds = false) {
  const b = await browser({ now: () => clock.now, appTestBuilds });
  await addAccount(b, "ann@example.org");
  return { b, csrf: (await home(b)).csrf };
}

const phones = async (b: Browser) =>
  (await b.storage.query(stmt("SELECT id, name, person_id FROM app_device"))).length;

it("says what the phone will be able to do, for whom, and makes nothing", async () => {
  const { b } = await signedIn();
  const { challenge } = await createPkcePair();
  const before = b.writes;
  const res = await b.request(path({ challenge, name: "Pixel 9" }));
  expect(res.status).toBe(200);
  const text = await res.text();
  expect(text).toContain("<h1>Connect this phone?</h1>");
  expect(text).toContain('value="Pixel 9"');
  expect(text).toContain("events of <strong>ann@example.org</strong>");
  expect(b.writes).toBe(before);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  const policy = toAppPolicy(["release"]);
  // The form's answer is a redirect into the app, which form-action must allow, in the header
  // and in the page alike; every other page's policy stays as it was.
  expect(res.headers.get("content-security-policy")).toBe(policy.header);
  expect(text).toContain(`content="${policy.meta.replaceAll("'", "&#39;")}"`);
  expect(policy.header).toMatch(/form-action [^;]* whendowe:;/);
  expect(CONTENT_SECURITY_POLICY).not.toContain("whendowe");
});

it("signed out, it asks to sign in, and comes back with what the app asked", async () => {
  const b = await browser({ now: () => NOW, appTestBuilds: true });
  const { challenge } = await createPkcePair();
  const asked = path({ challenge, name: "Ann's Pixel 9", build: "dev" });
  const to = (await b.request(asked)).headers.get("location") ?? "";
  expect(to.startsWith(`${SIGN_IN_PATH}?next=`)).toBe(true);
  const next = new URL(to, "https://x.example").searchParams.get("next") ?? "";
  await b.request(SIGN_IN_PATH, post({ email: "ann@example.org", next }));
  const link = new URL(/https?:\/\/\S+/.exec(b.sent.at(-1)?.text ?? "")?.[0] ?? "");
  const landed = await b.request(CONFIRM_PATH, post({ t: link.searchParams.get("t") ?? "" }));
  const page = await (await b.request(landed.headers.get("location") ?? "")).text();
  expect(page).toContain('value="Ann&#39;s Pixel 9"');
  expect(page).toContain('name="build" value="dev"');
  // A name too long to go along is left out, never the rest.
  const long = await b.another().request(path({ challenge, name: "📱".repeat(60) }));
  const short = new URL(long.headers.get("location") ?? "", "https://x.example").searchParams;
  expect(short.get("next")).toBe(`/app/connect?challenge=${challenge}&build=release`);
});

it("a request that isn't the app's makes nothing; a hostile name is only text", async () => {
  const { b, csrf } = await signedIn();
  const { challenge } = await createPkcePair();
  for (const q of [
    {},
    { challenge: "short" },
    { challenge: `${challenge}x` },
    { challenge, build: "https://evil.example" },
    { challenge, build: "constructor" },
    { challenge, build: "dev" },
  ] as Record<string, string>[]) {
    expect((await b.request(path(q))).status).toBe(400);
    expect((await b.request("/app/connect", post({ csrf, ...q }))).status).toBe(400);
  }
  expect((await b.request("/app/connect", post({ csrf: "no", challenge }))).status).toBe(403);
  expect(await phones(b)).toBe(0);

  const name = `"><script>alert(1)</script>`;
  const page = await (await b.request(path({ challenge, name }))).text();
  expect(page).not.toContain("<script>alert");
  const { verifier } = await connect(b, csrf, name);
  expect(verifier).not.toBe("");
  const account = await (await b.request(ACCOUNT_PATH)).text();
  expect(account).toContain("&lt;script&gt;alert(1)");
  expect(account).not.toContain("<script>alert");
});

/** The WhenDoWe app on a phone, signed in as Ann by Continue in the app (`via` app). */
async function appOn(b: Browser) {
  const { csrf } = await home(b);
  const { verifier, challenge } = await createPkcePair();
  const res = await b.request(CONTINUE_PATH, post({ csrf, challenge, build: "release" }));
  const code = /code=([A-Za-z0-9_-]{43})$/.exec(res.headers.get("location") ?? "")?.[1] ?? "";
  const app = b.another();
  expect((await app.request(SESSION_PATH, json({ code, verifier }))).status).toBe(200);
  return app;
}

it("signing the app out disconnects its phone, and no other; elsewhere leaves phones alone", async () => {
  const clock = { now: NOW };
  const { b } = await signedIn(clock);
  const names = async () => {
    const [row] = await b.storage.query(
      stmt("SELECT id FROM person WHERE email = ?", "ann@example.org"),
    );
    return (await listPhones(b.storage, String(row?.id), clock.now)).map((p) => p.name).sort();
  };
  const works = async (key: string) =>
    (await b.another().request(APP_EVENTS_PATH, { headers: { authorization: `Bearer ${key}` } }))
      .status === 200;
  const phone = async (name: string) => {
    const app = await appOn(b);
    return { app, key: (await connect(app, (await home(app)).csrf, name)).key };
  };
  const signOut = async (from: Browser, path = SIGN_OUT_PATH) =>
    from.request(path, post({ csrf: (await home(from)).csrf }));

  const one = await phone("One");
  const two = await phone("Two");
  const three = await phone("Three");
  // Another browser signing out is not a phone's business.
  const laptop = b.another();
  await addAccount(laptop, "ann@example.org");
  await signOut(laptop);
  expect(await names()).toEqual(["One", "Three", "Two"]);

  await signOut(one.app);
  expect(await names()).toEqual(["Three", "Two"]);
  expect([await works(one.key), await works(two.key)]).toEqual([false, true]);
  await signOut(two.app, SIGN_OUT_ALL_PATH);
  expect(await names()).toEqual(["Three"]);

  // From the account page, Sign out beside the app's own sign-in does the same.
  const { sessionId } = (await listed(b))[0] ?? { sessionId: "" };
  await b.request(
    SIGN_OUT_ELSEWHERE_PATH,
    post({ csrf: (await home(b)).csrf, session: sessionId }),
  );
  expect(await names()).toEqual([]);
  expect(await works(three.key)).toBe(false);
});

it("a phone stays its app's when the app signs in again, also after the first sign-in ran out", async () => {
  const clock = { now: NOW };
  const { b } = await signedIn(clock);
  const app = await appOn(b);
  await connect(app, (await home(app)).csrf);
  // Again while signed in: the new sign-in stands in for the old.
  await addAccount(app, "ann@example.org");
  expect(await phones(b)).toBe(1);
  await app.request(SIGN_OUT_PATH, post({ csrf: (await home(app)).csrf }));
  expect(await phones(b)).toBe(0);

  const later = await appOn(b);
  await connect(later, (await home(later)).csrf);
  clock.now = "2027-02-10T10:00:00.000Z"; // past the 30 days a sign-in lasts
  await addAccount(b, "ann@example.org");
  const again = await appOn(b);
  expect(await phones(b)).toBe(1);
  await again.request(SIGN_OUT_PATH, post({ csrf: (await home(again)).csrf }));
  expect(await phones(b)).toBe(0);
});

/** Ann's sign-ins made in the app, as the account page offers to end them. */
const listed = async (b: Browser) =>
  (
    await b.storage.query(
      stmt("SELECT id FROM session WHERE via = 'app' AND revoked_at IS NULL ORDER BY created_at"),
    )
  ).map((r) => ({ sessionId: String(r.id) }));

async function connect(b: Browser, csrf: string, name = "Pixel 9", build = "release") {
  const { verifier, challenge } = await createPkcePair();
  const res = await b.request("/app/connect", post({ csrf, challenge, name, build }));
  expect(res.status).toBe(303);
  const code = codeIn(res);
  const got = await b.another().request(KEY_PATH, json({ code, verifier }));
  expect(got.status).toBe(200);
  expect(got.headers.get("cache-control")).toBe("private, no-store");
  expect(got.headers.get("set-cookie")).toBeNull();
  return { code, verifier, ...keyResponseSchema.parse(await got.json()), res };
}

it("hands the code to the build that asked, and the code gives a key once", async () => {
  const clock = { now: NOW };
  const { b, csrf } = await signedIn(clock, true);
  const first = await connect(b, csrf);
  expect(first.res.headers.get("location")?.startsWith(`${APP_LINKS.release}?`)).toBe(true);
  const dev = await connect(b, csrf, "Test", "dev");
  expect(dev.res.headers.get("location")?.startsWith(`${APP_LINKS.dev}?`)).toBe(true);

  const refused = async (body: unknown) => {
    const res = await b.request(KEY_PATH, json(body));
    return [res.status, await res.json()];
  };
  const replay = { code: first.code, verifier: first.verifier };
  expect(await refused(replay)).toEqual([400, { error: "code" }]);
  const { verifier, challenge } = await createPkcePair();
  const code = codeIn(await b.request("/app/connect", post({ csrf, challenge })));
  expect(await refused({ code, verifier: first.verifier })).toEqual([400, { error: "code" }]);
  clock.now = "2027-01-04T10:02:00.000Z";
  expect(await refused({ code, verifier })).toEqual([400, { error: "code" }]);
  for (const body of [{}, null, { code }, { code: "x", verifier }, { code, verifier: "short" }])
    expect(await refused(body)).toEqual([422, { error: "body" }]);
  const junk = await b.request(KEY_PATH, { method: "POST", body: "{" });
  expect([junk.status, await junk.json()]).toEqual([422, { error: "body" }]);
  const big = await b.request(KEY_PATH, json({ code, verifier, more: "x".repeat(5000) }));
  expect([big.status, await big.json()]).toEqual([413, { error: "too_large" }]);
});

it("a key opens no page and no other route", async () => {
  const { b, csrf } = await signedIn();
  const { key } = await connect(b, csrf);
  const phone = b.another();
  const auth = { authorization: `Bearer ${key}` };
  for (const at of [ACCOUNT_PATH, "/events/new", "/groups", "/account/export", "/save"]) {
    const page = await phone.request(at, { headers: auth });
    expect(await page.text()).not.toContain("ann@example.org");
  }
  const account = await phone.request(ACCOUNT_PATH, { headers: auth });
  expect(account.headers.get("location")).toContain(SIGN_IN_PATH);
  const cookie = await phone.request(ACCOUNT_PATH, {
    headers: { cookie: `${sessionCookie(true)}=${key}` },
  });
  expect(cookie.headers.get("location")).toContain(SIGN_IN_PATH);
  expect(
    (await phone.request("/busy?from=2027-01-01&to=2027-01-02", { headers: auth })).status,
  ).toBe(401);
});

it("the account page lists connected phones, only its own, and Disconnect takes one away", async () => {
  const { b, csrf } = await signedIn();
  expect(await (await b.request(ACCOUNT_PATH)).text()).not.toContain("Connected phones");
  await connect(b, csrf);
  const [own] = await b.storage.query(stmt("SELECT id, person_id FROM app_device"));
  const id = String(own?.id);
  const page = await (await b.request(ACCOUNT_PATH)).text();
  expect(page).toContain("<strong>Pixel 9</strong> · since 2027-01-04, last used 2027-01-04");

  const bob = b.another();
  await addAccount(bob, "bob@example.org");
  const bobs = (await home(bob)).csrf;
  expect(await (await bob.request(ACCOUNT_PATH)).text()).not.toContain("Pixel 9");
  await bob.request(DISCONNECT_PHONE_PATH, post({ csrf: bobs, phone: id }));
  expect(await phones(b)).toBe(1);
  expect((await b.request(DISCONNECT_PHONE_PATH, post({ phone: id }))).status).toBe(403);
  expect((await b.request(DISCONNECT_PHONE_PATH)).status).toBe(404);
  expect(await phones(b)).toBe(1);
  await b.request(DISCONNECT_PHONE_PATH, post({ csrf, phone: id }));
  expect(await phones(b)).toBe(0);
});

it("an account with as many as it may have is told so", async () => {
  const { b, csrf } = await signedIn();
  for (let i = 0; i < MAX_PHONES; i += 1) await connect(b, csrf);
  const { challenge } = await createPkcePair();
  const res = await b.request("/app/connect", post({ csrf, challenge }));
  expect(res.status).toBe(409);
  const [row] = await b.storage.query(stmt("SELECT person_id FROM app_device LIMIT 1"));
  expect(await listPhones(b.storage, String(row?.person_id), NOW)).toHaveLength(MAX_PHONES);
});

it("lets a test build in only where the instance says so, and its link into no other policy", async () => {
  const { b, csrf } = await signedIn(undefined, true);
  const { challenge } = await createPkcePair();
  for (const at of ["/app/connect", "/app/continue"]) {
    const res = await b.request(`${at}?challenge=${challenge}&build=dev`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-security-policy")).toMatch(/ whendowe: whendowe-dev:;/);
    const other = await signedIn();
    const refused = await other.b.request(`${at}?challenge=${challenge}&build=dev`);
    expect(refused.status).toBe(400);
    expect(refused.headers.get("content-security-policy")).toBe(CONTENT_SECURITY_POLICY);
    const forced = await other.b.request(at, post({ csrf: other.csrf, challenge, build: "dev" }));
    expect([forced.status, forced.headers.get("location")]).toEqual([400, null]);
    const released = await other.b.request(`${at}?challenge=${challenge}`);
    expect(released.headers.get("content-security-policy")).not.toContain("whendowe-dev");
  }
  expect((await connect(b, csrf, "Test", "dev")).res.status).toBe(303);
});

it("the key comes with a mark of the account: the same again, another's its own, and saying nothing", async () => {
  const { b, csrf } = await signedIn();
  const first = await connect(b, csrf);
  const again = await connect(b, csrf);
  expect(again.account).toBe(first.account);
  expect(again.key).not.toBe(first.key);
  const bob = b.another();
  await addAccount(bob, "bob@example.org");
  expect((await connect(bob, (await home(bob)).csrf)).account).not.toBe(first.account);
  const elsewhere = await signedIn();
  expect((await connect(elsewhere.b, elsewhere.csrf)).account).not.toBe(first.account);
  const [row] = await b.storage.query(stmt("SELECT person_id FROM app_device LIMIT 1"));
  expect(first.account).not.toContain(String(row?.person_id));
  // It opens nothing.
  const headers = { authorization: `Bearer ${first.account}` };
  expect((await b.request("/api/app/events", { headers })).status).toBe(401);
});
