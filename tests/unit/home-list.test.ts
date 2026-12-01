// SPDX-License-Identifier: AGPL-3.0-or-later

import { expect, it } from "vitest";
import { SIGNED_IN } from "../../src/events/response.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { EMPTY_ASK, saveAskDraft, startAskDraft } from "../../src/plans/ask.js";
import { castVote, createPollThread } from "../../src/plans/plan.js";
import { findThreadForMember } from "../../src/plans/thread.js";
import { addAccount, type Browser, browser, home } from "../property/one-browser.js";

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
      // Past the 14 days: on the question's page, not here.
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
  let text = (await home(b)).text;
  expect(text).toContain('<h2 class="day">Thursday 3 November</h2>');
  expect(text).toContain(
    `<li class="opt"><span class="when">19:00–22:00</span>A · <a href="${path}">When next?</a> <span class="muted">· you: yes</span></li>`,
  );
  expect(text).not.toContain("B · "); // the 20th is after the 14 days

  await addAccount(b, "bob@example.org");
  text = (await home(b)).text;
  expect(text).toContain(
    `A · <a href="${path}">When next?</a> <span class="muted">· not answered</span>`,
  );
  expect(text).toContain("2 waiting for your vote");

  await vote(b, q.threadId, bob, q.planIds[0] ?? "");
  const before = b.writes;
  text = (await home(b)).text;
  expect(b.writes).toBe(before);
  // Two of them, both yes: A is agreed, so it's his event, solid, and nothing is asked.
  expect(text).toMatch(
    /<ul class="one"><li><span class="when">19:00–22:00<\/span><a href="\/events\/[0-9a-f-]{36}">When next\?<\/a><\/li><\/ul>/,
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
  let text = (await home(b)).text;
  expect(text).not.toContain("everyone answered: choose"); // Cat hasn't
  expect(text).toContain("1 question waiting for others");

  for (const p of q.planIds) await vote(b, q.threadId, cat, p);
  text = (await home(b)).text;
  expect(text).toContain(
    `<a href="/plans/${q.threadId}">When next?</a> · <strong class="attn">everyone answered: choose</strong>`,
  );
  expect(text).not.toContain("waiting for others");
});

it("lists a draft with something in it, named by its first day when it has no title", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const [ann = ""] = await people(b, "ann@example.org");
  // Nothing in it: not listed, and no Needs you at all.
  await startAskDraft(b.storage, { authorId: ann, groupId: null, now: NOW });
  let text = (await home(b)).text;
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
  text = (await home(b)).text;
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
  const text = (await home(b)).text;
  expect(text).toContain("Nothing in the next 14 days.");
  expect(text).not.toContain("Nothing planned yet");
  expect(text).not.toContain('class="day"');
});

it("sends the old Plans page to home, showing what's yours", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const res = await b.request("/plans");
  expect(res.status).toBe(302);
  expect(res.headers.get("location")).toBe("/?show=mine");
  expect((await b.request("/?show=mine")).status).toBe(200);
});
