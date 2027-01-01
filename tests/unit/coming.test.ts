// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { stmt } from "../../src/db/port.js";
import {
  findEventForParticipant,
  setCancelled,
  setPeopleShown,
  setVerified,
} from "../../src/events/event.js";
import { MAILED_LINK, SHARED_LINK, setOwnAnswersOnly } from "../../src/events/response.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { shellSignInLink } from "../../src/people/setup.js";
import { castVote, createPollThread, questionThreadStatements } from "../../src/plans/plan.js";
import { claimName, issueShareLink, resolveShareLink } from "../../src/plans/share.js";
import { findThreadForMember } from "../../src/plans/thread.js";
import { issueVoteLinks } from "../../src/plans/vote-link.js";
import { CONFIRM_PATH } from "../../src/web/routes/auth.js";
import { EVENTS_PATH } from "../../src/web/routes/events.js";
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

// A yes to the chosen time is Going (DESIGN §10 rc73): on a vote link and a shared link's claimed
// name, the answer given to the question is the answer to what was decided, and changes there.

const NOW = "2101-12-01T09:00:00.000Z";
const TIME = { startLocal: "2101-12-17T19:00", endLocal: "2101-12-17T21:00" };

/**
 * Mara (signed in on `b`) asks Lea, by a link Mara copied, and Cat, by email, and shares it:
 * Lea and Kes, who claimed a name, say yes; Cat says nothing. `choose` presses Choose; the
 * pass a minute later does it. `events` is the option's own (one by default).
 */
async function asked(
  events: readonly (typeof TIME & { readonly title?: string })[] = [TIME],
  /** rc60: an instance that sends no email; Mara signs in by a link from its shell. */
  noMail = false,
) {
  const b = await browser({ now: () => NOW, noMail });
  if (noMail) {
    await findOrCreatePerson(b.storage, "mara@example.org", { now: NOW });
    const link = await shellSignInLink(b.storage, "mara@example.org", { now: NOW });
    if (!link.ok) throw new Error(link.reason);
    await b.request(CONFIRM_PATH, post({ t: link.token }));
  } else await addAccount(b, "mara@example.org");
  await nameActive(b, "mara@example.org");
  const person = (n: string) =>
    findOrCreatePerson(b.storage, `${n}@example.org`, { now: NOW }).then((p) => p.id);
  const [mara, lea, cat] = [await person("mara"), await person("lea"), await person("cat")];
  const { threadId, planIds, statements } = await questionThreadStatements(b.storage, {
    creatorId: mara,
    group: null,
    fields: { title: "Climb <up>", location: null, description: null, tzid: "UTC", rrule: null },
    options: [events.map((e) => ({ ...e, allDay: false }))],
    people: [lea, cat],
    typed: new Map([[lea, { name: "Lea" }]]),
    now: NOW,
  });
  await b.storage.batch(statements);
  const planId = planIds[0] ?? "";
  const as = async (id: string) => {
    const a = await findThreadForMember(b.storage, threadId, id);
    if (a === null) throw new Error("member");
    return a;
  };
  const link = async (only: string, copy: boolean) => {
    const issued = await issueVoteLinks(b.storage, await as(mara), { now: NOW, only, copy });
    if (issued.kind !== "issued") throw new Error(issued.kind);
    return issued.links[0]?.token ?? "";
  };
  const tokens = { lea: await link(lea, true), cat: await link(cat, false) };
  const share = await issueShareLink(b.storage, await as(mara), { now: NOW });
  if (share.kind !== "issued") throw new Error(share.kind);
  const q = await resolveShareLink(b.storage, share.token, NOW);
  if (q === null) throw new Error("link");
  const kes = await claimName(b.storage, q, { name: "Kes", now: NOW });
  if (kes.kind !== "claimed") throw new Error(kes.kind);
  const yes = { planId, answer: "yes", now: NOW } as const;
  await castVote(b.storage, await as(lea), { ...yes, arrival: { via: "copied", by: mara } });
  await castVote(b.storage, kes.access, { ...yes, arrival: SHARED_LINK });
  const phone = b.another();
  const t = encodeURIComponent;
  const url = {
    lea: `${VOTE_PATH}?t=${t(tokens.lea)}`,
    cat: `${VOTE_PATH}?t=${t(tokens.cat)}`,
    share: `${SHARE_PATH}?t=${t(share.token)}`,
    kes: `${SHARE_PATH}?t=${t(share.token)}&c=${t(kes.token)}`,
  };
  const eventIds = async () =>
    (
      await b.storage.query(
        stmt(
          `SELECT e.id FROM plan_event pe JOIN canonical_event e ON e.id = pe.canonical_event_id
           WHERE pe.plan_id = ? ORDER BY e.start_local`,
          planId,
        ),
      )
    ).map((r) => String(r.id));
  return {
    b,
    phone,
    ids: { mara, lea, cat, kes: kes.access.personId },
    tokens: { ...tokens, share: share.token, kes: kes.token },
    url,
    thread: `${PLANS_PATH}/${threadId}`,
    planId,
    as,
    eventIds,
    page: async (path: string, from: Browser = phone) =>
      written(await (await from.request(path)).text()),
    choose: async () =>
      b.request(
        `${PLANS_PATH}/${threadId}/p/${planId}/accept`,
        post({ csrf: (await home(b)).csrf }),
      ),
    said: async (personId: string) =>
      (
        await b.storage.query(
          stmt(
            `SELECT ep.attendance, ep.attendance_via AS via, ep.attendance_via_by AS by_whom
             FROM event_participation ep JOIN canonical_event e ON e.id = ep.canonical_event_id
             WHERE ep.person_id = ? ORDER BY e.start_local`,
            personId,
          ),
        )
      ).map((r) => [r.attendance, r.via, r.by_whom]),
  };
}

