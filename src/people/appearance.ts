// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import type { StoragePort } from "../db/port.js";
import { answeredVerifiedSql, shownEmailSql } from "../events/participation.js";
import { memberEmailSql, votedVerifiedSql } from "../plans/thread.js";
import {
  type Container,
  nameInThread,
  nameOnEvent,
  type Shown,
  shownAs,
  shownRowSchema,
} from "./person.js";

// How a person appears in one group, event or question (DESIGN §10 rc21), as the others there
// see them: by the same rules as the lists of people. `own_choice` is their own setting, and
// `shown_anyway` whether an answer in what is verified shows their address whatever it says (rc82).

// One fixed statement per kind: the table is chosen over constants, never by building SQL from
// input (§13).
const APPEARANCE_READ: Readonly<Record<Container["kind"], string>> = {
  group: `SELECT p.email, p.display_name AS account_name, p.display_name, x.handle, x.show_email,
            x.show_email AS own_choice, 0 AS shown_anyway, NULL AS added_by
          FROM group_member x JOIN person p ON p.id = x.person_id
          WHERE x.group_id = ? AND x.person_id = ?`,
  event: `SELECT p.email, p.display_name AS account_name, ${nameOnEvent("x", "p")} AS display_name,
            x.handle, ${shownEmailSql("x")} AS show_email, x.show_email AS own_choice,
            ${answeredVerifiedSql("x")} AS shown_anyway, x.added_by
          FROM event_participation x JOIN person p ON p.id = x.person_id
          WHERE x.canonical_event_id = ? AND x.person_id = ?`,
  thread: `SELECT p.email, p.display_name AS account_name, ${nameInThread("x", "p")} AS display_name,
             x.handle, ${memberEmailSql("x")} AS show_email, x.show_email AS own_choice,
             ${votedVerifiedSql("x")} AS shown_anyway, x.added_by
           FROM plan_thread_member x JOIN person p ON p.id = x.person_id
           WHERE x.thread_id = ? AND x.person_id = ?`,
};

export interface Appearance {
  /** This container's own handle; null means the account's (or, rc62, the name the adder gave). */
  readonly handle: string | null;
  readonly accountHandle: string | null;
  /** Their own setting here: whether they chose to show their address. */
  readonly showEmail: boolean;
  /** rc82: their answer here shows their address, whatever `showEmail` says. */
  readonly shownAnyway: boolean;
  /** As the others see them. */
  readonly shown: Shown;
}

/** How a member appears in a container, for their own settings form and for mail they cause. */
export async function appearanceIn(
  storage: StoragePort,
  container: Container,
  personId: string,
): Promise<Appearance | null> {
  const rows = await storage.query({
    sql: APPEARANCE_READ[container.kind],
    params: [container.id, personId],
  });
  if (rows[0] === undefined) return null;
  const r = shownRowSchema
    .extend({
      account_name: z.string().nullable(),
      own_choice: z.number(),
      shown_anyway: z.number(),
    })
    .parse(rows[0]);
  return {
    handle: r.added_by === null ? r.handle : null,
    accountHandle: r.account_name,
    showEmail: r.own_choice === 1,
    shownAnyway: r.shown_anyway === 1,
    // As the others see them: nobody else typed their address here.
    shown: shownAs(personId, r, container.id, null),
  };
}
