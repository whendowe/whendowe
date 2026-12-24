// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { findOrCreatePerson } from "../../src/people/person.js";
import { acceptPlan, createPollThread, listPlans } from "../../src/plans/plan.js";
import { issueShareLink } from "../../src/plans/share.js";
import { findThreadForMember } from "../../src/plans/thread.js";
import { issueVoteLinks } from "../../src/plans/vote-link.js";
import { PLANS_PATH } from "../../src/web/routes/plans.js";
import { VOTE_PATH } from "../../src/web/routes/respond.js";
import { SHARE_PATH } from "../../src/web/routes/share.js";
import { addAccount, type Browser, browser, home, post } from "../property/one-browser.js";

// A calendar of a question's options (DESIGN §10 rc72, C4): on the thread page and the answer
// pages, each option's letter on its days, and a day's options under it with their answer
// buttons. An option is drawn in the list, the table and once per day of the calendar, so the
// tests here post what a browser would: the form's fields and the one button tapped.

const NOW = "2101-11-01T09:00:00.000Z"; // a Tuesday; its week began Monday 31 October

type Candidate = { readonly startLocal: string; readonly endLocal: string };
/** A over a Friday to Sunday; B on that Sunday (an all-day end is the day after). */
const WEEKEND: readonly Candidate[] = [
  { startLocal: "2101-11-18", endLocal: "2101-11-21" },
  { startLocal: "2101-11-20", endLocal: "2101-11-21" },
];

/** Mara, signed in on `b`, asks David and the others; David's link, and the shared one. */
async function question(
  b: Browser,
  candidates: readonly Candidate[] = WEEKEND,
  others: readonly string[] = ["david", "ana"],
) {
  await addAccount(b, "mara@example.org");
  const mara = await findOrCreatePerson(b.storage, "mara@example.org", { now: NOW });
  const people: string[] = [];
  for (const n of others)
    people.push((await findOrCreatePerson(b.storage, `${n}@example.org`, { now: NOW })).id);
  const david = people[0] ?? "";
  const { threadId, planIds } = await createPollThread(b.storage, {
    creatorId: mara.id,
    group: null,
    fields: { title: "Picnic", description: null, location: null, allDay: true, tzid: null },
    candidates,
    people,
    now: NOW,
  });
  const access = await findThreadForMember(b.storage, threadId, mara.id);
  if (access === null) throw new Error("mara's thread");
  const issued = await issueVoteLinks(b.storage, access, { now: NOW });
  if (issued.kind !== "issued") throw new Error(issued.kind);
  const token = issued.links.find((l) => l.personId === david)?.token ?? "";
  const answers = async (personId: string) =>
    (await listPlans(b.storage, access)).map(
      (p) => p.votes.find((v) => v.personId === personId)?.answer ?? null,
    );
  return {
    access,
    mara: mara.id,
    david,
    a: planIds[0] ?? "",
    b: planIds[1] ?? "",
    thread: `${PLANS_PATH}/${threadId}`,
    vote: `${VOTE_PATH}?t=${encodeURIComponent(token)}`,
    answers,
  };
}

const get = async (b: Browser, path: string) => (await b.request(path)).text();

/** What `text` shows in one of its views: up to the next one, or the form's end. */
function inView(text: string, view: string): string {
  const from = text.indexOf(`<div data-view="${view}"`);
  if (from === -1) return "";
  const next = text.indexOf("<div data-view=", from + 1);
  const end = text.indexOf("</form>", from);
  return text.slice(from, next === -1 ? end : Math.min(next, end));
}

const day = (text: string, d: string) =>
  new RegExp(`<section data-rows="${d}"( hidden)?>[\\s\\S]*?</section>`).exec(text)?.[0] ?? "";

const unescaped = (s: string) => s.replaceAll("&amp;", "&").replaceAll("&#39;", "'");

/**
 * Taps a button as a browser does: posts its form's own fields, whichever view they are in, and
 * of all its submit buttons only this one's name and value.
 */
