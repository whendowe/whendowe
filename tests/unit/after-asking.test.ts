// SPDX-License-Identifier: AGPL-3.0-or-later
import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";
import { z } from "zod";
import { SIGNED_IN } from "../../src/events/response.js";
import { HOLD_MS } from "../../src/held.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { castVote, createPollThread, listPlans } from "../../src/plans/plan.js";
import { issueShareLink } from "../../src/plans/share.js";
import { findThreadForMember } from "../../src/plans/thread.js";
import { issueVoteLinks } from "../../src/plans/vote-link.js";
import { askCountAssets } from "../../src/web/ask-count.js";
import { ASK_PATH } from "../../src/web/routes/ask.js";
import { PLANS_PATH } from "../../src/web/routes/plans.js";
import { VOTE_PATH } from "../../src/web/routes/respond.js";
import { SHARE_PATH } from "../../src/web/routes/share.js";
import {
  addAccount,
  type Browser,
  browser,
  home,
  nameActive,
  post,
  written,
} from "../property/one-browser.js";

// After asking (DESIGN §10 rc73), around the question's page: the Ask page's count and what it
// says of asking nobody, home while a choice waits and for options far ahead, and what a guest
// is told — what comes next, and their name asked for after a tap made without it.

const NOW = "2101-12-01T09:00:00.000Z";
const TWO = [
  { startLocal: "2101-12-10T19:00", endLocal: "2101-12-10T21:00" },
  { startLocal: "2102-02-18T19:00", endLocal: "2102-02-18T21:00" },
];

async function ask(b: Browser, names: readonly string[], candidates = TWO) {
  await addAccount(b, "mara@example.org");
  await nameActive(b, "mara@example.org");
  const id = async (n: string) =>
    (await findOrCreatePerson(b.storage, `${n}@example.org`, { now: NOW })).id;
  const mara = await id("mara");
  const people: string[] = [];
  for (const n of names) people.push(await id(n));
  const { threadId, planIds } = await createPollThread(b.storage, {
    creatorId: mara,
    group: null,
    fields: { title: "Pizza", location: null, description: null, allDay: false, tzid: "UTC" },
    candidates,
    people,
    now: NOW,
  });
  const access = async (personId = mara) => {
    const a = await findThreadForMember(b.storage, threadId, personId);
    if (a === null) throw new Error("member");
    return a;
  };
  return {
    people,
    access,
    a: planIds[0] ?? "",
    b: planIds[1] ?? "",
    thread: `${PLANS_PATH}/${threadId}`,
    share: async () => {
      const made = await issueShareLink(b.storage, await access(), { now: NOW });
      if (made.kind !== "issued") throw new Error(made.kind);
      return { path: `${SHARE_PATH}?t=${encodeURIComponent(made.token)}`, t: made.token };
    },
    vote: async (personId: string) => {
      const issued = await issueVoteLinks(b.storage, await access(), { now: NOW });
      if (issued.kind !== "issued") throw new Error(issued.kind);
      const t = issued.links.find((l) => l.personId === personId)?.token ?? "";
      return { path: `${VOTE_PATH}?t=${encodeURIComponent(t)}`, t };
    },
  };
}
const get = async (b: Browser, path: string) => (await b.request(path)).text();

// --- The Ask page ---------------------------------------------------------------------------

it("asking nobody yet reads as fine; typed addresses are said to be asked, script or not", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "mara@example.org");
  const { csrf } = await home(b);
  const started = await b.request(ASK_PATH, post({ csrf, title: "Pizza" }));
  const path = started.headers.get("location") ?? "";
  const days = { o0e0day: "2101-12-10", o0e0from: "19:00", o0e0to: "21:00", o1e0day: "2101-12-11" };
  await b.request(path, post({ csrf, title: "Pizza", ...days, act: "save" }));
  await b.request(path, post({ csrf, title: "Pizza", ...days, act: "option" }));
  const page = await get(b, path);
  expect(page).toContain(
    '<p class="readback" data-nobody>Nobody added. You can ask, then share one link in your group chat.</p>',
  );
  expect(page).toContain('value="ask" data-asked="0" data-by=" by email">Ask</button>');
  expect(page).toContain(
    '<p class="small muted" data-typed hidden>The addresses typed above are asked too.</p>',
  );
  expect(page).toContain(
    '<noscript><p class="small muted">Addresses typed above and not added yet are asked too.</p></noscript>',
  );
  // Any button adds what was typed, so the count drawn next has it.
  await b.request(
    path,
    post({ csrf, title: "Pizza", ...days, email: "lea@example.org cat@example.org", act: "save" }),
  );
  const saved = await get(b, path);
  expect(saved).toContain('data-asked="2" data-by=" by email">Ask 2 people by email</button>');
  expect(saved).not.toContain("data-nobody>");
});

