// SPDX-License-Identifier: AGPL-3.0-or-later
import { createClient } from "@libsql/client";
import { expect, it } from "vitest";
import { APP_SAVED_PATH, KEY_PATH, SESSION_PATH } from "../../src/app-api/contract.js";
import { createTokenCipher } from "../../src/crypto/tokens.js";
import { sqliteStoragePort } from "../../src/db/sqlite.js";
import { disabledMailPort } from "../../src/mail/port.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { type AskBody, findAskDraft, MAX_ASK_EMAILS, saveAskDraft } from "../../src/plans/ask.js";
import { MAX_OPTION_EVENTS, MAX_OPTIONS } from "../../src/plans/plan.js";
import { GOOGLE_HOOK_PATH } from "../../src/reconcile/watch.js";
import { createApp } from "../../src/web/app.js";
import { FORM_BODY_LIMIT } from "../../src/web/body-limit.js";
import { CODE_BODY_LIMIT, SAVED_BODY_LIMIT } from "../../src/web/routes/app-api.js";
import { ASK_PATH } from "../../src/web/routes/ask.js";
import { CONFIRM_PATH, SIGN_IN_PATH } from "../../src/web/routes/auth.js";
import { COVER_BODY_LIMIT, UPLOAD_BODY_LIMIT } from "../../src/web/routes/picture.js";
import { RESPOND_PATH, VOTE_PATH } from "../../src/web/routes/respond.js";
import { SHARE_PATH } from "../../src/web/routes/share.js";
import { loadMigrationSql } from "../conftest.js";
import { addAccount, browser, home, post } from "../property/one-browser.js";

// Every request has a limit on what it may send (src/web/body-limit.ts): the app's routes are
// walked, so a new one is here without being named, and none reads a body on and on. How it
// holds over a real connection is in body-limit-node.test.ts and tests/workers/worker-fetch.test.ts.

const NOW = "2101-12-01T09:00:00.000Z";
const CHUNK = 64 * 1024;

/** The routes with a limit of their own. One added with bodyLimit() is added here too. */
const OWN: Readonly<Record<string, number>> = {
  "/account/picture": UPLOAD_BODY_LIMIT,
  "/groups/:id/picture": UPLOAD_BODY_LIMIT,
  "/events/:id/picture": COVER_BODY_LIMIT,
  [KEY_PATH]: CODE_BODY_LIMIT,
  [SESSION_PATH]: CODE_BODY_LIMIT,
  [APP_SAVED_PATH]: SAVED_BODY_LIMIT,
  // More with an account, for its pictures (problem-added.test.ts); nobody is signed in here.
  "/problem": FORM_BODY_LIMIT,
  "/problem/:token/add": FORM_BODY_LIMIT,
};

/** The app with everything an instance can turn on, so that every route is there. */
async function wholeApp() {
  const client = createClient({ url: ":memory:" });
  for (const sql of await loadMigrationSql()) await client.executeMultiple(sql);
  const storage = sqliteStoragePort(client);
  const cipher = await createTokenCipher([{ id: 1, material: `${"A".repeat(43)}=` }], 1);
  return createApp({
    auth: {
      storage,
      mail: disabledMailPort,
      publicBaseUrl: "https://whendowe.example",
      secureCookies: true,
      now: () => NOW,
      feedCipher: cipher,
      appTestBuilds: true,
    },
    oauth: {
      storage,
      cipher,
      clientId: "c",
      clientSecret: "s",
      redirectUri: "https://whendowe.example/oauth/google/callback",
      now: () => NOW,
      secureCookies: true,
    },
    poke: () => Promise.resolve(),
    publicGet: () => Promise.reject(new Error("nothing is fetched here")),
  });
}

