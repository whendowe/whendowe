// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { type StoragePort, stmt } from "../../src/db/port.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import {
  deleteNow,
  eraseAccount,
  keepAccount,
  peekDeletion,
  pendingDeletion,
  requestDeletion,
} from "../../src/privacy/erasure.js";
import { purge } from "../../src/privacy/purge.js";
import { eraseAgain, erasedList, parseErasedList } from "../../src/privacy/restore.js";

// Restoring a backup (DESIGN §10 rc21 *the backup tail*) on BOTH drivers: the restore takes
// the ledger back with everything else, and the list taken out before it deletes again what
// was deleted since.

const BACKUP = "2101-11-01T10:00:00.000Z";
const SINCE = "2101-11-02T10:00:00.000Z";
const RESTORED = "2101-11-03T10:00:00.000Z";

export function runRestoreContract(makePort: () => Promise<StoragePort>): void {
  describe("restoring a backup", () => {
    const person = (port: StoragePort, who: string) =>
      findOrCreatePerson(port, `${who}@example.org`, { now: BACKUP });
    const there = async (port: StoragePort, sql: string, id: string) =>
      (await port.query({ sql, params: [id] })).length > 0;

    const eventRow = (id: string, owner: string) =>
      stmt(
        `INSERT INTO canonical_event
           (id, revision, origin, owner_id, title, all_day, start_local, end_local, tzid,
            status, created_at, updated_at)
         VALUES (?, 1, 'user_edit', ?, 'Jam', 0, '2101-11-20T18:00', '2101-11-20T20:00',
                 'Europe/Prague', 'scheduled', ?, ?)`,
        id,
        owner,
        BACKUP,
        BACKUP,
      );

    it("deletes again what was deleted since, and keeps who was waiting as they were", async () => {
      const port = await makePort();
      const tom = await person(port, "rs-tom");
      const mara = await person(port, "rs-mara");
      const kim = await person(port, "rs-kim");
      const ann = await person(port, "rs-ann");
      const kimAsked = await requestDeletion(port, kim.id, BACKUP);
      const [kimRow] = await port.query(
        stmt("SELECT token_hash FROM account_deletion WHERE person_id = ?", kim.id),
      );
      await port.batch([
        stmt(
          `INSERT INTO calendar_connection (id, owner_id, provider, account_email, calendar_id,
             access_token_enc, refresh_token_enc, created_at, updated_at)
           VALUES ('rs-conn', ?, 'google', 'rs-mara@example.org', 'cal', 'x', 'x', ?, ?)`,
          mara.id,
          BACKUP,
          BACKUP,
        ),
        eventRow("rs-jam", mara.id),
      ]);

      // Since the backup: Tom deletes his account and Mara the event; Kim keeps her account,
      // Ann asks to delete hers, and Noa joins and asks too.
      await eraseAccount(port, tom.id, { now: SINCE });
      await purge(port, "event", "rs-jam", SINCE);
      expect(await keepAccount(port, kimAsked.token)).toBe(true);
      const annAsked = await requestDeletion(port, ann.id, SINCE, { copies: "keep" });
      const noa = await person(port, "rs-noa");
      await requestDeletion(port, noa.id, SINCE);

      const text = JSON.stringify(await erasedList(port, RESTORED));
      expect(text).not.toContain("@");
      expect(text).not.toContain("Jam");

      // The restore: all of that is undone, the ledger too. The event is back with its copy in
      // Mara's calendar, which went when the event did.
      await port.batch([
        stmt("DELETE FROM erasure_ledger"),
        stmt("DELETE FROM account_deletion"),
        stmt("DELETE FROM person WHERE id = ?", noa.id),
        stmt(
          "INSERT INTO person (id, email, created_at) VALUES (?, ?, ?)",
          tom.id,
          tom.email,
          BACKUP,
        ),
        eventRow("rs-jam", mara.id),
        stmt(
          `INSERT INTO projection (id, canonical_event_id, calendar_connection_id, state,
             created_at, updated_at)
           VALUES ('rs-copy', 'rs-jam', 'rs-conn', 'synced', ?, ?)`,
          BACKUP,
          BACKUP,
        ),
        stmt(
          `INSERT INTO account_deletion (person_id, requested_at, erase_after, token_hash)
           VALUES (?, ?, ?, ?)`,
          kim.id,
          BACKUP,
          kimAsked.eraseAfter,
          String(kimRow?.token_hash),
        ),
      ]);

      const list = parseErasedList(text);
      if (list === null) throw new Error("the list did not read back");
      expect(await eraseAgain(port, list, RESTORED)).toEqual({ erased: 2, waiting: 1 });
      expect(await there(port, "SELECT 1 FROM person WHERE id = ?", tom.id)).toBe(false);
      expect(await there(port, "SELECT 1 FROM canonical_event WHERE id = ?", "rs-jam")).toBe(false);
      expect(await pendingDeletion(port, kim.id)).toBeNull();
      expect(await pendingDeletion(port, ann.id)).toBe(annAsked.eraseAfter);
      expect((await peekDeletion(port, annAsked.token))?.email).toBe(ann.email);
      // The ledger is back as it was, so the next restore knows of these too.
      expect((await erasedList(port, RESTORED)).erased).toEqual(list.erased);

      // Run again, it finds nothing more to do, and Ann's emailed link still works.
      expect(await eraseAgain(port, list, RESTORED)).toEqual({ erased: 0, waiting: 1 });
      expect(await deleteNow(port, annAsked.token, { now: RESTORED })).toBe("erased");
    });

    it("opt-outs are again as they were when the list was taken (rc79)", async () => {
      const port = await makePort();
      const optOut = (hash: string, scope: string, id: string, at: string) =>
        stmt(
          "INSERT INTO mail_suppression (address_hash, scope, scope_id, created_at) VALUES (?, ?, ?, ?)",
          hash,
          scope,
          id,
          at,
        );
      const tom = await person(port, "ro-tom");
      const mara = await person(port, "ro-mara");
      // At the backup, one person had stopped all mail. Since, they took it back; two others
      // stopped mail, one of them only Mara's; and Tom deleted his account.
      await port.batch([
        optOut("ro-both", "person", mara.id, BACKUP),
        optOut("ro-new", "all", "", SINCE),
        optOut("ro-hers", "person", mara.id, SINCE),
      ]);
      await eraseAccount(port, tom.id, { now: SINCE });
      const list = await erasedList(port, SINCE);

      // The restore, and one more opt-out before the list is given back.
      await port.batch([
        stmt("DELETE FROM mail_suppression WHERE created_at = ?", SINCE),
        stmt("DELETE FROM erasure_ledger"),
        optOut("ro-back", "all", "", BACKUP),
        stmt(
          "INSERT INTO person (id, email, created_at) VALUES (?, ?, ?)",
          tom.id,
          tom.email,
          BACKUP,
        ),
        // Mail from Tom, stopped at the backup: his erasure takes it, now as then.
        optOut("ro-his", "person", tom.id, BACKUP),
        optOut("ro-late", "all", "", RESTORED),
      ]);
      for (const _ of ["once", "and again"]) {
        await eraseAgain(port, list, RESTORED);
        const now = (await erasedList(port, RESTORED)).opted_out;
        expect(now.map((o) => o.address_hash)).toEqual(["ro-both", "ro-hers", "ro-new", "ro-late"]);
        expect(now.slice(0, 3)).toEqual(list.opted_out);
      }
    });

    it("a request made after the list was taken stays", async () => {
      const port = await makePort();
      const list = await erasedList(port, BACKUP);
      const late = await person(port, "rs-late");
      await requestDeletion(port, late.id, SINCE);
      await eraseAgain(port, list, RESTORED);
      expect(await pendingDeletion(port, late.id)).not.toBeNull();
    });
  });
}
