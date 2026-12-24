// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import type { PublicGet } from "../../src/following/fetch.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { shellSignInLink } from "../../src/people/setup.js";
import { findAskDraft } from "../../src/plans/ask.js";
import { listPlans } from "../../src/plans/plan.js";
import { findThreadForMember } from "../../src/plans/thread.js";
import { suppress } from "../../src/privacy/suppression.js";
import { CONFIRM_PATH } from "../../src/web/routes/auth.js";
import { FOLLOWING_PATH } from "../../src/web/routes/following.js";
import { WHATS_ON_PATH } from "../../src/web/routes/whats-on.js";
import { addAccount, type Browser, browser, home, post } from "../property/one-browser.js";

// Invite as a short step, "Who's coming?" (DESIGN §10 rc62): a GET that makes nothing, with the
// event and the people picker; Ask them asks the people picked at once, with no draft; Share in
// a group chat makes the same question and lands on its share step; More options… is the Ask
// page. The picker's buttons draw the step again and write nothing.

const NOW = "2026-11-21T12:00:00.000Z"; // a Saturday, 13:00 in Prague

const FEED = [
  "BEGIN:VCALENDAR",
  "X-WR-CALNAME:Swing school",
  "X-WR-TIMEZONE:Europe/Prague",
  ...[
    [
      "UID:social",
      "DTSTART:20261121T180000Z",
      "DTEND:20261121T220000Z",
      "SUMMARY:Social <b>night</b>",
      "LOCATION:Hall & bar",
      "URL:https://club.example/social",
    ],
    [
      "UID:gone",
      "DTSTART:20261122T180000Z",
      "DTEND:20261122T200000Z",
      "SUMMARY:Gone",
      "STATUS:CANCELLED",
    ],
    ["UID:picnic", "DTSTART;VALUE=DATE:20261123", "DTEND;VALUE=DATE:20261124", "SUMMARY:Picnic"],
  ].flatMap((e) => ["BEGIN:VEVENT", ...e, "END:VEVENT"]),
  "END:VCALENDAR",
].join("\r\n");

const serving: PublicGet = async () => ({
  status: 200,
  header: () => null,
  body: {
    getReader: () => {
      const chunks = [new TextEncoder().encode(FEED)];
      return {
        read: async () => {
          const value = chunks.shift();
          return value === undefined ? { done: true } : { done: false, value };
        },
        cancel: async () => {},
      };
    },
  },
});

async function following(noMail = false) {
  const b = await browser({ now: () => NOW, publicGet: serving, noMail });
  if (noMail) {
    // No email to sign in by: the link a shell prints (rc60).
    await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW });
    const link = await shellSignInLink(b.storage, "ann@example.org", { now: NOW });
    if (!link.ok) throw new Error(link.reason);
    await b.request(CONFIRM_PATH, post({ t: link.token }));
  } else await addAccount(b, "ann@example.org");
  const { csrf } = await home(b);
  await b.request(
    FOLLOWING_PATH,
    post({ csrf, link: "https://club.example/swing.ics", for: "me" }),
  );
  const [row] = await b.storage.query({ sql: "SELECT id FROM followed_calendar", params: [] });
  const ann = await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW });
  const cal = String(row?.id);
  return { b, csrf, ann: ann.id, cal, step: `${WHATS_ON_PATH}/${cal}/invite` };
}

const squash = (s: string) => s.replace(/\s+/g, " ");
const text = async (r: Response) => squash(await r.text());
const count = async (b: Browser, table: "ask_draft" | "plan_thread" | "held_action") =>
  (
    await b.storage.query({
      sql: {
        ask_draft: "SELECT COUNT(*) AS n FROM ask_draft",
        plan_thread: "SELECT COUNT(*) AS n FROM plan_thread",
        held_action: "SELECT COUNT(*) AS n FROM held_action",
      }[table],
      params: [],
    })
  )[0]?.n;

