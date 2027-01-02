// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { stmt } from "../../src/db/port.js";
import {
  answerRequest,
  askEveryone,
  createEvent,
  findEventForParticipant,
} from "../../src/events/event.js";
import { proposeChange } from "../../src/events/proposal.js";
import { addFeedback, MAILED_LINK, SIGNED_IN, setAttendance } from "../../src/events/response.js";
import { createGroup } from "../../src/people/group.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { castVote, createPollThread } from "../../src/plans/plan.js";
import { findThreadForMember } from "../../src/plans/thread.js";
import { exportPerson } from "../../src/privacy/export.js";
import { suppress } from "../../src/privacy/suppression.js";
import { addAccount, browser } from "../property/one-browser.js";

// What else an export has (DESIGN §10 rc21): where you're signed in, the emails you stopped, how
// your answers arrived, and what you proposed and agreed to. Nobody else's address, no way in, and
// nothing an event doesn't show you.

const NOW = "2101-11-01T10:00:00.000Z";
const LATER = "2101-11-01T11:00:00.000Z";
const FIELDS = {
  title: "Dinner",
  description: "Bring the secret cake",
  location: "The studio",
  allDay: false,
  tzid: "Europe/Prague",
};
const TIME = { startLocal: "2101-12-04T19:00", endLocal: "2101-12-04T21:00" };
const WHOLE = { ...FIELDS, ...TIME, rrule: null };

async function setUp() {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const id = async (n: string) =>
    (await findOrCreatePerson(b.storage, `${n}@example.org`, { now: NOW })).id;
  const [ann, mara] = [await id("ann"), await id("mara")];
  const on = async (eventId: string, who: string) => {
    const a = await findEventForParticipant(b.storage, eventId, who);
    if (a === null) throw new Error("not on it");
    return a;
  };
  return { storage: b.storage, ann, mara, on };
}

it("where you're signed in, and the emails you stopped, with no token and no name", async () => {
  const { storage, ann, mara } = await setUp();
  const group = await createGroup(storage, { name: "Table", creatorId: mara, now: NOW });
  await suppress(storage, "ann@example.org", { kind: "group", id: group.id }, NOW);
  await suppress(storage, "ann@example.org", { kind: "person", id: mara }, LATER);
  const data = await exportPerson(storage, ann, LATER);
  expect(data.signed_in).toEqual([{ since: NOW, how: "by an emailed sign-in link" }]);
  expect(data.emails_you_stopped).toEqual([
    { from: { group: "Table" }, stopped_at: NOW },
    { from: "one person", stopped_at: LATER },
  ]);
  expect(data.allowed_to).toEqual([]);
  expect(data.operator_since).toBeNull();
  const hashes = await storage.query({
    sql: "SELECT token_hash AS h FROM session UNION SELECT address_hash FROM mail_suppression",
    params: [],
  });
  const text = JSON.stringify(data);
  expect(hashes).toHaveLength(2);
  for (const { h } of hashes) expect(text).not.toContain(String(h));
  expect(text).not.toContain(mara);
  expect(text).not.toContain("mara@example.org");
});

it("what whoever runs the instance allowed you, and since when you run it", async () => {
  const { storage, ann } = await setUp();
  await storage.batch([
    stmt(
      "INSERT INTO account_capability (person_id, capability, granted_at) VALUES (?, 'verify', ?)",
      ann,
      NOW,
    ),
    stmt("INSERT INTO instance_operator (person_id, added_at) VALUES (?, ?)", ann, LATER),
  ]);
  const data = await exportPerson(storage, ann, LATER);
  expect(data.allowed_to).toEqual([{ capability: "verify", since: NOW }]);
  expect(data.operator_since).toBe(LATER);
});

