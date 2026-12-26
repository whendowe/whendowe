// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { type StoragePort, stmt } from "../../src/db/port.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import {
  calendarFacts,
  createReport,
  DAILY_PER_ACCOUNT,
  DAILY_WITHOUT_ACCOUNT,
  deleteReport,
  type Facts,
  findReport,
} from "../../src/people/problem.js";
import { type Added, changeAdded, findAdded } from "../../src/people/problem-added.js";
import { recentReports, reportById } from "../../src/people/problem-list.js";
import { hashToken } from "../../src/people/tokens.js";
import { eraseAccount } from "../../src/privacy/erasure.js";
import { exportPerson } from "../../src/privacy/export.js";
import { retentionPass } from "../../src/privacy/purge.js";

// Problem reports (DESIGN §10 rc77) on BOTH drivers. Tests in one file share a database: each
// uses people of its own, and only one reports without an account.

const T0 = "2027-01-04T10:00:00.000Z";
const FACTS: Facts = {
  page: "/event/:id",
  at: T0,
  code: "K7QM-2XRD",
  version: "abc1234",
  browser: "Firefox 146 on Android 16",
  calendar: null,
};

const person = async (port: StoragePort, name: string) =>
  (await findOrCreatePerson(port, `problem-${name}@example.org`, { now: T0 })).id;
const send = (port: StoragePort, personId: string | null, now = T0) =>
  createReport(port, { personId, words: "It broke.\r\nTwice.", facts: FACTS, now });
async function sent(port: StoragePort, personId: string | null, now = T0): Promise<string> {
  const token = await send(port, personId, now);
  if (token === null) throw new Error("expected a report");
  return token;
}

