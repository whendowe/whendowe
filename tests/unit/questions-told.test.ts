// SPDX-License-Identifier: AGPL-3.0-or-later
import { createClient } from "@libsql/client";
import { expect, it } from "vitest";
import { type StoragePort, stmt } from "../../src/db/port.js";
import { sqliteStoragePort } from "../../src/db/sqlite.js";
import { createGroup } from "../../src/people/group.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { EMPTY_ASK, saveAskDraft, startAskDraft } from "../../src/plans/ask.js";
import { addVoteNote } from "../../src/plans/note.js";
import {
  acceptPlan,
  addDraftEvent,
  castVote,
  createPollThread,
  startDraft,
  withdrawPlan,
} from "../../src/plans/plan.js";
import { findThreadForMember, leaveThread } from "../../src/plans/thread.js";
import { exportPerson } from "../../src/privacy/export.js";
import { aboutFor } from "../../src/web/problem-about.js";
import { loadMigrationSql } from "../conftest.js";

// A question in words, outside its own page: in what someone takes with them (DESIGN §12, the
// export) and in a problem report (§10 rc77 B4), and a group in a report too. An export has what
// its person made and said there, and nobody else's; a report has what the reporter may see now.

const NOW = "2101-10-01T10:00:00.000Z";
const LATER = "2101-10-02T11:30:00.000Z";

const deps = (storage: StoragePort) => ({
  storage,
  mail: { send: () => Promise.resolve() },
  publicBaseUrl: "https://whendowe.example",
  secureCookies: true,
  now: () => LATER,
});

/** Ann asks Bea and Cy about two evenings, by the names they go by there. */
async function question() {
  const client = createClient({ url: ":memory:" });
  for (const sql of await loadMigrationSql()) await client.executeMultiple(sql);
  const storage = sqliteStoragePort(client);
  const person = async (name: string) =>
    (await findOrCreatePerson(storage, `${name.toLowerCase()}@example.org`, { now: NOW })).id;
  const [ann, bea, cy, dan] = [
    await person("Ann"),
    await person("Bea"),
    await person("Cy"),
    await person("Dan"),
  ];
  const { threadId, planIds } = await createPollThread(storage, {
    creatorId: ann,
    group: null,
    fields: {
      title: "Dinner",
      description: null,
      location: null,
      allDay: false,
      tzid: "Europe/Prague",
    },
    candidates: [
      { startLocal: "2101-11-21T19:00:00", endLocal: "2101-11-21T22:00:00" },
      { startLocal: "2101-11-22T19:00:00", endLocal: "2101-11-22T22:00:00" },
    ],
    people: [bea, cy],
    now: NOW,
  });
  await storage.batch(
    [
      [ann, "Ann"],
      [bea, "Bea"],
      [cy, "Cy"],
    ].map(([id, name]) =>
      stmt(
        "UPDATE plan_thread_member SET handle = ? WHERE thread_id = ? AND person_id = ?",
        name ?? "",
        threadId,
        id ?? "",
      ),
    ),
  );
  const [first = "", second = ""] = planIds;
  const as = async (who: string) => {
    const access = await findThreadForMember(storage, threadId, who);
    if (access === null) throw new Error("not in the question");
    return access;
  };
  const vote = async (who: string, planId: string, answer: "yes" | "ifneedbe" | "no") =>
    castVote(storage, await as(who), {
      planId,
      answer,
      now: NOW,
      arrival: { via: "session", by: null },
    });
  return { storage, ann, bea, cy, dan, threadId, first, second, as, vote };
}
type Question = Awaited<ReturnType<typeof question>>;

const exported = async (q: Question, who: string) => exportPerson(q.storage, who, LATER);
const told = async (q: Question, who: string, path = `/plans/${q.threadId}`) =>
  aboutFor(deps(q.storage), who, path);

