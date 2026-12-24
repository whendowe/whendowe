// SPDX-License-Identifier: AGPL-3.0-or-later
import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";
import { SIGNED_IN } from "../../src/events/response.js";
import { HOLD_MS } from "../../src/held.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { shellSignInLink } from "../../src/people/setup.js";
import {
  acceptPlan,
  castVote,
  createPollThread,
  listPlans,
  withdrawPlan,
} from "../../src/plans/plan.js";
import { findThreadForMember } from "../../src/plans/thread.js";
import { heldReloadAssets } from "../../src/web/held-reload.js";
import { CONFIRM_PATH } from "../../src/web/routes/auth.js";
import { PLANS_PATH } from "../../src/web/routes/plans.js";
import { addAccount, type Browser, browser, home, post } from "../property/one-browser.js";

// The question's page after asking (DESIGN §10 rc73): one main button at a time, a member's
// answers on the page itself, and the page showing itself anew once a choice has happened.

const NOW = "2101-12-01T09:00:00.000Z";
const TWO = [
  { startLocal: "2101-12-17T19:00", endLocal: "2101-12-17T21:00" },
  { startLocal: "2101-12-18T19:00", endLocal: "2101-12-18T21:00" },
];

async function signIn(b: Browser, email: string, noMail: boolean) {
  if (!noMail) return addAccount(b, email);
  // As an instance without email signs someone in: a link from its shell.
  await findOrCreatePerson(b.storage, email, { now: NOW });
  const link = await shellSignInLink(b.storage, email, { now: NOW });
  if (!link.ok) throw new Error(link.reason);
  return b.request(CONFIRM_PATH, post({ t: link.token }));
}

/** Mara, signed in on `b`, asks these people. */
async function ask(b: Browser, names: readonly string[], candidates = TWO, noMail = false) {
  await signIn(b, "mara@example.org", noMail);
  const id = async (n: string) =>
    (await findOrCreatePerson(b.storage, `${n}@example.org`, { now: NOW })).id;
  const mara = await id("mara");
  const people: string[] = [];
  for (const n of names) people.push(await id(n));
  const { threadId, planIds } = await createPollThread(b.storage, {
    creatorId: mara,
    group: null,
    fields: {
      title: "Pizza",
      location: null,
      description: null,
      allDay: false,
      tzid: "Europe/Prague",
    },
    candidates,
    people,
    now: NOW,
  });
  const thread = `${PLANS_PATH}/${threadId}`;
  const as = async (personId: string) => {
    const a = await findThreadForMember(b.storage, threadId, personId);
    if (a === null) throw new Error("member");
    return a;
  };
  return {
    mara,
    people,
    thread,
    a: planIds[0] ?? "",
    b: planIds[1] ?? "",
    as,
    vote: async (personId: string, planId: string, answer: "yes" | "no") =>
      castVote(b.storage, await as(personId), { planId, answer, now: NOW, arrival: SIGNED_IN }),
    answers: async (personId: string) =>
      (await listPlans(b.storage, await as(mara))).map(
        (p) => p.votes.find((v) => v.personId === personId)?.answer ?? null,
      ),
    page: async (who: Browser = b) => (await who.request(thread)).text(),
  };
}

/** Every main button on a page, by what it says. */
const mains = (page: string) =>
  [...page.matchAll(/class="(?:btn )?primary"[^>]*>([^<]*)</g)].map((m) => m[1]);
const press = async (b: Browser, path: string, fields: Record<string, string> = {}) =>
  b.request(path, post({ csrf: (await home(b)).csrf, ...fields }));