const pressed = (page: string) =>
  [...page.matchAll(/name="attendance" value="(\w+)" aria-pressed="true"/g)].map((m) => m[1]);
const BUTTONS = /name="attendance"/;

it("a yes to the chosen time is Going a minute on, under the names they gave; Undo leaves nothing", async () => {
  const f = await asked();
  await f.choose();
  // Within the minute nothing has happened, and Undo means nothing will.
  expect(await f.page(f.url.lea)).not.toMatch(BUTTONS);
  const undo = /action="([^"]+\/held\/[^"]+\/undo)"/.exec(await f.page(f.thread, f.b))?.[1] ?? "";
  await f.b.request(undo, post({ csrf: (await home(f.b)).csrf }));
  expect(await f.b.pass()).toBe(0);
  expect(await f.eventIds()).toEqual([]);
  expect(await f.said(f.ids.lea)).toEqual([]);

  await f.choose();
  expect(await f.b.pass()).toBe(1);
  expect(await f.said(f.ids.lea)).toEqual([["going", "copied", f.ids.mara]]);
  expect(await f.said(f.ids.kes)).toEqual([["going", "shared", null]]);
  expect(await f.said(f.ids.cat)).toEqual([[null, null, null]]);
  // The signed-in organizer's event page: her own answer checked, everyone by name, and a
  // copied link's answer still says so.
  const [eventId = ""] = await f.eventIds();
  const event = await f.page(`${EVENTS_PATH}/${eventId}`, f.b);
  expect(event).toContain('name="attendance" value="going" checked');
  expect(event).toMatch(/Lea[^:]*: Going <span class="muted">· by the link you copied for them/);
  expect(event).toContain('Kes: Going <span class="muted">· by a shared link</span>');
  // The answers made no mail: only the result went out.
  const about = f.b.sent.filter((m) => !m.subject.toLowerCase().includes("sign"));
  expect(about.every((m) => m.subject.startsWith("Decided:"))).toBe(true);
});

