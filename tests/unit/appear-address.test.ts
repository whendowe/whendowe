// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { createEvent, findEventForParticipant } from "../../src/events/event.js";
import { listParticipants } from "../../src/events/participation.js";
import { SIGNED_IN, setAttendance } from "../../src/events/response.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { castVote, createPollThread } from "../../src/plans/plan.js";
import { findThreadForMember, threadMembers } from "../../src/plans/thread.js";
import { addAccount, browser, home, post } from "../property/one-browser.js";

// "You appear here as … · your email is shown" says what the others see (DESIGN §10 rc21, rc82):
// your own choice, or your answer where answers are verified. The checkbox stays your own choice,
// and where unticking it wouldn't hide the address, the form says so.

const NOW = "2101-11-01T10:00:00.000Z";
const FIELDS = {
  title: "Dinner",
  description: null,
  location: null,
  allDay: false,
  tzid: "Europe/Prague",
};
const TIME = { startLocal: "2101-12-04T19:00", endLocal: "2101-12-04T21:00" };
const SHOWN = " · your email is shown</summary>";
const ANYWAY =
  "You answered here, and answers here are verified, so everyone here sees your email address, ticked or not.";

/** Ann, signed in, on something of Mara's: what the form says, and what Mara's list shows. */
async function annOn(kind: "event" | "question", verified: boolean) {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const id = async (n: string) =>
    (await findOrCreatePerson(b.storage, `${n}@example.org`, { now: NOW })).id;
  const [mara, ann] = [await id("mara"), await id("ann")];
  const common = { creatorId: mara, group: null, verified, now: NOW };
  const made =
    kind === "event"
      ? await createEvent(b.storage, {
          ...common,
          fields: { ...FIELDS, ...TIME, rrule: null },
          people: [{ personId: ann, editTier: "view", visibility: "FULL" }],
        }).then((e) => ({ id: e.id, planId: "" }))
      : await createPollThread(b.storage, {
          ...common,
          fields: FIELDS,
          candidates: [TIME, { startLocal: "2101-12-05T19:00", endLocal: "2101-12-05T21:00" }],
          people: [ann],
        }).then((t) => ({ id: t.threadId, planId: t.planIds[0] ?? "" }));
  const at = kind === "event" ? `/events/${made.id}` : `/plans/${made.id}`;
  const answer = async () => {
    if (kind === "event") {
      const access = await findEventForParticipant(b.storage, made.id, ann);
      if (access === null) throw new Error("not on it");
      await setAttendance(b.storage, access, { attendance: "going", now: NOW, arrival: SIGNED_IN });
      return;
    }
    const access = await findThreadForMember(b.storage, made.id, ann);
    if (access === null) throw new Error("not in it");
    await castVote(b.storage, access, {
      planId: made.planId,
      answer: "ifneedbe",
      now: NOW,
      arrival: SIGNED_IN,
    });
  };
  const choose = async (show: boolean) => {
    const { csrf } = await home(b);
    const form = { csrf, handle: "", ...(show ? { show_email: "1" } : {}) };
    expect((await b.request(`${at}/me`, post(form))).status).toBe(303);
  };
  const says = async () => {
    const path = kind === "event" ? `${at}/settings` : at;
    const page = await (await b.request(path)).text();
    const form = /<details class="wd-me">[\s\S]*?<\/details>/.exec(page)?.[0] ?? "";
    expect(form).toContain("You appear here as");
    const people =
      kind === "event"
        ? await listParticipants(b.storage, made.id, null)
        : await threadMembers(b.storage, made.id, null);
    const shown = form.includes(SHOWN);
    // The line agrees with what the others are shown.
    expect(shown).toBe(people.find((p) => p.personId === ann)?.shown.email === "ann@example.org");
    return {
      shown,
      ticked: /name="show_email" value="1" checked/.test(form),
      anyway: form.includes(ANYWAY),
    };
  };
  return { answer, choose, says };
}

it.each([
  "event",
  "question",
] as const)("a verified %s: your answer shows it, ticked or not", async (kind) => {
  const f = await annOn(kind, true);
  expect(await f.says()).toEqual({ shown: false, ticked: false, anyway: false });
  await f.choose(true);
  expect(await f.says()).toEqual({ shown: true, ticked: true, anyway: false });
  await f.answer();
  expect(await f.says()).toEqual({ shown: true, ticked: true, anyway: true });
  await f.choose(false);
  expect(await f.says()).toEqual({ shown: true, ticked: false, anyway: true });
});

it.each([
  "event",
  "question",
] as const)("any other %s: only your own choice shows it", async (kind) => {
  const f = await annOn(kind, false);
  await f.answer();
  expect(await f.says()).toEqual({ shown: false, ticked: false, anyway: false });
  await f.choose(true);
  expect(await f.says()).toEqual({ shown: true, ticked: true, anyway: false });
  await f.choose(false);
  expect(await f.says()).toEqual({ shown: false, ticked: false, anyway: false });
});