it("is a GET that shows the event and who to ask, and writes nothing", async () => {
  const { b, csrf, cal, step } = await following();
  const before = b.writes;
  const res = await b.request(`${step}?e=social&from=on`);
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("private, no-store");
  const page = await text(res);
  expect(b.writes).toBe(before);
  expect(page).toContain("<title>Who&#39;s coming? · WhenDoWe</title>");
  expect(page).toContain("<h1>Who's coming?</h1>");
  expect(page).toContain("<p><strong>Social &lt;b&gt;night&lt;/b&gt;</strong></p>");
  expect(page).toContain(
    '<p>Saturday 21 November · 19:00–23:00 <span class="muted">Europe/Prague</span></p>',
  );
  expect(page).toContain("<p>Hall &amp; bar</p>");
  expect(page).toContain('<a href="https://club.example/social" rel="noreferrer noopener">');
  expect(page).toContain(
    `<form method="post" action="${step}"> <input type="hidden" name="csrf" value="${csrf}" /> <input type="hidden" name="e" value="social" /> <input type="hidden" name="from" value="on" />`,
  );
  expect(page).toContain('<fieldset class="people">');
  expect(page).toContain(
    '<button class="primary" type="submit" name="act" value="ask">Ask them</button> <button type="submit" name="act" value="share">Share in a group chat</button> <button type="submit" name="act" value="more">More options…</button>',
  );
  expect(page).toContain("Asking emails them a minute later; until then you can undo it.");
  // Back to the list it came from; from its sheet, or a list that isn't one, to the sheet.
  expect(page).toContain('<p><a href="/?show=on">Back</a></p>');
  const sheet = await text(await b.request(`${step}?e=social`));
  expect(sheet).toContain(`<p><a href="${WHATS_ON_PATH}/${cal}?e=social">Back</a></p>`);
  expect(sheet).not.toContain('name="from"');
  expect(await text(await b.request(`${step}?e=social&from=/evil`))).toContain(
    `<p><a href="${WHATS_ON_PATH}/${cal}?e=social">Back</a></p>`,
  );
  // Cancelled, not there, not followed: not found.
  expect((await b.request(`${step}?e=gone`)).status).toBe(404);
  expect((await b.request(`${step}?e=nothing`)).status).toBe(404);
  expect((await b.request(step)).status).toBe(404);
  const carl = b.another();
  await addAccount(carl, "carl@example.org");
  expect((await carl.request(`${step}?e=social`)).status).toBe(404);
  // Signed out: to sign in.
  const out = await browser({ now: () => NOW });
  const signIn = await out.request(`${step}?e=social`);
  expect(signIn.status).toBe(303);
  expect(signIn.headers.get("location")).toMatch(/^\/auth\/sign-in/);
});

it("the sheet's Invite people is the step, a GET", async () => {
  const { b, cal, step } = await following();
  const sheet = await text(await b.request(`${WHATS_ON_PATH}/${cal}?e=social`));
  expect(sheet).toContain(
    `<form method="get" action="${step}"> <input type="hidden" name="e" value="social" /> <p><button type="submit">Invite people</button>`,
  );
});

it("its picker draws it again, with what was added, and writes nothing", async () => {
  const { b, csrf, step } = await following();
  const before = b.writes;
  const added = await b.request(
    step,
    post({ csrf, e: "social", from: "all", email: "cat@example.org, nope", pp: "add" }),
  );
  expect(added.status).toBe(200);
  const page = await text(added);
  expect(page).toContain('<input type="hidden" name="pc_0" value="e:cat@example.org" />');
  expect(page).toContain('<input type="hidden" name="pc_1" value="e:nope" />');
  expect(page).toContain('<span class="why">· not an email address</span>');
  expect(page).toContain('<input type="hidden" name="from" value="all" />');
  expect(page).toContain('<p><a href="/">Back</a></p>');
  // Remove takes one away.
  const removed = await text(
    await b.request(
      step,
      post({ csrf, e: "social", pc_0: "e:cat@example.org", pc_1: "e:nope", pp: "rm:1" }),
    ),
  );
  expect(removed).toContain('value="e:cat@example.org"');
  expect(removed).not.toContain('value="e:nope"');
  expect(b.writes).toBe(before);
  // A wrong CSRF: refused, nothing written.
  expect((await b.request(step, post({ csrf: "x", e: "social", act: "ask" }))).status).toBe(403);
  expect((await b.request(step, post({ csrf, e: "gone", act: "ask" }))).status).toBe(404);
  expect(b.writes).toBe(before);
});