export function runProblemContract(makePort: () => Promise<StoragePort>): void {
  describe("a problem report (rc77)", () => {
    it("is found by its link alone, of which only the hash is kept", async () => {
      const port = await makePort();
      const ann = await person(port, "ann");
      const token = await sent(port, ann);
      expect(await findReport(port, token, T0)).toEqual({
        personId: ann,
        words: "It broke.\nTwice.",
        facts: FACTS,
        createdAt: T0,
        expiresAt: "2027-02-03T10:00:00.000Z",
      });
      expect(await findReport(port, `${token}x`, T0)).toBeNull();
      const rows = await port.query(stmt("SELECT * FROM problem_report WHERE person_id = ?", ann));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ token_hash: await hashToken(token), code: "K7QM-2XRD" });
      expect(JSON.stringify(rows)).not.toContain(token);
    });

    it("is in the operators' list, the latest first, and opens by id until its days are up", async () => {
      const port = await makePort();
      const ann = await person(port, "listed");
      // Later than any other test's, as they share a database.
      const [first, second] = ["2028-01-04T10:00:00.000Z", "2028-01-05T10:00:00.000Z"];
      await sent(port, ann, first);
      await sent(port, ann, second);
      const listed = await recentReports(port, second);
      expect(listed).toEqual([
        { id: listed[0]?.id, at: second, page: "/event/:id", code: "K7QM-2XRD" },
        { id: listed[1]?.id, at: first, page: "/event/:id", code: "K7QM-2XRD" },
      ]);
      const older = listed[1]?.id ?? "";
      expect(await reportById(port, older, second)).toMatchObject({
        facts: FACTS,
        createdAt: first,
      });
      expect(await reportById(port, "nobody", second)).toBeNull();
      const end = "2028-02-03T10:00:00.000Z";
      expect(await reportById(port, older, end)).toBeNull();
      expect((await recentReports(port, end)).map((r) => r.at)).toEqual([second]);
    });

    it("is deleted by its reporter only", async () => {
      const port = await makePort();
      const [ann, bob] = [await person(port, "mine"), await person(port, "other")];
      const token = await sent(port, ann);
      expect(await deleteReport(port, token, bob)).toBe(false);
      expect(await findReport(port, token, T0)).not.toBeNull();
      expect(await deleteReport(port, token, ann)).toBe(true);
      expect(await findReport(port, token, T0)).toBeNull();
    });

    it("is ten a day from one account, however many arrive at once", async () => {
      const port = await makePort();
      const [ann, bob] = [await person(port, "many"), await person(port, "few")];
      const all = await Promise.all(
        Array.from({ length: DAILY_PER_ACCOUNT + 3 }, () => send(port, ann)),
      );
      expect(all.filter((t) => t !== null)).toHaveLength(DAILY_PER_ACCOUNT);
      expect(await send(port, ann, "2027-01-04T23:59:59.999Z")).toBeNull();
      expect(await send(port, bob)).not.toBeNull();
      expect(await send(port, ann, "2027-01-05T00:00:00.000Z")).not.toBeNull();
    });

    it("is twenty a day from everyone without an account, apart from the accounts'", async () => {
      const port = await makePort();
      const all = await Promise.all(
        Array.from({ length: DAILY_WITHOUT_ACCOUNT + 2 }, () => send(port, null)),
      );
      expect(all.filter((t) => t !== null)).toHaveLength(DAILY_WITHOUT_ACCOUNT);
      expect(await send(port, await person(port, "apart"))).not.toBeNull();
    });

    it("ends after 30 days: first its link, then its row", async () => {
      const port = await makePort();
      const ann = await person(port, "expiry");
      const token = await sent(port, ann);
      const left = async () =>
        (await port.query(stmt("SELECT 1 FROM problem_report WHERE person_id = ?", ann))).length;
      const before = "2027-02-03T09:59:59.999Z";
      expect(await findReport(port, token, before)).not.toBeNull();
      await retentionPass(port, before);
      expect(await left()).toBe(1);
      const end = "2027-02-03T10:00:00.000Z";
      expect(await findReport(port, token, end)).toBeNull();
      await retentionPass(port, end);
      expect(await left()).toBe(0);
    });

    it("is in its reporter's export, without its link, and goes with the account", async () => {
      const port = await makePort();
      const [ann, bob] = [await person(port, "leaving"), await person(port, "staying")];
      const [hers, his] = [await sent(port, ann), await sent(port, bob)];
      const exported = await exportPerson(port, ann, T0);
      expect(exported.problems_you_reported).toEqual([
        {
          you_wrote: "It broke.\nTwice.",
          sent_with_it: {
            Page: "/event/:id",
            Time: "2027-01-04 10:00 UTC",
            Code: "K7QM-2XRD",
            "WhenDoWe version": "abc1234",
            Browser: "Firefox 146 on Android 16",
          },
          sent_at: T0,
          kept_until: "2027-02-03T10:00:00.000Z",
        },
      ]);
      expect(JSON.stringify(exported)).not.toContain(hers);
      await eraseAccount(port, ann, { now: T0 });
      expect(await findReport(port, hers, T0)).toBeNull();
      expect(await findReport(port, his, T0)).not.toBeNull();
    });

    it("reads the calendar sync as kinds and times, the last failure's too", async () => {
      const port = await makePort();
      const ann = await person(port, "sync");
      expect(await calendarFacts(port, ann)).toBeNull();
      await port.batch([
        stmt(
          `INSERT INTO calendar_connection (id, owner_id, provider, account_email, calendar_id,
             access_token_enc, refresh_token_enc, status, created_at, updated_at)
           VALUES ('problem-c', ?, 'google', 'ann@example.com', 'cal-1', 'x', 'x', 'active', ?, ?)`,
          ann,
          T0,
          T0,
        ),
      ]);
      expect(await calendarFacts(port, ann)).toEqual({
        status: "active",
        since: T0,
        failure: null,
      });
      const failures = [
        ["1", "2027-01-04T11:00:00.000Z", "NetworkError"],
        ["2", "2027-01-04T12:00:00.000Z", "event insert failed: HTTP 403 (Dinner with Mara)"],
      ] as const;
      for (const [n, at, error] of failures)
        await port.batch([
          stmt(
            `INSERT INTO canonical_event (id, origin, owner_id, title, start_local, end_local,
               all_day, created_at, updated_at)
             VALUES (?, 'user_edit', ?, 'Dinner with Mara', '2027-01-09', '2027-01-10', 1, ?, ?)`,
            `problem-e${n}`,
            ann,
            T0,
            T0,
          ),
          stmt(
            `INSERT INTO projection (id, canonical_event_id, calendar_connection_id, state,
               last_error, created_at, updated_at)
             VALUES (?, ?, 'problem-c', 'error', ?, ?, ?)`,
            `problem-p${n}`,
            `problem-e${n}`,
            error,
            T0,
            at,
          ),
        ]);
      expect(await calendarFacts(port, ann)).toEqual({
        status: "active",
        since: T0,
        failure: { kind: "HTTP 403", at: "2027-01-04T12:00:00.000Z" },
      });
    });
  });

  describe("what was added to it (rc77 B4)", () => {
    const added: Added = {
      page: "Dinner with Mara",
      about: "Event: Dinner",
      where: "2027-01-04 10:00 /",
    };
    const withMore = async (port: StoragePort, name: string) => {
      const personId = await person(port, name);
      const token = await createReport(port, {
        personId,
        words: "It broke.",
        facts: FACTS,
        added,
        now: T0,
      });
      if (token === null) throw new Error("expected a report");
      return { personId, token };
    };
    it("is kept with it, and its reporter alone adds to it and takes out of it", async () => {
      const port = await makePort();
      const { personId, token } = await withMore(port, "adds");
      const other = await person(port, "adds-not");
      const now = async () => findAdded(port, { token }, T0);
      expect(await now()).toEqual(added);
      expect(await changeAdded(port, token, other, { page: null }, T0)).toBe(false);
      expect(await now()).toEqual(added);
      expect(await changeAdded(port, token, personId, { page: null }, T0)).toBe(true);
      expect(await now()).toEqual({ about: added.about, where: added.where });
      expect(await changeAdded(port, token, personId, { page: "Again", where: null }, T0)).toBe(
        true,
      );
      expect(await now()).toEqual({ about: added.about, page: "Again" });
      // One sent with nothing added takes it too.
      const plain = await sent(port, personId);
      expect(await findAdded(port, { token: plain }, T0)).toEqual({});
      await changeAdded(port, plain, personId, { about: "Event: Later" }, T0);
      expect(await findAdded(port, { token: plain }, T0)).toEqual({
        about: "Event: Later",
      });
    });

    it("is never kept for someone without an account, who couldn't take it out", async () => {
      const port = await makePort();
      const input = {
        personId: null,
        words: "x",
        facts: FACTS,
        added,
        now: "2027-01-06T10:00:00Z",
      };
      const token = await createReport(port, input);
      expect(await findAdded(port, { token: token ?? "" }, input.now)).toEqual({});
    });

    it("is in its reporter's export, and gone once the report is past its days", async () => {
      const port = await makePort();
      const { personId, token } = await withMore(port, "exported");
      const exported = await exportPerson(port, personId, T0);
      expect(exported.problems_you_reported).toMatchObject([
        { you_added: { "What it is about": "Event: Dinner" } },
      ]);
      expect(JSON.stringify(exported)).not.toContain(token);
      expect(await findAdded(port, { token }, "2027-02-03T10:00:00.000Z")).toEqual({});
    });
  });
}
