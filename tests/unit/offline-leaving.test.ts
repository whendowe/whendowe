// SPDX-License-Identifier: AGPL-3.0-or-later
import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";
import { z } from "zod";
import { findOrCreatePerson } from "../../src/people/person.js";
import { createPollThread } from "../../src/plans/plan.js";
import { findThreadForMember } from "../../src/plans/thread.js";
import { issueVoteLinks } from "../../src/plans/vote-link.js";
import { QUEUE, SERVICE_WORKER_PATH } from "../../src/web/offline.js";
import { VOTE_PATH } from "../../src/web/routes/respond.js";
import { addAccount, type Browser, browser, home, post } from "../property/one-browser.js";

// Works offline (DESIGN §10 rc66): the copies this browser keeps are one account's. Switching to
// another account, or asking for this one to be deleted, drops them and leaves the answers
// waiting to be sent. The worker the instance serves is run here against the instance itself, its
// caches and its network standing in for the browser's.

const NOW = "2101-12-01T09:00:00.000Z";
const ORIGIN = "https://whendowe.example";

/** One cache of the browser's, as far as the worker uses it: by address, in the order put. */
class OneCache {
  readonly held = new Map<string, Response>();
  constructor(private readonly get: (path: string) => Promise<Response>) {}
  async addAll(requests: readonly { readonly url: string }[]) {
    for (const r of requests) await this.put(r, await this.get(new URL(r.url).pathname));
  }
  private at(request: string | { readonly url: string }): string {
    return new URL(typeof request === "string" ? request : request.url, ORIGIN).href;
  }
  async match(request: string | { readonly url: string }) {
    return this.held.get(this.at(request))?.clone();
  }
  async put(request: string | { readonly url: string }, response: Response) {
    this.held.set(this.at(request), response);
  }
  async delete(request: string | { readonly url: string }) {
    return this.held.delete(this.at(request));
  }
  async keys() {
    return [...this.held.keys()].map((url) => ({ url }));
  }
}

/** A page load, as the worker is handed it; `init` is a form's POST. */
interface Navigation {
  readonly url: string;
  readonly method: string;
  readonly mode: "navigate";
  readonly init: RequestInit;
  clone(): { formData(): Promise<FormData> };
}
const navigation = (path: string, init: RequestInit = {}): Navigation => ({
  url: new URL(path, ORIGIN).href,
  method: init.method ?? "GET",
  mode: "navigate",
  init,
  clone: () => ({ formData: () => new Response(init.body, init).formData() }),
});

/** `b` with the instance's own worker in front of it. */
async function phone(b: Browser) {
  const caches = new Map<string, OneCache>();
  const net = { offline: false, failing: "" };
  const asked: string[] = [];
  let redirect: string | null = null;
  const open = async (name: string) => {
    const cache = caches.get(name) ?? new OneCache((path) => b.request(path));
    caches.set(name, cache);
    return cache;
  };
  const listeners = new Map<string, (event: unknown) => void>();
  const source = await (await b.request(SERVICE_WORKER_PATH)).text();
  runInNewContext(source, {
    self: {
      addEventListener: (type: string, listener: (event: unknown) => void) =>
        listeners.set(type, listener),
      location: { origin: ORIGIN },
      registration: {},
      skipWaiting: async () => undefined,
    },
    caches: { open },
    fetch: async (to: string | Navigation, init: RequestInit = {}) => {
      if (net.offline) throw new TypeError("offline");
      const url = new URL(typeof to === "string" ? to : to.url, ORIGIN);
      const sent = typeof to === "string" ? init : to.init;
      asked.push(`${sent.method ?? "GET"} ${url.pathname}`);
      if (url.pathname === net.failing && sent.method === "POST")
        return new Response("", { status: 500 });
      const answer = await b.request(url.pathname + url.search, sent);
      const location = answer.headers.get("location");
      if (location === null) return answer;
      if (typeof to === "string") return b.request(location);
      // A page load's redirect is the browser's to follow: the worker sees status 0 and no headers.
      redirect = location;
      return Response.error();
    },
    Request: class {
      readonly url: string;
      constructor(path: string) {
        this.url = new URL(path, ORIGIN).href;
      }
    },
    URL,
    URLSearchParams,
    Headers,
    Response,
  });
  const installed: Promise<unknown>[] = [];
  listeners.get("install")?.({ waitUntil: (p: Promise<unknown>) => installed.push(p) });
  await Promise.all(installed);
  const handler = listeners.get("fetch");
  if (handler === undefined) throw new Error("the worker doesn't listen for fetch");

  /** Opens a page, or sends a form, following redirects; what the person then sees. */
  const go = async (path: string, init: RequestInit = {}): Promise<string> => {
    const request = navigation(path, init);
    let given: Promise<Response> | undefined;
    const after: Promise<unknown>[] = [];
    redirect = null;
    handler({
      request,
      respondWith: (r: Promise<Response>) => {
        given = r;
      },
      waitUntil: (p: Promise<unknown>) => after.push(p),
    });
    // The worker left it alone: the browser sends it itself.
    if (given === undefined) {
      if (net.offline) throw new TypeError("offline");
      const answer = await b.request(path, init);
      const location = answer.headers.get("location");
      return location === null ? answer.text() : go(location);
    }
    const answer = await given;
    await Promise.all(after);
    const next: string | null = redirect ?? answer.headers.get("location");
    return next === null ? answer.text() : go(next.replace(ORIGIN, ""));
  };
  /** The pages kept, by address; and the answers waiting. */
  const kept = async () => {
    const pages: string[] = [];
    let waiting = 0;
    for (const [name, cache] of caches)
      for (const [url, response] of cache.held) {
        const { pathname, search } = new URL(url);
        if (name === QUEUE) waiting += pathname === "/__wd/waiting" ? 1 : 0;
        // The offline page, the font and the icons are kept too, for whoever uses the phone.
        else if (response.headers.has("whendowe-kept-at")) pages.push(pathname + search);
      }
    return { pages, waiting };
  };
  return { go, kept, net, asked };
}

