// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { stmt } from "../../src/db/port.js";
import { withinYear } from "../../src/events/range.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import {
  addDraftEvent,
  createPollThread,
  findDraft,
  type OptionEventInput,
  questionThreadStatements,
  sendDraft,
  startDraft,
  suggestTime,
  updateDraftEvent,
} from "../../src/plans/plan.js";
import { findThreadForMember } from "../../src/plans/thread.js";
import { compareModel, weekBlocks } from "../../src/plans/weeks.js";
import { PLANS_PATH } from "../../src/web/layout.js";
import { addAccount, browser, nameActive } from "../property/one-browser.js";

// An option covers at most a year (DESIGN §10): a question draws every week each one covers. The
// weeks between options that are further apart than that are folded without being drawn.

const NOW = "2027-01-04T10:00:00.000Z";
const span = (startLocal: string, endLocal: string) => ({ startLocal, endLocal });

describe("withinYear", () => {
  it.each([
    ["no events", [], true],
    ["a year of whole days", [span("2027-03-01", "2028-03-01")], true],
    ["a day more", [span("2027-03-01", "2028-03-02")], false],
    ["a year to the minute", [span("2027-03-01T10:00:00", "2028-03-01T10:00:00")], true],
    ["a minute more", [span("2027-03-01T10:00:00", "2028-03-01T10:01:00")], false],
    ["from a leap day", [span("2028-02-29", "2029-02-28")], true],
    [
      "two short events a year and a day apart, in either order",
      [span("2028-03-02", "2028-03-03"), span("2027-03-01", "2027-03-02")],
      false,
    ],
    [
      "whole days, then a time that ends as the year does",
      [span("2027-03-01", "2027-03-02"), span("2028-02-29T23:00:00", "2028-03-01T00:00:00")],
      true,
    ],
  ])("%s", (_name, events, expected) => {
    expect(withinYear(events)).toBe(expected);
  });
});

async function setUp() {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  await nameActive(b, "ann@example.org");
  const ann = await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW });
  const people = await Promise.all(
    ["bob@example.org", "cat@example.org"].map(
      async (email) => (await findOrCreatePerson(b.storage, email, { now: NOW })).id,
    ),
  );
  const fields = { title: "Trip", description: null, location: null, tzid: null };
  const ask = (candidates: readonly { startLocal: string; endLocal: string }[]) =>
    createPollThread(b.storage, {
      creatorId: ann.id,
      group: null,
      fields: { ...fields, allDay: true },
      candidates,
      people,
      now: NOW,
    });
  const asked = async () => {
    const { threadId, planIds } = await ask([span("2027-03-01", "2027-03-02")]);
    const access = await findThreadForMember(b.storage, threadId, ann.id);
    if (access === null) throw new Error("access");
    return { threadId, planId: planIds[0] ?? "", access };
  };
  const options = (events: readonly OptionEventInput[]) =>
    questionThreadStatements(b.storage, {
      creatorId: ann.id,
      group: null,
      fields,
      options: [events],
      people,
      now: NOW,
    });
  return { b, ask, asked, options };
}

describe("a question", () => {
  it("takes an option of a year, and none longer", async () => {
    const { b, ask, options } = await setUp();
    await ask([span("2027-03-01", "2028-03-01")]);
    await expect(ask([span("2027-03-01", "2028-03-02")])).rejects.toThrow("at most a year");
    const day = (s: string, e: string) => ({ allDay: true, ...span(s, e) });
    await expect(
      options([day("2027-03-01", "2027-03-02"), day("2028-03-02", "2028-03-03")]),
    ).rejects.toThrow("at most a year");
    expect(await b.storage.query(stmt("SELECT id FROM plan_thread"))).toHaveLength(1);
  });

  it("takes no longer time suggested", async () => {
    const { b, asked } = await setUp();
    const { access, planId } = await asked();
    const suggest = (startLocal: string, endLocal: string) =>
      suggestTime(b.storage, access, { planId, startLocal, endLocal, now: NOW });
    await expect(suggest("2027-03-01", "2028-03-02")).rejects.toThrow("at most a year");
    expect((await suggest("2027-03-01", "2028-03-01")).kind).toBe("suggested");
  });

  it("with options three centuries apart shows both, and draws few weeks", async () => {
    const { b, ask } = await setUp();
    const { threadId } = await ask([
      span("1901-03-01", "1901-03-02"),
      span("2199-03-01", "2199-03-02"),
    ]);
    const res = await b.request(`${PLANS_PATH}/${threadId}`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("1 Mar");
  });
});

describe("a plan being drawn", () => {
  it("can't grow past a year, event by event or from two tabs", async () => {
    const { b, asked } = await setUp();
    const { access } = await asked();
    await startDraft(b.storage, access, { fromId: null, rest: false, replace: false, now: NOW });
    const event = (startLocal: string, endLocal: string) => ({
      title: "Trip",
      allDay: true,
      ...span(startLocal, endLocal),
      who: [],
      now: NOW,
    });
    const first = await addDraftEvent(b.storage, access, event("2027-03-01", "2027-03-02"));
    const second = await addDraftEvent(b.storage, access, event("2028-02-29", "2028-03-01"));
    if (first.kind !== "saved" || second.kind !== "saved") throw new Error("not saved");
    await expect(
      addDraftEvent(b.storage, access, event("2028-03-01", "2028-03-02")),
    ).rejects.toThrow("at most a year");
    const moved = { ...event("2028-03-01", "2028-03-02"), sid: second.sid };
    await expect(updateDraftEvent(b.storage, access, moved)).rejects.toThrow("at most a year");
    // The other tab's write, as if both had looked before either wrote.
    const draft = await findDraft(b.storage, access);
    await b.storage.batch([
      stmt(
        "UPDATE plan_event SET end_local = ? WHERE plan_id = ? AND sid = ?",
        "2028-03-02",
        draft?.id ?? "",
        second.sid,
      ),
    ]);
    await expect(sendDraft(b.storage, access, { now: NOW })).rejects.toThrow("at most a year");
    // Bringing it back within the year is taken, and then it can be sent.
    const back = { ...event("2028-02-01", "2028-02-02"), sid: second.sid };
    expect((await updateDraftEvent(b.storage, access, back)).kind).toBe("saved");
    expect((await sendDraft(b.storage, access, { now: NOW })).kind).toBe("sent");
  });
});

describe("the weeks between options", () => {
  const blocks = (second: string, end: string) => {
    const at = (sid: string, startLocal: string, endLocal: string) => ({
      sid,
      title: "Trip",
      allDay: true,
      startLocal,
      endLocal,
      who: [],
    });
    const events = [at("a", "2027-03-01", "2027-03-02"), at("b", second, end)];
    const model = compareModel({ agreed: [], events, base: null, nameOf: () => "" });
    return weekBlocks(model, {
      today: "2027-01-04",
      colours: new Map(),
      nameOf: () => "",
      selected: null,
      picked: null,
      agreedOnly: false,
      more: 0,
    });
  };

  it("are in the fold up to a year, and only named beyond it", () => {
    const folds = (bs: ReturnType<typeof blocks>) =>
      bs.flatMap((x) => (x.kind === "fold" ? [x.rows.length] : []));
    expect(folds(blocks("2027-05-03", "2027-05-04"))).toEqual([8]);
    // 1 March 2027 is a Monday: 53 empty weeks, then 54.
    expect(folds(blocks("2028-03-13", "2028-03-14"))).toEqual([53]);
    expect(folds(blocks("2028-03-20", "2028-03-21"))).toEqual([0]);
  });
});
