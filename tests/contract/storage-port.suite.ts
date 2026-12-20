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

    // rc69 (DESIGN §10 *Who sees what of an event*): the editors' two settings, the line, and
    // the suggestions that wait for an editor. Distinct ids per test, as above.
    describe("who sees what of an event", () => {
      const person = (id: string) =>
        stmt(
          "INSERT INTO person (id, email, created_at) VALUES (?, ?, ?)",
          id,
          `${id}@example.org`,
          NOW,
        );
      const takes = (eventId: string, personId: string) =>
        stmt(
          "INSERT INTO event_participation (canonical_event_id, person_id, edit_tier, visibility, created_at) VALUES (?, ?, 'view', 'BUSY', ?)",
          eventId,
          personId,
          NOW,
        );
      const suggest = (id: string, eventId: string, email: string, by: string) =>
        stmt(
          "INSERT INTO guest_suggestion (id, canonical_event_id, email, name, suggested_by, created_at) VALUES (?, ?, ?, 'Tom', ?, ?)",
          id,
          eventId,
          email,
          by,
          NOW,
        );
      const suggestions = async (port: StoragePort, eventId: string) =>
        (
          await port.query(
            stmt(
              "SELECT id FROM guest_suggestion WHERE canonical_event_id = ? ORDER BY id",
              eventId,
            ),
          )
        ).map((r) => r.id);

      it("an event, its people and a membership start as before rc69: everyone shown, anyone may bring someone, no line", async () => {
        const port = await makePort();
        await port.batch([
          person("rc69-p1"),
          insertEvent("rc69-e1"),
          takes("rc69-e1", "rc69-p1"),
          stmt(
            "INSERT INTO person_group (id, name, created_by, created_at) VALUES (?, 'Band', ?, ?)",
            "rc69-g1",
            "rc69-p1",
            NOW,
          ),
          stmt(
            "INSERT INTO group_member (group_id, person_id, role, joined_at) VALUES (?, ?, 'member', ?)",
            "rc69-g1",
            "rc69-p1",
            NOW,
          ),
        ]);
        const [event] = await port.query(
          stmt(
            "SELECT people_shown, bringing, busy_line FROM canonical_event WHERE id = ?",
            "rc69-e1",
          ),
        );
        expect(event).toEqual({ people_shown: "everyone", bringing: "anyone", busy_line: null });
        const [taking] = await port.query(
          stmt(
            "SELECT shows_line, calendar_as, own_line FROM event_participation WHERE canonical_event_id = ?",
            "rc69-e1",
          ),
        );
        expect(taking).toEqual({ shows_line: 1, calendar_as: null, own_line: null });
        const [membership] = await port.query(
          stmt("SELECT calendar_as, own_line FROM group_member WHERE group_id = ?", "rc69-g1"),
        );
        expect(membership).toEqual({ calendar_as: null, own_line: null });
      });

      it("one suggestion per address per event, and only for an event and a person that exist", async () => {
        const port = await makePort();
        await port.batch([person("rc69-p2"), insertEvent("rc69-e2"), insertEvent("rc69-e2b")]);
        await port.batch([
          suggest("rc69-s2a", "rc69-e2", "tom@example.org", "rc69-p2"),
          suggest("rc69-s2b", "rc69-e2b", "tom@example.org", "rc69-p2"),
        ]);
        await expect(
          port.batch([suggest("rc69-s2c", "rc69-e2", "tom@example.org", "rc69-p2")]),
        ).rejects.toThrow();
        await expect(
          port.batch([suggest("rc69-s2d", "rc69-no-event", "ann@example.org", "rc69-p2")]),
        ).rejects.toThrow();
        await expect(
          port.batch([suggest("rc69-s2e", "rc69-e2", "ann@example.org", "rc69-no-person")]),
        ).rejects.toThrow();
        expect(await suggestions(port, "rc69-e2")).toEqual(["rc69-s2a"]);
      });

      it("a suggestion goes with its event, and with the person who made it", async () => {
        const port = await makePort();
        await port.batch([
          person("rc69-p3"),
          person("rc69-p3b"),
          insertEvent("rc69-e3"),
          insertEvent("rc69-e3b"),
          suggest("rc69-s3a", "rc69-e3", "tom@example.org", "rc69-p3"),
          suggest("rc69-s3b", "rc69-e3", "ann@example.org", "rc69-p3b"),
          suggest("rc69-s3c", "rc69-e3b", "tom@example.org", "rc69-p3"),
        ]);
        await port.batch([stmt("DELETE FROM person WHERE id = ?", "rc69-p3")]);
        expect(await suggestions(port, "rc69-e3")).toEqual(["rc69-s3b"]);
        expect(await suggestions(port, "rc69-e3b")).toEqual([]);
        await port.batch([stmt("DELETE FROM canonical_event WHERE id = ?", "rc69-e3")]);
        expect(await suggestions(port, "rc69-e3")).toEqual([]);
      });
    });

    // rc70 (DESIGN §10 *Who reads your answer*): tells, and a reader's "Not for me".
    describe("who reads your answer", () => {
      const person = (id: string) =>
        stmt(
          "INSERT INTO person (id, email, created_at) VALUES (?, ?, ?)",
          id,
          `${id}@example.org`,
          NOW,
        );
      const tell = (
        id: string,
        eventId: string,
        personId: string,
        kind: string,
        reader: { person?: string; group?: string },
      ) =>
        stmt(
          "INSERT INTO answer_reader (id, canonical_event_id, person_id, reader_kind, reader_person_id, reader_group_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
          id,
          eventId,
          personId,
          kind,
          reader.person ?? null,
          reader.group ?? null,
          NOW,
        );
      const ids = async (port: StoragePort, eventId: string) =>
        (
          await port.query(
            stmt("SELECT id FROM answer_reader WHERE canonical_event_id = ? ORDER BY id", eventId),
          )
        ).map((r) => r.id);

      it("one tell per reader, of each kind, per answer", async () => {
        const port = await makePort();
        await port.batch([
          person("rc70-p1"),
          person("rc70-r1"),
          insertEvent("rc70-e1"),
          stmt(
            "INSERT INTO person_group (id, name, created_by, created_at) VALUES (?, 'Band', ?, ?)",
            "rc70-g1",
            "rc70-p1",
            NOW,
          ),
          tell("rc70-t1", "rc70-e1", "rc70-p1", "person", { person: "rc70-r1" }),
          tell("rc70-t2", "rc70-e1", "rc70-p1", "group", { group: "rc70-g1" }),
          tell("rc70-t3", "rc70-e1", "rc70-p1", "event", {}),
        ]);
        for (const again of [
          tell("rc70-t4", "rc70-e1", "rc70-p1", "person", { person: "rc70-r1" }),
          tell("rc70-t5", "rc70-e1", "rc70-p1", "group", { group: "rc70-g1" }),
          tell("rc70-t6", "rc70-e1", "rc70-p1", "event", {}),
        ])
          await expect(port.batch([again])).rejects.toThrow();
        expect(await ids(port, "rc70-e1")).toEqual(["rc70-t1", "rc70-t2", "rc70-t3"]);
      });

      it("a tell goes with its event, its teller, its reader and its group", async () => {
        const port = await makePort();
        await port.batch([
          person("rc70-p2"),
          person("rc70-r2"),
          person("rc70-r2b"),
          insertEvent("rc70-e2"),
          insertEvent("rc70-e2b"),
          stmt(
            "INSERT INTO person_group (id, name, created_by, created_at) VALUES (?, 'Band', ?, ?)",
            "rc70-g2",
            "rc70-p2",
            NOW,
          ),
          tell("rc70-t21", "rc70-e2", "rc70-p2", "person", { person: "rc70-r2" }),
          tell("rc70-t22", "rc70-e2", "rc70-p2", "person", { person: "rc70-r2b" }),
          tell("rc70-t23", "rc70-e2", "rc70-p2", "group", { group: "rc70-g2" }),
          tell("rc70-t24", "rc70-e2b", "rc70-p2", "event", {}),
        ]);
        await port.batch([stmt("DELETE FROM person WHERE id = ?", "rc70-r2")]);
        expect(await ids(port, "rc70-e2")).toEqual(["rc70-t22", "rc70-t23"]);
        await port.batch([stmt("DELETE FROM person_group WHERE id = ?", "rc70-g2")]);
        expect(await ids(port, "rc70-e2")).toEqual(["rc70-t22"]);
        await port.batch([stmt("DELETE FROM canonical_event WHERE id = ?", "rc70-e2b")]);
        expect(await ids(port, "rc70-e2b")).toEqual([]);
        await port.batch([stmt("DELETE FROM person WHERE id = ?", "rc70-p2")]);
        expect(await ids(port, "rc70-e2")).toEqual([]);
      });

      it("Not for me is one row per reader and event, and goes with either", async () => {
        const port = await makePort();
        const hide = (personId: string, eventId: string) =>
          stmt(
            "INSERT INTO told_hidden (person_id, canonical_event_id) VALUES (?, ?)",
            personId,
            eventId,
          );
        await port.batch([
          person("rc70-p3"),
          insertEvent("rc70-e3"),
          insertEvent("rc70-e3b"),
          hide("rc70-p3", "rc70-e3"),
          hide("rc70-p3", "rc70-e3b"),
        ]);
        await expect(port.batch([hide("rc70-p3", "rc70-e3")])).rejects.toThrow();
        await expect(port.batch([hide("rc70-p3", "rc70-no-event")])).rejects.toThrow();
        const hidden = async () =>
          (
            await port.query(
              stmt(
                "SELECT canonical_event_id FROM told_hidden WHERE person_id = ? ORDER BY canonical_event_id",
                "rc70-p3",
              ),
            )
          ).map((r) => r.canonical_event_id);
        await port.batch([stmt("DELETE FROM canonical_event WHERE id = ?", "rc70-e3b")]);
        expect(await hidden()).toEqual(["rc70-e3"]);
        await port.batch([stmt("DELETE FROM person WHERE id = ?", "rc70-p3")]);
        expect(await hidden()).toEqual([]);
      });
    });

    // rc71 (DESIGN §10 *Around here*): the instance's directory of calendars.
    describe("around here", () => {
      const person = (id: string) =>
        stmt(
          "INSERT INTO person (id, email, created_at) VALUES (?, ?, ?)",
          id,
          `${id}@example.org`,
          NOW,
        );
      const calendar = (id: string) =>
        stmt(
          "INSERT INTO followed_calendar (id, url, created_at) VALUES (?, ?, ?)",
          id,
          `https://${id}.example/cal.ics`,
          NOW,
        );
      const listing = (calendarId: string, addedBy: string, organizerId: string | null) =>
        stmt(
          "INSERT INTO directory_listing (calendar_id, name, added_by, organizer_id, listed_at) VALUES (?, 'Blues night', ?, ?, ?)",
          calendarId,
          addedBy,
          organizerId,
          NOW,
        );
      const request = (id: string, kind: string, calendarId: string, personId: string) =>
        stmt(
          "INSERT INTO directory_request (id, kind, calendar_id, person_id, name, code, created_at) VALUES (?, ?, ?, ?, 'Gym', ?, ?)",
          id,
          kind,
          calendarId,
          personId,
          kind === "claim" ? "whendowe-7KQ2-M9XD" : null,
          NOW,
        );
      const column = async (port: StoragePort, sql: string, ...params: string[]) =>
        (await port.query(stmt(sql, ...params))).map((r) => Object.values(r)[0]);

      it("a listing is one per calendar, has no topics until given some, and goes with its calendar", async () => {
        const port = await makePort();
        await port.batch([
          calendar("rc71-c1"),
          calendar("rc71-c1b"),
          listing("rc71-c1", "member", null),
        ]);
        await expect(port.batch([listing("rc71-c1", "member", null)])).rejects.toThrow();
        await expect(port.batch([listing("rc71-no-calendar", "member", null)])).rejects.toThrow();
        expect(
          await column(
            port,
            "SELECT topics FROM directory_listing WHERE calendar_id = ?",
            "rc71-c1",
          ),
        ).toEqual(["[]"]);
        await port.batch([stmt("DELETE FROM followed_calendar WHERE id = ?", "rc71-c1")]);
        expect(await column(port, "SELECT calendar_id FROM directory_listing")).not.toContain(
          "rc71-c1",
        );
      });

      it("a listing outlives its organizer's account, which it then no longer names", async () => {
        const port = await makePort();
        await port.batch([
          person("rc71-o2"),
          calendar("rc71-c2"),
          listing("rc71-c2", "organizer", "rc71-o2"),
        ]);
        await port.batch([stmt("DELETE FROM person WHERE id = ?", "rc71-o2")]);
        const rows = await port.query(
          stmt(
            "SELECT added_by, organizer_id FROM directory_listing WHERE calendar_id = ?",
            "rc71-c2",
          ),
        );
        expect(rows).toEqual([{ added_by: "organizer", organizer_id: null }]);
      });

      it("one suggestion per calendar; one code per calendar and person", async () => {
        const port = await makePort();
        await port.batch([
          person("rc71-p3"),
          person("rc71-q3"),
          calendar("rc71-c3"),
          request("rc71-r1", "suggest", "rc71-c3", "rc71-p3"),
          request("rc71-r2", "claim", "rc71-c3", "rc71-p3"),
          request("rc71-r3", "claim", "rc71-c3", "rc71-q3"),
        ]);
        await expect(
          port.batch([request("rc71-r4", "suggest", "rc71-c3", "rc71-q3")]),
        ).rejects.toThrow();
        await expect(
          port.batch([request("rc71-r5", "claim", "rc71-c3", "rc71-p3")]),
        ).rejects.toThrow();
        expect(
          await column(
            port,
            "SELECT id FROM directory_request WHERE calendar_id = ? ORDER BY id",
            "rc71-c3",
          ),
        ).toEqual(["rc71-r1", "rc71-r2", "rc71-r3"]);
      });

      it("a request goes with its calendar and with whoever made it", async () => {
        const port = await makePort();
        await port.batch([
          person("rc71-p4"),
          person("rc71-q4"),
          calendar("rc71-c4"),
          calendar("rc71-c4b"),
          request("rc71-r41", "suggest", "rc71-c4", "rc71-p4"),
          request("rc71-r42", "claim", "rc71-c4b", "rc71-q4"),
          request("rc71-r43", "suggest", "rc71-c4b", "rc71-p4"),
        ]);
        const left = () =>
          column(port, "SELECT id FROM directory_request WHERE id LIKE 'rc71-r4%' ORDER BY id");
        await port.batch([stmt("DELETE FROM person WHERE id = ?", "rc71-p4")]);
        expect(await left()).toEqual(["rc71-r42"]);
        await port.batch([stmt("DELETE FROM followed_calendar WHERE id = ?", "rc71-c4b")]);
        expect(await left()).toEqual([]);
      });

      it("a curator is one row per person, and goes with them", async () => {
        const port = await makePort();
        const curator = (id: string) =>
          stmt("INSERT INTO directory_curator (person_id, created_at) VALUES (?, ?)", id, NOW);
        await port.batch([person("rc71-k5"), curator("rc71-k5")]);
        await expect(port.batch([curator("rc71-k5")])).rejects.toThrow();
        await expect(port.batch([curator("rc71-nobody")])).rejects.toThrow();
        await port.batch([stmt("DELETE FROM person WHERE id = ?", "rc71-k5")]);
        expect(
          await column(
            port,
            "SELECT person_id FROM directory_curator WHERE person_id = ?",
            "rc71-k5",
          ),
        ).toEqual([]);
      });

      it("Not for this calendar is one row per person and calendar, and goes with either", async () => {
        const port = await makePort();
        const hide = (personId: string, calendarId: string) =>
          stmt(
            "INSERT INTO directory_hidden (person_id, calendar_id) VALUES (?, ?)",
            personId,
            calendarId,
          );
        await port.batch([
          person("rc71-p6"),
          calendar("rc71-c6"),
          calendar("rc71-c6b"),
          hide("rc71-p6", "rc71-c6"),
          hide("rc71-p6", "rc71-c6b"),
        ]);
        await expect(port.batch([hide("rc71-p6", "rc71-c6")])).rejects.toThrow();
        const hidden = () =>
          column(
            port,
            "SELECT calendar_id FROM directory_hidden WHERE person_id = ? ORDER BY calendar_id",
            "rc71-p6",
          );
        await port.batch([stmt("DELETE FROM followed_calendar WHERE id = ?", "rc71-c6b")]);
        expect(await hidden()).toEqual(["rc71-c6"]);
        await port.batch([stmt("DELETE FROM person WHERE id = ?", "rc71-p6")]);
        expect(await hidden()).toEqual([]);
      });

      it("the log keeps what happened when its curator's account goes, without naming them", async () => {
        const port = await makePort();
        await port.batch([
          person("rc71-k7"),
          stmt(
            "INSERT INTO directory_log (id, at, action, actor, actor_id, calendar_url, name) VALUES ('rc71-l1', ?, 'removed', 'curator', ?, 'https://gym.example/cal.ics', 'Gym')",
            NOW,
            "rc71-k7",
          ),
        ]);
        await port.batch([stmt("DELETE FROM person WHERE id = ?", "rc71-k7")]);
        expect(
          await port.query(
            stmt("SELECT action, actor, actor_id FROM directory_log WHERE id = 'rc71-l1'"),
          ),
        ).toEqual([{ action: "removed", actor: "curator", actor_id: null }]);
      });
    });

    it("empty batch is a no-op", async () => {
      const port = await makePort();
      await expect(port.batch([])).resolves.toBeUndefined();
    });
  });
}
