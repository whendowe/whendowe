// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { stmt } from "../../src/db/port.js";
import { SIGNED_IN } from "../../src/events/response.js";
import { MailCapReachedError } from "../../src/mail/capped.js";
import type { MailMessage } from "../../src/mail/port.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import {
  acceptPlan,
  castVote,
  createPollThread,
  listPlans,
  withdrawPlan,
} from "../../src/plans/plan.js";
import { findThreadForMember } from "../../src/plans/thread.js";
import { suppress } from "../../src/privacy/suppression.js";
import { PLANS_PATH } from "../../src/web/routes/plans.js";
import { sendResultMail } from "../../src/web/routes/respond.js";
import { addAccount, type Browser, browser, home, post } from "../property/one-browser.js";

// Choosing an option (DESIGN §10 *Asking when*, rc46): the organizer's one main button under
// where it stands; held a minute with Undo; then accepted, and everyone told the result at
// their own tier, opt-outs dropped, the signed-in given a link.

const NOW = "2101-12-01T09:00:00.000Z";
const result = (b: Browser) => b.sent.filter((m) => m.subject.startsWith("Decided:"));

async function poll(b: Browser, names: readonly string[] = ["lea", "cat"]) {
  await addAccount(b, "mara@example.org");
  const mara = await findOrCreatePerson(b.storage, "mara@example.org", { now: NOW });
  const people = [];
  for (const n of names)
    people.push((await findOrCreatePerson(b.storage, `${n}@example.org`, { now: NOW })).id);
  const { threadId, planIds } = await createPollThread(b.storage, {
    creatorId: mara.id,
    group: null,
    fields: {
      title: "Pizza",
      location: "Ann's <flat>",
      description: null,
      allDay: false,
      tzid: "Europe/Prague",
    },
    candidates: [
      { startLocal: "2101-12-17T19:00", endLocal: "2101-12-17T21:00" },
      { startLocal: "2101-12-18T19:00", endLocal: "2101-12-18T21:00" },
    ],
    people,
    now: NOW,
  });
  const thread = `${PLANS_PATH}/${threadId}`;
  const as = async (id: string) => {
    const a = await findThreadForMember(b.storage, threadId, id);
    if (a === null) throw new Error("member");
    return a;
  };
  const [lea = ""] = people;
  const [thu = ""] = planIds;
  // Lea's yes to A makes A lead (B has only Mara's).
  await castVote(b.storage, await as(lea), {
    planId: thu,
    answer: "yes",
    now: NOW,
    arrival: SIGNED_IN,
  });
  const page = async () => (await b.request(thread)).text();
  return { mara: mara.id, people, threadId, planIds, thread, as, page };
}

it("the organizer's main button chooses the leader; it waits with Undo, then everyone is told", async () => {
  const b = await browser({ now: () => NOW });
  const f = await poll(b);
  const [thu = ""] = f.planIds;
  const before = await f.page();
  expect(before).toContain(`action="${f.thread}/p/${thu}/accept"`);
  expect(before).toContain(">Choose A · Sat 17 Dec, 19:00–21:00</button>");
  expect(before).toContain("Choosing emails everyone asked the result.");

  const res = await b.request(`${f.thread}/p/${thu}/accept`, post({ csrf: (await home(b)).csrf }));
  expect(res.status).toBe(303);
  expect(res.headers.get("location")).toBe(f.thread);
  const waiting = await f.page();
  expect(waiting).toContain(
    "<strong>Choosing A · Sat 17 Dec, 19:00–21:00</strong> — in about a minute",
  );
  expect(waiting).not.toContain(">Choose A ·"); // not offered twice
  expect((await listPlans(b.storage, await f.as(f.mara))).map((p) => p.status)).toEqual([
    "on_table",
    "on_table",
  ]); // nothing has changed for anyone yet
  expect(result(b)).toEqual([]);

  expect(await b.pass()).toBe(1);
  expect((await listPlans(b.storage, await f.as(f.mara))).map((p) => p.status)).toEqual([
    "accepted",
    "replaced",
  ]);
  expect(await f.page()).toContain(
    "<strong>Choosing A · Sat 17 Dec, 19:00–21:00:</strong> Chosen. Emailed 3 people the result.",
  );
  expect(
    result(b)
      .map((m) => m.to)
      .sort(),
  ).toEqual(["cat@example.org", "lea@example.org", "mara@example.org"]);
  const lea = result(b).find((m) => m.to === "lea@example.org");
  expect(lea?.subject).toBe('Decided: "Pizza"');
  expect(lea?.text).toMatch(
    /^Guest \d+ chose Sat 17 Dec, 19:00–21:00 for "Pizza"\.\n\n- Pizza, Sat 17 Dec, 19:00–21:00, Ann's <flat>\nTimes are in Prague\.\n\nIt is in your/,
  );
  expect(lea?.text.match(/Prague/g)).toHaveLength(1); // the zone, once (rc73)
  expect(lea?.cause).toMatchObject({ kind: "from", senderId: f.mara, groupId: null });
  expect(lea?.text).not.toContain("See it:"); // Lea has never signed in
  expect(lea?.text).not.toContain("mara@example.org");
  const mara = result(b).find((m) => m.to === "mara@example.org");
  expect(mara?.text).toMatch(/^You chose Sat 17 Dec, 19:00–21:00 for "Pizza"\./);
  expect(mara?.text).toMatch(/\nSee it: https:\/\/whendowe\.example\/events\/[0-9a-f-]+\n/);
});