it("Ask them asks the people picked at once: one time, its title, place and link; no draft", async () => {
  const { b, csrf, ann, step } = await following();
  // Nobody picked, or an address that isn't one: said so, nothing made.
  const before = b.writes;
  const nobody = await b.request(step, post({ csrf, e: "social", act: "ask" }));
  expect(nobody.status).toBe(400);
  expect(await text(nobody)).toContain(
    '<p class="error" role="alert">Add who you&#39;re asking, or share it in a group chat.</p>',
  );
  const bad = await b.request(step, post({ csrf, e: "social", pc_0: "e:nope", act: "ask" }));
  expect(bad.status).toBe(400);
  expect(await text(bad)).toContain('value="e:nope"');
  expect(b.writes).toBe(before);

  const res = await b.request(
    step,
    post({ csrf, e: "social", pc_0: "e:cat@example.org", email: "dan@example.org", act: "ask" }),
  );
  expect(res.status).toBe(303);
  const id = /^\/plans\/([0-9a-f-]{36})$/.exec(res.headers.get("location") ?? "")?.[1] ?? "";
  expect(id).not.toBe("");
  const access = await findThreadForMember(b.storage, id, ann);
  if (access === null) throw new Error("thread");
  expect(access.thread.name).toBe("Social <b>night</b>");
  expect(access.thread.organizerId).toBe(ann);
  expect(access.members).toHaveLength(3);
  const plans = await listPlans(b.storage, access);
  expect(plans).toHaveLength(1);
  expect(plans[0]?.status).toBe("on_table");
  expect(plans[0]?.events).toMatchObject([
    {
      title: "Social <b>night</b>",
      location: "Hall & bar",
      description: "https://club.example/social",
      allDay: false,
      startLocal: "2026-11-21T19:00:00",
      endLocal: "2026-11-21T23:00:00",
    },
  ]);
  // No draft was ever made; their email waits its minute, with Undo.
  expect(await count(b, "ask_draft")).toBe(0);
  expect(await count(b, "held_action")).toBe(1);
  const signIn = b.sent.length; // Ann's own sign-in link
  expect(b.sent.map((m) => m.to)).toEqual(["ann@example.org"]);
  await b.pass();
  expect(
    b.sent
      .slice(signIn)
      .map((m) => m.to)
      .sort(),
  ).toEqual(["cat@example.org", "dan@example.org"]);
});