it("nobody else in it: Share a link is the main button; shared, nothing is until an answer; then Choose", async () => {
  const b = await browser({ now: () => NOW });
  const f = await ask(b, [], TWO.slice(0, 1));
  const alone = await f.page();
  expect(mains(alone)).toEqual(["Share a link"]);
  // Choosing it at once is still there, no longer the main one.
  expect(alone).toMatch(/<button type="submit">Choose A · /);
  await press(b, `${f.thread}/share`);
  expect(mains(await f.page())).toEqual([]);

  const c = await browser({ now: () => NOW });
  const g = await ask(c, ["lea", "cat"]);
  await g.vote(g.people[0] ?? "", g.a, "yes");
  expect(mains(await g.page())).toEqual(["Choose A · Sat 17 Dec, 19:00–21:00"]);
  // Waiting its minute, what there is to press is Undo.
  await press(c, `${g.thread}/p/${g.a}/accept`);
  expect(mains(await g.page())).toEqual([]);
});

it("people named and none sent a link yet: sending it is the main button; sent, nothing is", async () => {
  let now = NOW;
  const b = await browser({ now: () => now });
  const f = await ask(b, ["lea", "cat"]);
  expect(mains(await f.page())).toEqual(["Email answer links"]);
  await press(b, `${f.thread}/links`);
  expect(mains(await f.page())).toEqual([]);
  now = new Date(Date.parse(now) + HOLD_MS + 1000).toISOString();
  expect(await b.pass()).toBe(1);
  const sent = await f.page();
  expect(mains(sent)).toEqual([]);
  // rc73: that was the first time; from an hour on, who hasn't answered can be reminded.
  expect(sent).not.toContain("Email answer links</button>");
  expect(sent).toContain("They got a link less than an hour ago.");
});