it("someone who sees only busy time is told when, never what it is", async () => {
  const b = await browser({ now: () => NOW });
  const f = await poll(b);
  const [, cat = ""] = f.people;
  const planId = f.planIds[0] ?? "";
  expect((await acceptPlan(b.storage, await f.as(f.mara), { planId, now: NOW })).kind).toBe(
    "accepted",
  );
  await b.storage.batch([
    stmt("UPDATE event_participation SET visibility = 'BUSY' WHERE person_id = ?", cat),
  ]);
  for (const how of ["chose", "agreed"] as const) {
    const sent: MailMessage[] = [];
    await sendResultMail(
      {
        storage: b.storage,
        mail: {
          send: async (m) => {
            sent.push(m);
          },
        },
        publicBaseUrl: "https://whendowe.example",
        now: () => NOW,
      },
      await f.as(f.mara),
      { planId, how },
    );
    const [toCat, toLea] = ["cat", "lea"].map((n) => sent.find((m) => m.to === `${n}@example.org`));
    expect(toCat?.subject).toBe("Decided: Sat 17 Dec, 19:00–21:00");
    expect(JSON.stringify(toCat)).not.toMatch(/Pizza|flat/);
    expect(toCat?.text).toContain("- Busy, Sat 17 Dec, 19:00–21:00");
    expect(toLea?.subject).toBe('Decided: "Pizza"');
  }
});

it("one time asked by email names its zone once (rc73)", async () => {
  const b = await browser({ now: () => NOW });
  const f = await poll(b);
  await withdrawPlan(b.storage, await f.as(f.mara), { planId: f.planIds[1] ?? "", now: NOW });
  await b.request(`${f.thread}/links`, post({ csrf: (await home(b)).csrf }));
  expect(await b.pass()).toBe(1);
  const lea = b.sent.find((m) => m.to === "lea@example.org");
  expect(lea?.text).toContain(
    'whether you can make "Pizza" on Sat 17 Dec, 19:00–21:00 (Prague time).\n\nAnswer here',
  );
  expect(lea?.text.match(/Prague/g)).toHaveLength(1);
});

it("Undo within the minute: nothing is chosen and nobody is emailed", async () => {
  const b = await browser({ now: () => NOW });
  const f = await poll(b);
  const [thu = ""] = f.planIds;
  await b.request(`${f.thread}/p/${thu}/accept`, post({ csrf: (await home(b)).csrf }));
  const undo = /action="([^"]+\/held\/[^"]+\/undo)"/.exec(await f.page())?.[1] ?? "";
  await b.request(undo, post({ csrf: (await home(b)).csrf }));
  expect(await b.pass()).toBe(0);
  expect(result(b)).toEqual([]);
  expect(
    (await listPlans(b.storage, await f.as(f.mara))).every((p) => p.status === "on_table"),
  ).toBe(true);
});

