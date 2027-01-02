// SPDX-License-Identifier: AGPL-3.0-or-later
import { createClient } from "@libsql/client";
import { expect, it } from "vitest";
import { z } from "zod";
import type { StoragePort } from "../../src/db/port.js";
import { sqliteStoragePort } from "../../src/db/sqlite.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { exportPerson } from "../../src/privacy/export.js";
import { loadMigrationSql } from "../conftest.js";

// Every table, and whether "Download your data" (DESIGN §10 rc21) has what it holds about you. A
// new table fails this until someone decides: put it in the export, or say here why it isn't.

/** The export reads it. */
const EXPORTED = [
  "account_capability",
  "account_made",
  "answer_reader",
  "app_device",
  "app_entry",
  "ask_draft",
  "busy_calendar",
  "calendar_connection",
  "calendar_follow",
  "canonical_event",
  "cover",
  "directory_curator",
  "directory_hidden",
  "directory_listing",
  "directory_request",
  "event_change_proposal",
  "event_feedback",
  "event_participation",
  "feed_token",
  "followed_calendar",
  "group_member",
  "held_action",
  "instance_operator",
  "mail_send",
  "mail_suppression",
  "person",
  "person_group",
  "picture",
  "plan",
  "plan_event",
  "plan_note",
  "plan_thread",
  "plan_thread_member",
  "plan_vote",
  "problem_report",
  "saved_event",
  "session",
  "slot_response",
  "verified_request",
  "verified_request_answer",
];

const LINK = "a link's or code's hash, kept until it ends; the export never has a way in";
const LOG = "the operators' or curators' log, not this person's (rc71)";
const HISTORY = "the event's history, which its page shows by what each may see there";

/** About a person, and not in the export, with why. */
const LEFT_OUT: Readonly<Record<string, string>> = {
  account_deletion: "every page says it while it waits; nothing of it is kept after",
  app_sign_in: LINK,
  capability_change: LOG,
  change_log: HISTORY,
  directory_log: LOG,
  event_participant_change: HISTORY,
  group_invite: `someone else's address, and ${LINK}`,
  guest_claim: LINK,
  guest_suggestion: "someone else's address, who agreed to nothing: in neither's export (rc69)",
  login_token: LINK,
  mail_trail: HISTORY,
  opt_out_token: `someone else's address, and ${LINK}`,
  plan_vote_token: LINK,
  receipt_unsent: HISTORY,
  response_token: LINK,
  share_link: LINK,
  told_hidden: "which of someone else's events you put away: an id, and nothing of yours",
  verified_request_token: LINK,
};

/** About nobody by themselves: parts of a row above, or of nobody's. */
const NOBODY = [
  "erasure_ledger", // the ids of what is gone already
  "event_candidate",
  "event_override",
  "followed_event",
  "problem_picture", // read with its report
  "projection",
  "setup_token",
];

const nameRow = z.object({ name: z.string() });
const columnRow = z.object({ name: z.string(), refs: z.string().nullable() });

async function storageOf() {
  const client = createClient({ url: ":memory:" });
  for (const sql of await loadMigrationSql()) await client.executeMultiple(sql);
  return sqliteStoragePort(client);
}

it("every table is in the export, or listed as left out, once", async () => {
  const storage = await storageOf();
  const tables = await storage.query({
    sql: "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    params: [],
  });
  expect([...EXPORTED, ...Object.keys(LEFT_OUT), ...NOBODY].sort()).toEqual(
    tables.map((r) => nameRow.parse(r).name).sort(),
  );
});

it("a table listed as about nobody names no person and no address", async () => {
  const storage = await storageOf();
  for (const table of NOBODY) {
    const columns = (
      await storage.query({
        sql: `SELECT c.name, f."table" AS refs FROM pragma_table_info(?) c
              LEFT JOIN pragma_foreign_key_list(?) f ON f."from" = c.name`,
        params: [table, table],
      })
    ).map((r) => columnRow.parse(r));
    expect(columns).not.toEqual([]);
    const about = columns.filter(
      (c) => c.refs === "person" || /person|owner|actor|author|email|address/.test(c.name),
    );
    expect({ table, about }).toEqual({ table, about: [] });
  }
});

it("the export reads each table it is said to have", async () => {
  const inner = await storageOf();
  const read: string[] = [];
  const storage: StoragePort = {
    query: (s) => {
      read.push(s.sql);
      return inner.query(s);
    },
    batch: () => Promise.reject(new Error("an export writes nothing")),
  };
  const now = "2101-11-01T10:00:00.000Z";
  const { id } = await findOrCreatePerson(inner, "ann@example.org", { now });
  await exportPerson(storage, id, now);
  const all = read.join("\n");
  expect(EXPORTED.filter((t) => !new RegExp(`\\b(FROM|JOIN)\\s+${t}\\b`).test(all))).toEqual([]);
});
