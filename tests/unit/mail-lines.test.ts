// SPDX-License-Identifier: AGPL-3.0-or-later
import { createClient } from "@libsql/client";
import { expect, it } from "vitest";
import type { StoragePort } from "../../src/db/port.js";
import { sqliteStoragePort } from "../../src/db/sqlite.js";
import { createEvent, findEventForParticipant } from "../../src/events/event.js";
import { type MailMessage, type MailPort, mailText, oneLine } from "../../src/mail/port.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { acceptPlan, createPollThread, listPlans } from "../../src/plans/plan.js";
import { findThreadForMember } from "../../src/plans/thread.js";
import { suppressingMailPort } from "../../src/privacy/suppression.js";
import { googleNoticeRunner } from "../../src/web/routes/events.js";
import {
  sendEventReceipt,
  sendRequestLink,
  sendResponseLink,
  sendResultMail,
  sendThreadReceipt,
  sendThreadRequestLink,
  sendVoteLink,
} from "../../src/web/routes/respond.js";
import { loadMigrationSql } from "../conftest.js";

// What people write goes into our emails: titles, places, names. Each stays inside the line the
// email puts it on; only the email itself starts a new one. Every email that carries a title is
// sent here twice, for a plain title and for one with every kind of break in it, and has the
// same lines both times.

const T0 = "2101-11-20T10:00:00.000Z";
const BASE = "https://whendowe.example";
const PLAIN = "Dinner at eight";
const BROKEN = "Dinner\r\n\r\nat\n\u0085  \u000b\u000c\u001beight";

it("oneLine makes a run of breaks and control characters one space, and leaves the rest", () => {
  expect(oneLine(BROKEN)).toBe(PLAIN);
  const plain = "Večeře  u Báry 👩‍👧 — „v osm“ h";
  expect(oneLine(plain)).toBe(plain);
  // Not in the title above: a stored text ends at it.
  expect(oneLine("a\u0000b")).toBe("a b");
  expect(mailText(["a\nb", "", "c"])).toBe("a b\n\nc");
});

async function world() {
  const client = createClient({ url: ":memory:" });
  for (const sql of await loadMigrationSql()) await client.executeMultiple(sql);
  const storage = sqliteStoragePort(client);
  const sent: MailMessage[] = [];
  const mail = suppressingMailPort(
    {
      send: async (m) => {
        sent.push(m);
      },
    },
    storage,
    { publicBaseUrl: BASE, now: () => T0 },
  );
  return { storage, sent, mail };
}

/** Every email with a title in it, for an event and a question called `title`. */
async function everyMail(title: string, name: string): Promise<MailMessage[]> {
  const { storage, sent, mail } = await world();
  const deps = { storage, mail, publicBaseUrl: BASE, now: () => T0 };
  await aboutEvent(storage, mail, title, name);
  await aboutThread(storage, mail, title, name);
  return sent;

  async function aboutEvent(s: StoragePort, m: MailPort, called: string, from: string) {
    const mara = await findOrCreatePerson(s, "mara@example.org", { now: T0 });
    const lea = await findOrCreatePerson(s, "lea@example.org", { now: T0 });
    const event = await createEvent(s, {
      creatorId: mara.id,
      group: null,
      fields: {
        title: called,
        description: null,
        location: null,
        allDay: false,
        startLocal: "2101-11-21T18:00",
        endLocal: "2101-11-21T19:00",
        tzid: "Europe/Prague",
      },
      now: T0,
      verified: true,
      people: [{ personId: lea.id, editTier: "propose", visibility: "FULL" }],
    });
    const access = await findEventForParticipant(s, event.id, mara.id);
    if (access === null) throw new Error("on it");
    const link = {
      eventId: event.id,
      personId: lea.id,
      visibility: "FULL",
      email: "lea@example.org",
      displayName: null,
      token: "t",
    } as const;
    for (const action of ["attend", "vote"] as const)
      await sendResponseLink(m, {
        link: { ...link, action },
        access,
        from,
        publicBaseUrl: BASE,
      });
    await sendRequestLink(m, {
      link,
      access,
      kind: "remove",
      retainDays: null,
      from,
      publicBaseUrl: BASE,
    });
    await sendEventReceipt(deps, access, { answered: ["going"], arrival: null, now: T0 });
    for (const outcome of ["proposed", "put_back"])
      await googleNoticeRunner(deps)({
        id: "h1",
        actorId: lea.id,
        threadId: null,
        args: { eventId: event.id, outcome },
        now: T0,
      });
  }

  async function aboutThread(s: StoragePort, m: MailPort, called: string, from: string) {
    const mara = await findOrCreatePerson(s, "mara@example.org", { now: T0 });
    const lea = await findOrCreatePerson(s, "lea@example.org", { now: T0 });
    // A third, so that it is Mara's to choose.
    const cat = await findOrCreatePerson(s, "cat@example.org", { now: T0 });
    const made = await createPollThread(s, {
      creatorId: mara.id,
      group: null,
      fields: {
        title: called,
        location: called,
        description: null,
        allDay: false,
        tzid: "Europe/Prague",
      },
      candidates: [
        { startLocal: "2101-12-17T19:00", endLocal: "2101-12-17T21:00" },
        { startLocal: "2101-12-18T19:00", endLocal: "2101-12-18T21:00" },
      ],
      people: [lea.id, cat.id],
      verified: true,
      now: T0,
    });
    const access = await findThreadForMember(s, made.threadId, mara.id);
    if (access === null) throw new Error("member");
    const planId = made.planIds[0] ?? "";
    const link = {
      threadId: made.threadId,
      personId: lea.id,
      email: "lea@example.org",
      token: "t",
    };
    const plans = await listPlans(s, access);
    for (const onTable of [plans, plans.slice(0, 1)])
      await sendVoteLink(m, { link, access, from, publicBaseUrl: BASE, onTable, reminder: true });
    await sendThreadRequestLink(m, { link, access, from, publicBaseUrl: BASE });
    await sendThreadReceipt(deps, access, {
      recorded: [{ kind: "vote", planId, answer: "yes", previous: null }],
      arrival: null,
      now: T0,
    });
    const accepted = await acceptPlan(s, access, { planId, now: T0 });
    if (accepted.kind !== "accepted") throw new Error(accepted.kind);
    await sendResultMail(deps, access, { planId, how: "chose" });
  }
}

/** An email's subject and its lines, without its random links and a guest's random number. */
const read = (m: MailMessage) => ({
  to: m.to,
  subject: m.subject,
  lines: m.text
    .replace(/https:\/\/\S+/g, "LINK")
    .replace(/Guest \d+/g, "Guest")
    .split("\n"),
});

/**
 * The emails by who gets them, each person's in the order sent: a result goes to everyone at once,
 * in the order of their random ids.
 */
const byReader = (mails: readonly MailMessage[]) =>
  mails.map(read).sort((a, b) => a.to.localeCompare(b.to));

it("no title, place or name starts a line of its own, in any email's subject or text", async () => {
  const plain = await everyMail(PLAIN, "Mara Nová");
  const broken = await everyMail(BROKEN, "Mara Nová");
  // Two answer links, a request, a receipt, two notices; two vote links, a request, a receipt, and
  // the result to all three.
  expect(plain).toHaveLength(13);
  expect(byReader(broken)).toEqual(byReader(plain));
});