it("withdrawn in the minute, nothing is chosen; only the organizer may press; a tie has no button", async () => {
  const b = await browser({ now: () => NOW });
  const f = await poll(b);
  const [thu = "", fri = ""] = f.planIds;
  await b.request(`${f.thread}/p/${thu}/accept`, post({ csrf: (await home(b)).csrf }));
  await withdrawPlan(b.storage, await f.as(f.mara), { planId: thu, now: NOW });
  await b.pass();
  expect(await f.page()).toContain("That isn&#39;t being asked any more, so nothing was chosen.");
  expect(result(b)).toEqual([]);

  // Lea is not the organizer: no button, and the route refuses.
  await addAccount(b, "lea@example.org");
  expect(await f.page()).not.toContain(">Choose ");
  const refused = await b.request(
    `${f.thread}/p/${fri}/accept`,
    post({ csrf: (await home(b)).csrf }),
  );
  expect(refused.status).toBe(403);
  expect(await b.pass()).toBe(0);

  const c = await browser({ now: () => NOW });
  const g = await poll(c, ["lea", "cat"]);
  await castVote(c.storage, await g.as(g.people[1] ?? ""), {
    planId: g.planIds[1] ?? "",
    answer: "yes",
    now: NOW,
    arrival: SIGNED_IN,
  });
  expect(await g.page()).not.toContain(">Choose "); // 2–2: a tie leads nothing
});