/** Mara asks Lea about two evenings; Lea's mailed link and the first option's id. */
async function poll(b: Browser) {
  const mara = await findOrCreatePerson(b.storage, "mara@example.org", { now: NOW });
  const lea = await findOrCreatePerson(b.storage, "lea@example.org", { now: NOW });
  const { threadId, planIds } = await createPollThread(b.storage, {
    creatorId: mara.id,
    group: null,
    fields: { title: "Pizza", location: null, description: null, allDay: false, tzid: "UTC" },
    candidates: [
      { startLocal: "2101-12-17T19:00", endLocal: "2101-12-17T21:00" },
      { startLocal: "2101-12-18T19:00", endLocal: "2101-12-18T21:00" },
    ],
    people: [lea.id],
    now: NOW,
  });
  const access = await findThreadForMember(b.storage, threadId, mara.id);
  if (access === null) throw new Error("member");
  const issued = await issueVoteLinks(b.storage, access, { now: NOW });
  if (issued.kind !== "issued") throw new Error(issued.kind);
  const token = z.string().parse(issued.links.find((l) => l.personId === lea.id)?.token);
  return { token, vote: `${VOTE_PATH}?t=${encodeURIComponent(token)}`, plan: planIds[0] ?? "" };
}

/** Bob and Lea signed in, Lea in use; home and her link's page kept, and an answer waiting. */
async function leaving() {
  const b = await browser({ now: () => NOW });
  const f = await poll(b);
  await addAccount(b, "bob@example.org");
  await addAccount(b, "lea@example.org");
  const p = await phone(b);
  await p.go("/");
  await p.go(f.vote);
  p.net.offline = true;
  await p.go(VOTE_PATH, post({ t: f.token, [`plan_${f.plan}`]: "yes" }));
  expect(await p.kept()).toEqual({ pages: ["/", f.vote], waiting: 1 });
  p.net.offline = false;
  const { csrf, others } = await home(b);
  const session = others.find((o) => o.email === "bob@example.org")?.sessionId ?? "";
  expect(session).not.toBe("");
  return { b, f, p, csrf, session };
}

it("switching account drops the copies, and keeps an answer that can't be sent yet", async () => {
  const { f, p, csrf, session } = await leaving();
  p.net.failing = VOTE_PATH;
  const shown = await p.go("/auth/switch", post({ csrf, session, back: "/account" }));
  expect(shown).toContain("bob@example.org");
  expect(await p.kept()).toEqual({ pages: [], waiting: 1 });
  // Offline, neither page of Lea's opens any more.
  p.net.offline = true;
  for (const path of ["/", f.vote]) expect(await p.go(path)).toContain("You're offline");
});

it("an answer waiting is sent before the switch, while it still goes as its own account", async () => {
  const { f, p, csrf, session } = await leaving();
  p.asked.length = 0;
  await p.go("/auth/switch", post({ csrf, session, back: "/" }));
  expect(p.asked).toEqual([`POST ${VOTE_PATH}`, "POST /auth/switch", "GET /"]);
  // Home is kept again, as Bob's.
  expect(await p.kept()).toEqual({ pages: ["/"], waiting: 0 });
  p.net.offline = true;
  expect(await p.go("/")).toContain("bob@example.org");
  expect(await p.go(f.vote)).toContain("You're offline");
});

it("asking for the account to be deleted drops the copies; a form refused doesn't", async () => {
  const { f, p, csrf } = await leaving();
  p.net.failing = VOTE_PATH;
  const wrong = await p.go("/account/delete", post({ csrf, confirm: "someone@example.org" }));
  expect(wrong).toContain("Nothing was deleted");
  expect(await p.kept()).toEqual({ pages: ["/", f.vote], waiting: 1 });
  expect(await p.go("/account/delete", post({ csrf, confirm: "lea@example.org" }))).toContain(
    "Your account will be deleted on",
  );
  expect(await p.kept()).toEqual({ pages: [], waiting: 1 });
});

it("offline, neither form is sent: the page says so, and nothing is dropped", async () => {
  const { f, p, csrf, session } = await leaving();
  p.net.offline = true;
  for (const [path, fields] of [
    ["/auth/switch", { csrf, session, back: "/" }],
    ["/account/delete", { csrf, confirm: "lea@example.org" }],
  ] as const)
    expect(await p.go(path, post(fields))).toContain("You're offline");
  expect(await p.kept()).toEqual({ pages: ["/", f.vote], waiting: 1 });
});
