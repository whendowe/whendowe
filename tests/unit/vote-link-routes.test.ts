// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { SIGNED_IN } from "../../src/events/response.js";
import { HOLD_MS } from "../../src/held.js";
import { MailCapReachedError, SenderShareReachedError } from "../../src/mail/capped.js";
import { grantCapability } from "../../src/people/capability.js";
import { findOrCreatePerson, guestName } from "../../src/people/person.js";
import {
  acceptPlan,
  addDraftEvent,
  castVote,
  createPollThread,
  listPlans,
  sendDraft,
  startDraft,
  suggestTime,
  withdrawPlan,
} from "../../src/plans/plan.js";
import { findThreadForMember, leaveThread } from "../../src/plans/thread.js";
import { issueVoteLinks } from "../../src/plans/vote-link.js";
import { suppress } from "../../src/privacy/suppression.js";
import { PLANS_PATH } from "../../src/web/routes/plans.js";
import { VOTE_PATH } from "../../src/web/routes/respond.js";
import { addAccount, type Browser, browser, home, post } from "../property/one-browser.js";

// The vote link's page (DESIGN §10 rc26): no account, no session, the GET writes
// nothing, and every POST re-checks the link and the thread.

const NOW = "2101-11-01T09:00:00.000Z";

async function pollWith(
  b: Browser,
  names: readonly string[],
  title = "Picnic",
  place: { location: string | null; description: string | null } = {
    location: "<b>The park</b>",
    description: "Bring a cake",
  },
  candidates: readonly { readonly startLocal: string; readonly endLocal: string }[] = [
    { startLocal: "2101-11-21", endLocal: "2101-11-22" },
    { startLocal: "2101-11-14", endLocal: "2101-11-15" },
  ],
) {
  const people = [];
  for (const n of ["mara", ...names])
    people.push(await findOrCreatePerson(b.storage, `${n}@example.org`, { now: NOW }));
  const [mara, ...rest] = people;
  if (mara === undefined) throw new Error("mara");
  const { threadId, planIds } = await createPollThread(b.storage, {
    creatorId: mara.id,
    group: null,
    fields: { title, ...place, allDay: true, tzid: null },
    candidates,
    people: rest.map((p) => p.id),
    now: NOW,
  });
  const as = async (id: string) => {
    const a = await findThreadForMember(b.storage, threadId, id);
    if (a === null) throw new Error("member");
    return a;
  };
  const issued = await issueVoteLinks(b.storage, await as(mara.id), { now: NOW });
  if (issued.kind !== "issued") throw new Error(issued.kind);
  const link = (i: number) => {
    const l = issued.links.find((x) => x.personId === rest[i]?.id);
    return `${VOTE_PATH}?t=${encodeURIComponent(l?.token ?? "")}`;
  };
  const token = (i: number) => new URL(link(i), "http://x").searchParams.get("t") ?? "";
  return { mara, rest, threadId, planIds, as, link, token };
}

/** The page's Open Graph tags (§10 rc25), as a chat app reads them. */
const og = (text: string) =>
  Object.fromEntries(
    [...text.matchAll(/<meta property="og:(\w+)" content="([^"]*)" \/>/g)].map((m) => [m[1], m[2]]),
  );

const vote = (b: Browser, t: string, answers: Record<string, string>) =>
  b.request(VOTE_PATH, post({ t, ...answers }));

it("the page shows what's on the table, escaped, as nobody signed in, and writes nothing", async () => {
  const b = await browser({ now: () => NOW });
  const f = await pollWith(b, ["david", "ana"], "<script>x</script>");
  const before = b.writes;
  const res = await b.request(f.link(0));
  expect(res.status).toBe(200);
  expect(b.writes).toBe(before);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  expect(res.headers.get("set-cookie")).toBeNull();
  const text = await res.text();
  expect(text).toContain("&lt;script&gt;x&lt;/script&gt;");
  expect(text).not.toContain("<script>x</script>");
  expect(text).toContain("📍 &lt;b&gt;The park&lt;/b&gt;");
  expect(text.indexOf("Mon 14 Nov")).toBeLessThan(text.indexOf("Mon 21 Nov"));
  expect(text).toContain(`name="plan_${f.planIds[0]}" value="yes"`);
  // rc65: who can come, by name, under the buttons — Mara's own yes, and David ("you") not yet.
  expect(text).toMatch(
    /<strong>1 of 3 can come<\/strong><\/p><ul class="said-people"><li class="a-yes">Guest \d{4}<span class="vh">: yes<\/span><\/li>/,
  );
  expect(text).toContain('<li class="a-none">you<span class="vh">: not answered yet</span></li>');
  expect(text).not.toContain(" if need be · ");
  expect(text).toContain("Bring a cake");
  expect(text).toMatch(/from Guest \d{4}<\/span>/); // no handle yet: a pseudonym, never the address
  expect(text).toContain("<title>Your answer");
  expect(text).not.toContain("Signed in as");
  expect(text).not.toContain("<h2>Notes</h2>");

  const dead = await b.request(`${VOTE_PATH}?t=nope`);
  expect(dead.status).toBe(404);
  expect(await dead.text()).toContain("This link no longer works");
});

it("a pasted vote link's card shows the title and times, never the place, notes or people", async () => {
  const b = await browser({ now: () => NOW });
  const f = await pollWith(b, ["david", "ana"], "<i>Picnic</i>");
  expect(og(await (await b.request(f.link(0))).text())).toEqual({
    type: "website",
    site_name: "WhenDoWe",
    title: "&lt;i&gt;Picnic&lt;/i&gt;",
    description: "Which of these work for you? Mon 14 Nov, all day · Mon 21 Nov, all day",
  });
  await acceptPlan(b.storage, await f.as(f.mara.id), { planId: f.planIds[0] ?? "", now: NOW });
  expect(og(await (await b.request(f.link(0))).text()).description).toBe(
    "Nothing to answer any more.",
  );
  expect(og(await (await b.request(`${VOTE_PATH}?t=nope`)).text())).toEqual({});
});

it("a vote is saved and comes back checked; a form with no answer is refused", async () => {
  const b = await browser({ now: () => NOW });
  const f = await pollWith(b, ["david", "ana"], "Picnic", { location: null, description: null });
  const [early, late] = f.planIds;
  // Only plan_<id> fields count.
  const stray = await vote(b, f.token(0), { [`xplan_${early}`]: "yes", answer: "yes" });
  expect(stray.status).toBe(400);
  expect(stray.headers.get("cache-control")).toBe("no-store");
  expect(stray.headers.get("referrer-policy")).toBe("no-referrer");
  expect(await stray.text()).toContain("Tap an answer, or write a note first.");
  const res = await vote(b, f.token(0), { [`plan_${early}`]: "ifneedbe", [`plan_${late}`]: "no" });
  expect(res.status).toBe(303);
  expect(res.headers.get("location")).toBe(`${f.link(0)}&saved=1`);
  const text = await (await b.request(res.headers.get("location") ?? "")).text();
  expect(text).toContain("Thanks — your answer is saved.");
  // rc46: each answer is a button; the one given is pressed, and tapping it takes it back.
  expect(text).toContain(`name="plan_${early}" value="none" aria-pressed="true">If need be<`);
  expect(text).toContain(`name="plan_${late}" value="none" aria-pressed="true">No<`);
  expect(text).toContain(`name="plan_${early}" value="yes" aria-pressed="false">Yes<`);
  expect(text).not.toContain("📍");
  expect((await vote(b, f.token(0), {})).status).toBe(400);
  expect((await vote(b, "nope", { [`plan_${early}`]: "yes" })).status).toBe(404);
});

it("between two, the voter's yes agrees the time; a second yes in the same form is no error", async () => {
  const b = await browser({ now: () => NOW });
  const f = await pollWith(b, ["david"]);
  const [early, late] = f.planIds;
  const res = await vote(b, f.token(0), { [`plan_${early}`]: "yes", [`plan_${late}`]: "yes" });
  expect(res.status).toBe(303);
  const text = await (await b.request(f.link(0))).text();
  // rc62: nothing left to vote on, so the page leads with what was decided.
  expect(text).toContain('<p class="decided"><strong>Decided:</strong>');
  expect(text).not.toContain('name="plan_');
});

it("a plan of several events is shown by its name and span", async () => {
  const b = await browser({ now: () => NOW });
  const f = await pollWith(b, ["david", "ana"]);
  const mara = await f.as(f.mara.id);
  await startDraft(b.storage, mara, { fromId: null, rest: false, replace: false, now: NOW });
  for (const [startLocal, endLocal] of [
    ["2101-12-01", "2101-12-02"],
    ["2101-12-08", "2101-12-09"],
  ] as const)
    await addDraftEvent(b.storage, mara, {
      title: "Two",
      allDay: true,
      startLocal,
      endLocal,
      who: [],
      now: NOW,
    });
  await sendDraft(b.storage, mara, { now: NOW });
  const text = await (await b.request(f.link(0))).text();
  expect(text).toMatch(/<strong>Plan C<\/strong> · 2 events, /);
  // In the card, its count and span: a plan's name may name someone. Three times, all shown.
  const card = og(text).description ?? "";
  expect(card).toMatch(/^Which of these work for you\? (.+, all day · ){2}2 events, \S/);
  expect(card).not.toContain("Plan C");
  expect(card).not.toContain("more");
});

