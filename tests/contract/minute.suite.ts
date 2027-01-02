// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { StoragePort } from "../../src/db/port.js";
import { type MinuteWork, minutePass } from "../../src/minute.js";
import { issueLoginToken } from "../../src/people/login.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { ERASURE_TRIES, eraseDue, requestDeletion } from "../../src/privacy/erasure.js";

// The scheduled pass (src/minute.ts) on BOTH drivers: what fails is said, by its kind alone,
// and stops nothing else — not the other pieces, nor the accounts behind it.

const T0 = "2101-11-01T10:00:00.000Z";
/** Past every deletion asked for at T0, and a retention minute. */
const DUE = "2101-11-09T10:07:00.000Z";
const SECRET = "mara@example.org token-abc";

/** The port, with every read that names one of `words`, in its SQL or parameters, failing. */
function failingOn(port: StoragePort, words: ReadonlySet<string>): StoragePort {
  return {
    query: (s) =>
      [...words].some((w) => s.sql.includes(w) || s.params.includes(w))
        ? Promise.reject(new TypeError(SECRET))
        : port.query(s),
    batch: (stmts) => port.batch(stmts),
  };
}

function minute(storage: StoragePort, over: Partial<MinuteWork> = {}) {
  const lines: string[] = [];
  const ran: string[] = [];
  const push = (line: string) => void lines.push(line);
  const never = () => Promise.reject(new Error("nothing was held"));
  const work: MinuteWork = {
    storage,
    runners: { vote_links: never, choose: never, google_notice: never, remind: never },
    calendars: undefined,
    mailReconnects: () => {
      ran.push("mail");
      return Promise.resolve({ sent: 0, failed: 0 });
    },
    pushTicks: () => {
      ran.push("push");
      return Promise.resolve();
    },
    publicGet: () => Promise.reject(new Error("nothing is followed")),
    out: { log: push, error: push },
    ...over,
  };
  return { work, ran, lines };
}

const there = async (port: StoragePort, id: string) =>
  (await port.query({ sql: "SELECT 1 FROM person WHERE id = ?", params: [id] })).length > 0;

export function runMinuteContract(makePort: () => Promise<StoragePort>): void {
  describe("the scheduled pass", () => {
    const leaving = async (port: StoragePort, who: string, asked = T0) => {
      const p = await findOrCreatePerson(port, `${who}@example.org`, { now: T0 });
      await requestDeletion(port, p.id, asked);
      return p.id;
    };

    it("each piece that fails is said by its kind, and the others still run", async () => {
      const port = await makePort();
      const ann = await leaving(port, "minute-ann");
      await issueLoginToken(port, "minute-late@example.org", { now: T0 });
      const m = minute(failingOn(port, new Set(["taken_at IS NULL AND due_at"])), {
        mailReconnects: () => Promise.reject(new Error(SECRET)),
        pushTicks: () => Promise.reject(new Error(SECRET)),
      });
      expect(await minutePass(m.work, DUE)).toEqual([
        "held_failed",
        "reconnect_mail_failed",
        "push_ticks_failed",
      ]);
      expect(await there(port, ann)).toBe(false);
      expect(m.lines).toContain('{"reason":"held_failed","error":"TypeError"}');
      expect(m.lines).toContain('{"reason":"push_ticks_failed","error":"Error"}');
      expect(m.lines).toContain('{"reason":"accounts_erased","count":1}');
      expect(m.lines.join("\n")).toContain('"reason":"retention_purged"');
      expect(m.lines.join("\n")).not.toContain(SECRET);
    });

    it("erasing, retention or followed calendars failing leaves mail and the push tick running", async () => {
      const port = await makePort();
      const words = new Set(["account_deletion", "login_token", "FROM followed_calendar WHERE id"]);
      const m = minute(failingOn(port, words));
      expect(await minutePass(m.work, DUE)).toEqual([
        "erasure_failed",
        "retention_failed", // the sweep of what has expired
        "retention_failed", // the people nothing uses: a sign-in link is one thing that holds them
        "following_failed",
      ]);
      expect(m.ran).toEqual(["mail", "push"]);
    });

    it("with nothing due, it says nothing", async () => {
      const m = minute(await makePort());
      await minutePass(m.work, DUE); // what other tests left
      m.lines.length = 0;
      expect(await minutePass(m.work, DUE)).toEqual([]);
      expect(m.lines).toEqual([]);
    });

    it("an account that can't be erased doesn't stop the next, and is said each time", async () => {
      const port = await makePort();
      const stuck = await leaving(port, "minute-stuck");
      const next = await leaving(port, "minute-next", "2101-11-01T11:00:00.000Z");
      const last = await leaving(port, "minute-last", "2101-11-01T12:00:00.000Z");
      const m = minute(failingOn(port, new Set([stuck])));
      const at = "2101-11-09T13:01:00.000Z";
      expect(await minutePass(m.work, at)).toEqual(["erasure_failed"]);
      expect([await there(port, next), await there(port, last)]).toEqual([false, true]);
      expect(await minutePass(m.work, at)).toEqual(["erasure_failed"]);
      expect([await there(port, last), await there(port, stuck)]).toEqual([false, true]);
      expect(m.lines.filter((l) => l.includes("erasure_failed"))).toEqual([
        '{"reason":"erasure_failed","error":"TypeError"}',
        '{"reason":"erasure_failed","error":"TypeError"}',
      ]);
      expect(m.lines.join("\n")).not.toContain(stuck);
      // Whatever stopped it is put right: erased like any other.
      expect(await eraseDue(port, { now: at })).toBe(1);
      expect(await there(port, stuck)).toBe(false);
    });

    it("more that always fail than one pass tries still leave the others a turn", async () => {
      const port = await makePort();
      const stuck = new Set<string>();
      for (let i = 0; i < ERASURE_TRIES + 2; i++) stuck.add(await leaving(port, `minute-many${i}`));
      const behind = await leaving(port, "minute-behind", "2101-11-01T11:00:00.000Z");
      const failing = failingOn(port, stuck);
      let failures = 0;
      for (let min = 0; min < 3; min++) {
        const before = failures;
        const now = new Date(Date.parse("2101-11-09T13:00:00.000Z") + min * 60_000).toISOString();
        await eraseDue(failing, {
          now,
          failed: () => {
            failures += 1;
          },
        });
        expect(failures - before).toBeLessThanOrEqual(ERASURE_TRIES);
      }
      expect(await there(port, behind)).toBe(false);
      while ((await eraseDue(port, { now: DUE })) > 0); // the rest, once they can be
      for (const id of stuck) expect(await there(port, id)).toBe(false);
    });

    it("with nobody to tell, the failure is thrown", async () => {
      const port = await makePort();
      const stuck = await leaving(port, "minute-thrown");
      await expect(eraseDue(failingOn(port, new Set([stuck])), { now: DUE })).rejects.toThrow();
      expect(await there(port, stuck)).toBe(true);
    });
  });
}
