// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { SIGNED_IN } from "../../src/events/response.js";
import { uuidv7 } from "../../src/ids.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { shellSignInLink } from "../../src/people/setup.js";
import { castVote, createPollThread, withdrawPlan } from "../../src/plans/plan.js";
import { issueShareLink } from "../../src/plans/share.js";
import { findThreadForMember, memberName } from "../../src/plans/thread.js";
import { suppress } from "../../src/privacy/suppression.js";
import { CONFIRM_PATH } from "../../src/web/routes/auth.js";
import { PLANS_PATH } from "../../src/web/routes/plans.js";
import { addAccount, type Browser, browser, home, post } from "../property/one-browser.js";

// Nudging who hasn't answered (DESIGN §10 rc73), on the question's page, the organizer's alone:
// with email a reminder, held a minute, once a day; without, a line to paste.

const NOW = "2101-12-01T09:00:00.000Z";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A clock the test moves on. */
function clock() {
  let at = Date.parse(NOW);
  return {
    now: () => new Date(at).toISOString(),
    pass: (ms: number) => {
      at += ms;
    },
  };
}

/** Mara asks these people about two evenings. */
async function ask(b: Browser, names: readonly string[], noMail = false) {
  // The page lists people as they joined; these join at one moment, so by their ids. Each is made
  // a moment after the last, as ids are in the order people were made: the order named here.
  let made = Date.parse(NOW);
  const person = async (n: string) => {
    made += 1;
    const newId = () => uuidv7(made);
    return (await findOrCreatePerson(b.storage, `${n}@example.org`, { now: NOW, newId })).id;
  };
  const mara = await person("mara");
  if (noMail) {
    const link = await shellSignInLink(b.storage, "mara@example.org", { now: NOW });
    if (!link.ok) throw new Error(link.reason);
    await b.request(CONFIRM_PATH, post({ t: link.token }));
  } else await addAccount(b, "mara@example.org");
  const people: string[] = [];
  for (const n of names) people.push(await person(n));
  const { threadId, planIds } = await createPollThread(b.storage, {
    creatorId: mara,
    group: null,
    fields: {
      title: "January climb",
      location: null,
      description: null,
      allDay: false,
      tzid: "UTC",
    },
    candidates: [
      { startLocal: "2101-12-17T19:00", endLocal: "2101-12-17T21:00" },
      { startLocal: "2101-12-18T19:00", endLocal: "2101-12-18T21:00" },
    ],
    people,
    now: NOW,
  });
  const as = async (id: string) => {
    const access = await findThreadForMember(b.storage, threadId, id);
    if (access === null) throw new Error("member");
    return access;
  };
  const thread = `${PLANS_PATH}/${threadId}`;
  const press = async (path: string, fields: Record<string, string> = {}, who = b) =>
    who.request(`${thread}${path}`, post({ csrf: (await home(who)).csrf, ...fields }));
  return {
    mara,
    people,
    planIds,
    as,
    press,
    page: async (who = b) => (await who.request(thread)).text(),
    answer: async (id: string, planId: string) =>
      castVote(b.storage, await as(id), { planId, answer: "yes", now: NOW, arrival: SIGNED_IN }),
    undo: async () => {
      const page = await (await b.request(thread)).text();
      const path = /action="([^"]+\/undo)"/.exec(page)?.[1] ?? "";
      return (await b.request(path, post({ csrf: (await home(b)).csrf }))).text();
    },
    nameOf: async (id: string) => {
      const m = (await as(mara)).members.find((x) => x.personId === id);
      return m === undefined ? "" : memberName(m);
    },
  };
}

const reminders = (b: Browser) => b.sent.filter((m) => m.subject.startsWith("Reminder: "));

/** Asked, their links sent, and an hour gone by, so a reminder may go out. */
async function asked(names: readonly string[]) {
  const t = clock();
  const b = await browser({ now: t.now });
  const f = await ask(b, names);
  await f.press("/links");
  expect(await b.pass()).toBe(1);
  t.pass(2 * HOUR);
  return { t, b, f };
}

