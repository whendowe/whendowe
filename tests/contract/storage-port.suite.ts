// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { type StoragePort, stmt } from "../../src/db/port.js";

// The storage-port contract suite (DESIGN.md §9): MUST pass on BOTH drivers.
// tests/contract/sqlite.contract.test.ts runs it against libsql in-memory;
// tests/workers/d1.contract.test.ts runs it against a real D1 binding in workerd.
// This matrix is what stops the two deployment adapters drifting apart silently.
//
// The suite is residue-tolerant (distinct ids per test) because the D1 run shares
// one database across tests, while the sqlite run gets a fresh in-memory database.

const NOW = "2026-07-06T00:00:00Z";

function insertEvent(id: string) {
  return {
    sql: `INSERT INTO canonical_event
          (id, origin, owner_id, title, start_local, end_local, tzid, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    params: [
      id,
      "user_edit",
      "owner-1",
      "Test event",
      "2026-07-06T09:00:00",
      "2026-07-06T10:00:00",
      "Europe/Prague",
      NOW,
      NOW,
    ],
  };
}

export function runStoragePortContract(makePort: () => Promise<StoragePort>): void {
  describe("storage port contract", () => {
    it("inserts via batch and reads back with parameter binding and schema defaults", async () => {
      const port = await makePort();
      await port.batch([insertEvent("evt-roundtrip")]);

      const rows = await port.query({
        sql: "SELECT id, title, revision, all_day, exdates, status FROM canonical_event WHERE id = ?",
        params: ["evt-roundtrip"],
      });

      expect(rows).toHaveLength(1);
      expect(rows[0]?.id).toBe("evt-roundtrip");
      expect(rows[0]?.title).toBe("Test event");
      expect(rows[0]?.revision).toBe(1); // integer default
      expect(rows[0]?.all_day).toBe(0); // boolean-as-integer convention (§10)
      expect(rows[0]?.exdates).toBe("[]"); // JSON-in-text convention (§10)
      // Was "active". DESIGN rc11 made status the WORKFLOWS §5 lifecycle, where the M0
      // value means "scheduled" — a deliberate value change, not a looser assertion.
      expect(rows[0]?.status).toBe("scheduled");
    });

    it("binds NULL and reads it back as null", async () => {
      const port = await makePort();
      await port.batch([insertEvent("evt-null")]);

      const rows = await port.query({
        sql: "SELECT description, rrule FROM canonical_event WHERE id = ?",
        params: ["evt-null"],
      });
      expect(rows[0]?.description).toBeNull();
      expect(rows[0]?.rrule).toBeNull();
    });

    it("batch is atomic: a failing statement rolls back the whole batch", async () => {
      const port = await makePort();

      await expect(
        port.batch([
          insertEvent("evt-atomic"),
          insertEvent("evt-atomic"), // duplicate PK → the batch must fail…
        ]),
      ).rejects.toThrow();

      const rows = await port.query({
        sql: "SELECT id FROM canonical_event WHERE id = ?",
        params: ["evt-atomic"],
      });
      expect(rows).toHaveLength(0); // …and the first insert must NOT have survived
    });

    it("enforces the schema's CHECK constraints", async () => {
      const port = await makePort();
      await expect(
        port.batch([
          {
            sql: `INSERT INTO canonical_event
                  (id, origin, owner_id, title, start_local, end_local, created_at, updated_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            params: [
              "evt-badorigin",
              "not_a_valid_origin",
              "owner-1",
              "x",
              "2026-07-06T09:00:00",
              "2026-07-06T10:00:00",
              NOW,
              NOW,
            ],
          },
        ]),
      ).rejects.toThrow();
    });

    // Migration 0005 rebuilt canonical_event and its CHECKs were written against a
    // temporary table name, then renamed. If a driver failed to carry the constraint
    // across the rename, this is where it would show — on both drivers.
    it("enforces the lifecycle CHECK on the rebuilt canonical_event", async () => {
      const port = await makePort();
      const insert = (id: string, status: string) =>
        port.batch([
          {
            sql: `INSERT INTO canonical_event
                  (id, origin, owner_id, title, start_local, end_local, status, created_at, updated_at)
                  VALUES (?, 'user_edit', 'owner-1', 'x', '2026-07-06T09:00:00', '2026-07-06T10:00:00', ?, ?, ?)`,
            params: [id, status, NOW, NOW],
          },
        ]);
      await expect(insert("evt-life-proposed", "proposed")).resolves.toBeUndefined();
      await expect(insert("evt-life-active", "active")).rejects.toThrow();
      await expect(insert("evt-life-bogus", "maybe-later")).rejects.toThrow();
    });

    it("enforces UNIQUE (canonical_event_id, revision) on change_log", async () => {
      const port = await makePort();
      await port.batch([
        insertEvent("evt-changelog"),
        {
          sql: "INSERT INTO change_log (canonical_event_id, revision, actor, source, diff, created_at) VALUES (?, ?, ?, ?, ?, ?)",
          params: ["evt-changelog", 1, "system", "ui", "{}", NOW],
        },
      ]);

      await expect(
        port.batch([
          {
            sql: "INSERT INTO change_log (canonical_event_id, revision, actor, source, diff, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            params: ["evt-changelog", 1, "system", "ui", "{}", NOW],
          },
        ]),
      ).rejects.toThrow();
    });

    it("supports the optimistic revision bump (§11): zero rows on stale expected revision", async () => {
      const port = await makePort();
      await port.batch([insertEvent("evt-optimistic")]);

      await port.batch([
        {
          sql: "UPDATE canonical_event SET revision = revision + 1 WHERE id = ? AND revision = ?",
          params: ["evt-optimistic", 1],
        },
      ]);
      // Stale bump (expected=1 again) must not apply:
      await port.batch([
        {
          sql: "UPDATE canonical_event SET revision = revision + 1 WHERE id = ? AND revision = ?",
          params: ["evt-optimistic", 1],
        },
      ]);

      const rows = await port.query({
        sql: "SELECT revision FROM canonical_event WHERE id = ?",
        params: ["evt-optimistic"],
      });
      expect(rows[0]?.revision).toBe(2);
    });

    // §10's deletion model calls ON DELETE CASCADE "a row-hygiene backstop inside
    // purge", and every FK in the schema assumes it is enforced. SQLite does NOT
    // enforce foreign keys unless each connection runs PRAGMA foreign_keys = ON,
    // whereas D1 enforces them by default — so without these tests the two drivers
    // could silently disagree on the same schema.
    it("enforces foreign keys: rejects a row whose parent does not exist", async () => {
      const port = await makePort();
      await expect(
        port.batch([
          {
            sql: `INSERT INTO event_override
                  (id, canonical_event_id, recurrence_id, field_overrides, created_at, updated_at)
                  VALUES (?, ?, ?, ?, ?, ?)`,
            params: ["ovr-orphan", "evt-does-not-exist", "2026-07-06T09:00:00", "{}", NOW, NOW],
          },
        ]),
      ).rejects.toThrow();
    });

    it("enforces foreign keys: ON DELETE CASCADE removes children", async () => {
      const port = await makePort();
      await port.batch([
        insertEvent("evt-cascade"),
        {
          sql: `INSERT INTO event_override
                (id, canonical_event_id, recurrence_id, field_overrides, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?)`,
          params: ["ovr-cascade", "evt-cascade", "2026-07-06T09:00:00", "{}", NOW, NOW],
        },
      ]);
      await port.batch([
        { sql: "DELETE FROM canonical_event WHERE id = ?", params: ["evt-cascade"] },
      ]);

      const left = await port.query({
        sql: "SELECT id FROM event_override WHERE id = ?",
        params: ["ovr-cascade"],
      });
      expect(left).toHaveLength(0);
    });

    // rc68 (DESIGN §10 *An account's picture*): the first blobs. Each test makes its own
    // person and group, so the shared D1 database's residue never collides.
    describe("pictures", () => {
      const BYTES = Uint8Array.from([0xff, 0xd8, 0x00, 0x01, 0x7f, 0x80, 0xfe, 0xff, 0xd9]);
      const person = (id: string) =>
        stmt(
          "INSERT INTO person (id, email, created_at) VALUES (?, ?, ?)",
          id,
          `${id}@example.org`,
          NOW,
        );
      const group = (id: string, by: string) =>
        stmt(
          "INSERT INTO person_group (id, name, created_by, created_at) VALUES (?, ?, ?, ?)",
          id,
          id,
          by,
          NOW,
        );
      const member = (groupId: string, personId: string) =>
        stmt(
          "INSERT INTO group_member (group_id, person_id, role, joined_at) VALUES (?, ?, 'member', ?)",
          groupId,
          personId,
          NOW,
        );
      const picture = (id: string, personId: string, groupId: string | null) =>
        stmt(
          "INSERT INTO picture (id, person_id, group_id, type, bytes, created_at) VALUES (?, ?, ?, 'image/jpeg', ?, ?)",
          id,
          personId,
          groupId,
          BYTES,
          NOW,
        );
      const ids = async (port: StoragePort, personId: string) =>
        (
          await port.query(stmt("SELECT id FROM picture WHERE person_id = ? ORDER BY id", personId))
        ).map((r) => r.id);

      it("a picture's bytes come back as the same bytes, on both drivers", async () => {
        const port = await makePort();
        await port.batch([person("pic-p1"), picture("pic-1", "pic-p1", null)]);
        const rows = await port.query(
          stmt("SELECT type, bytes FROM picture WHERE id = ?", "pic-1"),
        );
        expect(rows[0]?.type).toBe("image/jpeg");
        const bytes = rows[0]?.bytes;
        expect(bytes).toBeInstanceOf(Uint8Array);
        expect(bytes instanceof Uint8Array ? [...bytes] : bytes).toEqual([...BYTES]);
      });

      it("one picture for the account and one per group; a membership starts without “No picture here”", async () => {
        const port = await makePort();
        await port.batch([
          person("pic-p2"),
          group("pic-g2", "pic-p2"),
          member("pic-g2", "pic-p2"),
          picture("pic-2a", "pic-p2", null),
          picture("pic-2b", "pic-p2", "pic-g2"),
        ]);
        await expect(port.batch([picture("pic-2c", "pic-p2", null)])).rejects.toThrow();
        await expect(port.batch([picture("pic-2d", "pic-p2", "pic-g2")])).rejects.toThrow();
        expect(await ids(port, "pic-p2")).toEqual(["pic-2a", "pic-2b"]);
        const flag = await port.query(
          stmt(
            "SELECT no_picture FROM group_member WHERE group_id = ? AND person_id = ?",
            "pic-g2",
            "pic-p2",
          ),
        );
        expect(flag[0]?.no_picture).toBe(0);
      });

      it("a group's picture needs the membership, and goes with it", async () => {
        const port = await makePort();
        await port.batch([
          person("pic-p3"),
          group("pic-g3", "pic-p3"),
          group("pic-g3x", "pic-p3"),
          member("pic-g3", "pic-p3"),
          member("pic-g3x", "pic-p3"),
          picture("pic-3a", "pic-p3", null),
          picture("pic-3b", "pic-p3", "pic-g3"),
          picture("pic-3c", "pic-p3", "pic-g3x"),
        ]);
        // Not a member of this group (it does not exist): refused.
        await expect(port.batch([picture("pic-3d", "pic-p3", "pic-no-group")])).rejects.toThrow();
        // Leaving takes that group's picture only.
        await port.batch([
          stmt("DELETE FROM group_member WHERE group_id = ? AND person_id = ?", "pic-g3", "pic-p3"),
        ]);
        expect(await ids(port, "pic-p3")).toEqual(["pic-3a", "pic-3c"]);
        // Deleting a group takes its members' pictures with the memberships.
        await port.batch([stmt("DELETE FROM person_group WHERE id = ?", "pic-g3x")]);
        expect(await ids(port, "pic-p3")).toEqual(["pic-3a"]);
      });

      it("every picture goes with the person", async () => {
        const port = await makePort();
        await port.batch([
          person("pic-p4"),
          person("pic-p4o"),
          group("pic-g4", "pic-p4o"),
          member("pic-g4", "pic-p4"),
          picture("pic-4a", "pic-p4", null),
          picture("pic-4b", "pic-p4", "pic-g4"),
        ]);
        await port.batch([stmt("DELETE FROM person WHERE id = ?", "pic-p4")]);
        expect(await ids(port, "pic-p4")).toEqual([]);
      });

      it("only the three accepted types are stored", async () => {
        const port = await makePort();
        await port.batch([person("pic-p5")]);
        await expect(
          port.batch([
            stmt(
              "INSERT INTO picture (id, person_id, group_id, type, bytes, created_at) VALUES (?, ?, NULL, 'image/svg+xml', ?, ?)",
              "pic-5",
              "pic-p5",
              BYTES,
              NOW,
            ),
          ]),
        ).rejects.toThrow();
      });
    });

    it("empty batch is a no-op", async () => {
      const port = await makePort();
      await expect(port.batch([])).resolves.toBeUndefined();
    });
  });
}