it("with no email, Ask them holds nothing and opens on each person's link", async () => {
  const { b, csrf, step } = await following(true);
  const page = await text(await b.request(`${step}?e=social`));
  expect(page).toContain(
    "This instance doesn&#39;t send email: after asking, copy each person&#39;s own link and send it to them.",
  );
  const res = await b.request(
    step,
    post({ csrf, e: "social", pc_0: "e:cat@example.org", act: "ask" }),
  );
  expect(res.headers.get("location")).toMatch(/^\/plans\/[0-9a-f-]{36}#links$/);
  expect(await count(b, "held_action")).toBe(0);
});

it("Share in a group chat makes the question and lands on its share step", async () => {
  const { b, csrf, ann, step } = await following();
  const res = await b.request(step, post({ csrf, e: "social", act: "share" }));
  expect(res.status).toBe(303);
  const location = res.headers.get("location") ?? "";
  const id = /^\/plans\/([0-9a-f-]{36})#share$/.exec(location)?.[1] ?? "";
  expect(id).not.toBe("");
  const access = await findThreadForMember(b.storage, id, ann);
  expect(access?.members).toHaveLength(1);
  expect(await count(b, "held_action")).toBe(0);
  expect(await count(b, "ask_draft")).toBe(0);
  const thread = await text(await b.request(location.replace("#share", "")));
  expect(thread).toContain(
    `<section class="share" id="share"><h3 class="group-h">Share in a group chat</h3><p><strong>Nobody has been asked yet.</strong>`,
  );

  // Someone you know, picked from the suggestions, is asked too, and their email held.
  const bob = await findOrCreatePerson(b.storage, "bob@example.org", { now: NOW });
  await b.request(step, post({ csrf, e: "social", pc_0: "e:bob@example.org", act: "ask" }));
  const picked = await text(
    await b.request(step, post({ csrf, e: "social", pp: `pick:${bob.id}` })),
  );
  expect(picked).toContain(`<input type="hidden" name="pc_0" value="p:${bob.id}" />`);
  const shared = await b.request(
    step,
    post({ csrf, e: "social", pc_0: `p:${bob.id}`, act: "share" }),
  );
  const again = /^\/plans\/([0-9a-f-]{36})#share$/.exec(shared.headers.get("location") ?? "");
  const both = await findThreadForMember(b.storage, again?.[1] ?? "", ann);
  expect(both?.members.map((m) => m.personId).sort()).toEqual([ann, bob.id].sort());
  expect(await count(b, "held_action")).toBe(2);
  // Someone who isn't known can't be picked.
  const stranger = await findOrCreatePerson(b.storage, "eve@example.org", { now: NOW });
  const refused = await b.request(
    step,
    post({ csrf, e: "social", pc_0: `p:${stranger.id}`, act: "share" }),
  );
  expect(refused.status).toBe(400);
  expect(await count(b, "plan_thread")).toBe(3);
});

it("More options… is the Ask page, with a draft of the event and who was added", async () => {
  const { b, csrf, ann, step } = await following();
  const res = await b.request(
    step,
    post({ csrf, e: "social", pc_0: "e:cat@example.org", act: "more" }),
  );
  expect(res.status).toBe(303);
  const id = /^\/ask\/(.+)$/.exec(res.headers.get("location") ?? "")?.[1] ?? "";
  const draft = await findAskDraft(b.storage, { id, authorId: ann });
  expect(draft?.body).toMatchObject({
    title: "Social <b>night</b>",
    location: "Hall & bar",
    emails: ["cat@example.org"],
    people: [],
    options: [[{ allDay: false, startLocal: "2026-11-21T19:00", endLocal: "2026-11-21T23:00" }]],
  });
  expect(await count(b, "plan_thread")).toBe(0);
});

it("an event with no time zone, place or link shows none; a POST draws the same step", async () => {
  const { b, csrf, step } = await following(true);
  const page = await text(await b.request(`${step}?e=picnic`));
  expect(page).toContain(
    `<div class="sheet fc-f1"> <p><strong>Picnic</strong></p> <p>Monday 23 November · All day</p> </div> <form method="post"`,
  );
  expect(page).not.toContain('role="alert"');
  expect(page).not.toContain('name="pc_0"');
  expect(page).toContain(
    "Who are you asking? Each is asked whether this time works, and sees the whole question.",
  );
  // The picker's POST draws the same page: its title, and this instance's note on email.
  const again = await text(
    await b.request(step, post({ csrf, e: "picnic", email: "cat@example.org", pp: "add" })),
  );
  expect(again).toContain("<title>Who&#39;s coming? · WhenDoWe</title>");
  expect(again).toContain("This instance doesn&#39;t send email");
  expect(again).not.toContain('name="from"');
  // A POST without its event: not found.
  expect((await b.request(step, post({ csrf, act: "ask" }))).status).toBe(404);
});

it("asking someone who opted out of you is refused, and nothing is made", async () => {
  const { b, csrf, step } = await following();
  await suppress(b.storage, "cat@example.org", { kind: "all" }, NOW);
  const before = b.writes;
  const res = await b.request(
    step,
    post({ csrf, e: "social", pc_0: "e:cat@example.org", act: "ask" }),
  );
  expect(res.status).toBe(400);
  const page = await text(res);
  expect(page).toMatch(/<p class="error" role="alert">[^<]*cat@example\.org[^<]*<\/p>/);
  expect(page).toContain('value="e:cat@example.org"');
  expect(b.writes).toBe(before);
  expect(await count(b, "plan_thread")).toBe(0);
});