it("the result drops opt-outs through the app's seam, is at each reader's tier, and stops at the cap", async () => {
  // Opted out: Cat is never mailed; the rest are.
  const c = await browser({ now: () => NOW });
  const g = await poll(c, ["lea", "cat"]);
  await suppress(c.storage, "cat@example.org", { kind: "all" }, NOW);
  await c.request(`${g.thread}/p/${g.planIds[0]}/accept`, post({ csrf: (await home(c)).csrf }));
  await c.pass();
  expect(
    result(c)
      .map((m) => m.to)
      .sort(),
  ).toEqual(["lea@example.org", "mara@example.org"]);

  // A BUSY reader reads only the time: no title, no place.
  const d = await browser({ now: () => NOW });
  const h = await poll(d, ["lea"]);
  const hm = await h.as(h.mara);
  await acceptPlan(d.storage, hm, { planId: h.planIds[0] ?? "", now: NOW });
  await d.storage.batch([
    {
      sql: "UPDATE event_participation SET visibility = 'BUSY' WHERE person_id = ?",
      params: [h.people[0] ?? ""],
    },
  ]);
  const sent: { to: string; text: string }[] = [];
  const mailed = await sendResultMail(
    {
      storage: d.storage,
      mail: {
        send: async (m) => {
          sent.push({ to: m.to, text: m.text });
        },
      },
      publicBaseUrl: "https://x.example",
      now: () => NOW,
    },
    hm,
    { planId: h.planIds[0] ?? "", how: "chose" },
  );
  expect(mailed).toEqual({ sent: 2, optedOut: 0, failed: 0, capped: null });
  const busy = sent.find((m) => m.to === "lea@example.org")?.text ?? "";
  expect(busy).toContain("- Busy, Sat 17 Dec, 19:00–21:00\n");
  expect(busy).not.toContain("Pizza,");
  expect(busy).not.toContain("Ann's");
  // Not accepted (yet, or any more): nobody is told.
  expect(
    await sendResultMail(
      {
        storage: d.storage,
        mail: { send: async () => {} },
        publicBaseUrl: "https://x.example",
        now: () => NOW,
      },
      hm,
      { planId: h.planIds[1] ?? "", how: "chose" },
    ),
  ).toEqual({ sent: 0, optedOut: 0, failed: 0, capped: null });

  // The cap: the first refusal stops the rest, and the chooser reads how many weren't told.
  let tried = 0;
  const e = await browser({
    now: () => NOW,
    mailFails: (m) => {
      if (!m.subject.startsWith("Decided:")) return null;
      tried += 1;
      return new MailCapReachedError({ daily: 1, monthly: 1 });
    },
  });
  const k = await poll(e, ["lea", "cat"]);
  await e.request(`${k.thread}/p/${k.planIds[0]}/accept`, post({ csrf: (await home(e)).csrf }));
  await e.pass();
  expect(await k.page()).toMatch(
    /Chosen\. Emailed 0 people the result\. Couldn(&#39;|')t email 3\./,
  );
  expect(tried).toBe(1);
});

it("the route refuses what can't be chosen, and says why", async () => {
  const b = await browser({ now: () => NOW });
  const f = await poll(b);
  const [thu = "", fri = ""] = f.planIds;
  const csrf = async () => (await home(b)).csrf;
  expect((await b.request(`${f.thread}/p/nope/accept`, post({ csrf: await csrf() }))).status).toBe(
    404,
  );
  await acceptPlan(b.storage, await f.as(f.mara), { planId: thu, now: NOW });
  const late = await b.request(`${f.thread}/p/${fri}/accept`, post({ csrf: await csrf() }));
  expect(late.status).toBe(409);
  expect(await late.text()).toContain("This isn&#39;t being asked any more.");
  expect(await b.pass()).toBe(0);

  const c = await browser({ now: () => NOW });
  const g = await poll(c);
  await addAccount(c, "lea@example.org");
  const theirs = await c.request(
    `${g.thread}/p/${g.planIds[0]}/accept`,
    post({ csrf: (await home(c)).csrf }),
  );
  expect(theirs.status).toBe(403);
  expect(await theirs.text()).toContain("Only the organizer chooses here.");
});

it("waiting vote links don't hide the Choose button; a waiting choice of a plan gone just says Choosing", async () => {
  const b = await browser({ now: () => NOW });
  const f = await poll(b);
  await b.request(`${f.thread}/links`, post({ csrf: (await home(b)).csrf }));
  const page = await f.page();
  expect(page).toContain("<strong>Emailing answer links</strong> — in about a minute");
  expect(page).toContain(">Choose A ·");
  await b.storage.batch([
    {
      sql: `INSERT INTO held_action (id, actor_id, thread_id, kind, args, due_at, created_at)
            VALUES ('gone-1', ?, ?, 'choose', '{"planId":"nope"}', ?, ?)`,
      params: [f.mara, f.threadId, "2101-12-01T09:01:00.000Z", NOW],
    },
  ]);
  const gone = await f.page();
  expect(gone).toContain("<strong>Choosing</strong> — in about a minute");
  expect(gone).not.toContain(">Choose A ·"); // one choice waiting is enough
});

it("the runner refuses what it can't act on; one told is a person; a failed send is counted", async () => {
  const b = await browser({
    now: () => NOW,
    mailFails: (m) =>
      m.subject.startsWith("Decided:") && m.to === "cat@example.org" ? new Error("bounced") : null,
  });
  const f = await poll(b);
  for (const [threadId, args] of [
    [null, { planId: f.planIds[0] }],
    [f.threadId, {}],
    [f.threadId, { planId: 7 }],
  ] as const)
    await b.storage.batch([
      {
        sql: `INSERT INTO held_action (id, actor_id, thread_id, kind, args, due_at, created_at)
              VALUES (?, ?, ?, 'choose', ?, ?, ?)`,
        params: [
          `bad-${JSON.stringify(args)}-${threadId}`,
          f.mara,
          threadId,
          JSON.stringify(args),
          NOW,
          NOW,
        ],
      },
    ]);
  expect(await b.pass()).toBe(3);
  const outcomes = await b.storage.query({
    sql: "SELECT outcome FROM held_action WHERE id LIKE 'bad-%'",
    params: [],
  });
  expect(new Set(outcomes.map((o) => o.outcome))).toEqual(
    new Set(["You're no longer in this question, so nothing was chosen."]),
  );
  expect(result(b)).toEqual([]);

  // Lea opted out, Cat's send bounces: one person told, one counted as not.
  await suppress(b.storage, "lea@example.org", { kind: "all" }, NOW);
  await b.request(`${f.thread}/p/${f.planIds[0]}/accept`, post({ csrf: (await home(b)).csrf }));
  await b.pass();
  expect(await f.page()).toMatch(
    /Chosen\. Emailed 1 person the result\. 1 opted out of email from here, so wasn(&#39;|')t told\. Couldn(&#39;|')t email 1\.</,
  );
});

// --- two people agreeing (owner, 2026-11-16: one more layer of paper trail) -------------

it("a pair's agreeing yes says so, and both are emailed the result at once — by the plan page", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "mara@example.org");
  const mara = await findOrCreatePerson(b.storage, "mara@example.org", { now: NOW });
  const lea = await findOrCreatePerson(b.storage, "lea@example.org", { now: NOW });
  const { threadId, planIds } = await createPollThread(b.storage, {
    creatorId: lea.id,
    group: null,
    fields: { title: "Coffee", location: null, description: null, allDay: true, tzid: null },
    candidates: [
      { startLocal: "2101-12-21", endLocal: "2101-12-22" },
      { startLocal: "2101-12-22", endLocal: "2101-12-23" },
    ],
    people: [mara.id],
    now: NOW,
  });
  const [mon = ""] = planIds;
  const planPage = `${PLANS_PATH}/${threadId}/p/${mon}`;
  // Lea made it, so her yes is there: Mara's agrees it, and the page says it emails both.
  const before = await (await b.request(planPage)).text();
  expect(before).toContain(">Yes, and agree it<");
  expect(before).toContain("Your yes agrees it, and emails you both.");
  const res = await b.request(
    `${planPage}/vote`,
    post({ csrf: (await home(b)).csrf, answer: "yes" }),
  );
  expect(res.status).toBe(303);
  expect(await b.pass()).toBe(0); // not held: it is an answer
  expect(
    result(b)
      .map((m) => m.to)
      .sort(),
  ).toEqual(["lea@example.org", "mara@example.org"]);
  const toLea = result(b).find((m) => m.to === "lea@example.org");
  expect(toLea?.text).toMatch(
    /^Wed 21 Dec, all day is agreed for "Coffee": both of you said yes\.\n/,
  );
  expect(toLea?.cause).toMatchObject({ senderId: mara.id });
  // An if need be agrees nothing: no line, no mail.
  expect(await (await b.request(planPage)).text()).not.toContain("emails you both");
});