it("a reminder goes only to who hasn't answered every option, each their own link, after its minute", async () => {
  const { b, f } = await asked(["lea", "dan", "cat"]);
  const [lea = "", dan = "", cat = ""] = f.people;
  const [first = "", second = ""] = f.planIds;
  await f.answer(lea, first);
  await f.answer(lea, second);
  await f.answer(dan, first); // one of the two
  const page = await f.page();
  expect(page).toContain('<button type="submit">Remind 2 people by email</button>');
  expect(page).toContain(`${await f.nameOf(dan)} and ${await f.nameOf(cat)} haven&#39;t answered`);
  // It takes the first mail's place, and is never the main button.
  expect(page).not.toContain("Email answer links");

  expect((await f.press("/remind")).status).toBe(303);
  expect(reminders(b)).toEqual([]);
  const waiting = await f.page();
  expect(waiting).toContain("<strong>Emailing a reminder</strong> — in about a minute");
  expect(waiting).not.toContain("by email</button>");
  expect(await b.pass()).toBe(1);
  expect(
    reminders(b)
      .map((m) => m.to)
      .sort(),
  ).toEqual(["cat@example.org", "dan@example.org"]);
  const [mail] = reminders(b);
  expect(mail?.subject).toBe('Reminder: When can you make "January climb"?');
  expect(mail?.text).toContain("is still waiting for your answer.");
  const links = reminders(b).map((m) => /https:\S+\/vote\?t=\S+/.exec(m.text)?.[0] ?? "");
  expect(new Set(links).size).toBe(2);
  for (const link of links) {
    const { pathname, search } = new URL(link);
    expect((await b.another().request(`${pathname}${search}`)).status).toBe(200);
  }
  expect(await f.page()).toContain("<strong>Emailing a reminder:</strong> Sent to 2 people.");
});

it("Undo takes it back, and then it can be pressed again; it needs the form's token", async () => {
  const { b, f } = await asked(["lea", "cat"]);
  expect((await f.press("/remind", { csrf: "nope" })).status).toBe(403);
  await f.press("/remind");
  expect(await f.undo()).toContain("Undone. Nobody was emailed.");
  expect(await b.pass()).toBe(0);
  expect(await f.page()).toContain("Remind 2 people by email");
  await f.press("/remind");
  await f.press("/remind"); // a double press holds one
  expect(await b.pass()).toBe(1);
  expect(reminders(b)).toHaveLength(2);
});

it("once a day for a question: the page says from when, and a press before then sends nothing", async () => {
  const { t, b, f } = await asked(["lea", "cat"]);
  await f.press("/remind");
  t.pass(MINUTE);
  await b.pass(t.now()); // taken at 11:01
  t.pass(3 * HOUR);
  const early = "A reminder goes out at most once a day: the next can from Fri 2 Dec 11:01.";
  const page = await f.page();
  expect(page).toContain(early);
  expect(page).not.toContain("by email</button>");
  const refused = await f.press("/remind");
  expect(refused.status).toBe(409);
  expect(await refused.text()).toContain(early);
  t.pass(DAY - 3 * HOUR - 1);
  expect(await f.page()).toContain(early);
  expect((await f.press("/remind")).status).toBe(409);
  expect(await b.pass()).toBe(0);
  expect(reminders(b)).toHaveLength(2);
  t.pass(2);
  expect(await f.page()).toContain("Remind 2 people by email");
  expect((await f.press("/remind")).status).toBe(303);
  expect(await b.pass()).toBe(1);
  expect(reminders(b)).toHaveLength(4);
});

it("who got a link within the hour isn't reminded yet, and the day's reminder isn't spent on them", async () => {
  const t = clock();
  const b = await browser({ now: t.now });
  const f = await ask(b, ["lea", "cat"]);
  // Before any link went out, sending them is the first time.
  const before = await f.page();
  expect(before).toContain("Email answer links");
  expect(before).not.toContain("by email</button>");
  await f.press("/links");
  await b.pass();
  t.pass(10 * MINUTE);
  const page = await f.page();
  expect(page).toContain("They got a link less than an hour ago. You can remind them from");
  expect(page).not.toContain("by email</button>");
  expect((await f.press("/remind")).status).toBe(409);
  expect(await b.pass(new Date(Date.parse(t.now()) + DAY).toISOString())).toBe(0);
  t.pass(HOUR);
  expect(await f.page()).toContain("Remind 2 people by email");
});

