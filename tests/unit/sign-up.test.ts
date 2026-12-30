// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { loadConfig } from "../../src/config.js";
import type { SqlStatement } from "../../src/db/port.js";
import { SenderShareReachedError } from "../../src/mail/capped.js";
import type { MailMessage } from "../../src/mail/port.js";
import { grantCapability } from "../../src/people/capability.js";
import { createGroup, findGroupForMember } from "../../src/people/group.js";
import { createInvite, INVITE_TTL_MS } from "../../src/people/invite.js";
import { LOGIN_REQUESTS_PER_WINDOW } from "../../src/people/login.js";
import { findOrCreatePerson, findPersonByEmail } from "../../src/people/person.js";
import { createPollThread } from "../../src/plans/plan.js";
import { claimName, issueShareLink, resolveShareLink } from "../../src/plans/share.js";
import { findThreadForMember } from "../../src/plans/thread.js";
import { createApp } from "../../src/web/app.js";
import { type AuthDeps, CONFIRM_PATH, SIGN_IN_PATH } from "../../src/web/routes/auth.js";
import { CLAIM_COOKIE, SHARE_PATH } from "../../src/web/routes/share.js";
import { addAccount, browser, home, post } from "../property/one-browser.js";

// Who can make an account (DESIGN §10 rc80 *Who can make an account*): with SIGN_UP=invited, only
// an address someone here named. The page says the same to everyone, and takes no longer for one.

const NOW = "2101-11-21T12:00:00.000Z";

/**
 * An instance of invited people, with Ann on it from before. `asked` posts an address to the
 * sign-in page and gives the answer as it was, then lets what goes on after it finish.
 */
async function invitedOnly(over: Partial<AuthDeps> = {}) {
  const ann = await browser({ now: () => NOW });
  await addAccount(ann, "ann@example.org");
  const { storage } = ann;
  const sent: MailMessage[] = [];
  /** Statements run, but the sessions every request reads. */
  const ran: SqlStatement[] = [];
  const auth: AuthDeps = {
    storage: {
      query: (s) => {
        ran.push(s);
        return storage.query(s);
      },
      batch: (all) => {
        ran.push(...all);
        return storage.batch(all);
      },
    },
    mail: {
      send: (m) => {
        sent.push(m);
        return Promise.resolve();
      },
    },
    publicBaseUrl: "https://whendowe.example",
    secureCookies: true,
    now: () => NOW,
    signUp: "invited",
    ...over,
  };
  const app = createApp({ auth });
  const later: Promise<unknown>[] = [];
  const ctx = {
    waitUntil: (p: Promise<unknown>) => void later.push(p),
    passThroughOnException: () => undefined,
    props: {},
  };
  const send = async (path: string, fields: Record<string, string>, cookie = "") => {
    ran.length = 0;
    const init = post(fields);
    const headers = { "content-type": "application/x-www-form-urlencoded", cookie };
    const res = await app.request(path, { ...init, headers }, {}, ctx);
    const answered = { status: res.status, text: await res.text(), before: ran.length };
    await Promise.all(later.splice(0));
    return answered;
  };
  const asked = async (email: string) => {
    const { text, ...rest } = await send(SIGN_IN_PATH, { email });
    // The one thing that differs is the address they typed themselves.
    return { ...rest, text: text.replaceAll(email, "ADDRESS") };
  };
  const annId = (await findOrCreatePerson(storage, "ann@example.org", { now: NOW })).id;
  return { app, storage, sent, send, asked, ann, annId };
}

it("the setting is open or invited, open unless said, and anything else stops the start", () => {
  expect(loadConfig({}).SIGN_UP).toBe("open");
  expect(loadConfig({ SIGN_UP: "invited" }).SIGN_UP).toBe("invited");
  for (const wrong of ["", "Invited", "closed", "true"])
    expect(() => loadConfig({ SIGN_UP: wrong })).toThrow();
});