it("how each answer on an event arrived, and a change you proposed, as far as you see it", async () => {
  const { storage, ann, mara, on } = await setUp();
  const { id } = await createEvent(storage, {
    creatorId: mara,
    group: null,
    fields: WHOLE,
    people: [{ personId: ann, editTier: "propose", visibility: "FULL" }],
    now: NOW,
  });
  await setAttendance(storage, await on(id, ann), {
    attendance: "going",
    now: LATER,
    arrival: { via: "copied", by: mara },
  });
  await addFeedback(storage, await on(id, ann), { body: "Late", now: LATER, arrival: MAILED_LINK });
  await proposeChange(storage, await on(id, ann), {
    fields: { ...WHOLE, location: "My place" },
    now: LATER,
  });
  const event = async () => (await exportPerson(storage, ann, LATER)).events[0];
  const full = await event();
  expect(full?.you).toMatchObject({
    attendance_given: { at: LATER, arrived: "by a link someone copied for you" },
    answer_given: { at: null, arrived: null },
    only_your_own_email_answers_for_you: false,
  });
  expect(full?.your_notes).toEqual([
    { note: "Late", at: LATER, arrived: "by a link emailed to you" },
  ]);
  expect(full?.changes_you_proposed).toMatchObject([
    {
      to: { title: "Dinner", location: "My place" },
      status: "pending",
      at: LATER,
      decided_at: null,
    },
  ]);
  expect(JSON.stringify(full)).not.toContain(mara);

  // Shown only busy time since: the change is still hers, without what she may no longer see.
  await storage.batch([
    stmt(
      `UPDATE event_participation SET visibility = 'BUSY', own_answers_only = 1
       WHERE canonical_event_id = ? AND person_id = ?`,
      id,
      ann,
    ),
    stmt("UPDATE canonical_event SET revision = revision + 1 WHERE id = ?", id),
  ]);
  const busy = await event();
  expect(busy?.changes_you_proposed).toHaveLength(1);
  // The event moved on, so nobody can accept it any more.
  expect(busy?.changes_you_proposed[0]?.status).toBe("superseded");
  expect(JSON.stringify(busy)).not.toMatch(/Dinner|secret cake|studio|My place/);
  expect(busy?.you.only_your_own_email_answers_for_you).toBe(true);
});

it("what everyone was asked to agree to on a verified event: your answer, nobody else's", async () => {
  const { storage, ann, mara, on } = await setUp();
  const { id } = await createEvent(storage, {
    creatorId: mara,
    group: null,
    fields: WHOLE,
    people: [{ personId: ann, editTier: "view", visibility: "FULL" }],
    verified: true,
    now: NOW,
  });
  const asked = await askEveryone(storage, await on(id, mara), { kind: "unverify", now: NOW });
  if (asked.kind !== "asked") throw new Error(asked.kind);
  await answerRequest(storage, await on(id, ann), {
    requestId: asked.requestId,
    answer: "no",
    via: "mailed",
    now: LATER,
  });
  const agreed = async (who: string) =>
    (await exportPerson(storage, who, LATER)).events[0]?.everyone_was_asked_to_agree;
  expect(await agreed(mara)).toEqual([
    { to: "stop verifying answers", you_asked: true, answer: "yes", at: NOW, arrived: "signed in" },
  ]);
  expect(await agreed(ann)).toEqual([
    {
      to: "stop verifying answers",
      you_asked: false,
      answer: "no",
      at: LATER,
      arrived: "by a link emailed to you",
    },
  ]);
});

it("how a vote arrived, and your own-email setting in a question", async () => {
  const { storage, ann, mara } = await setUp();
  const { threadId, planIds } = await createPollThread(storage, {
    creatorId: mara,
    group: null,
    fields: FIELDS,
    candidates: [TIME, { startLocal: "2101-12-05T19:00", endLocal: "2101-12-05T21:00" }],
    people: [ann],
    now: NOW,
  });
  const access = await findThreadForMember(storage, threadId, ann);
  if (access === null) throw new Error("not in it");
  await castVote(storage, access, {
    planId: planIds[0] ?? "",
    answer: "ifneedbe",
    now: LATER,
    arrival: SIGNED_IN,
  });
  const [question] = (await exportPerson(storage, ann, LATER)).plans;
  expect(question).toMatchObject({
    only_your_own_email_answers_for_you: false,
    everyone_was_asked_to_agree: [],
    your_votes: [{ answer: "ifneedbe", at: LATER, arrived: "signed in" }],
  });
  expect(question?.your_votes).toHaveLength(1);
});
