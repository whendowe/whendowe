// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  type AddedEvent,
  eventsResponseSchema,
  LIMITS,
  MAX_ENTRIES,
  savedResponseSchema,
} from "../../src/app-api/contract.js";
import { exchangeCode, issueCode, listPhones } from "../../src/app-api/device.js";
import { stmt } from "../../src/db/port.js";
import { createEvent } from "../../src/events/event.js";
import { MAX_DESCRIPTION, MAX_URL } from "../../src/following/saved.js";
import { createPkcePair } from "../../src/oauth/pkce.js";
import { requestDeletion } from "../../src/privacy/erasure.js";
import { DISCONNECT_PHONE_PATH } from "../../src/web/routes/app-connect.js";
import { WHATS_ON_VIEW } from "../../src/web/routes/whats-on.js";
import { sessionCookie } from "../../src/web/session.js";
import { addAccount, browser, home, post } from "../property/one-browser.js";

// The phone app's own part (DESIGN §10 rc74): a key and never a cookie, plain refusals, a list
// that answers 304, and nothing logged.

const NOW = "2027-01-04T10:00:00.000Z";
/** An entry's id, by a number: a UUID, as the contract has them. */
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const EVENTS = "/api/app/events";
const SAVED = "/api/app/saved";

const GIG: AddedEvent = {
  title: "Gig",
  location: "Club",
  description: null,
  url: null,
  allDay: false,
  startLocal: "2027-01-16T19:00",
  endLocal: "2027-01-16T22:00",
  tzid: "Europe/Prague",
};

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

