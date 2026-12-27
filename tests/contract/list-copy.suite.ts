// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { StoragePort } from "../../src/db/port.js";
import { type MinuteWork, minutePass } from "../../src/minute.js";
import { copyList, type ListCopies } from "../../src/privacy/list-copy.js";
import { parseErasedList } from "../../src/privacy/restore.js";

// The hourly copy of the deletion list (DESIGN §10 rc79 Q2), on both deployments: a folder with
// SQLite, an R2 bucket with D1.

export interface CopiesUnderTest {
  readonly copies: ListCopies;
  readonly read: (name: string) => Promise<string>;
  /** Put a file there that no copy made. */
  readonly put: (name: string, text: string) => Promise<void>;
}

const deleted = (port: StoragePort, id: string) =>
  port.batch([
    {
      sql: "INSERT INTO erasure_ledger (kind, id, erased_at) VALUES ('event', ?, ?)",
      params: [id, "2101-11-01T10:00:00.000Z"],
    },
  ]);

export function runListCopyContract(
  makePort: () => Promise<StoragePort>,
  makeCopies: () => Promise<CopiesUnderTest>,
): void {
  describe("the deletion list's hourly copy", () => {
    it("is one file an hour, named by it, that erase-again can read", async () => {
      const port = await makePort();
      const { copies, read } = await makeCopies();
      await deleted(port, "copy-first");
      const made: string[] = [];
      for (let min = 0; min < 120; min++) {
        const at = new Date(Date.parse("2101-11-02T10:00:00.000Z") + min * 60_000).toISOString();
        if (await copyList(port, copies, at)) made.push(at);
      }
      expect(made).toEqual(["2101-11-02T10:20:00.000Z", "2101-11-02T11:20:00.000Z"]);
      expect([...(await copies.names())].sort()).toEqual([
        "erased-2101-11-02T10Z.json",
        "erased-2101-11-02T11Z.json",
      ]);
      const list = parseErasedList(await read("erased-2101-11-02T10Z.json"));
      expect(list?.taken_at).toBe("2101-11-02T10:20:00.000Z");
      expect(list?.erased.map((e) => e.id)).toContain("copy-first");
    });

    it("never writes over one that is there, however it is asked", async () => {
      const port = await makePort();
      const { copies, read, put } = await makeCopies();
      const name = "erased-2101-11-02T10Z.json";
      await put(name, "the good list");
      expect(await copyList(port, copies, "2101-11-02T10:25:00.000Z")).toBe(false);
      await copies.add(name, "an empty one");
      expect(await read(name)).toBe("the good list");
      expect(await copies.names()).toEqual([name]);
    });

    it("goes after a week, and nothing else there does", async () => {
      const port = await makePort();
      const { copies, put } = await makeCopies();
      const kept = [
        "backup.db",
        "erased.json",
        "erased-2101-10-01T10Z.json.old",
        "erased-2101-10-26T11Z.json",
        "erased-2150-01-01T00Z.json",
      ];
      for (const name of [...kept, "erased-2101-10-26T10Z.json", "erased-2101-09-01T00Z.json"])
        await put(name, "x");
      await copyList(port, copies, "2101-11-02T10:20:00.000Z");
      expect([...(await copies.names())].sort()).toEqual(
        [...kept, "erased-2101-11-02T10Z.json"].sort(),
      );
    });

    it("failing, it deletes none, is said by its kind, stops nothing, and is tried again", async () => {
      const port = await makePort();
      const { copies, put } = await makeCopies();
      await put("erased-2101-09-01T00Z.json", "x");
      const lines: string[] = [];
      const ran: string[] = [];
      const push = (line: string) => void lines.push(line);
      const never = () => Promise.reject(new Error("nothing was held"));
      const work = (listCopies?: ListCopies): MinuteWork => ({
        storage: port,
        runners: { vote_links: never, choose: never, google_notice: never, remind: never },
        calendars: undefined,
        mailReconnects: () => Promise.resolve({ sent: 0, failed: 0 }),
        pushTicks: () => {
          ran.push("push");
          return Promise.resolve();
        },
        publicGet: () => Promise.reject(new Error("nothing is followed")),
        out: { log: push, error: push },
        listCopies,
      });
      const full = { ...copies, add: () => Promise.reject(new TypeError("/secret/place")) };
      expect(await minutePass(work(full), "2101-11-02T10:20:00.000Z")).toEqual([
        "list_copy_failed",
      ]);
      expect(lines).toContain('{"reason":"list_copy_failed","error":"TypeError"}');
      expect(ran).toEqual(["push"]);
      expect(await copies.names()).toEqual(["erased-2101-09-01T00Z.json"]);
      expect(await minutePass(work(copies), "2101-11-02T10:21:00.000Z")).toEqual([]);
      expect(await copies.names()).toEqual(["erased-2101-11-02T10Z.json"]);
      // An instance with nowhere set.
      expect(await minutePass(work(), "2101-11-02T11:20:00.000Z")).toEqual([]);
    });
  });
}