it("an export has the questions someone is in, with their own options, answers and notes", async () => {
  const q = await question();
  await q.vote(q.bea, q.first, "ifneedbe");
  await q.vote(q.bea, q.second, "no");
  await addVoteNote(q.storage, await q.as(q.bea), { body: "Late from work", now: NOW });
  await addVoteNote(q.storage, await q.as(q.ann), { body: "I can cook", now: NOW });
  await q.storage.batch([
    stmt(
      `INSERT INTO plan_note (id, thread_id, author_id, first_day, last_day, body, private, created_at)
       VALUES ('n1', ?, ?, '2101-11-22', '2101-11-22', 'Not in the mood', 1, ?)`,
      q.threadId,
      q.bea,
      NOW,
    ),
    stmt(
      "UPDATE plan_thread_member SET show_email = 1 WHERE thread_id = ? AND person_id = ?",
      q.threadId,
      q.bea,
    ),
  ]);

  const [hers, ...more] = (await exported(q, q.bea)).plans;
  expect(more).toEqual([]);
  expect(hers).toMatchObject({
    name: "Dinner",
    you_organize: false,
    your_name_here: "Bea",
    email_shown_here: true,
    your_plans: [],
  });
  const shape = (answers: readonly { readonly answer: string }[] = []) =>
    answers.map((a) => a.answer).sort();
  expect(shape(hers?.your_votes)).toEqual(["ifneedbe", "no"]);
  expect(hers?.your_notes).toHaveLength(2);
  expect(hers?.your_notes).toEqual(
    expect.arrayContaining([
      { from: "2101-11-21", to: "2101-11-22", note: "Late from work", private: false },
      { from: "2101-11-22", to: "2101-11-22", note: "Not in the mood", private: true },
    ]),
  );

  const [asked] = (await exported(q, q.ann)).plans;
  expect(asked).toMatchObject({ you_organize: true, email_shown_here: false });
  expect(asked?.your_plans.map((p) => ({ status: p.status, events: p.events }))).toEqual(
    expect.arrayContaining(
      ["2101-11-21", "2101-11-22"].map((day) => ({
        status: "on_table",
        events: [{ title: "Dinner", start: `${day}T19:00:00`, end: `${day}T22:00:00` }],
      })),
    ),
  );
  expect(asked?.your_plans).toHaveLength(2);
  expect(asked?.your_votes).toHaveLength(2);
  expect(shape(asked?.your_votes)).toEqual(["yes", "yes"]);
  expect(asked?.your_notes.map((n) => n.note)).toEqual(["I can cook"]);

  expect((await exported(q, q.dan)).plans).toEqual([]);
});

it("an export keeps each question's own things under it", async () => {
  const q = await question();
  await q.vote(q.bea, q.first, "yes");
  await createPollThread(q.storage, {
    creatorId: q.bea,
    group: null,
    fields: { title: "Hike", description: null, location: null, allDay: true, tzid: null },
    candidates: [{ startLocal: "2101-12-05", endLocal: "2101-12-06" }],
    people: [q.ann, q.cy],
    now: LATER,
  });
  const plans = (await exported(q, q.bea)).plans;
  const said = plans.map((p) => [
    p.name,
    p.your_plans.flatMap((o) => o.events.map((e) => e.start)),
    p.your_votes.map((v) => v.answer),
  ]);
  expect(said).toEqual([
    ["Dinner", [], ["yes"]],
    ["Hike", ["2101-12-05"], ["yes"]],
  ]);
});

it("an export has the questions someone hasn't asked yet, and only theirs", async () => {
  const q = await question();
  const draft = await startAskDraft(q.storage, { authorId: q.bea, groupId: null, now: NOW });
  const body = { ...EMPTY_ASK, title: "A surprise for Ann" };
  await saveAskDraft(q.storage, { id: draft?.id ?? "", authorId: q.bea, body, now: LATER });
  expect((await exported(q, q.bea)).unsent_questions).toEqual([{ ...body, last_changed: LATER }]);
  expect((await exported(q, q.ann)).unsent_questions).toEqual([]);
});