const NO_PLACE = { location: null, description: null };
const SATURDAY = [{ startLocal: "2101-11-21", endLocal: "2101-11-22" }];
/** The hidden, disabled first submit button: Enter in a field submits nothing (rc33). */
const ENTER_GUARD = '<button type="submit" disabled hidden></button>';

it("one time is one tap: each answer its own button, the note going with it (rc33)", async () => {
  const b = await browser({ now: () => NOW });
  const f = await pollWith(b, ["david", "ana"], "Pizza", NO_PLACE, SATURDAY);
  const [only] = f.planIds;
  const page = await (await b.request(f.link(0))).text();
  expect(page).toContain("Does this work for you?");
  expect(page).not.toContain('type="radio"');
  expect(page).not.toContain("Send my answer");
  for (const a of ["yes", "ifneedbe", "no"])
    expect(page).toContain(`name="plan_${only}" value="${a}" aria-pressed="false"`);
  const guard = page.indexOf(ENTER_GUARD);
  expect(guard).toBeGreaterThan(-1);
  expect(guard).toBeLessThan(page.indexOf(`name="plan_${only}"`));
  // The note sits above the buttons, so the tap sends it.
  expect(page.indexOf('name="note"')).toBeLessThan(guard);
  expect(page).toContain('<strong class="attn">Not answered</strong>');

  const res = await vote(b, f.token(0), { [`plan_${only}`]: "ifneedbe", note: "Late by ten" });
  expect(res.status).toBe(303);
  const after = await (await b.request(res.headers.get("location") ?? "")).text();
  expect(after).toContain(`value="none" aria-pressed="true">If need be</button>`);
  expect(after).toContain(`value="yes" aria-pressed="false">Yes</button>`);
  expect(after).toContain("Saved: if need be. Tap it again to take it back.");
  expect(after).toContain("Late by ten");
});

it("one plan of several events alone on the table is asked by name, with buttons saved per tap (rc46)", async () => {
  const b = await browser({ now: () => NOW });
  const f = await pollWith(b, ["david", "ana"], "Picnic", NO_PLACE, SATURDAY);
  const mara = await f.as(f.mara.id);
  await withdrawPlan(b.storage, mara, { planId: f.planIds[0] ?? "", now: NOW });
  await startDraft(b.storage, mara, { fromId: null, rest: false, replace: false, now: NOW });
  for (const [startLocal, endLocal] of [
    ["2101-12-01", "2101-12-02"],
    ["2101-12-08", "2101-12-09"],
  ] as const)
    await addDraftEvent(b.storage, mara, {
      title: "Two",
      allDay: true,
      startLocal,
      endLocal,
      who: [],
      now: NOW,
    });
  await sendDraft(b.storage, mara, { now: NOW });
  const text = await (await b.request(f.link(0))).text();
  expect(text).toMatch(/ · 2 events, /);
  expect(text).toContain("Which of these work for you?");
  expect(text).not.toContain('type="radio"');
  expect(text).not.toContain("Send my answer");
  expect(text).toContain("Each tap is saved as you make it.");
  expect(text).toContain("Add the note");
});

it("decided meanwhile, or left: the link says so", async () => {
  const b = await browser({ now: () => NOW });
  const f = await pollWith(b, ["david", "ana"]);
  const [early, late] = f.planIds;
  await acceptPlan(b.storage, await f.as(f.mara.id), { planId: late ?? "", now: NOW });
  const res = await vote(b, f.token(0), { [`plan_${early}`]: "yes" });
  expect(res.status).toBe(409);
  expect(await res.text()).toContain("decided meanwhile");

  await leaveThread(b.storage, await f.as(f.rest[1]?.id ?? ""), NOW);
  expect((await b.request(f.link(1))).status).toBe(404);
  expect((await vote(b, f.token(1), { [`plan_${early}`]: "yes" })).status).toBe(404);
});

// --- the organizer emails them (P6c part 2) ------------------------------------------

async function signedInPoll(
  b: Browser,
  names: readonly string[],
  candidates?: Parameters<typeof pollWith>[4],
) {
  await addAccount(b, "mara@example.org");
  const f = await pollWith(b, names, undefined, undefined, candidates);
  // pollWith issued links for the tests above; here the organizer sends the first ones.
  await b.storage.batch([
    { sql: "DELETE FROM plan_vote_token WHERE thread_id = ?", params: [f.threadId] },
  ]);
  return { ...f, thread: `${PLANS_PATH}/${f.threadId}` };
}

/** Press "Email answer links", let its minute pass (rc46), and read the thread page. */
async function sendLinks(b: Browser, thread: string) {
  const pressed = await b.request(`${thread}/links`, post({ csrf: (await home(b)).csrf }));
  if (pressed.status !== 303) return pressed; // refused: the page says why
  await b.pass();
  return b.request(thread);
}