it("the minute's changes count: answered meanwhile isn't mailed; all answered, or withdrawn, nobody is", async () => {
  const { b, f } = await asked(["lea", "cat"]);
  const [lea = ""] = f.people;
  await f.press("/remind");
  for (const p of f.planIds) await f.answer(lea, p);
  await b.pass();
  expect(reminders(b).map((m) => m.to)).toEqual(["cat@example.org"]);

  const g = await asked(["lea", "cat"]);
  await g.f.press("/remind");
  for (const id of g.f.people) for (const p of g.f.planIds) await g.f.answer(id, p);
  await g.b.pass();
  expect(reminders(g.b)).toEqual([]);
  const page = await g.f.page();
  expect(page).toContain("Everyone has answered meanwhile, so nobody was emailed.");
  expect(page).not.toContain("by email</button>");

  const h = await asked(["lea", "cat"]);
  await h.f.press("/remind");
  for (const planId of h.f.planIds)
    await withdrawPlan(h.b.storage, await h.f.as(h.f.mara), { planId, now: NOW });
  await h.b.pass();
  expect(reminders(h.b)).toEqual([]);
  expect(await h.f.page()).toContain("Nothing is being asked any more, so nobody was emailed.");
});

it("someone who opted out isn't mailed, and is counted apart", async () => {
  const { b, f } = await asked(["lea", "cat"]);
  await suppress(b.storage, "cat@example.org", { kind: "all" }, NOW);
  await f.press("/remind");
  await b.pass();
  expect(reminders(b).map((m) => m.to)).toEqual(["lea@example.org"]);
  expect(await f.page()).toMatch(
    /<strong>Emailing a reminder:<\/strong> Sent to 1 person\. 1 opted out of email from here/,
  );
});

it("a verified question's reminder goes to their own address, and its link answers", async () => {
  const { b, f } = await asked(["lea", "cat"]);
  await f.press("/verify");
  expect(await f.page()).toContain("Remind 2 people by email");
  await f.press("/remind");
  expect(await b.pass()).toBe(1);
  const lea = reminders(b).find((m) => m.to === "lea@example.org");
  const t = new URL(/https:\S+\/vote\?t=\S+/.exec(lea?.text ?? "")?.[0] ?? "").searchParams.get(
    "t",
  );
  const [first = ""] = f.planIds;
  const phone = b.another();
  const said = await phone.request("/vote", post({ t: t ?? "", [`plan_${first}`]: "yes" }));
  expect(said.status).toBe(303);
  const back = await phone.request(said.headers.get("location") ?? "");
  expect(await back.text()).toContain("Saved: yes.");
});

it("only the organizer sees it or can send it", async () => {
  const { b, f } = await asked(["lea", "cat"]);
  const lea = b.another();
  await addAccount(lea, "lea@example.org");
  expect(await f.page(lea)).not.toMatch(/Remind \d|Copy a reminder/);
  expect((await f.press("/remind", {}, lea)).status).toBe(403);
  expect(await b.pass()).toBe(0);
});

const pasted = (page: string) =>
  /<summary>Copy a reminder<\/summary>[\s\S]*?<textarea[^>]*>([^<]*)<\/textarea>/.exec(page)?.[1];

it("without email, a line to paste, with no link in it, once a link is out", async () => {
  const t = clock();
  const b = await browser({ now: t.now, noMail: true });
  const f = await ask(b, ["dan", "cat"], true);
  const [dan = "", cat = ""] = f.people;
  expect(pasted(await f.page())).toBeUndefined(); // no link is further up yet
  await f.press("/links/copy-all");
  const before = b.writes;
  expect(pasted(await f.page())).toBe(
    `“January climb”: still waiting for ${await f.nameOf(dan)} and ${await f.nameOf(cat)}. The link is further up.`,
  );
  expect(b.writes).toBe(before);
  for (const p of f.planIds) await f.answer(dan, p);
  const one = pasted(await f.page());
  expect(one).toBe(
    `“January climb”: still waiting for ${await f.nameOf(cat)}. The link is further up.`,
  );
  // By email isn't offered, and a POST anyway holds nothing.
  expect(await f.page()).not.toMatch(/Remind \d/);
  expect((await f.press("/remind")).status).toBe(409);
  expect(await b.pass()).toBe(0);
  // Once their links no longer work, none is further up.
  t.pass(15 * DAY);
  expect(pasted(await f.page())).toBeUndefined();
});

it("without email, a shared link out and nobody named: the line has no names", async () => {
  const b = await browser({ now: () => NOW, noMail: true });
  const f = await ask(b, [], true);
  expect(pasted(await f.page())).toBeUndefined();
  await issueShareLink(b.storage, await f.as(f.mara), { now: NOW });
  expect(pasted(await f.page())).toBe(
    "“January climb”: still waiting for some answers. The link is further up.",
  );
});
