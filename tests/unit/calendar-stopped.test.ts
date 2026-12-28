// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { stmt } from "../../src/db/port.js";
import { createEvent } from "../../src/events/event.js";
import { calendarFacts, factLines } from "../../src/people/problem.js";
import { reconnectMailer } from "../../src/web/app.js";
import { ACCOUNT_PATH, EVENTS_PATH } from "../../src/web/layout.js";
import { CALLBACK_PATH, CONNECT_PATH, DISCONNECT_PATH } from "../../src/web/routes/oauth.js";
import { form, harness, NOW } from "./google-harness.js";

// What people see once trying again has ended (DESIGN §10 *Restoring, and a calendar that can't
// be reached*, rc79 Q3): a calendar nothing worked with for three days, and an event Google
// refused for one. The limits themselves are the tick's (tests/contract/push-tick.suite.ts).

const THREE_DAYS_AGO = "2101-09-28T10:00:00.000Z";
const DAY_AGO = "2101-09-30T10:00:00.000Z";
const BANNER =
  "<strong>WhenDoWe couldn't reach your Google calendar for three days and stopped trying, so your events aren't getting there.</strong>";

async function stopped() {
  const h = await harness();
  await h.connect();
  await h.storage.batch([
    stmt(
      "UPDATE calendar_connection SET status = 'auth_error', failing_since = ?, failed_at = ?",
      THREE_DAYS_AGO,
      NOW,
    ),
  ]);
  const [ann] = await h.storage.query(
    stmt("SELECT id FROM person WHERE email = 'ann@example.org'"),
  );
  return { ...h, annId: String(ann?.id) };
}

it("every page says the calendar couldn't be reached, not that Google refused, and offers Reconnect", async () => {
  const h = await stopped();
  for (const path of ["/", ACCOUNT_PATH]) {
    const text = await h.page(path);
    expect(text, path).toContain(BANNER);
    expect(text, path).toContain(">Reconnect Google Calendar</button>");
    expect(text, path).not.toContain("Google stopped accepting");
  }
  expect(await h.page(ACCOUNT_PATH)).toContain(
    "WhenDoWe couldn't reach the Google calendar of <strong>ann@example.com</strong> for three days and stopped trying.",
  );
});

it("one email says so", async () => {
  const h = await stopped();
  const before = h.sent.length;
  const pass = reconnectMailer(h.auth);
  expect(await pass(NOW)).toEqual({ sent: 1, failed: 0 });
  expect(await pass(NOW)).toEqual({ sent: 0, failed: 0 });
  expect(h.sent.slice(before).map((m) => m.text)).toEqual([
    `WhenDoWe couldn't reach the Google calendar of ann@example.com for three days, so it stopped trying. Your WhenDoWe events aren't reaching that calendar any more.

Reconnect it: http://localhost:8080/

If you removed WhenDoWe's access on purpose, you can disconnect it there instead.`,
  ]);
});

it("reconnecting starts afresh, for the calendar and for each event given up on", async () => {
  const h = await stopped();
  await h.copies(1);
  await h.storage.batch([
    stmt(
      "UPDATE projection SET failing_since = ?, failing_hash = 'h' WHERE id = 'pr-2'",
      THREE_DAYS_AGO,
    ),
  ]);
  const start = await h.app.request(CONNECT_PATH, form({ csrf: h.ann.csrf }, h.ann.cookie));
  const flow = (start.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  const state = new URL(start.headers.get("location") ?? "").searchParams.get("state") ?? "";
  await h.app.request(`${CALLBACK_PATH}?code=c&state=${encodeURIComponent(state)}`, {
    headers: { cookie: `${h.ann.cookie}; ${flow}` },
  });
  expect(
    await h.storage.query(
      stmt("SELECT status, failing_since, failed_at, retry_at FROM calendar_connection"),
    ),
  ).toEqual([{ status: "active", failing_since: null, failed_at: null, retry_at: null }]);
  expect(
    await h.storage.query(stmt("SELECT id FROM projection WHERE failing_since IS NOT NULL")),
  ).toEqual([]);
  expect(await h.page("/")).not.toContain(BANNER);
});

it("disconnecting it says why nothing can be removed, and works though its key can't be read", async () => {
  const h = await stopped();
  await h.copies(2);
  await h.storage.batch([stmt("UPDATE calendar_connection SET refresh_token_enc = 'x'")]);
  expect(await h.page(DISCONNECT_PATH)).toContain(
    "WhenDoWe couldn't reach your Google calendar for three days and stopped trying, so the 2 WhenDoWe events in your Google calendar can't be removed from here",
  );
  const done = await h.app.request(
    DISCONNECT_PATH,
    form({ csrf: h.ann.csrf, copies: "keep" }, h.ann.cookie),
  );
  expect(done.status).toBe(200);
  expect(await h.count("calendar_connection")).toBe(0);
});

it("a problem report says it wasn't refused", async () => {
  const h = await stopped();
  const calendar = await calendarFacts(h.storage, h.annId);
  expect(calendar?.status).toBe("unreached");
  const facts = { page: null, at: null, code: null, version: "v", browser: "b", calendar };
  expect(factLines(facts).map(([, said]) => said)).toContainEqual(
    expect.stringContaining("couldn't be reached for three days, stopped"),
  );
});

it("an event Google refused for a day says so on its page, to the person whose calendar it is", async () => {
  const h = await harness();
  await h.connect();
  const [ann] = await h.storage.query(
    stmt("SELECT id FROM person WHERE email = 'ann@example.org'"),
  );
  const { id } = await createEvent(h.storage, {
    creatorId: String(ann?.id),
    group: null,
    fields: {
      title: "Dinner",
      description: "",
      location: "",
      allDay: false,
      startLocal: "2101-11-21T18:00",
      endLocal: "2101-11-21T20:00",
      tzid: "Europe/Prague",
    },
    now: NOW,
  });
  const path = `${EVENTS_PATH}/${id}`;
  const failing = async (since: string, hash: string, providerId: string | null) => {
    await h.storage.batch([
      stmt("DELETE FROM projection"),
      stmt(
        `INSERT INTO projection (id, canonical_event_id, calendar_connection_id, provider_event_id,
           state, last_error, retry_at, failing_since, failing_hash, created_at, updated_at)
         SELECT 'p', ?, id, ?, 'error', 'HTTP 400', ?, ?, ?, ?, ? FROM calendar_connection`,
        id,
        providerId,
        NOW,
        since,
        hash,
        since,
        NOW,
      ),
    ]);
    return h.page(path);
  };
  expect(await h.page(path)).not.toContain("Google refused");
  expect(await failing("2101-09-30T10:00:00.001Z", "h", null)).not.toContain("Google refused");
  expect(await failing(DAY_AGO, "h", null)).toContain(
    "This isn't in your Google calendar: Google refused it for a day.",
  );
  expect(await failing(DAY_AGO, "h", "g-1")).toContain(
    "Your Google calendar shows this as it was before",
  );
  expect(await failing(DAY_AGO, "", "g-1")).toContain("This is still in your Google calendar");
  // Not while the calendar itself is stopped: every page says that instead.
  await h.storage.batch([stmt("UPDATE calendar_connection SET status = 'auth_error'")]);
  expect(await h.page(path)).not.toContain("Google refused");
});
