// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { createEvent, findEventForParticipant, setVerified } from "../../src/events/event.js";
import { listParticipants } from "../../src/events/participation.js";
import { SIGNED_IN, setAttendance } from "../../src/events/response.js";
import { createGroup, findGroupForMember, listMembers } from "../../src/people/group.js";
import { findOrCreatePerson, setAppearance } from "../../src/people/person.js";
import { castVote, createPollThread } from "../../src/plans/plan.js";
import { findThreadForMember, setThreadVerified, threadMembers } from "../../src/plans/thread.js";
import { exportPerson } from "../../src/privacy/export.js";
import { ACCOUNT_PATH } from "../../src/web/layout.js";
import { addAccount, browser } from "../property/one-browser.js";

// An export says whether your address is shown in each place as the others there see it (DESIGN
// §10 rc21, rc82): your own choice, or, where answers are verified, having answered or made it.

const NOW = "2101-11-01T10:00:00.000Z";
const LATER = "2101-11-01T11:00:00.000Z";
const LATEST = "2101-11-01T12:00:00.000Z";
const FIELDS = {
  title: "Dinner",
  description: null,
  location: null,
  allDay: false,
  tzid: "Europe/Prague",
};
const TIME = { startLocal: "2101-12-04T19:00", endLocal: "2101-12-04T21:00" };

async function setUp() {
  const { storage } = await browser({ now: () => NOW });
  const id = async (n: string) =>
    (await findOrCreatePerson(storage, `${n}@example.org`, { now: NOW })).id;
  const mara = await id("mara");
  const ann = await id("ann");
  /** What their export says of the one event, question or group they are in. */
  const says = async (who: string, where: "events" | "plans" | "groups") => {
    const all = await exportPerson(storage, who, LATEST);
    if (where === "events") return all.events.map((e) => e.you.email_shown_here);
    return all[where].map((p) => p.email_shown_here);
  };
  return { storage, mara, ann, says };
}

it.each([true, false])("an event, verified from the start: %s", async (fromStart) => {
  const { storage, mara, ann, says } = await setUp();
  const { id } = await createEvent(storage, {
    creatorId: mara,
    group: null,
    fields: { ...FIELDS, ...TIME, rrule: null },
    people: [{ personId: ann, editTier: "view", visibility: "FULL" }],
    verified: fromStart,
    now: NOW,
  });
  const access = async (who: string) => {
    const a = await findEventForParticipant(storage, id, who);
    if (a === null) throw new Error("not on it");
    return a;
  };
  const answer = async (now: string) =>
    setAttendance(storage, await access(ann), { attendance: "going", now, arrival: SIGNED_IN });
  /** What each export says, which must be what the event's people see. */
  const shown = async () => {
    const page = new Map(
      (await listParticipants(storage, id, null)).map((p) => [p.personId, p.shown.email !== null]),
    );
    const exported = { mara: await says(mara, "events"), ann: await says(ann, "events") };
    expect(exported).toEqual({ mara: [page.get(mara)], ann: [page.get(ann)] });
    return exported;
  };
  if (!fromStart) {
    await answer(NOW);
    expect(await shown()).toEqual({ mara: [false], ann: [false] });
    await setVerified(storage, await access(mara), LATER);
  }
  // Ann's answer from before it was verified doesn't show hers; one given since does.
  expect(await shown()).toEqual({ mara: [true], ann: [false] });
  await answer(LATEST);
  expect(await shown()).toEqual({ mara: [true], ann: [true] });
});

it.each([true, false])("a question, verified from the start: %s", async (fromStart) => {
  const { storage, mara, ann, says } = await setUp();
  const { threadId, planIds } = await createPollThread(storage, {
    creatorId: mara,
    group: null,
    fields: FIELDS,
    candidates: [TIME, { startLocal: "2101-12-05T19:00", endLocal: "2101-12-05T21:00" }],
    people: [ann],
    verified: fromStart,
    now: NOW,
  });
  const access = async (who: string) => {
    const a = await findThreadForMember(storage, threadId, who);
    if (a === null) throw new Error("not in it");
    return a;
  };
  const answer = async (now: string) =>
    castVote(storage, await access(ann), {
      planId: planIds[0] ?? "",
      // Not yes: of two people, a second yes would decide it, and end the answering.
      answer: "ifneedbe",
      now,
      arrival: SIGNED_IN,
    });
  const shown = async () => {
    const page = new Map(
      (await threadMembers(storage, threadId, null)).map((m) => [
        m.personId,
        m.shown.email !== null,
      ]),
    );
    const exported = { mara: await says(mara, "plans"), ann: await says(ann, "plans") };
    expect(exported).toEqual({ mara: [page.get(mara)], ann: [page.get(ann)] });
    return exported;
  };
  if (!fromStart) {
    await answer(NOW);
    expect(await shown()).toEqual({ mara: [false], ann: [false] });
    await setThreadVerified(storage, await access(mara), LATER);
  }
  expect((await shown()).ann).toEqual([false]);
  expect((await shown()).mara).toEqual([true]);
  await answer(LATEST);
  expect(await shown()).toEqual({ mara: [true], ann: [true] });
});

it("a group: only your own choice there", async () => {
  const { storage, mara, says } = await setUp();
  const group = await createGroup(storage, { name: "Table", creatorId: mara, now: NOW });
  const membership = await findGroupForMember(storage, group.id, mara);
  if (membership === null) throw new Error("not in it");
  const page = async () =>
    (await listMembers(storage, membership)).map((m) => m.shown.email !== null);
  for (const showEmail of [false, true]) {
    await setAppearance(storage, { kind: "group", id: group.id }, mara, { handle: "", showEmail });
    expect(await says(mara, "groups")).toEqual([showEmail]);
    expect(await page()).toEqual([showEmail]);
  }
});

it("the account page says where your address is shown, and home's line promises nothing more", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const account = await (await b.request(ACCOUNT_PATH)).text();
  expect(account).not.toContain("Nobody sees your email address");
  expect(account).toContain(
    "They see your email address only where you choose to show it, or where answers are verified: once you answer, or from the start if you made it or turned that on.",
  );
  expect(account).toContain(
    "Someone who added you by typing your address sees what they typed until your own name shows there.",
  );
  expect(account).toContain(">Download your data</a>");
  const start = await (await b.request("/")).text();
  expect(start).toContain("Choose the name people see");
  expect(start).not.toContain("never your email address");
});