async function phone(clock = { now: NOW }) {
  const b = await browser({ now: () => clock.now });
  await addAccount(b, "ann@example.org");
  const [row] = await b.storage.query(stmt("SELECT id FROM person"));
  const personId = String(row?.id);
  const { verifier, challenge } = await createPkcePair();
  const code = await issueCode(b.storage, { personId, name: "Pixel 9", challenge, now: NOW });
  const key = (await exchangeCode(b.storage, { code: code ?? "", verifier, now: NOW })) ?? "";
  // The phone itself: no cookie of its own.
  const app = b.another();
  const headers = { authorization: `Bearer ${key}` };
  const get = (more: Record<string, string> = {}) =>
    app.request(EVENTS, { headers: { ...headers, ...more } });
  const send = (body: unknown) =>
    app.request(SAVED, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  return { b, app, key, personId, get, send, clock };
}

const answer = async (res: Response) => [res.status, await res.json()];

it("needs a key: a cookie alone, a wrong key or another scheme is 401, and says only that", async () => {
  const { b, app, key } = await phone();
  const before = b.writes;
  for (const authorization of [
    undefined,
    "",
    "Bearer",
    `Bearer ${"A".repeat(43)}`,
    `Bearer ${key}x`,
    `Bearer ${key} ${key}`,
    `Basic ${key}`,
    key,
  ])
    for (const [who, path, method] of [
      [b, EVENTS, "GET"],
      [b, SAVED, "POST"],
      [app, EVENTS, "GET"],
      [app, SAVED, "POST"],
    ] as const) {
      const res = await who.request(path, {
        method,
        headers: authorization === undefined ? {} : { authorization },
        ...(method === "POST" ? { body: "not even json" } : {}),
      });
      expect(await answer(res), String(authorization)).toEqual([401, { error: "key" }]);
      expect(res.headers.get("www-authenticate")).toBe("Bearer");
      expect(res.headers.get("set-cookie")).toBeNull();
    }
  expect(b.writes).toBe(before);
  const csrf = (await home(b)).csrf;
  expect((await b.request(SAVED, post({ csrf }))).status).toBe(401);
});

it("a key in the query or a cookie is no key", async () => {
  const { app, key } = await phone();
  expect((await app.request(`${EVENTS}?access_token=${key}`)).status).toBe(401);
  expect(
    (await app.request(EVENTS, { headers: { cookie: `${sessionCookie(true)}=${key}` } })).status,
  ).toBe(401);
});

it("ends with Disconnect, and when the account's deletion is asked for", async () => {
  const one = await phone();
  expect((await one.get()).status).toBe(200);
  const [listed] = await listPhones(one.b.storage, one.personId, NOW);
  const { csrf } = await home(one.b);
  await one.b.request(DISCONNECT_PHONE_PATH, post({ csrf, phone: listed?.id ?? "" }));
  expect(await answer(await one.get())).toEqual([401, { error: "key" }]);
  expect((await one.send({ entries: [{ entryId: uid(1), event: GIG }] })).status).toBe(401);
  const two = await phone();
  await requestDeletion(two.b.storage, two.personId, NOW);
  expect((await two.get()).status).toBe(401);
});

it("the list writes nothing but the day's first use, and answers 304 until it changes", async () => {
  const { b, get, personId, clock } = await phone();
  const hostile = `<img src=x onerror=alert(1)>\r\nATTENDEE:"; '`;
  const made = await createEvent(b.storage, {
    creatorId: personId,
    group: null,
    fields: { ...GIG, title: hostile },
    now: NOW,
  });
  const before = b.writes;
  const res = await get();
  expect(res.headers.get("cache-control")).toBe("private, no-store");
  expect(res.headers.get("content-type")).toBe("application/json");
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  const body = eventsResponseSchema.parse(await res.json());
  expect(body.events).toMatchObject([
    { title: hostile, url: `https://whendowe.example/events/${made.id}` },
  ]);
  const etag = res.headers.get("etag") ?? "";
  for (const tag of [etag, `W/${etag}`, `"other", ${etag}`]) {
    const same = await get({ "if-none-match": tag });
    expect([same.status, await same.text(), same.headers.get("etag")]).toEqual([304, "", etag]);
  }
  expect(b.writes).toBe(before);
  clock.now = "2027-01-05T10:00:00.000Z";
  expect((await get({ "if-none-match": etag })).status).toBe(304);
  await get();
  expect(b.writes).toBe(before + 1);
  await b.storage.batch([stmt("UPDATE canonical_event SET title = 'Quiet' WHERE id = ?", made.id)]);
  expect((await get({ "if-none-match": etag })).status).toBe(200);
});

it("a stored event no phone could hold is left out, and costs neither the list nor the rest", async () => {
  const { b, get, personId } = await phone();
  const make = (title: string) =>
    createEvent(b.storage, {
      creatorId: personId,
      group: null,
      fields: { ...GIG, title },
      now: NOW,
    });
  await make("Gig");
  const until = await make("Until 9999");
  const odd = [
    ["+012000-01-01T10:00:00", "+012000-01-01T11:00:00", "UTC", null],
    ["+275760-09-13T23:00:00", "+275760-09-13T23:30:00", "America/New_York", null],
    ["2027-01-05T10:00:00", "2027-01-05T11:00:00", "+05:00", null],
    ["2027-01-05T10:00:00", "2027-01-05T11:00:00", "Mars/Base", null],
    ["2027-01-05T10:00:00", "2027-01-05T11:00:00", "UTC", "FREQ=HOURLY"],
  ] as const;
  const set = (id: string, [start, end, tzid, rrule]: readonly (string | null)[]) =>
    b.storage.batch([
      stmt(
        "UPDATE canonical_event SET start_local = ?, end_local = ?, tzid = ?, rrule = ? WHERE id = ?",
        start ?? null,
        end ?? null,
        tzid ?? null,
        rrule ?? null,
        id,
      ),
    ]);
  for (const times of odd) await set((await make("Odd")).id, times);
  await set(until.id, [
    "2101-01-01T10:00:00",
    "2101-01-01T11:00:00",
    "America/New_York",
    "FREQ=YEARLY;UNTIL=99991231T235959",
  ]);
  const res = await get();
  expect(res.status).toBe(200);
  const { events } = eventsResponseSchema.parse(await res.json());
  expect(events.map((e) => [e.title, e.rrule])).toEqual([
    ["Gig", null],
    ["Until 9999", "FREQ=YEARLY"],
  ]);
});

it("what the phone added is in What's on, as text, and in the list as standing", async () => {
  const { b, get, send } = await phone();
  const title = `<script>alert("x")</script>`;
  const res = await send({
    entries: [
      { entryId: uid(1), event: { ...GIG, title } },
      { entryId: uid(2), event: { ...GIG, title: "" } },
    ],
  });
  expect(res.status).toBe(200);
  expect(savedResponseSchema.parse(await res.json()).results).toEqual([
    { entryId: uid(1), result: "saved" },
    { entryId: uid(2), result: "refused", why: "invalid" },
  ]);
  expect(eventsResponseSchema.parse(await (await get()).json()).saved).toEqual([
    { entryId: uid(1) },
  ]);
  const page = await (await b.request(WHATS_ON_VIEW)).text();
  expect(page).toContain("&lt;script&gt;alert(&quot;x&quot;)");
  expect(page).not.toContain(title);
});

it("refuses a body that isn't one, too many or too long, whole and without its content", async () => {
  const { b, send } = await phone();
  const entry = (entryId: string) => ({ entryId, event: GIG });
  const many = Array.from({ length: MAX_ENTRIES + 1 }, (_, i) => entry(uid(i)));
  for (const body of ["{", "", "[]", {}, { entries: [] }, { entries: many }, { entries: [GIG] }])
    expect(await answer(await send(body))).toEqual([422, { error: "body" }]);
  for (const id of [
    "",
    "a b",
    "1",
    "e1",
    uid(1).slice(1),
    "00000000-0000-1000-8000-000000000001",
    "'; DROP TABLE app_entry",
  ])
    expect(await answer(await send({ entries: [entry(id)] }))).toEqual([422, { error: "body" }]);
  const long = { entries: [entry(uid(1))], more: "secret".repeat(200_000) };
  expect(await answer(await send(long))).toEqual([413, { error: "too_large" }]);
  expect(await b.storage.query(stmt("SELECT 1 FROM app_entry"))).toEqual([]);
  // The most the contract allows, in characters of three bytes, is taken.
  const event = {
    ...GIG,
    title: "あ".repeat(LIMITS.title),
    location: "あ".repeat(LIMITS.location),
    description: "あ".repeat(LIMITS.description),
    url: `https://x.example/${"u".repeat(LIMITS.url - 18)}`,
  };
  const full = Array.from({ length: MAX_ENTRIES }, (_, i) => ({
    entryId: uid(i),
    event: { ...event, url: i === 0 ? event.url : null },
  }));
  const taken = savedResponseSchema.parse(await (await send({ entries: full })).json());
  expect(taken.results.every((r) => r.result === "saved")).toBe(true);
});

it("the contract's limits are the save form's", () => {
  expect(LIMITS.url).toBe(MAX_URL);
  expect(LIMITS.description).toBe(MAX_DESCRIPTION);
});

it("any other address or method under it is a plain 404", async () => {
  const { app, b } = await phone();
  for (const [path, method] of [
    ["/api/app/nothing", "GET"],
    [EVENTS, "POST"],
    [SAVED, "GET"],
    ["/api/app/key", "GET"],
  ] as const) {
    const res = await app.request(path, { method });
    expect(await answer(res)).toEqual([404, { error: "not_found" }]);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  }
  expect((await b.request(EVENTS, { method: "OPTIONS" })).status).toBe(404);
});
