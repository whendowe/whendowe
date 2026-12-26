// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from "node:crypto";
import { describe, expect, test } from "vitest";
import { base64url, codeIn, isConnectPage, startConnecting } from "../../src/connect";
import { connectQuerySchema } from "../../src/contract";
import { askKey, instanceOf } from "../../src/sync/api";
import { Ended } from "../../src/sync/run";

const CODE = "c".repeat(43);
const sha256 = async (text: string) => new Uint8Array(createHash("sha256").update(text).digest());

test("base64url is Node's, for every length and byte", () => {
  for (let n = 0; n < 70; n += 1) {
    const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 37 + n * 101) % 256);
    expect(base64url(bytes)).toBe(Buffer.from(bytes).toString("base64url"));
  }
});

test("connecting opens the instance's page with a challenge, and keeps the secret", async () => {
  const { verifier, page } = await startConnecting({
    origin: "https://a.example",
    phone: "Google Pixel 9 & co",
    build: "dev",
    randomBytes: (n) => new Uint8Array(n).fill(7),
    sha256,
  });
  const url = new URL(page);
  expect(url.origin + url.pathname).toBe("https://a.example/app/connect");
  expect(connectQuerySchema.parse(Object.fromEntries(url.searchParams))).toEqual({
    challenge: createHash("sha256").update(verifier).digest("base64url"),
    name: "Google Pixel 9 & co",
    build: "dev",
  });
  expect(page).not.toContain(verifier);
});

test("a code is taken from this build's own link, and from nothing else", () => {
  expect(codeIn(`whendowe-dev://connected?code=${CODE}`, "dev")).toBe(CODE);
  for (const link of [
    `whendowe://connected?code=${CODE}`,
    `whendowe-dev://signed-in?code=${CODE}`,
    `https://a.example/connected?code=${CODE}`,
    "whendowe-dev://connected?code=short",
    "whendowe-dev://connected",
  ])
    expect(codeIn(link, "dev")).toBeNull();
});

describe("the calls", () => {
  const answering = (status: number, body: unknown) => {
    const asked: { url: string; init: RequestInit | undefined }[] = [];
    const get: typeof fetch = async (url, init) => {
      asked.push({ url: String(url), init });
      return new Response(JSON.stringify(body), { status });
    };
    return { asked, get };
  };

  test("the code and its secret, for the key", async () => {
    const key = "k".repeat(43);
    const account = "a".repeat(43);
    const { asked, get } = answering(200, { key, account, more: 1 });
    expect(await askKey("https://a.example", CODE, "v".repeat(43), get)).toEqual({
      key,
      account,
    });
    expect(asked[0]?.url).toBe("https://a.example/api/app/key");
    expect(asked[0]?.init).toMatchObject({
      method: "POST",
      credentials: "omit",
      redirect: "error",
    });
  });

  test("the key goes in its header, never with a cookie, never after a redirect", async () => {
    const saved = [{ entryId: "3f1e7a52-9c0b-4d6e-8a41-5b7c2d9e0f13" }];
    const { asked, get } = answering(200, { events: [], saved });
    expect(await instanceOf("https://a.example", "K", get).events()).toEqual({
      events: [],
      saved,
    });
    expect(asked[0]?.init).toMatchObject({ credentials: "omit", redirect: "error" });
    expect(asked[0]?.init?.headers).toMatchObject({ Authorization: "Bearer K" });
  });

  test("401 is the end of the key; anything else is tried again", async () => {
    const events = (status: number, body: unknown) =>
      instanceOf("https://a.example", "K", answering(status, body).get).events();
    await expect(events(401, { error: "key" })).rejects.toBeInstanceOf(Ended);
    await expect(events(500, {})).rejects.not.toBeInstanceOf(Ended);
    // Something in between that wants a login of its own says nothing of the key.
    await expect(events(401, "Sign in to the network")).rejects.not.toBeInstanceOf(Ended);
    await expect(events(401, { error: "login" })).rejects.not.toBeInstanceOf(Ended);
    await expect(events(200, { events: "?" })).rejects.not.toBeInstanceOf(Ended);
  });
});

test("the page for connecting is known by its address, on this instance only", () => {
  const home = "https://a.example";
  expect(isConnectPage(`${home}/app/connect?challenge=x`, home)).toBe(true);
  expect(isConnectPage(`${home}/app/connect`, home)).toBe(true);
  expect(isConnectPage(`${home}/app/connected`, home)).toBe(false);
  expect(isConnectPage(`${home}/`, home)).toBe(false);
  expect(isConnectPage("https://b.example/app/connect", home)).toBe(false);
});