const fn = z.custom<(...args: unknown[]) => unknown>((v) => typeof v === "function");
const count = z.object({ WhenDoWeAskCount: z.object({ typed: fn, label: fn }) });

it("the script counts each address typed once, and none already added", () => {
  const source = /<script>([\s\S]*)<\/script>/.exec(askCountAssets().value)?.[1] ?? "";
  const sandbox: Record<string, unknown> = {};
  runInNewContext(source, sandbox);
  // No backtick, dollar-brace or backslash: a tagged template would cook them.
  expect(source).not.toMatch(/[\\`]|\$\{/);
  const { typed, label } = count.parse(sandbox).WhenDoWeAskCount;
  const added = ["Lea@example.org"];
  expect(typed("", added)).toBe(0);
  expect(typed("cat@example.org, tom@example.org\n CAT@example.org;lea@example.org", added)).toBe(
    2,
  );
  // Still being typed: not an address yet.
  expect(typed("cat @example.org", [])).toBe(0);
  expect([0, 1, 2].map((n) => label(n, " by email"))).toEqual([
    "Ask",
    "Ask 1 person by email",
    "Ask 2 people by email",
  ]);
  expect(label(2, "")).toBe("Ask 2 people");
});

// --- Home -----------------------------------------------------------------------------------

it("while a choice waits its minute, the organizer's home says so in place of choose; nobody else's", async () => {
  let now = NOW;
  const b = await browser({ now: () => now });
  const f = await ask(b, ["lea", "cat"]);
  for (const id of f.people)
    for (const planId of [f.a, f.b])
      await castVote(b.storage, await f.access(id), {
        planId,
        answer: planId === f.a ? "yes" : "no",
        now: NOW,
        arrival: SIGNED_IN,
      });
  expect((await home(b)).text).toContain("everyone answered: choose");
  const { csrf } = await home(b);
  await b.request(`${f.thread}/p/${f.a}/accept`, post({ csrf }));
  const before = b.writes;
  const waiting = (await home(b)).text;
  expect(b.writes).toBe(before);
  expect(waiting).toContain(
    `<a href="${f.thread}">Pizza</a> <span class="muted">· Choosing A · Undo is on its page</span>`,
  );
  expect(waiting).not.toContain("everyone answered");
  const lea = b.another();
  await addAccount(lea, "lea@example.org");
  expect((await home(lea)).text).not.toContain("Choosing");
  now = new Date(Date.parse(now) + HOLD_MS + 1000).toISOString();
  expect(await b.pass()).toBe(1);
  expect((await home(b)).text).not.toContain("Choosing");
});

it("home shows an option past its 14 days under its month, whether or not it waits for you (rc76)", async () => {
  const b = await browser({ now: () => NOW });
  const f = await ask(b, ["lea", "cat"]);
  const list = (text: string) =>
    text.slice(text.indexOf('data-view="list"'), text.indexOf('data-view="calendar"'));
  const letters = (text: string) =>
    [...list(text).matchAll(/<li class="opt">.*?<span class="letter">(\w)<\/span>/g)].map(
      (m) => m[1],
    );
  // Mara's own yes is in for both: the far one doesn't wait for her.
  expect(letters((await home(b)).text)).toEqual(["A", "B"]);
  const lea = b.another();
  await addAccount(lea, "lea@example.org");
  const text = written((await home(lea)).text);
  expect(letters(text)).toEqual(["A", "B"]);
  expect(list(text)).toMatch(/<span class="n">10<\/span>[\s\S]*<span class="when">\w+ 18 /);
  expect(list(text)).toContain("· not answered");
  await castVote(b.storage, await f.access(f.people[0] ?? ""), {
    planId: f.b,
    answer: "no",
    now: NOW,
    arrival: SIGNED_IN,
  });
  const answered = list((await home(lea)).text);
  expect(letters((await home(lea)).text)).toEqual(["A", "B"]);
  expect(answered.slice(answered.indexOf(" 18 "))).toContain("· you: no");
});

// --- A guest --------------------------------------------------------------------------------

it("after a guest answers, the page says who decides; in a pair, what settles it; before, nothing", async () => {
  const b = await browser({ now: () => NOW });
  const f = await ask(b, ["lea", "cat"]);
  const link = await f.vote(f.people[0] ?? "");
  const phone = b.another();
  const next = "mara decides. This link will show the time.";
  expect(await get(phone, link.path)).not.toContain(next);
  await phone.request(VOTE_PATH, post({ t: link.t, [`plan_${f.a}`]: "yes" }));
  expect(await get(phone, link.path)).toContain(`<p class="muted">${next}</p>`);

  const c = await browser({ now: () => NOW });
  const g = await ask(c, ["lea"]);
  const pair = await g.vote(g.people[0] ?? "");
  await c.request(VOTE_PATH, post({ t: pair.t, [`plan_${g.a}`]: "no" }));
  const text = await get(c.another(), pair.path);
  expect(text).toContain(
    "Once you and mara both say yes to a time, that's it. This link will show the time.",
  );
  expect(text).not.toContain("decides.");
});

/** The name step's own form, as a browser would send it with this name. */
async function giveName(who: Browser, page: string, name: string) {
  const form = /<form class="stack" method="post" action="\/s">[\s\S]*?<\/form>/.exec(page)?.[0];
  if (form === undefined) throw new Error("no name step");
  const fields = [...form.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)].map(
    (m) => [m[1] ?? "", m[2] ?? ""] as const,
  );
  return who.request(SHARE_PATH, post({ ...Object.fromEntries(fields), name }));
}
const votesOf = async (b: Browser, f: Awaited<ReturnType<typeof ask>>, name: string) => {
  const access = await f.access();
  const id = access.members.find((m) => m.shown.name === name)?.personId;
  return (await listPlans(b.storage, access)).map(
    (p) => p.votes.find((v) => v.personId === id)?.answer ?? null,
  );
};

it("a tap before the name is kept: the page asks for the name, and giving it sends both", async () => {
  const b = await browser({ now: () => NOW });
  const f = await ask(b, []);
  const { path, t } = await f.share();
  const phone = b.another();
  const page = await get(phone, path);
  // The browser no longer refuses the tap, so the tap reaches the app.
  expect(page).toMatch(/<input name="name" value="" maxlength="40" autocomplete="off" \/>/);
  const before = phone.writes;
  const asked = await phone.request(
    SHARE_PATH,
    post({
      t,
      name: "",
      [`plan_${f.a}`]: "yes",
      note: "<b>Late</b>",
      view: "calendar",
      weeks: "2101-12-01",
      on: "2101-12-10",
    }),
  );
  expect(asked.status).toBe(400);
  expect(asked.headers.get("cache-control")).toBe("no-store");
  expect(asked.headers.get("referrer-policy")).toBe("no-referrer");
  expect(phone.writes).toBe(before);
  const step = written(await asked.text());
  expect(step).toContain("<h2>What's your name?</h2>");
  expect(step).toContain("<li><strong>yes</strong> to Sat 10 Dec, 19:00–21:00</li>");
  expect(step).not.toContain("<b>Late</b>");
  expect(step).toContain('value="&lt;b&gt;Late&lt;/b&gt;"');
  // Mara's name is taken: asked again, with the answer still there.
  const taken = await giveName(phone, step, "mara");
  expect(taken.status).toBe(409);
  const again = await taken.text();
  expect(again).toContain("already goes by that name");
  expect(again).toContain('name="name" value="mara"');
  const saved = await giveName(phone, again, "Kestrel");
  expect(saved.status).toBe(200);
  const done = await saved.text();
  expect(done).toContain("Thanks — your answer is saved.");
  expect(done).toContain("mara decides. This link will show the time.");
  // Back where it was tapped.
  expect(done).toContain('<input type="hidden" name="view" value="calendar" />');
  expect(await votesOf(b, f, "Kestrel")).toEqual(["yes", null]);
});

it("a note alone is kept too; taking back what was never given asks for nothing", async () => {
  const b = await browser({ now: () => NOW });
  const f = await ask(b, []);
  const { t } = await f.share();
  const phone = b.another();
  const step = await (
    await phone.request(SHARE_PATH, post({ t, name: "", note: "After 8" }))
  ).text();
  expect(step).toContain("Your note isn't sent yet: your name sends it.");
  expect(step).toContain("Send my note");
  const none = await phone.request(SHARE_PATH, post({ t, name: "", [`plan_${f.a}`]: "none" }));
  expect(none.status).toBe(400);
  expect(await none.text()).toContain("Tap an answer, or write a note first.");
  expect((await f.access()).members).toHaveLength(1);
});