it("an export has what waits its minute or ran, in words, with its question", async () => {
  const q = await question();
  const held = (id: string, kind: string, thread: string | null, ran: string | null) =>
    stmt(
      `INSERT INTO held_action (id, actor_id, thread_id, kind, due_at, taken_at, outcome, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      q.ann,
      thread,
      kind,
      NOW,
      ran,
      ran === null ? null : "sent",
      NOW,
    );
  await q.storage.batch([
    held("1", "vote_links", q.threadId, null),
    held("2", "remind", q.threadId, LATER),
    held("3", "something_newer", null, null),
  ]);
  const waiting = { due_at: NOW, ran_at: null, what_happened: null };
  expect((await exported(q, q.ann)).held_actions).toEqual([
    { ...waiting, action: "email answer links", plan: "Dinner" },
    {
      action: "email a reminder",
      plan: "Dinner",
      due_at: NOW,
      ran_at: LATER,
      what_happened: "sent",
    },
    { ...waiting, action: "something_newer", plan: null },
  ]);
  expect((await exported(q, q.bea)).held_actions).toEqual([]);
});

it("a report has the question as its page has it: its people, its options and every answer", async () => {
  const q = await question();
  await q.vote(q.bea, q.first, "ifneedbe");
  await q.vote(q.cy, q.first, "no");
  const about = await told(q, q.bea);
  expect(about).toMatchObject({ path: `/plans/${q.threadId}`, name: "question" });
  const lines = about?.text.split("\n") ?? [];
  expect(lines.slice(0, 4)).toEqual([
    "Question: Dinner",
    `Id: ${q.threadId}`,
    "Made: 2101-10-01 10:00 UTC",
    "Time zone: Europe/Prague",
  ]);
  const [, people = ""] = lines[4]?.split("People: ") ?? [];
  expect(people.split(", ").sort()).toEqual(["Ann (organizer)", "Bea", "Cy"]);
  const text = lines.join("\n");
  expect(text).toMatch(/^Option A: .*, on_table\n- Dinner, .*21 Nov.*19:00–22:00$/m);
  expect(text).toMatch(
    /^Option B: .*, on_table\n- Dinner, .*22 Nov.*19:00–22:00\n- answers: Ann yes$/m,
  );
  const [, answers = ""] = /^- answers: (.*Bea.*)$/m.exec(text) ?? [];
  expect(answers.split(", ").sort()).toEqual(["Ann yes", "Bea if need be", "Cy no"]);
  expect(text.match(/^- sent 2101-10-01 10:00 UTC by Ann$/gm)).toHaveLength(2);
  expect(text).not.toMatch(/decided|verified|@example/);
});

it("a report says when an option was decided or taken back, and that answers are verified", async () => {
  const q = await question();
  await q.storage.batch([
    stmt("UPDATE plan_thread SET verified_at = ? WHERE id = ?", NOW, q.threadId),
  ]);
  await withdrawPlan(q.storage, await q.as(q.ann), { planId: q.second, now: NOW });
  const done = await acceptPlan(q.storage, await q.as(q.ann), { planId: q.first, now: LATER });
  expect(done.kind).toBe("accepted");
  const text = (await told(q, q.cy))?.text ?? "";
  expect(text).toContain("\nAnswers are verified\n");
  expect(text).toMatch(/^Option A: .*, accepted$/m);
  expect(text).toMatch(/^Option B: .*, withdrawn$/m);
  expect(text).toContain("- decided 2101-10-02 11:30 UTC");
  expect(text).toContain("- decided 2101-10-01 10:00 UTC");
});

it("a report leaves out the reporter's own unsent changes, and names nobody who has left", async () => {
  const q = await question();
  await q.vote(q.cy, q.first, "no");
  const access = await q.as(q.bea);
  const started = await startDraft(q.storage, access, {
    fromId: q.first,
    rest: false,
    replace: false,
    now: NOW,
  });
  expect(started.kind).toBe("started");
  await addDraftEvent(q.storage, access, {
    title: "Only Bea sees this",
    allDay: true,
    startLocal: "2101-11-23",
    endLocal: "2101-11-24",
    who: [q.bea],
    now: NOW,
  });
  await leaveThread(q.storage, await q.as(q.cy), LATER);
  const text = (await told(q, q.bea))?.text ?? "";
  expect(text).toContain("Option A");
  expect(text).not.toMatch(/draft|Only Bea|Cy/);
  expect(await told(q, q.cy)).toBeNull();
});

it("a report has nothing of a question or a group its reporter isn't in, or that isn't there", async () => {
  const q = await question();
  const group = await createGroup(q.storage, { name: "Tango", creatorId: q.ann, now: NOW });
  expect(await told(q, q.dan)).toBeNull();
  expect(await told(q, q.bea, `/groups/${group.id}`)).toBeNull();
  expect(await told(q, q.ann, `/plans/${group.id}`)).toBeNull();
  expect(await aboutFor(deps(q.storage), q.ann, null)).toBeNull();
  expect(await told(q, q.ann, "/people")).toBeNull();
});

it("a report has a group's people as its page names them", async () => {
  const q = await question();
  const group = await createGroup(q.storage, { name: "Tango", creatorId: q.ann, now: NOW });
  await q.storage.batch([
    stmt("UPDATE group_member SET handle = 'Ann' WHERE group_id = ?", group.id),
    ...[
      ["Bea", 1, q.bea],
      ["Cy", 0, q.cy],
    ].map(([name, shows, id]) =>
      stmt(
        `INSERT INTO group_member (group_id, person_id, role, joined_at, handle, show_email)
         VALUES (?, ?, 'member', ?, ?, ?)`,
        group.id,
        id ?? "",
        NOW,
        name ?? "",
        shows ?? 0,
      ),
    ),
  ]);
  const about = await told(q, q.cy, `/groups/${group.id}`);
  expect(about).toMatchObject({ path: `/groups/${group.id}`, name: "group" });
  const lines = about?.text.split("\n") ?? [];
  expect(lines.slice(0, 5)).toEqual([
    "Group: Tango",
    `Id: ${group.id}`,
    "Made: 2101-10-01 10:00 UTC",
    "The reporter is its member",
    "Members:",
  ]);
  expect(lines.slice(5).sort()).toEqual([
    "- Ann, organizer",
    "- Bea <bea@example.org>, member",
    "- Cy, member",
  ]);
  expect((await told(q, q.ann, `/groups/${group.id}`))?.text).toContain(
    "The reporter is its organizer",
  );
});
