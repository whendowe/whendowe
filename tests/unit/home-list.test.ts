// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";
import { SIGNED_IN } from "../../src/events/response.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { type AskDraft, EMPTY_ASK, saveAskDraft, startAskDraft } from "../../src/plans/ask.js";
import { castVote, createPollThread, withdrawPlan } from "../../src/plans/plan.js";
import { issueShareLink, turnOffShareLink } from "../../src/plans/share.js";
import { findThreadForMember } from "../../src/plans/thread.js";
import { draftName, started, timeOf } from "../../src/web/routes/home.js";
import { addAccount, type Browser, browser, home, post, written } from "../property/one-browser.js";

/** rc72: home's list view alone; its calendar lists the same rows again, by day. */
const listView = (text: string) =>
  text.slice(text.indexOf('data-view="list"'), text.indexOf('data-view="calendar"'));

// Home is one list (DESIGN §10 rc62): Needs you, then the next 14 days by day with the options
// of open questions dashed on their days, then Later and Past. GETs write nothing.

const NOW = "2101-11-01T10:00:00.000Z";

async function people(b: Browser, ...emails: string[]): Promise<string[]> {
  const ids: string[] = [];
  for (const e of emails) ids.push((await findOrCreatePerson(b.storage, e, { now: NOW })).id);
  return ids;
}

function poll(b: Browser, creatorId: string, others: string[], title = "When next?") {
  return createPollThread(b.storage, {
    creatorId,
    group: null,
    fields: { title, description: null, location: null, allDay: false, tzid: "Europe/Prague" },
    candidates: [
      { startLocal: "2101-11-03T19:00", endLocal: "2101-11-03T22:00" },
      // Past the 14 days: under its month (rc76).
      { startLocal: "2101-11-20T19:00", endLocal: "2101-11-20T22:00" },
    ],
    people: others,
    now: NOW,
  });
}

async function vote(b: Browser, threadId: string, personId: string, planId: string) {
  const access = await findThreadForMember(b.storage, threadId, personId);
  if (access === null) throw new Error("member");
  await castVote(b.storage, access, { planId, answer: "yes", now: NOW, arrival: SIGNED_IN });
}

it("draws each option of an open question dashed on its day, with its letter and your answer", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const [ann = "", bob = ""] = await people(b, "ann@example.org", "bob@example.org");
  const q = await poll(b, ann, [bob]);
  const path = `/plans/${q.threadId}`;

  // Ann asked, and her own options start as her yes; it waits for Bob.
  let text = written((await home(b)).text);
  expect(text).toContain('<h2 class="day">Thursday <span class="n">3</span> November</h2>');
  expect(text).toContain(
    `<li class="opt"><span class="when">19:00–22:00</span><span class="letter">A</span><a href="${path}">When next?</a> <span class="muted">· you: yes</span></li>`,
  );
  expect(text).not.toContain("B · "); // the 20th is after the 14 days

  await addAccount(b, "bob@example.org");
  text = written((await home(b)).text);
  expect(text).toContain(
    `<span class="letter">A</span><a href="${path}">When next?</a> <span class="muted">· not answered</span>`,
  );
  expect(text).toContain("2 waiting for your answer");

  await vote(b, q.threadId, bob, q.planIds[0] ?? "");
  const before = b.writes;
  text = written((await home(b)).text);
  expect(b.writes).toBe(before);
  // Two of them, both yes: A is agreed, so it's his event, solid, and nothing is asked. It says
  // whose it is: Ann's, who has given no name.
  expect(text).toMatch(
    /<ul class="one"><li><span class="when">19:00–22:00<\/span><a href="\/events\/[0-9a-f-]{36}">When next\?<\/a> <span class="muted">· Guest \d{4}<\/span><\/li><\/ul>/,
  );
  expect(text).not.toContain('class="opt"');
  expect(text).not.toContain("Needs you");
});

