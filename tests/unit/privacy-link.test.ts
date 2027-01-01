// SPDX-License-Identifier: AGPL-3.0-or-later
import { createClient } from "@libsql/client";
import { expect, it } from "vitest";
import { loadConfig } from "../../src/config.js";
import { sqliteStoragePort } from "../../src/db/sqlite.js";
import type { MailMessage } from "../../src/mail/port.js";
import { OPT_OUT_PATH } from "../../src/privacy/suppression.js";
import { createApp } from "../../src/web/app.js";
import { type AuthDeps, CONFIRM_PATH, SIGN_IN_PATH } from "../../src/web/routes/auth.js";
import { GROUPS_PATH } from "../../src/web/routes/groups.js";
import { VOTE_PATH } from "../../src/web/routes/respond.js";
import { loadMigrationSql } from "../conftest.js";

// An instance that says what it does with people's data (PRIVACY_URL) links it from every page and
// from every email somebody else caused; one that doesn't shows nothing in its place.

const URL_SET = "https://about.whendowe.example/privacy?a=1&b=2";
const LINK = `<a href="https://about.whendowe.example/privacy?a=1&amp;b=2">Privacy</a>`;

async function instance(privacyUrl?: string) {
  const client = createClient({ url: ":memory:" });
  for (const sql of await loadMigrationSql()) await client.executeMultiple(sql);
  const sent: MailMessage[] = [];
  const storage = { ...sqliteStoragePort(client) };
  const auth: AuthDeps = {
    storage,
    mail: {
      send: async (m) => {
        sent.push(m);
      },
    },
    publicBaseUrl: "https://whendowe.example",
    secureCookies: true,
    now: () => "2101-11-20T10:00:00.000Z",
    ...(privacyUrl === undefined ? {} : { privacyUrl }),
  };
  return { app: createApp({ auth }), sent, storage };
}

/** Home, signing in, an answer link and a stop link that are no good, and a page that isn't there. */
const PAGES = ["/", SIGN_IN_PATH, `${VOTE_PATH}?t=gone`, `${OPT_OUT_PATH}?t=gone`, "/nowhere"];

/** As a browser asks; anything else gets a line of text where a page is missing or fails. */
const BROWSER = { headers: { accept: "text/html" } };

it("every page ends with the privacy link, once, where the instance has one", async () => {
  const { app } = await instance(URL_SET);
  for (const path of PAGES) {
    const page = await (await app.request(path, BROWSER)).text();
    expect(page.split(LINK).length - 1, path).toBe(1);
    expect(page.slice(page.indexOf(LINK)), path).toMatch(
      /^<a [^>]*>Privacy<\/a><\/footer>\s*<\/body>/,
    );
  }
});

it("so does a page that failed", async () => {
  const { app, storage } = await instance(URL_SET);
  storage.query = () => Promise.reject(new Error("down"));
  const res = await app.request(`${VOTE_PATH}?t=any`, BROWSER);
  expect(res.status).toBe(500);
  expect(await res.text()).toContain(LINK);
});

it("no page mentions one where the instance has none", async () => {
  const { app } = await instance();
  for (const path of PAGES)
    expect(await (await app.request(path, BROWSER)).text(), path).not.toContain(">Privacy</a>");
});

it("what isn't a page is left alone", async () => {
  const { app } = await instance(URL_SET);
  const plain = await instance();
  for (const path of ["/healthz", "/manifest.webmanifest"]) {
    const res = await app.request(path);
    expect(await res.text(), path).toBe(await (await plain.app.request(path)).text());
  }
});

it("PRIVACY_URL is an http(s) link or nothing", () => {
  expect(loadConfig({ PRIVACY_URL: URL_SET }).PRIVACY_URL).toBe(URL_SET);
  expect(loadConfig({}).PRIVACY_URL).toBeUndefined();
  for (const bad of ["javascript:alert(1)", "example.org/privacy"])
    expect(() => loadConfig({ PRIVACY_URL: bad }), bad).toThrow();
});

const post = (fields: Record<string, string>, cookie = ""): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded", cookie },
  body: new URLSearchParams(fields).toString(),
});

/** The sign-in email somebody asked for, and the invitation they then caused. */
async function twoEmails(privacyUrl?: string) {
  const { app, sent } = await instance(privacyUrl);
  await app.request(SIGN_IN_PATH, post({ email: "dm@example.org" }));
  const t = /[?&]t=([^&\s]+)/.exec(sent[0]?.text ?? "")?.[1] ?? "";
  const res = await app.request(CONFIRM_PATH, post({ t }));
  const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  const home = await (await app.request("/", { headers: { cookie } })).text();
  const csrf = /name="csrf" value="([^"]+)"/.exec(home)?.[1] ?? "";
  const made = await app.request(GROUPS_PATH, post({ csrf, name: "Table" }, cookie));
  await app.request(
    `${made.headers.get("location")}/invites`,
    post({ csrf, email: "ana@example.org", editTier: "view", visibility: "FULL" }, cookie),
  );
  expect(sent.map((m) => m.to)).toEqual(["dm@example.org", "ana@example.org"]);
  return sent.map((m) => m.text);
}

it("an email somebody else caused names the page; one you asked for doesn't", async () => {
  const [own, caused] = await twoEmails(URL_SET);
  expect(caused?.split("\n").at(-1)).toBe(`What we do with your data: ${URL_SET}`);
  expect(own).not.toContain(URL_SET);
  const [, without] = await twoEmails();
  expect(without).not.toContain("What we do with your data");
});