it("on a vote link: You're going, who's coming, and three buttons that save; the GET writes nothing", async () => {
  const f = await asked();
  await f.choose();
  await f.b.pass();
  const before = f.b.writes;
  const page = await f.page(f.url.lea);
  expect(f.b.writes).toBe(before);
  expect(page).toContain("<h2>You&#39;re going</h2>");
  expect(page.indexOf("Decided:")).toBeLessThan(page.indexOf("You&#39;re going"));
  expect(pressed(page)).toEqual(["going"]);
  expect(page).toContain("<strong>3 going</strong>");
  expect(page).toContain('<li class="a-yes">you<span class="vh">: going</span></li>');
  expect(page).toContain('<li class="a-yes">Kes<span class="vh">: going</span></li>');
  expect(page).not.toContain("@example.org");

  const [event = ""] = await f.eventIds();
  const tap = (fields: Record<string, string>) =>
    f.phone.request(VOTE_PATH, post({ t: f.tokens.lea, event, ...fields }));
  const res = await tap({ attendance: "not_going" });
  expect(res.status).toBe(303);
  expect(res.headers.get("location")).toBe(f.url.lea);
  expect(res.headers.get("cache-control")).toBe("no-store");
  const after = await f.page(f.url.lea);
  expect(after).toContain("<h2>You can&#39;t make it</h2>");
  expect(pressed(after)).toEqual(["not_going"]);
  expect(after).toContain("<strong>2 going · 1 can&#39;t make it</strong>");
  // A new answer by a copied link is labelled as one.
  expect(await f.said(f.ids.lea)).toEqual([["not_going", "copied", f.ids.mara]]);

  // Cat never answered: nothing is assumed, and she can now, by her mailed link.
  const cat = await f.page(f.url.cat);
  expect(cat).toContain("Are you coming?");
  expect(cat).toContain("Not answered");
  expect(pressed(cat)).toEqual([]);
  await f.phone.request(VOTE_PATH, post({ t: f.tokens.cat, event, attendance: "maybe" }));
  expect(await f.said(f.ids.cat)).toEqual([["maybe", "mailed", null]]);

  expect((await tap({ attendance: "yes" })).status).toBe(400);
  expect((await tap({})).status).toBe(400);
  expect(await f.said(f.ids.lea)).toEqual([["not_going", "copied", f.ids.mara]]);
});

it("a link answers only for what its question became, never another event its person is on", async () => {
  const f = await asked();
  const other = await createPollThread(f.b.storage, {
    creatorId: f.ids.lea,
    group: null,
    fields: { title: "Other", location: null, description: null, allDay: false, tzid: "UTC" },
    candidates: [TIME],
    people: [f.ids.mara],
    now: NOW,
  });
  const maras = await findThreadForMember(f.b.storage, other.threadId, f.ids.mara);
  if (maras === null) throw new Error("member");
  const agreed = await castVote(f.b.storage, maras, {
    planId: other.planIds[0] ?? "",
    answer: "yes",
    now: NOW,
    arrival: MAILED_LINK,
  });
  expect(agreed.kind).toBe("accepted");
  await f.choose();
  await f.b.pass();
  const [row] = await f.b.storage.query(
    stmt(
      "SELECT canonical_event_id AS id FROM plan_event WHERE plan_id = ?",
      other.planIds[0] ?? "",
    ),
  );
  for (const event of [String(row?.id), "nope"]) {
    const res = await f.phone.request(
      VOTE_PATH,
      post({ t: f.tokens.lea, event, attendance: "not_going" }),
    );
    expect(res.status).toBe(409);
  }
  expect((await f.said(f.ids.lea)).map(([a]) => a)).toEqual(["going", "going"]);
});