async function tap(b: Browser, text: string, button: string, typed: Record<string, string> = {}) {
  const at = text.indexOf(button);
  if (button === "" || at === -1) throw new Error("no such button");
  const from = text.lastIndexOf("<form", at);
  const form = text.slice(from, text.indexOf("</form>", at));
  const action = /action="([^"]+)"/.exec(form)?.[1] ?? "";
  const fields: [string, string][] = [];
  for (const [input] of form.matchAll(/<input[^>]*>/g)) {
    const name = /name="([^"]+)"/.exec(input)?.[1];
    if (name !== undefined) fields.push([name, /value="([^"]*)"/.exec(input)?.[1] ?? ""]);
  }
  if (form.includes('<textarea name="note"')) fields.push(["note", ""]);
  // A field sent twice would be two answers to one question: none is.
  expect(new Set(fields.map(([n]) => n)).size).toBe(fields.length);
  expect(fields.some(([n]) => n.startsWith("plan_"))).toBe(false);
  const own = /name="([^"]+)" value="([^"]+)"/.exec(button);
  const sent = {
    ...Object.fromEntries(fields.map(([n, v]) => [n, unescaped(v)])),
    ...typed,
    [own?.[1] ?? ""]: own?.[2] ?? "",
  };
  return b.request(action, post(sent));
}

/** The thread page from its calendar's form on: the same buttons are in its list, before it. */
const fromCalendar = (text: string) =>
  text.slice(text.lastIndexOf("<form", text.indexOf('data-view="calendar"')));

/** An option's answer button in a piece of a page. */
const answerButton = (part: string, plan: string, answer: string) =>
  new RegExp(`<button type="submit" data-answer="${answer}" name="plan_${plan}"[^>]*>`).exec(
    part,
  )?.[0] ?? "";

it("a third icon, Calendar, beside List and Table, which stay as they were; the GET writes nothing", async () => {
  const b = await browser({ now: () => NOW });
  const f = await question(b);
  const before = b.writes;
  const text = await get(b, f.vote);
  expect(text).toContain('<div data-views><input type="hidden" name="view" value="list" />');
  expect(
    [...text.matchAll(/data-show="(\w+)" aria-current="(\w+)"/g)].map((m) => m.slice(1)),
  ).toEqual([
    ["list", "true"],
    ["table", "false"],
    ["calendar", "false"],
  ]);
  expect(text).toContain('<div data-view="calendar" hidden>');
  expect(text).toContain(`href="${f.vote}&amp;view=calendar" data-show="calendar"`);

  const calendar = await get(b, `${f.vote}&view=calendar`);
  expect(calendar).toContain(
    '<div data-views data-chosen><input type="hidden" name="view" value="calendar" />',
  );
  expect(calendar).toContain('<div data-view="list" hidden>');
  expect(calendar).toContain('<div data-view="table" hidden>');
  expect(calendar).toContain('<div data-view="calendar">');
  expect(b.writes).toBe(before);
});

it("each option's letter is on its days, and a day lists its options with their buttons", async () => {
  const b = await browser({ now: () => NOW });
  const f = await question(b);
  const text = await get(b, `${f.vote}&view=calendar&on=2101-11-20`);
  const calendar = inView(text, "calendar");
  const letters = [
    ...calendar.matchAll(/data-pick="([\d-]+)"[^>]*aria-label="([^"]+)"[^>]*>.*?<\/a>/g),
  ].map((m) => [m[1], m[2], [...m[0].matchAll(/<i class="lt">(\w+)<\/i>/g)].map((l) => l[1])]);
  expect(letters).toEqual([
    ["2101-11-18", "Fri 18 Nov: A", ["A"]],
    ["2101-11-19", "Sat 19 Nov: A", ["A"]],
    ["2101-11-20", "Sun 20 Nov: A, B", ["A", "B"]],
  ]);
  expect(day(calendar, "2101-11-18")).toContain('data-rows="2101-11-18" hidden');
  const sunday = day(calendar, "2101-11-20");
  expect(sunday).toMatch(/^<section data-rows="2101-11-20">/);
  for (const [plan, letter] of [
    [f.a, "A"],
    [f.b, "B"],
  ] as const) {
    expect(sunday).toContain(`<span class="letter">${letter}</span>`);
    for (const answer of ["yes", "ifneedbe", "no"])
      expect(answerButton(sunday, plan, answer)).not.toBe("");
  }
  expect(day(calendar, "2101-11-19")).not.toContain(`plan_${f.b}`);
  // What the list says of an option, the calendar says too.
  expect(sunday).toContain("1 of 3 can come");
});

