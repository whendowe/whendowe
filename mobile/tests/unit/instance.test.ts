// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test } from "vitest";
import { findInstance } from "../../src/instance";
import { type CalendarNow, calendarNow, NOTHING_KEPT, parseKept, toMend } from "../../src/kept";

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
    reminder: "hour",
    addAs: "yours",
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
    // No reminder, and a maybe, until it is chosen otherwise.
    reminder: "never",
    addAs: "maybe",
  });
});

const account = { account: "https://a.example 1", id: "1", ended: false };
const there = { ...NOTHING_KEPT, instance: "https://a.example", calendar: "7" };

test("a calendar is on only when it is there and an account is connected to it", () => {
  expect(calendarNow(NOTHING_KEPT, "off")).toBe("off");
  expect(calendarNow(there, "on")).toBe("unconnected");
  expect(calendarNow({ ...there, connection: account }, "on")).toBe("on");
  expect(calendarNow({ ...there, connection: { ...account, ended: true } }, "on")).toBe("ended");
  expect(calendarNow({ ...there, calendar: null, connection: account }, "off")).toBe("off");
});

test("what is kept counts, though the last look was before it", () => {
  // Just made and connected, and not looked at yet; and just removed.
  expect(calendarNow({ ...there, connection: account }, "off")).toBe("on");
  expect(calendarNow({ ...NOTHING_KEPT, connection: account }, "on")).toBe("off");
});

test("connected and yet not working is not on; Android's permission is mended first", () => {
  const connected = { ...there, connection: account };
  for (const seen of ["locked", "hidden", "failed"] as const)
    expect(calendarNow(connected, seen)).toBe(seen);
  expect(calendarNow(there, "locked")).toBe("locked");
  expect(calendarNow(there, "hidden")).toBe("unconnected");
});

test("one button mends what a press can, and nothing is offered when it works or is off", () => {
  const press = (now: CalendarNow) => toMend(now)?.press;
  expect(press("unconnected")).toBe("Connect");
  expect(press("ended")).toBe("Connect again");
  expect(press("locked")).toBe("Open Android's settings");
  for (const now of ["off", "hidden", "failed", "on"] as const) expect(toMend(now)).toBeNull();
});