it("on the shared link: a claimed name changes it, whoever only opened it sees the time and no buttons", async () => {
  const f = await asked();
  await f.choose();
  await f.b.pass();
  const stranger = await f.page(f.url.share);
  expect(stranger).toContain("Decided:");
  expect(stranger).not.toMatch(BUTTONS);
  expect(stranger).not.toContain("Lea");
  const [event = ""] = await f.eventIds();
  const none = await f.phone.request(
    SHARE_PATH,
    post({ t: f.tokens.share, event, attendance: "maybe" }),
  );
  expect(none.status).toBe(409);

  const mine = await f.page(f.url.kes);
  expect(mine).toContain("You're <strong>Kes</strong>.");
  expect(mine).toContain("<h2>You&#39;re going</h2>");
  expect(mine).toContain('<li class="a-yes">Lea<span class="vh">: going</span></li>');
  expect(mine).toContain(`name="c" value="${f.tokens.kes}"`);
  const res = await f.phone.request(
    SHARE_PATH,
    post({ t: f.tokens.share, c: f.tokens.kes, event, attendance: "maybe" }),
  );
  expect(res.status).toBe(303);
  // This browser remembers the name now, as after any answer from that link (rc30).
  const after = await f.page(res.headers.get("location") ?? "");
  expect(after).toContain("<h2>You said maybe</h2>");
  expect(await f.said(f.ids.kes)).toEqual([["maybe", "shared", null]]);

  // Signed in, it is the account's own answer, and needs its CSRF token.
  const account = await f.page(f.url.share, f.b);
  expect(account).toContain("Answering as <strong>mara</strong>.");
  expect(pressed(account)).toEqual(["going"]);
  const forged = await f.b.request(
    SHARE_PATH,
    post({ t: f.tokens.share, event, attendance: "maybe" }),
  );
  expect(forged.status).toBe(403);
  const { csrf } = await home(f.b);
  await f.b.request(SHARE_PATH, post({ t: f.tokens.share, csrf, event, attendance: "maybe" }));
  expect(await f.said(f.ids.mara)).toEqual([["maybe", "session", null]]);
});

it("cancelled, removed from it or hidden: no buttons, and a tap from an old page saves nothing", async () => {
  const f = await asked();
  await f.choose();
  await f.b.pass();
  const [event = ""] = await f.eventIds();
  const tap = () =>
    f.phone.request(VOTE_PATH, post({ t: f.tokens.lea, event, attendance: "not_going" }));
  const cancel = async (cancelled: boolean) => {
    const access = await findEventForParticipant(f.b.storage, event, f.ids.mara);
    if (access === null) throw new Error("access");
    await setCancelled(f.b.storage, access, { cancelled, now: NOW });
  };
  await cancel(true);
  for (const url of [f.url.lea, f.url.kes]) {
    const page = await f.page(url);
    expect(page).toContain("<strong>Cancelled:</strong> Sat 17 Dec, 19:00–21:00");
    expect(page).not.toMatch(BUTTONS);
    expect(page).not.toContain("You&#39;re going");
    expect(page).not.toContain("3 going");
  }
  const writes = f.b.writes;
  const late = await tap();
  expect(late.status).toBe(409);
  const said = await late.text();
  expect(said).toContain("isn&#39;t taking answers any more");
  expect(said).toContain("<strong>Cancelled:</strong>");
  const kes = await f.phone.request(
    SHARE_PATH,
    post({ t: f.tokens.share, c: f.tokens.kes, event, attendance: "not_going" }),
  );
  expect(kes.status).toBe(409);
  expect(f.b.writes).toBe(writes);
  expect(await f.said(f.ids.lea)).toEqual([["going", "copied", f.ids.mara]]);
  expect(await f.said(f.ids.kes)).toEqual([["going", "shared", null]]);
  // Restored, the buttons are back with the answer each gave, and work.
  await cancel(false);
  for (const url of [f.url.lea, f.url.kes]) {
    const page = await f.page(url);
    expect(page).toContain("<strong>Decided:</strong> Sat 17 Dec");
    expect(page).toContain("<h2>You&#39;re going</h2>");
    expect(pressed(page)).toEqual(["going"]);
  }
  expect((await tap()).status).toBe(303);
  expect(await f.said(f.ids.lea)).toEqual([["not_going", "copied", f.ids.mara]]);

  await f.b.storage.batch([
    stmt("UPDATE event_participation SET visibility = 'HIDDEN' WHERE person_id = ?", f.ids.lea),
  ]);
  expect(await f.page(f.url.lea)).not.toMatch(BUTTONS);
  expect((await tap()).status).toBe(409);
  await f.b.storage.batch([stmt("DELETE FROM event_participation WHERE person_id = ?", f.ids.lea)]);
  expect(await f.page(f.url.lea)).not.toMatch(BUTTONS);
  expect((await tap()).status).toBe(409);
});