it("opens on today's weeks, or on the first option's when none is in them; a link's weeks win", async () => {
  const b = await browser({ now: () => NOW });
  const near = await question(b);
  const weeks = (text: string) => /name="weeks" value="([^"]*)"/.exec(text)?.[1];
  const opened = await get(b, `${near.vote}&view=calendar`);
  expect(weeks(opened)).toBe("2101-11-01");
  expect(opened).toContain("<strong>October – December 2101</strong>");

  const c = await browser({ now: () => NOW });
  const far = await question(c, [
    { startLocal: "2102-03-11", endLocal: "2102-03-12" },
    { startLocal: "2102-03-04", endLocal: "2102-03-05" },
  ]);
  const text = await get(c, `${far.vote}&view=calendar`);
  expect(weeks(text)).toBe("2102-03-04");
  expect(inView(text, "calendar")).toContain('data-pick="2102-03-04"');
  expect(weeks(await get(c, `${far.vote}&view=calendar&weeks=2101-11-01`))).toBe("2101-11-01");
  // A link can carry anything: what isn't a day is as if not said.
  expect(weeks(await get(c, `${far.vote}&view=calendar&weeks=2101-02-31&on=<b>`))).toBe(
    "2102-03-04",
  );

  // All over and still unanswered: the last one's weeks, rather than empty ones.
  const d = await browser({ now: () => "2102-06-01T09:00:00.000Z" });
  const gone = await question(d);
  expect(weeks(await get(d, `${gone.thread}?view=calendar`))).toBe("2101-11-20");
});

it("one tap sends one answer from every view, whatever the hidden views show", async () => {
  const b = await browser({ now: () => NOW });
  const f = await question(b);
  // From the calendar, on the Sunday both are on: A alone is answered.
  let text = await get(b, `${f.vote}&view=calendar&on=2101-11-20`);
  let sunday = day(inView(text, "calendar"), "2101-11-20");
  const yes = await tap(b, text, answerButton(sunday, f.a, "yes"));
  expect(yes.status).toBe(303);
  expect(yes.headers.get("location")).toBe(
    `${f.vote}&saved=1&view=calendar&weeks=2101-11-20&on=2101-11-20`,
  );
  expect(await f.answers(f.david)).toEqual(["yes", null]);

  // The page comes back on that day, and every copy of A says the same.
  text = await get(b, yes.headers.get("location") ?? "");
  sunday = day(text, "2101-11-20");
  expect(sunday).not.toContain('data-rows="2101-11-20" hidden');
  expect(sunday).toContain("Saved: yes. Tap it again to take it back.");
  for (const part of [inView(text, "list"), sunday, day(text, "2101-11-18")])
    expect(answerButton(part, f.a, "yes")).toContain('value="none" aria-pressed="true"');

  // From the list of that same page: B, and A's yes stays.
  const fromList = await tap(b, text, answerButton(inView(text, "list"), f.b, "no"));
  expect(fromList.status).toBe(303);
  expect(await f.answers(f.david)).toEqual(["yes", "no"]);
  // From the table: A moves on, and B stays.
  text = await get(b, `${f.vote}&view=table`);
  const cell = new RegExp(`<button type="submit" class="a-yes" name="plan_${f.a}"[^>]*>`).exec(
    inView(text, "table"),
  )?.[0];
  const fromTable = await tap(b, text, cell ?? "");
  // The table's address says nothing of the calendar's weeks.
  expect(fromTable.headers.get("location")).toBe(`${f.vote}&saved=1&view=table`);
  expect(await f.answers(f.david)).toEqual(["ifneedbe", "no"]);
});

it("an answer taken back in the calendar has its Undo there", async () => {
  const b = await browser({ now: () => NOW });
  const f = await question(b);
  const at = `${f.vote}&view=calendar&weeks=2101-11-01&on=2101-11-19`;
  const saturday = (text: string) => day(inView(text, "calendar"), "2101-11-19");
  for (const answered of ["no", null]) {
    const text = await get(b, at);
    await tap(b, text, answerButton(saturday(text), f.a, "no"));
    expect(await f.answers(f.david)).toEqual([answered, null]);
  }
  const text = await get(b, `${at}&took=${f.a}:no`);
  const undo = /<button class="link"[^>]*>Undo/.exec(saturday(text))?.[0].replace("Undo", "") ?? "";
  const back = await tap(b, text, undo);
  expect(back.headers.get("location")).toBe(
    `${f.vote}&saved=1&view=calendar&weeks=2101-11-01&on=2101-11-19`,
  );
  expect(await f.answers(f.david)).toEqual(["no", null]);
});