it("the organizer emails each member their own link, in the thread's name for them", async () => {
  const b = await browser({ now: () => NOW });
  const f = await signedInPoll(b, ["david", "ana"]);
  expect(await (await b.request(f.thread)).text()).toContain("Email answer links");
  const res = await sendLinks(b, f.thread);
  expect(res.status).toBe(200);
  const body = await res.text();
  expect(body).toContain("<strong>Emailing answer links:</strong> Sent to 2 people.");
  expect(body).not.toMatch(/Couldn(&#39;|')t send/);
  const mails = b.sent.filter((m) => m.subject === 'When can you make "Picnic"?');
  expect(mails.map((m) => m.to).sort()).toEqual(["ana@example.org", "david@example.org"]);
  const david = mails.find((m) => m.to === "david@example.org");
  expect(david?.cause).toMatchObject({ kind: "from", senderId: f.mara.id, groupId: null });
  // Named as the thread shows her, never by her address.
  const mara = guestName(f.threadId, f.mara.id);
  expect(david?.text).toContain(`${mara} is finding a time for "Picnic"`);
  expect(david?.cause).toMatchObject({
    why: `${mara} added this address to a question on WhenDoWe`,
  });
  expect(david?.text).toContain("Answer here — no account, nothing to install:\nhttps://");
  expect(JSON.stringify(david)).not.toContain("mara@example.org");
  expect(david?.text).toContain("works for 14 days");
  const url = /https:\/\/whendowe\.example(\/vote\?t=\S+)/.exec(david?.text ?? "")?.[1] ?? "";
  const page = await b.request(url);
  expect(page.status).toBe(200);
  expect(await page.text()).toContain("Which of these work for you?");

  const again = await sendLinks(b, f.thread);
  expect(await again.text()).toContain("Sent to 0 people. 2 already got a link in the last hour.");
});

it("one time is asked as one question: on the card and in the email (rc33)", async () => {
  const b = await browser({ now: () => NOW });
  const f = await signedInPoll(
    b,
    ["david", "ana"],
    [{ startLocal: "2101-11-21", endLocal: "2101-11-22" }],
  );
  await sendLinks(b, f.thread);
  const mails = b.sent.filter((m) => m.subject === 'Can you make "Picnic"?');
  expect(mails.map((m) => m.to).sort()).toEqual(["ana@example.org", "david@example.org"]);
  const mara = guestName(f.threadId, f.mara.id);
  const david = mails.find((m) => m.to === "david@example.org");
  expect(david?.text).toContain(
    `${mara} would like to know whether you can make "Picnic" on Mon 21 Nov, all day.\n\nAnswer here`,
  );
  expect(david?.text).not.toContain("which times");
  const url = /https:\/\/whendowe\.example(\/vote\?t=\S+)/.exec(david?.text ?? "")?.[1] ?? "";
  const page = await (await b.request(url)).text();
  expect(page).toContain("Does this work for you?");
  expect(og(page).description).toBe("Does this work for you? Mon 21 Nov, all day");

  // Whole days are the same on any clock: the result names no zone either (rc73).
  const plan = /href="(\/plans\/[^"/]+\/p\/[^"]+)"/.exec(
    await (await b.request(f.thread)).text(),
  )?.[1];
  await b.request(`${plan}/accept`, post({ csrf: (await home(b)).csrf }));
  await b.pass();
  const result = b.sent.find(
    (m) => m.to === "david@example.org" && m.subject.startsWith("Decided:"),
  );
  expect(result?.text).toContain("Picnic, Mon 21 Nov, all day");
  expect(result?.text).not.toContain("Times are in");
});

it("only the organizer, with CSRF, while something is on the table", async () => {
  const b = await browser({ now: () => NOW });
  const f = await signedInPoll(b, ["david", "ana"]);
  expect((await b.request(`${f.thread}/links`, post({ csrf: "nope" }))).status).toBe(403);
  await acceptPlan(b.storage, await f.as(f.mara.id), { planId: f.planIds[0] ?? "", now: NOW });
  expect(await (await b.request(f.thread)).text()).not.toContain("Email answer links");
  const closed = await sendLinks(b, f.thread);
  expect(closed.status).toBe(409);
  expect(await closed.text()).toContain("There&#39;s nothing to answer here right now.");

  const c = await browser({ now: () => NOW });
  const g = await pollWith(c, ["david", "ana"]);
  await addAccount(c, "david@example.org");
  const thread = `${PLANS_PATH}/${g.threadId}`;
  expect(await (await c.request(thread)).text()).not.toContain("Email answer links");
  const res = await sendLinks(c, thread);
  expect(res.status).toBe(403);
  expect(await res.text()).toContain("Only the organizer sends answer links.");
  expect(c.sent.some((m) => m.subject.startsWith("When can you make"))).toBe(false);
});

it("an undelivered link is withdrawn, and the cap stops the rest from being tried", async () => {
  let failing = true;
  const b = await browser({
    now: () => NOW,
    mailFails: (m) => {
      if (!m.subject.startsWith("When can you make")) return null;
      return failing && m.to === "ana@example.org" ? new Error("bounced") : null;
    },
  });
  const f = await signedInPoll(b, ["ana", "bob", "cid"]);
  const res = await sendLinks(b, f.thread);
  expect(res.status).toBe(200); // rc46: what happened is read on the page after the minute
  expect(await res.text()).toMatch(
    /Sent to 2 people\. Couldn(&#39;|')t send to 1 — please try again later\./,
  );
  // Ana never got hers, so a retry isn't throttled for her; the others' links stand.
  failing = false;
  expect(await (await sendLinks(b, f.thread)).text()).toContain(
    "Sent to 1 person. 2 already got a link in the last hour.",
  );

  let tried = 0;
  const c = await browser({
    now: () => NOW,
    mailFails: (m) => {
      if (!m.subject.startsWith("When can you make")) return null;
      tried += 1;
      return tried === 1 ? new MailCapReachedError({ daily: 1, monthly: 1 }) : null;
    },
  });
  const g = await signedInPoll(c, ["ana", "bob"]);
  const capped = await sendLinks(c, g.thread);
  expect(capped.status).toBe(200);
  expect(await capped.text()).toMatch(/Sent to 0 people\. Couldn(&#39;|')t send to 2/);
  const left = await c.storage.query({
    sql: "SELECT count(*) AS n FROM plan_vote_token WHERE thread_id = ?",
    params: [g.threadId],
  });
  expect(left[0]?.n).toBe(0);
  expect(tried).toBe(1); // after the cap, nobody else is tried
});

it("a sender whose share is used hears whose, and that the links can still be copied (rc37)", async () => {
  const c = await browser({
    now: () => NOW,
    mailFails: (m) =>
      m.subject.startsWith("When can you make")
        ? new SenderShareReachedError({ daily: 1, monthly: 1 }, "month", null)
        : null,
  });
  const g = await signedInPoll(c, ["ana", "bob"]);
  const capped = await sendLinks(c, g.thread);
  expect(capped.status).toBe(200);
  expect(await capped.text()).toMatch(
    /Couldn(&#39;|')t send to 2\. You(&#39;|')ve sent as much email this month as one person can\. You can send more from \d{4}-\d{2}-01, or copy their links to send yourself\./,
  );
});

// --- a note with a vote (rc28) -------------------------------------------------------

it("the vote link takes a note, with the votes or alone, and shows everyone's, escaped", async () => {
  const b = await browser({ now: () => NOW });
  const f = await pollWith(b, ["david", "ana"]);
  const [early] = f.planIds;
  const res = await vote(b, f.token(0), {
    [`plan_${early}`]: "no",
    note: "Thursday's <b>bad</b> next week",
  });
  expect(res.status).toBe(303);
  const asAna = await (await b.request(f.link(1))).text();
  expect(asAna).toContain("<h2>Notes</h2>");
  expect(asAna).toMatch(
    /<strong>Guest \d{4}<\/strong> <span class="muted">on Mon 14 Nov – Mon 21 Nov:<\/span> <span[^>]*>Thursday&#39;s &lt;b&gt;bad&lt;\/b&gt; next week<\/span>/,
  );
  // A note alone is an answer too; a note too long is refused, keeping the page.
  expect((await vote(b, f.token(1), { note: "Either works" })).status).toBe(303);
  const long = await vote(b, f.token(1), { note: "x".repeat(501) });
  expect(long.status).toBe(400);
  expect(await long.text()).toContain("Keep it under 500 characters.");
  const notes = await b.storage.query({
    sql: "SELECT body FROM plan_note WHERE thread_id = ? ORDER BY created_at, id",
    params: [f.threadId],
  });
  expect(notes.map((n) => n.body)).toEqual(["Thursday's <b>bad</b> next week", "Either works"]);
  // A blank note is no note: alone it answers nothing; with votes it is dropped.
  const blank = await vote(b, f.token(1), { note: "   " });
  expect(blank.status).toBe(400);
  expect(await blank.text()).toContain("Tap an answer, or write a note first.");
  expect((await vote(b, f.token(1), { [`plan_${early}`]: "yes", note: "  " })).status).toBe(303);
  // A note on one day says the day once.
  await b.storage.batch([
    {
      sql: `INSERT INTO plan_note (id, thread_id, author_id, first_day, last_day, body, private, created_at)
            VALUES ('one-day', ?, ?, '2101-11-14', '2101-11-14', 'just then', 0, ?)`,
      params: [f.threadId, f.mara.id, NOW],
    },
  ]);
  expect(await (await b.request(f.link(1))).text()).toMatch(
    /<span class="muted">on Mon 14 Nov:<\/span> <span[^>]*>just then/,
  );
  // Decided: a note alone has no days to lie on.
  await acceptPlan(b.storage, await f.as(f.mara.id), { planId: early ?? "", now: NOW });
  const late = await vote(b, f.token(0), { note: "too late" });
  expect(late.status).toBe(409);
});

it("a note from the plan page lands on the thread and on the plans whose days it touches", async () => {
  const b = await browser({ now: () => NOW });
  const f = await signedInPoll(b, ["david", "ana"]);
  const plan = `${f.thread}/p/${f.planIds[0]}`;
  expect(await (await b.request(plan)).text()).toContain("Add a note");
  expect(await (await b.request(f.thread)).text()).not.toContain("Notes</h3>");
  const res = await b.request(
    `${f.thread}/notes`,
    post({ csrf: (await home(b)).csrf, back: f.planIds[0] ?? "", note: "I'll bring the cake" }),
  );
  expect(res.status).toBe(303);
  expect(res.headers.get("location")).toBe(plan);
  expect(await (await b.request(plan)).text()).toMatch(
    /Notes on these days<\/h3><ul class="notes"><li><strong>Guest \d{4}<\/strong>/,
  );
  expect(await (await b.request(f.thread)).text()).toContain("I&#39;ll bring the cake");
  // The latest time starts on the note's last day: it is on it too.
  expect(await (await b.request(`${f.thread}/p/${f.planIds[1]}`)).text()).toContain(
    "Notes on these days",
  );
  // A time suggested after the note, past its days, is not.
  const after = await suggestTime(b.storage, await f.as(f.mara.id), {
    planId: f.planIds[0] ?? "",
    startLocal: "2101-11-28",
    endLocal: "2101-11-29",
    now: NOW,
  });
  if (after.kind !== "suggested") throw new Error(after.kind);
  expect(await (await b.request(`${f.thread}/p/${after.planId}`)).text()).not.toContain(
    "Notes on these days",
  );
  // Without a plan to go back to, back to the thread.
  const toThread = await b.request(
    `${f.thread}/notes`,
    post({ csrf: (await home(b)).csrf, note: "and plates" }),
  );
  expect(toThread.headers.get("location")).toBe(f.thread);
  const empty = await b.request(
    `${f.thread}/notes`,
    post({ csrf: (await home(b)).csrf, back: f.planIds[0] ?? "", note: " " }),
  );
  expect(empty.status).toBe(400);
  expect(await empty.text()).toContain("Write something first.");
  expect(
    (await b.request(`${f.thread}/notes`, post({ csrf: "nope", note: "forged" }))).status,
  ).toBe(403);
  await acceptPlan(b.storage, await f.as(f.mara.id), { planId: f.planIds[0] ?? "", now: NOW });
  const closed = await b.request(
    `${f.thread}/notes`,
    post({ csrf: (await home(b)).csrf, note: "late" }),
  );
  expect(closed.status).toBe(409);
  expect(await closed.text()).toContain("There&#39;s nothing to add a note to right now.");
});

// --- Copying a member's vote link (rc36) ------------------------------------------------

it("the organizer copies a member's own link instead of emailing it: fresh, shown once, the old one dead", async () => {
  const b = await browser({ now: () => NOW });
  const f = await signedInPoll(b, ["david", "ana"]);
  const page = await (await b.request(f.thread)).text();
  expect(page).toContain("Their own links");
  expect(page).toContain(`action="${f.thread}/links/copy#links"`);
  const david = f.rest[0]?.id ?? "";
  const copy = async () =>
    b.request(`${f.thread}/links/copy`, post({ csrf: (await home(b)).csrf, person: david }));
  const before = b.sent.length;
  const res = await copy();
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("no-store");
  const body = await res.text();
  // In the name the thread shows him by: he chose none, so a guest name (rc21). His row,
  // by his id: rows go in name order, and guest names are random, so his isn't always first.
  const name = new RegExp(
    `<strong>([^<]+)</strong></span><form method="post" action="[^"]+/links/copy#links"><input type="hidden" name="csrf" value="[^"]+" /><input type="hidden" name="person" value="${david}" />`,
  ).exec(page)?.[1];
  expect(name).toMatch(/^Guest \d+$/);
  expect(body).toContain(`This link answers as ${name}. Send it only to ${name}.`);
  expect(body).toContain("data-share-sheet"); // to send it in a chat
  expect(b.sent.length).toBe(before);
  const linkOf = (html: string) => {
    const url = new URL(
      /https:\/\/[^\s"<]+\/vote\?t=[A-Za-z0-9_-]+/.exec(html)?.[0] ?? "https://x/",
    );
    return `${url.pathname}${url.search}`;
  };
  const first = linkOf(body);
  expect((await b.request(first)).status).toBe(200);
  const second = linkOf(await (await copy()).text()); // at once: no resend throttle
  expect(second).not.toBe(first);
  expect((await b.request(first)).status).toBe(404);
  expect((await b.request(second)).status).toBe(200);
});

it("votes say how they arrived (rc42): the emailed link, or the link the organizer copied", async () => {
  let clock = NOW;
  const b = await browser({ now: () => clock });
  const f = await signedInPoll(b, ["david", "ana"]);
  const [david = "", ana = ""] = f.rest.map((p) => p.id);
  const [plan = ""] = f.planIds;
  const linkIn = (text: string) => {
    const url = new URL(
      /https:\/\/[^\s"<]+\/vote\?t=[A-Za-z0-9_-]+/.exec(text)?.[0] ?? "https://x/",
    );
    return { path: `${url.pathname}${url.search}`, t: url.searchParams.get("t") ?? "" };
  };
  // Made signed in, the poll carries Mara's own yes, which says nothing extra.
  const fresh = await (await b.request(`${f.thread}/p/${plan}`)).text();
  expect(fresh).toMatch(/<span class="vote yes">[^<]+ yes<\/span>/);
  expect(fresh).not.toMatch(/emailed link<|copied for|shared link<\/span>/);
  // Nobody else has voted: each is a dot, and nothing more.
  expect(fresh.match(/<span class="vote none">[^<]+ ·<\/span>/g)).toHaveLength(2);

  // A vote from the plan's page, signed in, is recorded as that.
  const late = f.planIds[1] ?? "";
  await b.request(
    `${f.thread}/p/${late}/vote`,
    post({ csrf: (await home(b)).csrf, answer: "ifneedbe" }),
  );
  expect(
    (await listPlans(b.storage, await f.as(f.mara.id))).find((p) => p.id === late)?.votes,
  ).toMatchObject([{ answer: "ifneedbe", arrival: { via: "session", by: null } }]);

  // Ana votes with the link she was mailed. Its page names nobody.
  await sendLinks(b, f.thread);
  clock = new Date(Date.parse(NOW) + HOLD_MS).toISOString(); // the minute the links waited (rc46)
  const mailed = linkIn(b.sent.find((m) => m.to === "ana@example.org")?.text ?? "");
  // The line under the form starts with the link's own words: no one is named before them.
  expect(await (await b.request(mailed.path)).text()).toContain(
    '<p class="muted">This link is just for you',
  );
  expect((await vote(b, mailed.t, { [`plan_${plan}`]: "no" })).status).toBe(303);

  // David votes with a link Mara copied. Its page says who gave it to him.
  const copied = linkIn(
    await (
      await b.request(`${f.thread}/links/copy`, post({ csrf: (await home(b)).csrf, person: david }))
    ).text(),
  );
  expect(await (await b.request(copied.path)).text()).toMatch(
    /Guest \d+ gave you this link, and your answer will say so\. This link is just for you/,
  );
  expect((await vote(b, copied.t, { [`plan_${plan}`]: "ifneedbe" })).status).toBe(303);

  // Mara, who copied it, reads "you" on the plan's page.
  const shown = await (await b.request(`${f.thread}/p/${plan}`)).text();
  expect(shown).toMatch(
    /if need be <span class="muted">· by the link you copied for them<\/span><\/span>/,
  );
  expect(shown).toMatch(/ no <span class="muted">· by their emailed link<\/span><\/span>/);
  expect(shown.match(/<span class="muted">· by /g)).toHaveLength(2); // not Mara's own

  // Once whoever copied it is gone, the link's page says "Someone".
  await b.storage.batch([
    { sql: "UPDATE plan_vote_token SET issued_by = NULL WHERE person_id = ?", params: [david] },
  ]);
  expect(await (await b.request(copied.path)).text()).toContain("Someone gave you this link");
  // Links and votes from before rc42 recorded nothing: the page opens, and no label shows.
  await b.storage.batch([
    {
      sql: "UPDATE plan_vote_token SET origin = NULL WHERE person_id IN (?, ?)",
      params: [david, ana],
    },
    { sql: "UPDATE plan_vote SET answered_via = NULL, answered_via_by = NULL", params: [] },
  ]);
  const older = await b.request(copied.path);
  expect(older.status).toBe(200);
  expect(await older.text()).not.toContain("gave you this link");
  const unlabelled = await (await b.request(`${f.thread}/p/${plan}`)).text();
  expect(unlabelled).toMatch(/<span class="vote ifneedbe">[^<]+ if need be<\/span>/);
  expect(unlabelled).not.toMatch(/emailed link<|copied for/);
});

it("only my own email in a thread (rc42): from the thread page or a mailed vote link; never a copied one", async () => {
  const b = await browser({ now: () => NOW });
  const f = await signedInPoll(b, ["david", "ana"]);
  const [david = "", ana = ""] = f.rest.map((p) => p.id);
  const linkIn = (text: string) => {
    const url = new URL(
      /https:\/\/[^\s"<]+\/vote\?t=[A-Za-z0-9_-]+/.exec(text)?.[0] ?? "https://x/",
    );
    return { path: `${url.pathname}${url.search}`, t: url.searchParams.get("t") ?? "" };
  };
  const here =
    /<input type="checkbox" name="on" value="1"( checked)? \/> Only my own email answers for me here/;
  const copyOf = async (person: string) =>
    b.request(`${f.thread}/links/copy`, post({ csrf: (await home(b)).csrf, person }));

  // Mara's own page has the switch, off.
  expect(here.exec(await (await b.request(f.thread)).text())?.[1]).toBeUndefined();

  // David's link is copied: its page has no switch, and posting one is refused.
  const copied = linkIn(await (await copyOf(david)).text());
  expect(await (await b.request(copied.path)).text()).not.toContain("Only my own email");
  const fromCopy = await b.request(`${VOTE_PATH}/own-answers`, post({ t: copied.t, on: "1" }));
  expect(fromCopy.status).toBe(403);
  expect(await fromCopy.text()).toContain("Only a link sent to your own address can change that.");

  // Ana turns hers on from her mailed link; Mara sees why there's no copy for her.
  await sendLinks(b, f.thread);
  const mailed = linkIn(b.sent.find((m) => m.to === "ana@example.org")?.text ?? "");
  expect(here.exec(await (await b.request(mailed.path)).text())?.[1]).toBeUndefined();
  const on = await b.request(`${VOTE_PATH}/own-answers`, post({ t: mailed.t, on: "1" }));
  expect(on.status).toBe(303);
  expect(on.headers.get("location")).toBe(mailed.path);
  expect(here.exec(await (await b.request(mailed.path)).text())?.[1]).toBe(" checked");
  const page = await (await b.request(f.thread)).text();
  expect(page).toContain("· takes answers only from their own email");
  expect(page.match(/Copy [^<]+'s link</g)).toHaveLength(1); // David's only
  const refused = await copyOf(ana);
  expect(refused.status).toBe(409);
  expect(await refused.text()).toContain(
    "takes answers only from their own email. You can still email them their link.",
  );

  // Off again from the mailed link: her copy button is back.
  await b.request(`${VOTE_PATH}/own-answers`, post({ t: mailed.t }));
  expect((await (await b.request(f.thread)).text()).match(/Copy [^<]+'s link</g)).toHaveLength(2);
  expect((await b.request(`${VOTE_PATH}/own-answers`, post({ t: "nope", on: "1" }))).status).toBe(
    404,
  );

  // Mara, signed in, turns her own on and off; a form without the token does nothing.
  await b.request(`${f.thread}/own-answers`, post({ csrf: (await home(b)).csrf, on: "1" }));
  expect(here.exec(await (await b.request(f.thread)).text())?.[1]).toBe(" checked");
  await b.request(`${f.thread}/own-answers`, post({ csrf: (await home(b)).csrf }));
  expect(here.exec(await (await b.request(f.thread)).text())?.[1]).toBeUndefined();
  expect((await b.request(`${f.thread}/own-answers`, post({ csrf: "x", on: "1" }))).status).toBe(
    403,
  );
});

it("a verified thread (rc42): its decider verifies it; its pages say so; no sharing or copying", async () => {
  const b = await browser({ now: () => NOW });
  const f = await signedInPoll(b, ["david", "ana"]);
  const LINE = "<strong>Answers here are verified:</strong> each person's own email, or signed in.";
  const csrf = async () => (await home(b)).csrf;
  const before = await (await b.request(f.thread)).text();
  expect(before).toContain("Verify answers here");
  expect(before).toContain(`action="${f.thread}/share"`);
  expect(before).toContain("Their own links");
  expect(before).not.toContain(LINE);
  expect((await b.request(`${f.thread}/verify`, post({ csrf: "x" }))).status).toBe(403);
  await sendLinks(b, f.thread);
  const mailed =
    /https:\/\/[^\s"<]+\/vote\?t=[A-Za-z0-9_-]+/.exec(
      b.sent.find((m) => m.to === "ana@example.org")?.text ?? "",
    )?.[0] ?? "";
  const done = await b.request(`${f.thread}/verify`, post({ csrf: await csrf() }));
  expect(done.status).toBe(303);

  const page = await (await b.request(f.thread)).text();
  expect(page).toContain(LINE);
  expect(page).not.toContain("Verify answers here");
  expect(page).not.toContain(`action="${f.thread}/share"`);
  expect(page).not.toContain("Their own links");
  expect(page).not.toContain("Only my own email answers for me here");
  expect(page).not.toContain("david@example.org"); // not before he answers (rc82)
  const share = await b.request(`${f.thread}/share`, post({ csrf: await csrf() }));
  expect(share.status).toBe(409);
  expect(await share.text()).toContain(
    "there is no shared link: everyone answers by their own email or signed in.",
  );
  const url = new URL(mailed);
  const vote = await (await b.request(`${url.pathname}${url.search}`)).text();
  expect(vote).toContain(LINE);
  expect(vote).toContain("Answering shows your email address to everyone here.");
  expect(vote).not.toContain("Only my own email answers for me here");
});

it("a member who doesn't decide can't verify a thread; the new-plan and poll forms offer it (rc42)", async () => {
  const b = await browser({ now: () => NOW });
  const f = await signedInPoll(b, ["david", "ana"]);
  await addAccount(b, "david@example.org");
  const asDavid = await (await b.request(f.thread)).text();
  expect(asDavid).not.toContain("Verify answers here");
  const refused = await b.request(`${f.thread}/verify`, post({ csrf: (await home(b)).csrf }));
  expect(refused.status).toBe(403);
  expect(await refused.text()).toContain("Only whoever decides it verifies it.");
  expect(await (await b.request(`${PLANS_PATH}/new`)).text()).toContain('name="verified"');
  expect(await (await b.request("/polls/new")).text()).toContain('name="verified"');
  const poll = await b.request(
    "/polls",
    post({
      csrf: (await home(b)).csrf,
      title: "Board meeting",
      tzid: "UTC",
      start_0: "2101-11-21T10:00",
      end_0: "2101-11-21T11:00",
      verified: "on",
    }),
  );
  expect(poll.status).toBe(303);
  const pollPath = (poll.headers.get("location") ?? "").replace(/#.*/, "");
  expect(await (await b.request(pollPath)).text()).toContain("Answers here are verified");
  // Made verified from the plan form, it opens verified.
  const made = await b.request(
    PLANS_PATH,
    post({
      csrf: (await home(b)).csrf,
      name: "Board",
      tzid: "UTC",
      email: "ana@example.org",
      verified: "on",
    }),
  );
  expect(made.status).toBe(303);
  expect(await (await b.request(made.headers.get("location") ?? "")).text()).toContain(
    "Answers here are verified",
  );
});

it("vote receipts (rc42): one per answering POST in a verified thread, signed in or by a mailed link", async () => {
  let failNext: Error | null = null;
  const b = await browser({
    now: () => NOW,
    mailFails: (m) => (m.subject.startsWith("Your answer") ? failNext : null),
  });
  const f = await signedInPoll(b, ["david", "ana"]);
  const [early = "", late = ""] = f.planIds;
  const receipts = (to: string) =>
    b.sent.filter((m) => m.to === to && m.subject.startsWith("Your answer"));
  const csrf = async () => (await home(b)).csrf;

  // Not verified: nothing.
  await b.request(`${f.thread}/p/${early}/vote`, post({ csrf: await csrf(), answer: "no" }));
  expect(receipts("mara@example.org")).toHaveLength(0);

  await b.request(`${f.thread}/verify`, post({ csrf: await csrf() }));
  // Signed in, from the plan's page: one receipt naming the plan and the answer.
  await b.request(`${f.thread}/p/${early}/vote`, post({ csrf: await csrf(), answer: "ifneedbe" }));
  const mine = receipts("mara@example.org");
  expect(mine).toHaveLength(1);
  expect(mine[0]?.subject).toBe('Your answer in "Picnic"');
  expect(mine[0]?.text).toMatch(/- "[^"]+": if need be\n/);
  expect(mine[0]?.text).toContain("How: signed in as you");
  expect(mine[0]?.text).toContain(`See it: https://whendowe.example${f.thread}`);

  // By Ana's mailed link: opening sends nothing; two votes and a note in one form, one receipt.
  await sendLinks(b, f.thread);
  const url = new URL(
    /https:\/\/[^\s"<]+\/vote\?t=[A-Za-z0-9_-]+/.exec(
      b.sent.find((m) => m.to === "ana@example.org")?.text ?? "",
    )?.[0] ?? "https://x/",
  );
  await b.request(`${url.pathname}${url.search}`);
  expect(receipts("ana@example.org")).toHaveLength(0);
  const t = url.searchParams.get("t") ?? "";
  await vote(b, t, { [`plan_${early}`]: "yes", [`plan_${late}`]: "no", note: "SECRET-VOTE-NOTE" });
  const anas = receipts("ana@example.org");
  expect(anas).toHaveLength(1);
  expect(anas[0]?.text).toContain("- You added a note");
  expect(anas[0]?.text).toMatch(/": yes\n/);
  expect(anas[0]?.text).toMatch(/": no\n/);
  expect(anas[0]?.text).toContain("How: with the link emailed to you");
  expect(anas[0]?.text).not.toContain("SECRET-VOTE-NOTE");

  // One that can't go out: the vote stands, and the thread's history says so.
  failNext = new MailCapReachedError({ daily: 1, monthly: 1 });
  expect((await vote(b, t, { [`plan_${early}`]: "no" })).status).toBe(303);
  failNext = new Error("provider down");
  expect((await vote(b, t, { [`plan_${late}`]: "yes" })).status).toBe(303);
  failNext = null;
  await suppress(b.storage, "ana@example.org", { kind: "all" }, NOW);
  expect((await vote(b, t, { [`plan_${early}`]: "ifneedbe" })).status).toBe(303);
  const page = await (await b.request(f.thread)).text();
  expect(page).toMatch(/No receipt went to [^<]+ for their answer: the email limit was reached\./);
  expect(page).toMatch(/No receipt went to [^<]+ for their answer: the email could not be sent\./);
  expect(page).toMatch(
    /No receipt went to [^<]+ for their answer: their address takes no mail from here\./,
  );
  expect(receipts("ana@example.org")).toHaveLength(1);
});

it("everyone agrees in a thread (rc42): a member asks; each is emailed; the page and history say who", async () => {
  const b = await browser({ now: () => NOW });
  const f = await signedInPoll(b, ["david", "ana"]);
  const csrf = async () => (await home(b)).csrf;
  expect(await (await b.request(f.thread)).text()).not.toContain("Ask everyone to agree");
  await b.request(`${f.thread}/verify`, post({ csrf: await csrf() }));
  expect(await (await b.request(f.thread)).text()).toContain("Ask everyone to agree");
  expect((await b.request(`${f.thread}/ask`, post({ csrf: "x" }))).status).toBe(403);

  const before = b.sent.length;
  expect((await b.request(`${f.thread}/ask`, post({ csrf: await csrf() }))).status).toBe(303);
  const mails = b.sent.slice(before);
  expect(mails.map((m) => m.to).sort()).toEqual(["ana@example.org", "david@example.org"]);
  expect(mails[0]?.subject).toBe('Do you agree? "Picnic"');
  expect(mails[0]?.text).toContain(
    'asks everyone in "Picnic" to agree to stop verifying answers there.',
  );
  const again = await b.request(`${f.thread}/ask`, post({ csrf: await csrf() }));
  expect(again.status).toBe(409);
  expect(await again.text()).toContain("Everyone is already being asked");
  const page = await (await b.request(f.thread)).text();
  expect(page).toContain(
    "asks all of you to agree to <strong>stop verifying answers here</strong>",
  );
  expect(page).toContain('<span class="muted">You said yes. </span>');

  // Ana and David by their emailed links: the last yes turns verifying off.
  const linkOf = (to: string) =>
    new URL(
      /https:\/\/[^\s]+\/agree\?t=[A-Za-z0-9_-]+/.exec(
        mails.find((m) => m.to === to)?.text ?? "",
      )?.[0] ?? "https://x/",
    );
  const ana = linkOf("ana@example.org");
  const anaPage = await (await b.request(`${ana.pathname}${ana.search}`)).text();
  expect(anaPage).toContain(
    "asks all of you to agree to <strong>stop verifying answers here</strong>",
  );
  expect(anaPage).toContain("<h1>Picnic</h1>");
  expect((await b.request("/agree", post({ t: ana.searchParams.get("t") ?? "" }))).status).toBe(
    400,
  );
  expect(
    (await b.request("/agree", post({ t: ana.searchParams.get("t") ?? "", answer: "yes" }))).status,
  ).toBe(303);
  expect(await (await b.request(`${ana.pathname}${ana.search}`)).text()).toContain("You said yes.");
  const david = linkOf("david@example.org");
  await b.request("/agree", post({ t: david.searchParams.get("t") ?? "", answer: "yes" }));
  expect(await (await b.request(`${david.pathname}${david.search}`)).text()).toContain(
    "Everyone agreed: answers here are no longer verified.",
  );
  const after = await (await b.request(f.thread)).text();
  expect(after).not.toContain("Answers here are verified:");
  expect(after).toContain("Everyone agreed to stop verifying answers here.");
  expect(after).toMatch(/said yes to stop verifying answers here \(by their emailed link\)\./);
  expect(after).toMatch(/asked everyone to agree to stop verifying answers here\./);
  // The asker's yes is the asking: only the two others' answers are listed.
  expect(after.match(/ said yes to stop verifying answers here/g)).toHaveLength(2);
  expect((await b.request(`${f.thread}/ask`, post({ csrf: await csrf() }))).status).toBe(409);
});

it("everyone agrees in a thread (rc42): a no keeps it verified; answering signed in", async () => {
  const b = await browser({ now: () => NOW });
  const f = await signedInPoll(b, ["david"]);
  const csrf = async () => (await home(b)).csrf;
  await b.request(`${f.thread}/verify`, post({ csrf: await csrf() }));
  await b.request(`${f.thread}/ask`, post({ csrf: await csrf() }));
  await addAccount(b, "david@example.org");
  const davidPage = await (await b.request(f.thread)).text();
  const requestId = /name="request" value="([^"]+)"/.exec(davidPage)?.[1] ?? "";
  expect(
    (await b.request(`${f.thread}/agree`, post({ csrf: await csrf(), request: requestId }))).status,
  ).toBe(400);
  expect(
    (
      await b.request(
        `${f.thread}/agree`,
        post({ csrf: await csrf(), request: requestId, answer: "no" }),
      )
    ).status,
  ).toBe(303);
  const kept = await (await b.request(f.thread)).text();
  expect(kept).toContain("Answers here are verified:");
  expect(kept).toContain(
    "Not everyone agreed to stop verifying answers here, so it stays as it is.",
  );
  expect(kept).toMatch(/said no to stop verifying answers here \(signed in\)\./);
  expect(
    (
      await b.request(
        `${f.thread}/agree`,
        post({ csrf: await csrf(), request: requestId, answer: "yes" }),
      )
    ).status,
  ).toBe(409);
});

it("only the organizer copies links, and only a member's", async () => {
  const b = await browser({ now: () => NOW });
  const f = await signedInPoll(b, ["david"]);
  const notMember = await b.request(
    `${f.thread}/links/copy`,
    post({ csrf: (await home(b)).csrf, person: "nobody" }),
  );
  expect(notMember.status).toBe(409);
  expect(await notMember.text()).toContain("They have no link of their own here.");
  await addAccount(b, "david@example.org");
  expect(await (await b.request(f.thread)).text()).not.toContain("Their own links");
  const asDavid = await b.request(
    `${f.thread}/links/copy`,
    post({ csrf: (await home(b)).csrf, person: f.mara.id }),
  );
  expect(asDavid.status).toBe(403);
  expect(await asDavid.text()).toContain("Only the organizer copies answer links.");
});

it("copying refuses a guest, a form without its token, and a thread with nothing on the table", async () => {
  const b = await browser({ now: () => NOW });
  const f = await signedInPoll(b, ["david", "ana"]);
  const copy = async (person: string, csrf?: string) =>
    b.request(`${f.thread}/links/copy`, post({ csrf: csrf ?? (await home(b)).csrf, person }));
  const ok = await (await copy(f.rest[1]?.id ?? "")).text();
  expect(ok).toContain("It works for 14 days");
  expect(ok).toMatch(/aria-label="Guest \d+&#39;s link"/);
  // rc62: back on the thread, in their row of its links.
  expect(ok).toContain('<section class="links" id="links">');
  // A guest answered from the shared link: they have that, and their claim link.
  await b.storage.batch([
    { sql: "UPDATE person SET guest_at = ? WHERE id = ?", params: [NOW, f.rest[0]?.id ?? ""] },
  ]);
  const page = await (await b.request(f.thread)).text();
  expect(page.match(/\/links\/copy#links"/g)).toHaveLength(1); // only Ana's
  const guest = await copy(f.rest[0]?.id ?? "");
  expect(guest.status).toBe(409);
  expect(await guest.text()).toContain("They have no link of their own here.");
  expect((await copy(f.rest[1]?.id ?? "", "forged")).status).toBe(403);
  // Nothing on the table: nothing to answer, so no links to copy.
  const mara = await f.as(f.mara.id);
  for (const planId of f.planIds) await withdrawPlan(b.storage, mara, { planId, now: NOW });
  expect(await (await b.request(f.thread)).text()).not.toContain("Their own links");
  const closed = await copy(f.rest[1]?.id ?? "");
  expect(closed.status).toBe(409);
  expect(await closed.text()).toContain("There&#39;s nothing to answer here right now.");
});

it("the section is there while anything is on the table, and only with someone to send to", async () => {
  const b = await browser({ now: () => NOW });
  const f = await signedInPoll(b, ["david"]);
  const mara = await f.as(f.mara.id);
  await withdrawPlan(b.storage, mara, { planId: f.planIds[0] ?? "", now: NOW });
  expect(await (await b.request(f.thread)).text()).toContain("Their own links"); // one still is
  const alone = await createPollThread(b.storage, {
    creatorId: f.mara.id,
    group: null,
    fields: { title: "Solo", allDay: true, tzid: null, ...NO_PLACE },
    candidates: SATURDAY,
    people: [],
    now: NOW,
  });
  expect(await (await b.request(`${PLANS_PATH}/${alone.threadId}`)).text()).not.toContain(
    "Their own links",
  );
});

// --- Capabilities (DESIGN §10 rc43): `long_history` on threads ------------------------

it("without `long_history` a thread's history shows 90 days to the millisecond; older is hidden", async () => {
  const b = await browser({ now: () => NOW, capabilities: { default: "granted", operators: [] } });
  const f = await signedInPoll(b, ["david"]);
  const OLDER = "History older than 90 days isn&#39;t available to this account.";
  const sentAgo = (ms: number) =>
    b.storage.batch([
      {
        sql: "UPDATE plan SET sent_at = ? WHERE thread_id = ?",
        params: [new Date(new Date(NOW).getTime() - ms).toISOString(), f.threadId],
      },
    ]);
  const page = async () => (await b.request(f.thread)).text();
  const DAYS_90 = 90 * 86_400_000;
  await sentAgo(DAYS_90);
  const edge = await page();
  expect(edge).toContain("asked about “");
  expect(edge).not.toContain(OLDER);
  await sentAgo(DAYS_90 + 1);
  const past = await page();
  expect(past).not.toContain("asked about “");
  expect(past).toContain(OLDER);
  // Granted, the same entries show again: nothing was removed.
  await grantCapability(b.storage, {
    email: "mara@example.org",
    capability: "long_history",
    actorId: f.mara.id,
    now: NOW,
  });
  const all = await page();
  expect(all).toContain("asked about “");
  expect(all).not.toContain(OLDER);
});

// --- Capabilities (DESIGN §10 rc43): `verify` on threads -------------------------------

it("without `verify`: a thread's decider and the new-plan form show it disabled, and are refused", async () => {
  const b = await browser({ now: () => NOW, capabilities: { default: "granted", operators: [] } });
  const f = await signedInPoll(b, ["david"]);
  const OFF = "Turning verifying on isn&#39;t available to this account.";
  const page = await (await b.request(f.thread)).text();
  expect(page).toContain('<button type="button" disabled>Verify answers here</button>');
  expect(page).toContain(OFF);
  const refused = await b.request(`${f.thread}/verify`, post({ csrf: (await home(b)).csrf }));
  expect(refused.status).toBe(403);
  expect(await refused.text()).toContain(OFF);
  const form = await (await b.request(`${PLANS_PATH}/new`)).text();
  expect(form).toContain('<input type="checkbox" name="verified" disabled />');
  const made = await b.request(
    PLANS_PATH,
    post({
      csrf: (await home(b)).csrf,
      name: "Board",
      tzid: "UTC",
      email: "ana@example.org",
      verified: "on",
    }),
  );
  expect(made.status).toBe(403);

  // Granted, both work.
  const mara = f.mara.id;
  await grantCapability(b.storage, {
    email: "mara@example.org",
    capability: "verify",
    actorId: mara,
    now: NOW,
  });
  expect((await b.request(`${f.thread}/verify`, post({ csrf: (await home(b)).csrf }))).status).toBe(
    303,
  );
  expect(await (await b.request(f.thread)).text()).toContain("Answers here are verified:");
});

// --- answers saved per tap, taken back by tapping again (rc46) ---------------------------

it("by the link: tapping your answer again takes it back, with Undo that gives it again", async () => {
  const b = await browser({ now: () => NOW });
  const f = await pollWith(b, ["david", "ana"], "Picnic", NO_PLACE);
  const [early = "", late = ""] = f.planIds;
  await vote(b, f.token(0), { [`plan_${early}`]: "ifneedbe", [`plan_${late}`]: "no" });
  const res = await vote(b, f.token(0), { [`plan_${early}`]: "none" });
  expect(res.status).toBe(303);
  expect(res.headers.get("location")).toBe(`${f.link(0)}&took=${early}%3Aifneedbe`);
  const after = await (await b.request(res.headers.get("location") ?? "")).text();
  expect(after).toContain(
    `Took back your if need be. <button class="link" type="submit" name="plan_${early}" value="ifneedbe">Undo</button>`,
  );
  expect(after).toContain(`name="plan_${early}" value="ifneedbe" aria-pressed="false">If need be<`);
  expect(after).toContain(`name="plan_${late}" value="none" aria-pressed="true">No<`); // untouched
  const davids = async () =>
    (await listPlans(b.storage, await f.as(f.mara.id))).flatMap((p) =>
      p.votes.filter((v) => v.personId === f.rest[0]?.id).map((v) => v.answer),
    );
  expect(await davids()).toEqual(["no"]);

  // Undo is the same tap as giving the answer: it comes back, saved.
  const undo = await vote(b, f.token(0), { [`plan_${early}`]: "ifneedbe" });
  expect(undo.headers.get("location")).toBe(`${f.link(0)}&saved=1`);
  expect((await davids()).sort()).toEqual(["ifneedbe", "no"]);
  // Taking back what isn't there is no error, and leaves nothing to undo.
  await vote(b, f.token(1), { [`plan_${early}`]: "none" });
  expect(await (await b.request(f.link(1))).text()).not.toContain("Took back");
  // A forged took= for an answer still given shows no Undo.
  expect(await (await b.request(`${f.link(0)}&took=${early}%3Ayes`)).text()).not.toContain(
    "Took back",
  );
});

it("in a pair, the yes that agrees it says so before it is tapped", async () => {
  const b = await browser({ now: () => NOW });
  const f = await pollWith(b, ["david"], "Picnic", NO_PLACE);
  const [early = ""] = f.planIds;
  // Made by Mara, the poll carries her yes to every time: David's yes agrees it.
  const page = await (await b.request(f.link(0))).text();
  expect(page).toContain(
    `name="plan_${early}" value="yes" aria-pressed="false">Yes, and agree it<`,
  );
  expect(page).toContain(`value="ifneedbe" aria-pressed="false">If need be<`);
  // The plan's own page says it the same way; the other answers keep their own values.
  await addAccount(b, "david@example.org");
  const onPage = await (await b.request(`${PLANS_PATH}/${f.threadId}/p/${early}`)).text();
  expect(onPage).toContain('name="answer" value="yes" aria-pressed="false">Yes, and agree it<');
  expect(onPage).toContain('name="answer" value="ifneedbe" aria-pressed="false">If need be<');
  expect(onPage).toContain('name="answer" value="no" aria-pressed="false">No<');
  // Said yes already (it agreed it, so the page is the accepted plan): no button says it.
  // Said if need be: the yes still agrees it, so it still says so.
  const csrf = (await home(b)).csrf;
  await b.request(
    `${PLANS_PATH}/${f.threadId}/p/${early}/vote`,
    post({ csrf, answer: "ifneedbe" }),
  );
  const maybe = await (await b.request(`${PLANS_PATH}/${f.threadId}/p/${early}`)).text();
  expect(maybe).toContain('value="none" aria-pressed="true">If need be<');
  expect(maybe).toContain('value="yes" aria-pressed="false">Yes, and agree it<');
  // In a group, nobody's yes agrees it alone.
  const c = await browser({ now: () => NOW });
  const g = await pollWith(c, ["david", "ana"], "Picnic", NO_PLACE);
  expect(await (await c.request(g.link(0))).text()).not.toContain("and agree it");
});

it("on the plan's page: tap it again to take it back, Undo, and a receipt that says so when verified", async () => {
  const b = await browser({ now: () => NOW });
  const f = await signedInPoll(b, ["david", "ana"]);
  const [early = ""] = f.planIds;
  const csrf = async () => (await home(b)).csrf;
  const planPage = `${f.thread}/p/${early}`;
  // Mara's poll carries her yes; it is pressed, and tapping it sends none.
  const before = await (await b.request(planPage)).text();
  expect(before).toContain('name="answer" value="none" aria-pressed="true">Yes<');
  expect(before).toContain("Saved: yes. Tap it again to take it back.");
  await b.request(`${f.thread}/verify`, post({ csrf: await csrf() }));
  const res = await b.request(`${planPage}/vote`, post({ csrf: await csrf(), answer: "none" }));
  expect(res.status).toBe(303);
  expect(res.headers.get("location")).toBe(`${planPage}?took=yes`);
  const after = await (await b.request(res.headers.get("location") ?? "")).text();
  expect(after).toContain(
    'Took back your yes. <button class="link" type="submit" name="answer" value="yes">Undo</button>',
  );
  const receipt = b.sent.filter((m) => m.subject.startsWith("Your answer")).at(-1);
  expect(receipt?.text).toMatch(/- "[^"]+": took back yes\n/);
  // Nothing to take back: back to the page, no Undo.
  const again = await b.request(`${planPage}/vote`, post({ csrf: await csrf(), answer: "none" }));
  expect(again.headers.get("location")).toBe(planPage);
  expect(await (await b.request(planPage)).text()).toContain(
    '<strong class="attn">Not answered</strong>',
  );
  // Decided: it can't be taken back.
  await acceptPlan(b.storage, await f.as(f.mara.id), { planId: f.planIds[1] ?? "", now: NOW });
  const closed = await b.request(`${planPage}/vote`, post({ csrf: await csrf(), answer: "none" }));
  expect(closed.status).toBe(409);
});

it("mail that stops (rc51): a verified thread of two says who stopped email, and what didn't go out", async () => {
  const b = await browser({ now: () => NOW });
  const f = await signedInPoll(b, ["ana"]);
  const csrf = async () => (await home(b)).csrf;
  await b.request(`${f.thread}/verify`, post({ csrf: await csrf() }));
  await suppress(b.storage, "ana@example.org", { kind: "person", id: f.mara.id }, NOW);

  // The vote link is dropped as before (rc24), and the history says so.
  expect(await (await sendLinks(b, f.thread)).text()).toContain("Sent to 0 people.");
  // Agreed by Mara's yes after Ana's: the result email from Mara is dropped too.
  const [planId = ""] = f.planIds;
  await b.request(`${f.thread}/p/${planId}/vote`, post({ csrf: await csrf(), answer: "no" }));
  await castVote(b.storage, await f.as(f.rest[0]?.id ?? ""), {
    planId,
    answer: "yes",
    now: NOW,
    arrival: SIGNED_IN,
  });
  await b.request(`${f.thread}/p/${planId}/vote`, post({ csrf: await csrf(), answer: "yes" }));
  const page = await (await b.request(f.thread)).text();
  const ana = guestName(f.threadId, f.rest[0]?.id ?? "");
  const q = "(&#39;|')";
  expect(page).toContain(`${ana} stopped emails about this.`);
  for (const what of ["An answer link", "The email saying what was agreed"])
    expect(page).toMatch(
      new RegExp(
        `${what} to ${ana} didn${q}t go out: ${ana} isn${q}t receiving email about this\\.`,
      ),
    );

  // A thread of three says nothing.
  const g = await signedInPoll(b, ["david", "cat"]);
  await b.request(`${g.thread}/verify`, post({ csrf: await csrf() }));
  await suppress(b.storage, "david@example.org", { kind: "all" }, NOW);
  expect(await (await sendLinks(b, g.thread)).text()).not.toContain("emails about this");
});

it("mail that stops (rc51): in a verified thread of two, the line and Copy link replace vote links", async () => {
  const b = await browser({ now: () => NOW });
  const f = await signedInPoll(b, ["ana"]);
  const csrf = async () => (await home(b)).csrf;
  await b.request(`${f.thread}/verify`, post({ csrf: await csrf() }));
  const ana = guestName(f.threadId, f.rest[0]?.id ?? "");
  const line = new RegExp(`${ana} isn(&#39;|')t receiving email about this\\.`);
  const box = `<textarea class="paste wide" rows="1" readonly aria-label="Link to this page">https://whendowe.example${f.thread}</textarea>`;
  const page = async () => (await b.request(f.thread)).text();

  expect(await page()).toContain("Email answer links");
  await suppress(b.storage, "ana@example.org", { kind: "person", id: f.mara.id }, NOW);
  const stopped = await page();
  expect(stopped).toMatch(line);
  expect(stopped).not.toContain("asked for the link instead");
  expect(stopped).toContain(box);
  expect(stopped).not.toContain("Email answer links");

  // A thread of three says nothing, and still offers the mail.
  const g = await signedInPoll(b, ["david", "cat"]);
  await b.request(`${g.thread}/verify`, post({ csrf: await csrf() }));
  await suppress(b.storage, "david@example.org", { kind: "all" }, NOW);
  const three = await (await b.request(g.thread)).text();
  expect(three).not.toMatch(/receiving email about this/);
  expect(three).toContain("Email answer links");
});

it("under each option, who can come, by name: yes, if need be, no, then not yet (rc65)", async () => {
  const b = await browser({ now: () => NOW });
  const f = await pollWith(b, ["david", "ana"]);
  const [first] = f.planIds;
  if (first === undefined) throw new Error("plan");
  await vote(b, f.token(1), { [`plan_${first}`]: "no" });
  await vote(b, f.token(0), { [`plan_${first}`]: "ifneedbe" });
  const text = await (await b.request(f.link(0))).text();
  const from = text.indexOf(`name="plan_${first}"`);
  const card = text.slice(from, text.indexOf("</ul></div>", from));
  const people = [
    ...card.matchAll(/<li class="a-(\w+)">([^<]*)<span class="vh">: ([^<]*)<\/span><\/li>/g),
  ].map((m) => [m[1], m[2], m[3]]);
  // Everyone in the question, once each, ordered by answer; David is "you".
  expect(people).toHaveLength(3);
  expect(people.map(([a]) => a)).toEqual(
    [...people.map(([a]) => a)].sort(
      (x, y) =>
        ["yes", "ifneedbe", "no", "none"].indexOf(x ?? "") -
        ["yes", "ifneedbe", "no", "none"].indexOf(y ?? ""),
    ),
  );
  expect(people).toContainEqual(["ifneedbe", "you", "if need be"]);
  expect(people.filter(([a]) => a === "no")).toHaveLength(1);
  // Can come is yes and if need be.
  const can = people.filter(([a]) => a === "yes" || a === "ifneedbe").length;
  expect(card).toContain(`<strong>${can} of 3 can come</strong>`);
});

it("the list or the table, by a link that only chooses the view; the list is the default (rc65)", async () => {
  const b = await browser({ now: () => NOW });
  const f = await pollWith(b, ["david", "ana"]);
  const before = b.writes;
  const list = await (await b.request(f.link(0))).text();
  // Both views are on the page; the table is hidden, and nothing was asked for.
  expect(list).toContain('<div data-views><input type="hidden" name="view" value="list" />');
  expect(list).toContain('<div data-view="list">');
  expect(list).toContain('<div data-view="table" hidden>');
  expect(list).toContain(
    `href="${f.link(0)}&amp;view=table" data-show="table" aria-current="false"`,
  );
  expect(list).toContain('data-show="list" aria-current="true"><svg');
  expect(list).toContain('<span class="vh">Table</span></a>');
  const table = await (await b.request(`${f.link(0)}&view=table`)).text();
  expect(table).toContain(
    '<div data-views data-chosen><input type="hidden" name="view" value="table" />',
  );
  expect(table).toContain('<div data-view="list" hidden>');
  expect(table).toContain('<div data-view="table">');
  expect(table).toContain('data-show="table" aria-current="true"');
  // An unknown view is no view; choosing one writes nothing.
  expect(await (await b.request(`${f.link(0)}&view=grid`)).text()).toContain(
    '<div data-views><input type="hidden" name="view" value="list" />',
  );
  expect(b.writes).toBe(before);
});

it("the table: options by letter, people down, and your row cycles nothing, yes, if need be, no (rc65)", async () => {
  const b = await browser({ now: () => NOW });
  const f = await pollWith(b, ["david", "ana"]);
  const [first, second] = f.planIds;
  if (first === undefined || second === undefined) throw new Error("plans");
  await vote(b, f.token(1), { [`plan_${first}`]: "yes", [`plan_${second}`]: "no" });
  const cell = async () => {
    const text = await (await b.request(`${f.link(0)}&view=table`)).text();
    const table = text.slice(text.indexOf('<table class="said-table">'), text.indexOf("</table>"));
    const mine =
      /<td class="mine"><button type="submit" class="a-(\w+)" name="plan_([^"]+)" value="(\w+)" aria-label="([^"]+)">/.exec(
        table,
      );
    return { text, table, mine: mine?.slice(1) };
  };
  const start = await cell();
  expect(start.text).toMatch(/<ol class="opts"><li><span class="letter">A<\/span>/);
  expect(start.table).toMatch(
    /<th scope="col"( class="lead")?><span class="letter">A<\/span><\/th>/,
  );
  // You first, then the others; their cells say their answers (the organizer's yes to both).
  const rows = [...start.table.matchAll(/<tr><th scope="row">([^<]*)<\/th>/g)].map((m) => m[1]);
  expect(rows[0]).toBe("you");
  expect(rows).toHaveLength(4); // you, two others, and "Can come"
  expect(start.table).toContain('<td class="a-yes">Yes</td>');
  expect(start.table).toContain('<td class="a-no">No</td>');
  // Not answered yet is a dash, its words for a screen reader.
  expect(start.table).toContain(
    '<span aria-hidden="true">–</span><span class="vh">not answered yet</span></button>',
  );
  // Two can come to A and one to B: A leads, under the strongest rule.
  expect(start.table).toContain('<th scope="col" class="lead"><span class="letter">A</span></th>');
  expect(start.table).toContain(
    '<tfoot><tr><th scope="row">Can come</th><td class="lead">2</td><td>1</td>',
  );

  expect(start.mine).toEqual(["none", first, "yes", "A: not answered yet, tap for yes"]);
  const steps: [string, string, string][] = [
    ["yes", "ifneedbe", "A: yes, tap for if need be"],
    ["ifneedbe", "no", "A: if need be, tap for no"],
    ["no", "none", "A: no, tap to take it back"],
  ];
  for (const [now, next, label] of steps) {
    const res = await vote(b, f.token(0), { [`plan_${first}`]: now, view: "table" });
    expect(res.status).toBe(303);
    // The page comes back in the view it was tapped in.
    expect(res.headers.get("location")).toBe(`${f.link(0)}&saved=1&view=table`);
    expect((await cell()).mine).toEqual([now, first, next, label]);
  }
  // Round to nothing again: the Undo is under the table, and the page stays the table.
  const back = await vote(b, f.token(0), { [`plan_${first}`]: "none", view: "table" });
  expect(back.headers.get("location")).toBe(`${f.link(0)}&took=${first}%3Ano&view=table`);
  const after = await (await b.request(back.headers.get("location") ?? "")).text();
  expect(after).toContain(
    `<p class="small">Took back your no for A. <button class="link" type="submit" name="plan_${first}" value="no">Undo</button></p>`,
  );
  expect(after).toContain('<div data-view="table">');
});

it("in a pair, the table's cell that would agree it says so (rc65)", async () => {
  const b = await browser({ now: () => NOW });
  const f = await pollWith(b, ["david"]);
  const [first] = f.planIds;
  if (first === undefined) throw new Error("plan");
  // The organizer's yes is in already: David's would agree it.
  const text = await (await b.request(`${f.link(0)}&view=table`)).text();
  expect(text).toContain(
    `<button type="submit" class="a-none" name="plan_${first}" value="yes" aria-label="A: not answered yet, tap to agree it">Agree</button>`,
  );
  expect(text).toContain('"Agree" is your yes: it agrees the time, and emails you both.');
});