it("who's coming follows the event's setting (rc69), and a tier that sees no people only counts", async () => {
  const f = await asked();
  await f.choose();
  await f.b.pass();
  const [event = ""] = await f.eventIds();
  const show = async (shown: "answered" | "editors") => {
    const access = await findEventForParticipant(f.b.storage, event, f.ids.mara);
    if (access === null) throw new Error("access");
    await setPeopleShown(f.b.storage, access, shown, NOW);
  };
  await show("answered");
  // Cat hasn't answered: the organizer and a count. Lea has, so she sees everyone.
  const cat = await f.page(f.url.cat);
  expect(cat).toContain("<strong>3 going</strong>");
  expect(cat).toContain("mara<span");
  expect(cat).not.toContain("Kes");
  expect(cat).toContain("You&#39;ll see who once you say Going or Maybe.");
  expect(await f.page(f.url.lea)).toContain("Kes<span");
  await show("editors");
  const lea = await f.page(f.url.lea);
  expect(lea).not.toContain("Kes");
  expect(lea).toContain("Only its organizers see who.");
  await f.b.storage.batch([
    stmt("UPDATE event_participation SET visibility = 'BUSY' WHERE person_id = ?", f.ids.lea),
  ]);
  const busy = await f.page(f.url.lea);
  expect(busy).toContain("<strong>3 going</strong>");
  expect(busy).not.toContain('class="said-people"');
});

it("rc42 holds: a link that doesn't count can't answer the event, a mailed one can, with a receipt", async () => {
  const f = await asked();
  await f.choose();
  await f.b.pass();
  const [event = ""] = await f.eventIds();
  const at = async (id: string) => {
    const access = await findEventForParticipant(f.b.storage, event, id);
    if (access === null) throw new Error("access");
    return access;
  };
  const refused = async (path: string, fields: Record<string, string>) => {
    const page = await f.page(path);
    expect(page).toContain("Decided:");
    expect(page).toContain("Answers here count only from a link sent to your own email");
    expect(page).not.toMatch(BUTTONS);
    expect(page).not.toContain("3 going");
    const res = await f.phone.request(
      path.split("?")[0] ?? "",
      post({ event, attendance: "maybe", ...fields }),
    );
    expect(res.status).toBe(409);
  };
  // Lea's own switch on the event: the copied link no longer answers for her there.
  await setOwnAnswersOnly(f.b.storage, await at(f.ids.lea), { on: true, arrival: MAILED_LINK });
  await refused(f.url.lea, { t: f.tokens.lea });
  expect(pressed(await f.page(f.url.kes))).toEqual(["going"]);

  // Verified later: nor does a shared link. Cat's was mailed to her, and she gets a receipt.
  await setVerified(f.b.storage, await at(f.ids.mara), NOW);
  await refused(f.url.kes, { t: f.tokens.share, c: f.tokens.kes });
  expect(await f.said(f.ids.lea)).toEqual([["going", "copied", f.ids.mara]]);
  expect(await f.said(f.ids.kes)).toEqual([["going", "shared", null]]);
  const sent = f.b.sent.length;
  await f.phone.request(VOTE_PATH, post({ t: f.tokens.cat, event, attendance: "going" }));
  expect(await f.said(f.ids.cat)).toEqual([["going", "mailed", null]]);
  expect(f.b.sent.slice(sent).map((m) => [m.to, m.subject])).toEqual([
    ["cat@example.org", 'Your answer to "Climb <up>"'],
  ]);
  // An answer given since comes with its address; one from before doesn't (rc82).
  const cats = await f.page(f.url.cat);
  expect(cats).toContain("cat@example.org");
  expect(cats).not.toContain("lea@example.org");
});