it("no id is on a page twice, and every group of buttons is named", async () => {
  const b = await browser({ now: () => NOW });
  const f = await question(b);
  for (const path of [f.vote, f.thread]) {
    const text = await get(b, `${path}${path.includes("?") ? "&" : "?"}view=calendar`);
    const ids = [...text.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain("cal-day");
    const groups = text.match(/<[^>]*role="group"[^>]*>/g) ?? [];
    expect(groups.length).toBeGreaterThan(3);
    for (const g of groups) expect(g).toMatch(/aria-label="[^"]+"/);
    // Enter in a field presses the form's first submit button: a disabled one, never an answer.
    if (path === f.vote)
      expect(text.slice(text.indexOf('<input type="hidden" name="t"'))).toMatch(
        /^[\s\S]*?<button type="submit" disabled hidden><\/button>/,
      );
  }
});

it("with one option there is no calendar, whatever the link asks", async () => {
  const b = await browser({ now: () => NOW });
  const f = await question(b, [{ startLocal: "2101-11-18", endLocal: "2101-11-21" }]);
  for (const text of [
    await get(b, `${f.vote}&view=calendar`),
    await get(b, `${f.thread}?view=calendar`),
  ]) {
    expect(text).not.toContain("data-views");
    expect(text).not.toContain('class="cal"');
  }
});

/** The question's shared link, as the organizer makes it. */
async function shared(b: Browser, f: Awaited<ReturnType<typeof question>>): Promise<string> {
  const made = await issueShareLink(b.storage, f.access, { now: NOW });
  if (made.kind !== "issued") throw new Error(made.kind);
  return `${SHARE_PATH}?t=${encodeURIComponent(made.token)}`;
}

it("signed out, a shared link's calendar moves, picks and answers; its links carry only what they did", async () => {
  const b = await browser({ now: () => NOW });
  const f = await question(b);
  const link = await shared(b, f);
  const phone = b.another();
  const before = phone.writes;
  const text = await get(phone, `${link}&view=calendar`);
  const calendar = inView(text, "calendar");
  const hrefs = [...calendar.matchAll(/href="([^"]+)"/g)].map((m) => unescaped(m[1] ?? ""));
  expect(hrefs).toEqual([
    `${link}&view=calendar&weeks=2101-10-03`,
    `${link}&view=calendar&weeks=2101-11-28`,
    ...["18", "19", "20"].map(
      (d) => `${link}&view=calendar&weeks=2101-11-01&on=2101-11-${d}#cal-day`,
    ),
  ]);
  for (const href of hrefs) {
    const res = await phone.request(href.replace("#cal-day", ""));
    expect(res.status).toBe(200);
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.text()).toContain('<div data-view="calendar">');
  }
  expect(phone.writes).toBe(before);

  // A name and one tap (rc29): in, and answered, from the calendar.
  const on = await get(phone, `${link}&view=calendar&on=2101-11-20`);
  const yes = answerButton(day(on, "2101-11-20"), f.b, "yes");
  const nameless = await tap(phone, on, yes);
  expect(nameless.status).toBe(400);
  expect(day(await nameless.text(), "2101-11-20")).not.toContain('2101-11-20" hidden');
  const claimed = await tap(phone, on, yes, { name: "Kestrel" });
  expect(claimed.status).toBe(200);
  const page = await claimed.text();
  // The claim's link (rc30) is shown once, to keep; the calendar's links don't carry it.
  const claim = /[&;]c=([A-Za-z0-9_-]+)" class="wide"/.exec(page)?.[1] ?? "";
  expect(claim).not.toBe("");
  expect(inView(page, "calendar")).not.toContain(claim);
  expect(day(page, "2101-11-20")).toContain("Saved: yes.");
  // Opened by that link elsewhere, its views' links carry it, as List and Table do.
  const elsewhere = await get(b.another(), `${link}&c=${claim}&view=calendar`);
  for (const view of ["table", "calendar"])
    expect(elsewhere).toContain(`${unescaped(link)}&amp;c=${claim}&amp;view=${view}"`);
  expect(inView(elsewhere, "calendar")).toContain(`&amp;c=${claim}&amp;view=calendar&amp;weeks=`);
});