/** A body that never ends by itself, with no Content-Length, and how much of it was taken. */
function endless(path: string, headers: Record<string, string> = {}) {
  let taken = 0;
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        // Far past any limit it ends, so that a route without one fails here and doesn't hang.
        if (taken > 8 * 1024 * 1024) return controller.close();
        taken += CHUNK;
        controller.enqueue(new Uint8Array(CHUNK).fill(97));
      },
    },
    { highWaterMark: 0 },
  );
  const request = new Request(`https://whendowe.example${path}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
    body,
    duplex: "half",
  });
  return { request, taken: () => taken };
}

it("no route reads a body past its limit, and a form's says so on a page with a way back", async () => {
  const app = await wholeApp();
  const patterns = new Set(
    app.routes.filter((r) => r.method !== "GET" && r.method !== "HEAD").map((r) => r.path),
  );
  // It walks what is there: the forms anyone can send, and those of each optional part.
  for (const path of [SIGN_IN_PATH, SHARE_PATH, RESPOND_PATH, VOTE_PATH, GOOGLE_HOOK_PATH])
    expect(patterns).toContain(path);
  for (const path of Object.keys(OWN)) expect(patterns).toContain(path);
  expect(patterns.size).toBeGreaterThan(100);

  for (const pattern of patterns) {
    const sent = endless(pattern.replace(/:\w+/g, "x").replaceAll("*", "x"));
    const res = await app.fetch(sent.request);
    const own = OWN[pattern];
    expect(sent.taken(), pattern).toBeLessThanOrEqual((own ?? FORM_BODY_LIMIT) + CHUNK);
    if (own !== undefined) continue;
    expect(res.status, pattern).toBe(413);
    const page = await res.text();
    expect(page, pattern).toContain("<h1>That was too long to send</h1>");
    expect(page).toContain('<a href="/">Home</a>');
    expect(res.headers.get("content-security-policy")).not.toBeNull();
  }
});

it("counts the bytes, whatever Content-Length says", async () => {
  const app = await wholeApp();
  for (const length of ["5", "nonsense", "-1"]) {
    const sent = endless(SIGN_IN_PATH, { "content-length": length });
    expect((await app.fetch(sent.request)).status, length).toBe(413);
    expect(sent.taken()).toBeLessThanOrEqual(FORM_BODY_LIMIT + CHUNK);
    // The same for a limit of a route's own.
    const code = endless(KEY_PATH, { "content-length": length });
    expect((await app.fetch(code.request)).status, length).toBe(413);
    expect(code.taken()).toBe(CHUNK);
  }
  // One that says it is too long is refused with nothing read.
  const told = endless(SIGN_IN_PATH, { "content-length": String(FORM_BODY_LIMIT + 1) });
  expect((await app.fetch(told.request)).status).toBe(413);
  expect(told.taken()).toBe(0);
});

it("takes a form of exactly the limit, whole, and none a byte longer", async () => {
  const b = await browser({ now: () => NOW });
  await b.request(SIGN_IN_PATH, post({ email: "ann@example.org" }));
  const link = new URL(/https?:\/\/\S+/.exec(b.sent.at(-1)?.text ?? "")?.[0] ?? "");
  // The field that counts comes last, so it is only there if all of it arrived.
  const t = `&t=${encodeURIComponent(link.searchParams.get("t") ?? "")}`;
  const filled = (size: number) => ({
    ...post({}),
    body: `x=${"y".repeat(size - 2 - t.length)}${t}`,
  });
  expect((await b.request(CONFIRM_PATH, filled(FORM_BODY_LIMIT + 1))).status).toBe(413);
  expect((await b.request(CONFIRM_PATH, filled(FORM_BODY_LIMIT))).status).toBe(303);
  expect((await home(b)).active).toBe("ann@example.org");
});

/** What a browser sends for the page's Ask form, as its fields stand. */
function fieldsOf(page: string): URLSearchParams {
  const form = /<form method="post" action="[^"]*" id="ask">[\s\S]*?<\/form>/.exec(page)?.[0] ?? "";
  const fields = new URLSearchParams();
  for (const [tag] of form.matchAll(/<input\b[^>]*>/g)) {
    const name = / name="([^"]*)"/.exec(tag)?.[1];
    if (name !== undefined) fields.append(name, / value="([^"]*)"/.exec(tag)?.[1] ?? "");
  }
  for (const [, name = "", text = ""] of form.matchAll(
    /<textarea name="([^"]*)"[^>]*>([^<]*)<\/textarea>/g,
  ))
    fields.append(name, text);
  return fields;
}

it("takes the largest Ask form there can be, with room to spare", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "mara@example.org");
  const mara = await findOrCreatePerson(b.storage, "mara@example.org", { now: NOW });
  const start = await b.request(ASK_PATH, post({ csrf: (await home(b)).csrf }));
  const path = start.headers.get("location") ?? "";
  const id = path.split("/").at(-1) ?? "";

  // Every field at its limit, in characters that take nine bytes each once encoded.
  const long = (n: number) => "あ".repeat(n);
  const address = (who: string) => `${who.padEnd(320 - "@example.org".length, "a")}@example.org`;
  const emails = Array.from({ length: MAX_ASK_EMAILS }, (_, i) => address(`p${i}x`));
  const body: AskBody = {
    title: long(200),
    emoji: long(200),
    location: long(200),
    note: long(2000),
    tzid: "America/Argentina/ComodRivadavia",
    options: Array.from({ length: MAX_OPTIONS }, (_, i) =>
      Array.from({ length: MAX_OPTION_EVENTS }, (_, j) => ({
        allDay: false,
        startLocal: `2101-12-${String(i + 10)}T19:00`,
        endLocal: `2101-12-${String(i + 10)}T21:00`,
        sid: `s-${i}-${j}`,
        title: long(200),
      })),
    ),
    emails,
    names: Object.fromEntries(emails.map((e) => [e, long(40)])),
    people: [],
    defaults: { from: "19:00", hours: 2 },
  };
  expect(await saveAskDraft(b.storage, { id, authorId: mara.id, body, now: NOW })).toBe(true);

  const fields = fieldsOf(await (await b.request(path)).text());
  // As many addresses again pasted into the field, and one thing changed, to see it saved.
  fields.set("email", emails.map((e) => e.replace("p", "q")).join("\r\n"));
  fields.set("location", "Ann's");
  fields.set("act", "save");
  const sent = fields.toString();
  // Every one of the form's fields is in it, or the size measured would mean nothing.
  expect(sent.length).toBeGreaterThan(420_000);
  expect(sent.length * 1.5).toBeLessThan(FORM_BODY_LIMIT);

  const res = await b.request(path, { ...post({}), body: sent });
  expect(res.status).toBe(303);
  const kept = await findAskDraft(b.storage, { id, authorId: mara.id });
  expect(kept?.body).toEqual({ ...body, location: "Ann's" });
});