it("an option of several events: one set of buttons for each, answered apart", async () => {
  const f = await asked([
    { ...TIME, title: "Climb <up>" },
    { startLocal: "2101-12-18T19:00", endLocal: "2101-12-18T21:00", title: "Dinner" },
  ]);
  await f.choose();
  await f.b.pass();
  const page = await f.page(f.url.lea);
  expect(pressed(page)).toEqual(["going", "going"]);
  expect(page).toContain("<h2>Climb &lt;up&gt;, Sat 17 Dec, 19:00–21:00</h2>");
  expect(page).toContain("<h2>Dinner, Sun 18 Dec, 19:00–21:00</h2>");
  const [, dinner = ""] = await f.eventIds();
  await f.phone.request(
    VOTE_PATH,
    post({ t: f.tokens.lea, event: dinner, attendance: "not_going" }),
  );
  expect((await f.said(f.ids.lea)).map(([a]) => a)).toEqual(["going", "not_going"]);
  expect(pressed(await f.page(f.url.lea))).toEqual(["going", "not_going"]);
});

it("two events, one cancelled: buttons only for the one still on, saying which it is", async () => {
  const f = await asked([
    { ...TIME, title: "Climb" },
    { startLocal: "2101-12-18T19:00", endLocal: "2101-12-18T21:00", title: "Dinner" },
  ]);
  await f.choose();
  await f.b.pass();
  const [climb = "", dinner = ""] = await f.eventIds();
  const access = await findEventForParticipant(f.b.storage, climb, f.ids.mara);
  if (access === null) throw new Error("access");
  await setCancelled(f.b.storage, access, { cancelled: true, now: NOW });
  for (const url of [f.url.lea, f.url.kes]) {
    const page = await f.page(url);
    expect(page).toContain("<li><strong>Cancelled:</strong> Climb, Sat 17 Dec, 19:00–21:00</li>");
    expect(page).toContain("<li>Dinner, Sun 18 Dec, 19:00–21:00</li>");
    expect(pressed(page)).toEqual(["going"]);
    expect(page).toContain("<h2>Dinner, Sun 18 Dec, 19:00–21:00</h2>");
    expect(page).not.toContain("<h2>Climb");
    expect(page).toContain(`name="event" value="${dinner}"`);
    expect(page).not.toContain(climb);
  }
  const tap = (event: string) =>
    f.phone.request(VOTE_PATH, post({ t: f.tokens.lea, event, attendance: "maybe" }));
  expect((await tap(climb)).status).toBe(409);
  expect((await tap(dinner)).status).toBe(303);
  expect((await f.said(f.ids.lea)).map(([a]) => a)).toEqual(["going", "maybe"]);

  // The cancelled one deleted for everyone: the one left still says which it is.
  await f.b.storage.batch([
    stmt("UPDATE plan_event SET canonical_event_id = NULL WHERE canonical_event_id = ?", climb),
  ]);
  const after = await f.page(f.url.lea);
  expect(after).toContain("One other isn&#39;t on any more.");
  expect(after).toContain("<h2>Dinner, Sun 18 Dec, 19:00–21:00</h2>");
  expect(pressed(after)).toEqual(["maybe"]);
});

it("where no email is sent (rc60), a link that doesn't count says so without mentioning any", async () => {
  const f = await asked([TIME], true);
  await f.choose();
  await f.b.pass();
  expect(pressed(await f.page(f.url.lea))).toEqual(["going"]);
  const [event = ""] = await f.eventIds();
  const lea = await findEventForParticipant(f.b.storage, event, f.ids.lea);
  if (lea === null) throw new Error("access");
  await setOwnAnswersOnly(f.b.storage, lea, { on: true, arrival: MAILED_LINK });
  const line = "Answers here count only signed in, so this link can&#39;t change yours.";
  const page = await f.page(f.url.lea);
  expect(page).toContain(line);
  expect(page).not.toContain("your own email, or");
  const res = await f.phone.request(
    VOTE_PATH,
    post({ t: f.tokens.lea, event, attendance: "maybe" }),
  );
  expect(res.status).toBe(409);
  expect(await res.text()).toContain(line);
  expect(f.b.sent).toEqual([]);
});