it("sends a link to an address someone named, however they did, and to no other", async () => {
  const t = await invitedOnly({
    capabilities: { default: "all", operators: ["op@example.org"] },
  });
  // Put on an event or a question: that made them a person, as signing in once did.
  await findOrCreatePerson(t.storage, "guest@example.org", { now: NOW });
  await grantCapability(t.storage, {
    email: "granted@example.org",
    capability: "verify",
    actorId: t.annId,
    now: NOW,
  });
  const { id } = await createGroup(t.storage, { name: "Table", creatorId: t.annId, now: NOW });
  const mine = await findGroupForMember(t.storage, id, t.annId);
  if (mine === null) throw new Error("not in the group");
  const invite = (email: string, now: string) =>
    createInvite(t.storage, mine, {
      email,
      invitedBy: t.annId,
      editTier: "view",
      visibility: "FULL",
      now,
    });
  await invite("invited@example.org", NOW);
  const longAgo = new Date(Date.parse(NOW) - INVITE_TTL_MS).toISOString();
  await invite("too-late@example.org", longAgo);

  const named = ["ann", "guest", "granted", "invited", "op"].map((n) => `${n}@example.org`);
  for (const email of [...named, "stranger@example.org", "too-late@example.org"])
    await t.asked(email);
  expect(t.sent.map((m) => m.to)).toEqual(named);
  const tokens = await t.storage.query({
    sql: "SELECT 1 FROM login_token WHERE email IN ('stranger@example.org', 'too-late@example.org')",
    params: [],
  });
  expect(tokens).toEqual([]);

  // And the link signs them in, making the account.
  const link = new URL(/https:\S+/.exec(t.sent.at(3)?.text ?? "")?.[0] ?? "");
  const used = await t.send(CONFIRM_PATH, { t: link.searchParams.get("t") ?? "" });
  expect(used.status).toBe(303);
  expect(await findPersonByEmail(t.storage, "invited@example.org")).not.toBeNull();
});

it("whoever was invited names others, with nobody's approval", async () => {
  const t = await invitedOnly();
  await t.asked("bo@example.org");
  expect(t.sent).toEqual([]);
  const { csrf } = await home(t.ann);
  // Ann's event, as anybody's is made, with Bo on it.
  const made = await t.ann.request(
    "/events",
    post({
      csrf,
      title: "Dinner",
      start: "2101-12-04T19:00",
      end: "2101-12-04T21:00",
      tzid: "Europe/Prague",
      email: "bo@example.org",
      editTier: "view",
      visibility: "FULL",
    }),
  );
  expect(made.status).toBe(303);
  await t.asked("bo@example.org");
  expect(t.sent.map((m) => m.to)).toEqual(["bo@example.org"]);
});

it("the page says the same to everyone: named or not, too many links, no mail left", async () => {
  const t = await invitedOnly();
  const stranger = await t.asked("stranger@example.org");
  expect(stranger.status).toBe(200);
  expect(stranger.text).toContain(
    "If someone here has added this address, a sign-in link is on its way.",
  );
  for (let i = 0; i <= LOGIN_REQUESTS_PER_WINDOW; i += 1)
    expect(await t.asked("ann@example.org")).toEqual(stranger);
  // The last two were too many, after the one she signed in by, and that isn't said either.
  expect(t.sent).toHaveLength(LOGIN_REQUESTS_PER_WINDOW - 1);

  for (const error of [
    new SenderShareReachedError({ daily: 1, monthly: 1 }, "day", null),
    new Error("no such mailbox: ann@example.org"),
  ]) {
    const lines: unknown[] = [];
    const log = console.error;
    console.error = (...all: unknown[]) => void lines.push(...all);
    try {
      const failing = await invitedOnly({ mail: { send: () => Promise.reject(error) } });
      expect(await failing.asked("ann@example.org")).toEqual(stranger);
    } finally {
      console.error = log;
    }
    expect(lines).toHaveLength(1);
    expect(String(lines[0])).toMatch(
      /^\{"reason":"sign_in_link_not_sent","why":"(capped|failed)"\}$/,
    );
  }
});