it("without email, copying their links is the main button: one person's, or everyone's", async () => {
  for (const [names, main] of [
    [["lea"], /^Copy Guest \d{4}&#39;s link$|^Copy Guest \d{4}'s link$/],
    [["lea", "cat"], /^Make links for everyone without one$/],
  ] as const) {
    const b = await browser({ now: () => NOW, noMail: true });
    const f = await ask(b, names, TWO, true);
    const before = mains(await f.page());
    expect(before).toHaveLength(1);
    expect(before[0]).toMatch(main);
    await press(b, `${f.thread}/links/copy-all`);
    expect(mains(await f.page())).toEqual([]);
  }
});

it("in a pair, the yes that would agree it promises an email only where one is sent (rc60)", async () => {
  for (const noMail of [true, false]) {
    const b = await browser({ now: () => NOW, noMail });
    const f = await ask(b, ["lea"], TWO, noMail);
    const lea = b.another();
    await signIn(lea, "lea@example.org", noMail);
    // Mara's yes came with the question, so Lea's agrees it, in the list and in the calendar.
    const page = await f.page(lea);
    for (const view of ["list", "calendar"]) {
      const form = formOf(page, view);
      expect(form).toContain("Yes, and agree it");
      expect(form).toContain(`Your yes agrees it${noMail ? "" : ", and emails you both"}.</p>`);
    }
  }
});

it("a member who isn't the organizer has answers and no main button", async () => {
  const b = await browser({ now: () => NOW });
  const f = await ask(b, ["lea", "cat"]);
  const lea = b.another();
  await addAccount(lea, "lea@example.org");
  const page = await f.page(lea);
  expect(mains(page)).toEqual([]);
  expect(page).toContain('<button type="submit" class="link">Suggest something else</button>');
});

it("Suggest something else is a quiet link; a draft in progress takes its place; with nothing out, Suggest a plan", async () => {
  const b = await browser({ now: () => NOW });
  const f = await ask(b, ["lea", "cat"]);
  expect(await f.page()).not.toContain("Suggest a plan");
  await press(b, `${f.thread}/drafts`);
  const drafting = await f.page();
  expect(drafting).toContain(`<a href="${f.thread}/draft">Back to your draft</a>`);
  expect(drafting).not.toContain("Suggest something else");
  await press(b, `${f.thread}/draft/discard`);
  // Decided: still quiet.
  await acceptPlan(b.storage, await f.as(f.mara), { planId: f.a, now: NOW });
  const decided = await f.page();
  expect(decided).toContain("Suggest something else");
  expect(mains(decided)).toEqual([]);

  const c = await browser({ now: () => NOW });
  const g = await ask(c, ["lea", "cat"]);
  for (const planId of [g.a, g.b])
    await withdrawPlan(c.storage, await g.as(g.mara), { planId, now: NOW });
  expect(mains(await g.page())).toEqual(["Suggest a plan"]);
});

/** The page's one form of a view, or "". */
const formOf = (page: string, view: string) =>
  new RegExp(`<form [^>]*data-view="${view}"[\\s\\S]*?</form>`).exec(page)?.[0] ?? "";

it("signed in, a member answers on the question's page, above where it stands, each tap saved", async () => {
  const b = await browser({ now: () => NOW });
  const f = await ask(b, ["lea", "cat"]);
  const lea = b.another();
  await addAccount(lea, "lea@example.org");
  const before = lea.writes;
  const page = await f.page(lea);
  expect(lea.writes).toBe(before);
  const list = formOf(page, "list");
  expect(list).toContain(`action="${f.thread}/answers" data-view="list">`);
  expect(page.indexOf(list)).toBeLessThan(page.indexOf("<h3>Where it stands</h3>"));
  expect(page).toMatch(/<div data-view="list table"><h3>Where it stands<\/h3><div class="scroll">/);
  expect(
    [...page.matchAll(/data-show="(\w+)" aria-current="(\w+)"/g)].map((m) => m.slice(1)),
  ).toEqual([
    ["list", "true"],
    ["table", "false"],
    ["calendar", "false"],
  ]);
  // The buttons are in the list and in the calendar, once each, and nowhere else.
  const yes = `name="plan_${f.a}" value="yes"`;
  expect(list.split(yes)).toHaveLength(2);
  expect(formOf(page, "calendar").split(yes)).toHaveLength(2);
  expect(page.split(yes)).toHaveLength(3);
  expect(page).not.toContain("Waiting for your answer");

  const { csrf } = await home(lea);
  const tap = (value: string) =>
    lea.request(`${f.thread}/answers`, post({ csrf, view: "list", [`plan_${f.a}`]: value }));
  const saved = await tap("yes");
  expect(saved.headers.get("location")).toBe(`${f.thread}?view=list`);
  expect(await f.answers(f.people[0] ?? "")).toEqual(["yes", null]);
  expect(formOf(await f.page(lea), "list")).toContain("Saved: yes. Tap it again to take it back.");
  // Taken back, its Undo is in the list.
  const back = (await tap("none")).headers.get("location") ?? "";
  expect(back).toBe(`${f.thread}?took=${f.a}%3Ayes&view=list`);
  expect(formOf(await (await lea.request(back)).text(), "list")).toContain("Took back your yes.");
});

it("the table alone hides the answers, not the grid; one option has no icons", async () => {
  const b = await browser({ now: () => NOW });
  const f = await ask(b, ["lea", "cat"]);
  const table = await (await b.request(`${f.thread}?view=table`)).text();
  expect(formOf(table, "list")).toContain('data-view="list" hidden>');
  expect(table).toContain('<div data-view="list table">');
  const calendar = await (await b.request(`${f.thread}?view=calendar`)).text();
  expect(calendar).toContain('<div data-view="list table" hidden>');
  expect(formOf(calendar, "calendar")).toContain('data-view="calendar">');

  const c = await browser({ now: () => NOW });
  const g = await ask(c, ["lea", "cat"], TWO.slice(0, 1));
  const one = await (await c.request(`${g.thread}?view=calendar`)).text();
  expect(one).toContain("<h3>Does this work for you?</h3>");
  expect(one).not.toContain("data-views");
  expect(formOf(one, "list")).toContain('data-view="list">');
  expect(one).toContain("<h3>Where it stands</h3>");
});

// --- While a choice waits its minute --------------------------------------------------------

it("the page says it can look again only while a choice waits, and says so of a page that answered a POST", async () => {
  let now = NOW;
  const b = await browser({ now: () => now });
  const f = await ask(b, ["lea", "cat"]);
  await f.vote(f.people[0] ?? "", f.a, "yes");
  expect(await f.page()).not.toContain("data-held-wait");
  await press(b, `${f.thread}/p/${f.a}/accept`);
  now = new Date(Date.parse(now) + 20_000).toISOString();
  const before = b.writes;
  const waiting = await f.page();
  expect(b.writes).toBe(before);
  expect(waiting).toMatch(
    new RegExp(
      `<p class="notice" role="status" data-held-wait="[^"]+" data-in="40000" hidden>That has happened now. <a href="${f.thread}">Show it</a></p>`,
    ),
  );
  // Sharing answers a POST, with a link shown only now: that page is never taken away.
  expect(await (await press(b, `${f.thread}/share`)).text()).toContain(
    'data-in="40000" data-keep hidden>',
  );
  // Nobody else's page knows of it.
  const lea = b.another();
  await addAccount(lea, "lea@example.org");
  expect(await f.page(lea)).not.toContain("data-held-wait");
  now = new Date(Date.parse(now) + HOLD_MS).toISOString();
  expect(await b.pass()).toBe(1);
  expect(await f.page()).not.toContain("data-held-wait");
});

interface Field {
  type: string;
  tagName: string;
  value: string;
  defaultValue: string;
}

/** Runs the page's script against a page of these fields, its answers in turn, to the end. */
async function look(input: {
  readonly answers: readonly (string | null)[];
  readonly fields?: readonly Field[];
  readonly keep?: boolean;
}) {
  const source = /<script>([\s\S]*)<\/script>/.exec(heldReloadAssets().value)?.[1] ?? "";
  const line = {
    hidden: true,
    getAttribute: (name: string) => (name === "data-in" ? "40000" : "h1"),
    hasAttribute: () => input.keep === true,
    querySelector: () => ({ getAttribute: () => "/plans/t" }),
  };
  const waits: number[] = [];
  const asked: string[] = [];
  const next: (() => void)[] = [];
  let reloads = 0;
  runInNewContext(source, {
    document: {
      activeElement: null,
      querySelector: () => line,
      querySelectorAll: () => input.fields ?? [],
    },
    fetch: async (path: string) => {
      const text = input.answers[Math.min(asked.length, input.answers.length - 1)] ?? null;
      asked.push(path);
      if (text === null) throw new Error("offline");
      return { ok: true, redirected: false, text: async () => text };
    },
    setTimeout: (f: () => void, ms: number) => {
      waits.push(ms);
      next.push(f);
    },
    location: {
      reload: () => {
        reloads += 1;
      },
    },
  });
  for (let i = 0; i < 100; i++) {
    const run = next.shift();
    if (run === undefined) break;
    run();
    await new Promise((done) => setTimeout(done, 0));
  }
  return { asked, waits, reloads, shown: !line.hidden };
}
const STILL = '<p data-held-wait="h1" hidden>';

it("the script looks once it is due, reloads once when it has happened, and gives up in the end", async () => {
  const done = await look({ answers: [STILL, null, "<p>Decided</p>"] });
  expect(done).toEqual({
    asked: ["/plans/t", "/plans/t", "/plans/t"],
    waits: [41000, 10000, 10000],
    reloads: 1,
    shown: false,
  });
  const never = await look({ answers: [STILL] });
  expect(never.asked).toHaveLength(30);
  expect(never.reloads).toBe(0);
});

it("the script takes nothing away: something typed, or a page to keep, gets a line instead", async () => {
  const field = (value: string, type = "textarea"): Field => ({
    type,
    tagName: "TEXTAREA",
    value,
    defaultValue: "",
  });
  const happened = ["<p>Decided</p>"];
  for (const kept of [
    await look({ answers: happened, fields: [field("half a no")] }),
    await look({ answers: happened, keep: true }),
  ])
    expect([kept.reloads, kept.shown]).toEqual([0, true]);
  // The view a script wrote into a hidden field is nobody's typing.
  const hidden = await look({ answers: happened, fields: [field("table", "hidden"), field("")] });
  expect([hidden.reloads, hidden.shown]).toEqual([1, false]);
});