it("on the thread page: the list and the grid, or the calendar, whose tap answers and comes back to its day", async () => {
  const b = await browser({ now: () => NOW });
  const f = await question(b);
  const before = b.writes;
  const text = await get(b, f.thread);
  expect(text).toMatch(
    /<div data-views="threadView"[^>]*><div class="said-head"><h3>Which of these work for you\?/,
  );
  expect(
    [...text.matchAll(/data-show="(\w+)" aria-current="(\w+)"/g)].map((m) => m.slice(1)),
  ).toEqual([
    ["list", "true"],
    ["table", "false"],
    ["calendar", "false"],
  ]);
  expect(text).toMatch(
    /<div data-view="list table"><h3>Where it stands<\/h3><div class="scroll"><table class="answers">/,
  );
  const calendar = await get(b, `${f.thread}?view=calendar&on=2101-11-20`);
  expect(calendar).toContain('<div data-view="list table" hidden>');
  expect(b.writes).toBe(before);
  // rc75: a member's own page says each option's time on its days; a guest's has letters alone.
  expect(calendar).toContain('aria-label="Sun 20 Nov: A all day, B all day"');
  expect(calendar).toContain('<i class="lt">B</i><span class="nm">all day</span>');
  expect(await get(b, `${f.vote}&view=calendar`)).not.toContain('class="nm"');

  // Mara's yes to both came with the poll; B becomes a no, A stays.
  const no = await tap(
    b,
    fromCalendar(calendar),
    answerButton(day(calendar, "2101-11-20"), f.b, "no"),
  );
  expect(no.status).toBe(303);
  const back = no.headers.get("location") ?? "";
  expect(back).toBe(`${f.thread}?view=calendar&weeks=2101-11-20&on=2101-11-20`);
  expect(await f.answers(f.mara)).toEqual(["yes", "no"]);
  // Tapped again: taken back, with its Undo on the same day.
  const again = await get(b, back);
  const took = await tap(b, fromCalendar(again), answerButton(day(again, "2101-11-20"), f.b, "no"));
  expect(await f.answers(f.mara)).toEqual(["yes", null]);
  expect(day(await get(b, took.headers.get("location") ?? ""), "2101-11-20")).toContain(
    "Took back your no.",
  );
});

it("who has answered shows under the grid and under the calendar alike (rc73)", async () => {
  const b = await browser({ now: () => NOW });
  const f = await question(b);
  await shared(b, f);
  for (const view of ["table", "calendar"]) {
    const text = await get(b, `${f.thread}?view=${view}`);
    // Beside the two views, in neither: hiding one hides nothing of it.
    expect(text).toMatch(
      /<\/form><\/div><script>[\s\S]*?<\/script><p class="small muted">1 answered so far<\/p><p class="small muted">Not answered yet: /,
    );
  }
});

it("the thread page's answers need the CSRF token, an answer, a member, and an open question", async () => {
  const b = await browser({ now: () => NOW });
  const f = await question(b);
  const { csrf } = await home(b);
  const send = (who: Browser, fields: Record<string, string>) =>
    who.request(`${f.thread}/answers`, post({ view: "calendar", on: "2101-11-20", ...fields }));
  const no = { [`plan_${f.b}`]: "no" };
  expect((await send(b, no)).status).toBe(403);
  expect((await send(b, { csrf })).status).toBe(400);
  const eve = b.another();
  await addAccount(eve, "eve@example.org");
  expect((await send(eve, { csrf: (await home(eve)).csrf, ...no })).status).toBe(404);
  expect(await f.answers(f.mara)).toEqual(["yes", "yes"]);

  // Decided meanwhile: refused, as the answer pages refuse it, and no calendar is left.
  const decided = await acceptPlan(b.storage, f.access, { planId: f.a, now: NOW });
  expect(decided.kind).toBe("accepted");
  const late = await send(b, { csrf, ...no });
  expect(late.status).toBe(409);
  const text = await late.text();
  expect(text).toContain("was decided meanwhile");
  expect(text).not.toContain('class="cal"');
  // It leads with what was decided (rc73), as the page asked for as a calendar does.
  for (const page of [text, await get(b, `${f.thread}?view=calendar`)])
    expect(page).toMatch(
      /<strong>Decided:<\/strong> <a href="\/events\/[^"]+">Fri 18 Nov – Sun 20 Nov/,
    );
  expect(await get(b, `${f.vote}&view=calendar`)).not.toContain('class="cal"');
});

it("in a pair, a yes in the thread's calendar that would agree it says so, and agrees it", async () => {
  const b = await browser({ now: () => NOW });
  const f = await question(b, WEEKEND, ["david"]);
  await b.request(
    VOTE_PATH,
    post({ t: new URL(f.vote, "http://x").searchParams.get("t") ?? "", [`plan_${f.a}`]: "no" }),
  );
  const david = b.another();
  await addAccount(david, "david@example.org");
  const text = await get(david, `${f.thread}?view=calendar&on=2101-11-20`);
  const sunday = day(text, "2101-11-20");
  expect(sunday).toContain("Yes, and agree it");
  const agreed = await tap(david, fromCalendar(text), answerButton(sunday, f.b, "yes"));
  expect(agreed.status).toBe(303);
  const plans = await listPlans(b.storage, f.access);
  expect(plans.find((p) => p.id === f.b)?.status).toBe("accepted");
  expect(await get(david, agreed.headers.get("location") ?? "")).not.toContain('class="cal"');
});