it("tells the organizer to choose once everyone has answered every option", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const [ann = "", bob = "", cat = ""] = await people(
    b,
    "ann@example.org",
    "bob@example.org",
    "cat@example.org",
  );
  const q = await poll(b, ann, [bob, cat]);
  for (const who of [ann, bob]) for (const p of q.planIds) await vote(b, q.threadId, who, p);
  let text = written((await home(b)).text);
  expect(text).not.toContain("everyone answered: choose"); // Cat hasn't
  expect(text).toContain("1 question waiting for others");
  // rc67 H3: nothing waits for Ann, so there is no Needs you box; only the folded line.
  expect(text).not.toContain("Needs you");
  expect(text).toContain(
    '<section class="needs"><details><summary>1 question waiting for others</summary>',
  );

  for (const p of q.planIds) await vote(b, q.threadId, cat, p);
  text = written((await home(b)).text);
  expect(text).toContain(
    `<a href="/plans/${q.threadId}">When next?</a> · <strong class="attn">everyone answered: choose</strong>`,
  );
  // rc67 H3: it waits for Ann, in the sun box, its heading inside.
  expect(text).toMatch(
    /<section class="needs"><div class="sun"><h2>Needs you<\/h2><ul[^>]*><li><a href="\/plans\/[0-9a-f-]{36}">When next\?<\/a> · <strong class="attn">everyone answered: choose<\/strong><\/li><\/ul><\/div><\/section>/,
  );
  expect(text).not.toContain("waiting for others");
});

it("a question shared by a link never says everyone answered, only how many have (rc73)", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const [ann = ""] = await people(b, "ann@example.org");
  const q = await poll(b, ann, []);
  const line = (said: string) =>
    `<a href="/plans/${q.threadId}">When next?</a> · <strong class="attn">${said}</strong>`;
  expect((await home(b)).text).toContain(line("only you have answered so far"));

  const access = await findThreadForMember(b.storage, q.threadId, ann);
  if (access === null) throw new Error("member");
  const link = await issueShareLink(b.storage, access, { now: NOW });
  if (link.kind !== "issued") throw new Error(link.kind);
  const votes = Object.fromEntries(q.planIds.map((p) => [`plan_${p}`, "yes"]));
  const said = await b.another().request("/s", post({ t: link.token, name: "Bob", ...votes }));
  expect(said.status).toBe(200);
  const text = written((await home(b)).text);
  expect(text).toContain(line("2 answered so far: choose"));
  expect(text).not.toContain("everyone answered");
  const thread = async () => (await b.request(`/plans/${q.threadId}`)).text();
  expect(await thread()).toContain('<p class="small muted">2 answered so far</p>');

  // The link turned off, others in the chat may still not have answered: it still can't say.
  await turnOffShareLink(b.storage, access);
  expect((await home(b)).text).toContain(line("2 answered so far: choose"));
  expect(await thread()).toContain("2 answered so far");
});

it("lists a draft with something in it, named by its first day when it has no title", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const [ann = ""] = await people(b, "ann@example.org");
  // Nothing in it: not listed, and no Needs you at all.
  await startAskDraft(b.storage, { authorId: ann, groupId: null, now: NOW });
  let text = written((await home(b)).text);
  expect(text).not.toContain("Needs you");
  expect(text).toContain("Nothing planned yet");

  const draft = await startAskDraft(b.storage, { authorId: ann, groupId: null, now: NOW });
  if (draft === null) throw new Error("draft");
  const day = { allDay: true, startLocal: "2101-12-02", endLocal: "2101-12-03" };
  await saveAskDraft(b.storage, {
    id: draft.id,
    authorId: ann,
    body: { ...EMPTY_ASK, options: [[{ ...day, startLocal: "" }], [day]] },
    now: NOW,
  });
  text = written((await home(b)).text);
  expect(text).toContain(
    `<a href="/ask/${draft.id}">Fri 2 Dec?</a> <span class="muted">· not asked yet</span>`,
  );
  expect(text).not.toContain("Untitled question");
  expect(text).not.toContain("Nothing planned yet");

  // Someone to ask, and no day yet: listed, and named as untitled.
  await saveAskDraft(b.storage, {
    id: draft.id,
    authorId: ann,
    body: { ...EMPTY_ASK, emails: ["bob@example.org"] },
    now: NOW,
  });
  expect((await home(b)).text).toContain(`<a href="/ask/${draft.id}">Untitled question</a>`);
});

it("says when nothing is in the 14 days but something is later", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const [ann = "", bob = ""] = await people(b, "ann@example.org", "bob@example.org");
  // A question whose options are all after the 14 days: it needs Ann, and draws no day.
  await createPollThread(b.storage, {
    creatorId: ann,
    group: null,
    fields: { title: "Far", description: null, location: null, allDay: true, tzid: null },
    candidates: [{ startLocal: "2101-12-20", endLocal: "2101-12-21" }],
    people: [bob],
    now: NOW,
  });
  const text = written((await home(b)).text);
  expect(text).toContain("Nothing in the next 14 days.");
  expect(text).not.toContain("Nothing planned yet");
  // rc76: under its month, with its date, and no day of its own.
  expect(listView(text)).toContain('<h2 class="day">December</h2>');
  expect(listView(text).split('class="day"').length - 1).toBe(1);
});