it("by the emailed link: the agreeing yes tells both; an if need be tells nobody", async () => {
  const b = await browser({ now: () => NOW });
  const mara = await findOrCreatePerson(b.storage, "mara@example.org", { now: NOW });
  const lea = await findOrCreatePerson(b.storage, "lea@example.org", { now: NOW });
  const { threadId, planIds } = await createPollThread(b.storage, {
    creatorId: mara.id,
    group: null,
    fields: { title: "Coffee", location: null, description: null, allDay: true, tzid: null },
    candidates: [
      { startLocal: "2101-12-21", endLocal: "2101-12-22" },
      { startLocal: "2101-12-22", endLocal: "2101-12-23" },
    ],
    people: [lea.id],
    now: NOW,
  });
  const access = await findThreadForMember(b.storage, threadId, mara.id);
  if (access === null) throw new Error("member");
  const { issueVoteLinks } = await import("../../src/plans/vote-link.js");
  const issued = await issueVoteLinks(b.storage, access, { now: NOW });
  if (issued.kind !== "issued") throw new Error(issued.kind);
  const t = issued.links[0]?.token ?? "";
  const [mon = "", tue = ""] = planIds;
  const page = await (await b.request(`/vote?t=${encodeURIComponent(t)}`)).text();
  expect(page).toContain("Your yes agrees it, and emails you both.");
  await b.request("/vote", post({ t, [`plan_${tue}`]: "ifneedbe" }));
  expect(result(b)).toEqual([]);
  await b.request("/vote", post({ t, [`plan_${mon}`]: "yes" }));
  expect(
    result(b)
      .map((m) => m.to)
      .sort(),
  ).toEqual(["lea@example.org", "mara@example.org"]);
});
