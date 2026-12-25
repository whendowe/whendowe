// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test } from "vitest";
import { findInstance } from "../../src/instance";
import { mustConnect, NOTHING_KEPT, parseKept } from "../../src/kept";

const answering =
  (body: string, init: { status?: number; url?: string } = {}): typeof fetch =>
  async (asked) => {
    const answer = new Response(body, { status: init.status ?? 200 });
    Object.defineProperty(answer, "url", { value: init.url ?? String(asked) });
    return answer;
  };
const MANIFEST = JSON.stringify({ name: "WhenDoWe", id: "/" });

test("a WhenDoWe is known by its manifest", async () => {
  let asked = "";
  const get: typeof fetch = (url, init) => {
    asked = String(url);
    return answering(MANIFEST)(url, init);
  };
  expect(await findInstance("https://a.example", false, get)).toEqual({
    ok: true,
    origin: "https://a.example",
  });
  expect(asked).toBe("https://a.example/app.webmanifest");
});

test("an instance that has moved is kept at its new address, unless that is http", async () => {
  const at = (url: string) =>
    findInstance("https://a.example", false, answering(MANIFEST, { url }));
  expect(await at("https://b.example/app.webmanifest")).toEqual({
    ok: true,
    origin: "https://b.example",
  });
  expect(await at("http://b.example/app.webmanifest")).toEqual({ ok: false, why: "not-whendowe" });
});

test("anything else that answers isn't one", async () => {
  for (const get of [
    answering("<html>Sign in</html>"),
    answering(JSON.stringify({ name: "Another app" })),
    answering(MANIFEST, { status: 404 }),
  ])
    expect(await findInstance("https://a.example", false, get)).toEqual({
      ok: false,
      why: "not-whendowe",
    });
});

test("no answer is told apart", async () => {
  const get: typeof fetch = () => Promise.reject(new TypeError("Network request failed"));
  expect(await findInstance("https://a.example", false, get)).toEqual({
    ok: false,
    why: "no-answer",
  });
});

test("what is kept survives a round trip, and a file that is no good is nothing kept", () => {
  const kept = {
    instance: "https://a.example",
    calendar: "3",
    connection: { account: "https://a.example abc", id: "c1", ended: false },
    syncedAt: "2026-12-24T12:00:00.000Z",
  };
  expect(parseKept(JSON.stringify(kept))).toEqual(kept);
  for (const text of [null, "", "{", "[]", '{"instance":3}'])
    expect(parseKept(text)).toEqual(NOTHING_KEPT);
});

test("what the first builds kept, before there was anything to connect, is still read", () => {
  const before = { instance: "https://a.example", calendar: "3", readAt: null };
  expect(parseKept(JSON.stringify(before))).toEqual({
    instance: "https://a.example",
    calendar: "3",
    connection: null,
    syncedAt: null,
  });
});

test("a calendar that is on wants an account, and wants one again when its key has ended", () => {
  const account = { account: "https://a.example 1", id: "1", ended: false };
  const on = { ...NOTHING_KEPT, instance: "https://a.example", calendar: "7" };
  expect(mustConnect(NOTHING_KEPT)).toBe(false);
  expect(mustConnect(on)).toBe(true);
  expect(mustConnect({ ...on, connection: account })).toBe(false);
  expect(mustConnect({ ...on, connection: { ...account, ended: true } })).toBe(true);
  expect(mustConnect({ ...on, calendar: null, connection: account })).toBe(false);
});