it("sends the old Plans page to home, showing what's yours", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const res = await b.request("/plans");
  expect(res.status).toBe(302);
  expect(res.headers.get("location")).toBe("/?show=mine");
  expect((await b.request("/?show=mine")).status).toBe(200);
});

it("counts questions waiting for others, and draws no option that isn't on the table", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const [ann = "", bob = "", cat = ""] = await people(
    b,
    "ann@example.org",
    "bob@example.org",
    "cat@example.org",
  );
  const one = await poll(b, ann, [bob, cat], "One");
  await poll(b, ann, [bob, cat], "Two");
  // Ann takes A of One back: it isn't open any more, so it isn't drawn.
  const access = await findThreadForMember(b.storage, one.threadId, ann);
  if (access === null) throw new Error("member");
  await withdrawPlan(b.storage, access, { planId: one.planIds[0] ?? "", now: NOW });
  const text = written((await home(b)).text);
  expect(text).toContain("2 questions waiting for others");
  expect(text).toContain(`<span class="letter">A</span><a href="/plans/`);
  expect(text).not.toContain(`<span class="letter">A</span><a href="/plans/${one.threadId}">`);
});

it("marks a repeating event's days with how it repeats", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const res = await b.request(
    "/events",
    post({
      csrf: (await home(b)).csrf,
      title: "Swing",
      location: "",
      description: "",
      start: "2101-11-02T19:00",
      end: "2101-11-02T21:00",
      tzid: "Europe/Prague",
      repeat: "FREQ=WEEKLY",
    }),
  );
  expect(res.status, await res.clone().text()).toBe(303);
  const text = written((await home(b)).text);
  const [days = "", months = ""] = listView(text).split('<h2 class="day">November</h2>');
  expect(days.split("↻ Every week").length - 1).toBe(2); // the 2nd and the 9th
  // rc76: then once in each month of the year, November to October.
  expect(months.split("↻ Every week").length - 1).toBe(12);
});

describe("a row's time", () => {
  const at = (start: string, end: string) => ({
    allDay: false,
    startLocal: start,
    endLocal: end,
    tzid: null,
  });
  it("is its hours, one moment, past midnight, or all day", () => {
    expect(timeOf(at("2101-11-02T19:00", "2101-11-02T21:00"))).toBe("19:00–21:00");
    expect(timeOf(at("2101-11-02T19:00", "2101-11-02T19:00"))).toBe("19:00");
    expect(timeOf(at("2101-11-02T22:00", "2101-11-03T01:00"))).toBe("22:00 – Thu 01:00");
    expect(
      timeOf({ allDay: true, startLocal: "2101-11-02", endLocal: "2101-11-03", tzid: null }),
    ).toBe("All day");
  });
});

describe("a draft on home", () => {
  const draft = (body: Partial<AskDraft["body"]>, groupId: string | null = null): AskDraft => ({
    id: "d",
    groupId,
    body: { ...EMPTY_ASK, ...body },
    updatedAt: NOW,
  });
  const blank = { allDay: false, startLocal: "", endLocal: "" };
  const day = { allDay: false, startLocal: "2101-12-02T19:00", endLocal: "2101-12-02T21:00" };

  it("is listed once anything is in it, each thing alone enough", () => {
    expect(started(draft({}))).toBe(false);
    expect(started(draft({ title: "   " }))).toBe(false);
    expect(started(draft({ options: [[blank], [blank, blank]] }))).toBe(false);
    expect(started(draft({ title: "Pizza" }))).toBe(true);
    expect(started(draft({}, "g1"))).toBe(true);
    expect(started(draft({ emails: ["bob@example.org"] }))).toBe(true);
    expect(started(draft({ people: [{ id: "p2", from: null }] }))).toBe(true);
    expect(started(draft({ options: [[blank, day]] }))).toBe(true);
  });

  it("is named by its title, else its first day, else untitled", () => {
    expect(draftName(draft({ title: "Pizza", options: [[day]] }))).toBe("Pizza");
    expect(draftName(draft({ title: "  ", options: [[blank], [day]] }))).toBe("Fri 2 Dec?");
    expect(draftName(draft({ options: [[blank]] }))).toBe("Untitled question");
  });
});