it("answers before looking the address up, so the time it takes says nothing", async () => {
  let release: () => void = () => undefined;
  const t = await invitedOnly({
    mail: { send: () => new Promise<void>((done) => (release = done)) },
  });
  // Nothing about the address is read first: a request without a cookie reads nothing at all.
  expect((await t.asked("stranger@example.org")).before).toBe(0);
  // And a provider that never answers holds nobody up: this would wait for it.
  const res = await t.app.request(SIGN_IN_PATH, post({ email: "ann@example.org" }));
  expect(res.status).toBe(200);
  release();
});

it("the sign-in page says whom the instance is for; an open one is as it was", async () => {
  const t = await invitedOnly();
  const text = await (await t.app.request(SIGN_IN_PATH)).text();
  expect(text).toContain("This instance is for people someone here has added.");
  const open = await browser({ now: () => NOW });
  expect(await (await open.request(SIGN_IN_PATH)).text()).not.toContain("someone here has added");
  await open.request(SIGN_IN_PATH, post({ email: "stranger@example.org" }));
  expect(open.sent.map((m) => m.to)).toEqual(["stranger@example.org"]);
});

it("without email nothing changes: the page lists the ways in, for any address", async () => {
  const t = await invitedOnly({ noMail: true });
  const stranger = await t.asked("stranger@example.org");
  expect(stranger.status).toBe(400);
  expect(stranger.text).toContain("This instance doesn't send email");
  expect((await t.asked("ann@example.org")).text).toBe(stranger.text);
});

it("someone who answered by a shared link confirms with any address, and has an account", async () => {
  const t = await invitedOnly();
  const { threadId } = await createPollThread(t.storage, {
    creatorId: t.annId,
    group: null,
    fields: { title: "Picnic", description: null, location: null, allDay: true, tzid: null },
    candidates: [{ startLocal: "2101-12-21", endLocal: "2101-12-22" }],
    now: NOW,
  });
  const access = await findThreadForMember(t.storage, threadId, t.annId);
  if (access === null) throw new Error("not in it");
  const shared = await issueShareLink(t.storage, access, { now: NOW });
  if (shared.kind !== "issued") throw new Error(shared.kind);
  const q = await resolveShareLink(t.storage, shared.token, NOW);
  if (q === null) throw new Error("no question");
  const claimed = await claimName(t.storage, q, { name: "Kestrel", now: NOW });
  if (claimed.kind !== "claimed") throw new Error(claimed.kind);
  const cookie = `${CLAIM_COOKIE}=${threadId}.${claimed.token}`;
  const confirm = (email: string, as = cookie) =>
    t.send(`${SHARE_PATH}/confirm`, { t: shared.token, c: claimed.token, email }, as);

  // Asked for on the sign-in page, nobody named it; confirming an answer, whoever shared did.
  await t.asked("kestrel@example.org");
  expect(t.sent).toEqual([]);
  const first = await confirm("kestrel@example.org");
  expect(first.status).toBe(200);
  expect(first.text).toContain("makes Kestrel's answers yours");
  expect(t.sent.map((m) => m.to)).toEqual(["kestrel@example.org"]);

  // Ann had her links by the sign-in page. That she did isn't said here, to whoever tries her.
  for (let i = 0; i < LOGIN_REQUESTS_PER_WINDOW; i += 1) await t.asked("ann@example.org");
  const anns = await confirm("ann@example.org");
  const strangers = await confirm("stranger@example.org");
  expect(anns.status).toBe(strangers.status);
  expect(anns.text.replaceAll("ann@", "X@")).toBe(strangers.text.replaceAll("stranger@", "X@"));

  const link = new URL(/https:\S+/.exec(t.sent[0]?.text ?? "")?.[0] ?? "");
  const mine = { t: link.searchParams.get("t") ?? "", move: "1" };
  expect((await t.send(CONFIRM_PATH, mine)).status).toBe(303);
  const account = await findPersonByEmail(t.storage, "kestrel@example.org");
  expect(await findThreadForMember(t.storage, threadId, account?.id ?? "")).not.toBeNull();
});
