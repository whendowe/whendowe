// SPDX-License-Identifier: AGPL-3.0-or-later
import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";
import { z } from "zod";
import { findOrCreatePerson } from "../../src/people/person.js";
import { createPollThread } from "../../src/plans/plan.js";
import { findThreadForMember } from "../../src/plans/thread.js";
import { issueVoteLinks } from "../../src/plans/vote-link.js";
import { QUEUE, serviceWorkerSource } from "../../src/web/offline.js";
import { VOTE_PATH, waitingMarkup } from "../../src/web/routes/respond.js";
import { SHARE_PATH } from "../../src/web/routes/share.js";
import { addAccount, type Browser, browser } from "../property/one-browser.js";

// Works offline (DESIGN §10 rc66), P3 answers wait for a connection. An answer tapped offline is
// drawn on the kept page by the service worker; here its drawing is run against the server's own
// pages, so a waiting answer looks exactly as the page would draw it saved. Waiting, sending and
// refusals are tested in the browser tier (tests/browser/offline-queue.spec.ts), offline for real.

const NOW = "2101-12-01T09:00:00.000Z";
const SAID = ["yes", "ifneedbe", "no", "none"] as const;

const source = () =>
  serviceWorkerSource("whendowe-test", { paths: [VOTE_PATH, SHARE_PATH], markup: waitingMarkup() });

/** The worker's own `draw`, run as the worker runs it: plain script, nothing of the page's. */
function workerDraw(): (body: string, plan: string, answer: string) => string {
  const draw: unknown = runInNewContext(`${source()}\n;draw`, {
    self: { addEventListener: () => undefined, location: { origin: "http://localhost" } },
  });
  if (typeof draw !== "function") throw new Error("draw");
  return (body, plan, answer) => z.string().parse(draw(body, plan, answer));
}

/** Mara asks Lea and Cat about two evenings; Lea's mailed link, and the first option's id. */
async function poll(b: Browser) {
  await addAccount(b, "mara@example.org");
  const mara = await findOrCreatePerson(b.storage, "mara@example.org", { now: NOW });
  const lea = await findOrCreatePerson(b.storage, "lea@example.org", { now: NOW });
  const cat = await findOrCreatePerson(b.storage, "cat@example.org", { now: NOW });
  const { threadId, planIds } = await createPollThread(b.storage, {
    creatorId: mara.id,
    group: null,
    fields: { title: "Pizza", location: null, description: null, allDay: false, tzid: "UTC" },
    candidates: [
      { startLocal: "2101-12-17T19:00", endLocal: "2101-12-17T21:00" },
      { startLocal: "2101-12-18T19:00", endLocal: "2101-12-18T21:00" },
    ],
    people: [lea.id, cat.id],
    now: NOW,
  });
  const access = await findThreadForMember(b.storage, threadId, mara.id);
  if (access === null) throw new Error("member");
  const issued = await issueVoteLinks(b.storage, access, { now: NOW });
  if (issued.kind !== "issued") throw new Error(issued.kind);
  const token = issued.links.find((l) => l.personId === lea.id)?.token ?? "";
  return { token, plan: planIds[0] ?? "" };
}

/** Lea's page with her answer to the option set to `said`, as the server draws it. */
async function pageWith(b: Browser, token: string, plan: string, said: string): Promise<string> {
  const body = new URLSearchParams({ t: token, [`plan_${plan}`]: said });
  await b.request(VOTE_PATH, { method: "POST", body });
  return (await b.request(`${VOTE_PATH}?t=${encodeURIComponent(token)}&view=table`)).text();
}

/** Her buttons for the option in the list and the calendar (rc72), and her cell in the table. */
function hers(page: string, plan: string): string[] {
  const buttons = page.match(
    new RegExp(
      `<button type="submit" data-answer="[a-z]+" name="plan_${plan}"[^>]*>[^<]*</button>`,
      "g",
    ),
  );
  const cell = new RegExp(
    `<td class="mine"><button[^>]*name="plan_${plan}"[^>]*>.*?</button></td>`,
  ).exec(page);
  return [...(buttons ?? []), cell?.[0] ?? ""];
}

it("an answer waiting is drawn as the page draws it saved, from any answer before it", async () => {
  const b = await browser({ now: () => NOW });
  const { token, plan } = await poll(b);
  const draw = workerDraw();
  const pages = new Map<string, string>();
  for (const said of SAID) pages.set(said, await pageWith(b, token, plan, said));
  for (const before of SAID)
    for (const after of SAID) {
      const drawn = draw(pages.get(before) ?? "", `plan_${plan}`, after);
      const saved = hers(pages.get(after) ?? "", plan);
      expect(saved).toHaveLength(7);
      expect(saved.every((part) => part !== "")).toBe(true);
      expect(hers(drawn, plan)).toEqual(saved);
      // In place of "Saved", it says it waits.
      expect(drawn).toContain(
        `<!--wd:state ${plan}--><p class="small"><strong class="attn">Waiting to send:</strong>`,
      );
      // Wherever the option is drawn: under its buttons in the list, and on its calendar day.
      expect(drawn.match(/Waiting to send:/g)).toHaveLength(2);
    }
});

it("the answer pages carry the marks the worker draws at; what was said before is marked too", async () => {
  const b = await browser({ now: () => NOW });
  const { token, plan } = await poll(b);
  const page = await pageWith(b, token, plan, "yes");
  expect(page).toContain(`<!--wd:state ${plan}-->`);
  expect(page.match(/<!--wd:waiting-->/g)?.length).toBe(1);
  const saved = await (
    await b.request(`${VOTE_PATH}?t=${encodeURIComponent(token)}&saved=1`)
  ).text();
  expect(saved).toMatch(
    /<!--wd:said--><p><strong>Thanks — your answer is saved\.<\/strong>[\s\S]*?<!--\/wd:said-->/,
  );
});

/** What the worker keeps to send later of this form, tapped offline on the shared link's page. */
async function queued(fields: Record<string, string>): Promise<string[]> {
  const kept = new Response("<p>The page</p>", {
    headers: {
      "whendowe-kept-at": String(Date.now()),
      "whendowe-opened-at": String(Date.now()),
    },
  });
  const bodies: Promise<string>[] = [];
  const wait: unknown = runInNewContext(`${source()}\n;wait`, {
    self: {
      addEventListener: () => undefined,
      location: { origin: "http://localhost" },
      registration: {},
    },
    caches: {
      open: async () => ({
        match: async () => kept.clone(),
        put: async (_: string, r: Response) => {
          bodies.push(r.text());
        },
      }),
    },
    URL,
    URLSearchParams,
    Response,
  });
  if (typeof wait !== "function") throw new Error("wait");
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  await wait(new URL(`http://localhost${SHARE_PATH}`), form);
  return Promise.all(bodies);
}

it("an answer without a name isn't queued: sent later, it could only come back to ask (rc73)", async () => {
  const answer = { t: "link", plan_0a: "yes", note: "" };
  // Someone this link or browser knows is asked for no name, and their answer waits.
  expect(await queued(answer)).toEqual(["t=link&plan_0a=yes"]);
  expect(await queued({ ...answer, name: "" })).toEqual([]);
  expect(await queued({ ...answer, name: "Kestrel" })).toEqual([]);
});

it("answers wait in a cache of their own, which a new release doesn't drop", () => {
  const text = source();
  expect(text).toContain(`var QUEUE = "${QUEUE}";`);
  expect(text).toContain(
    'return name !== CACHE && name !== QUEUE && name.indexOf("whendowe-") === 0;',
  );
  expect(text).toContain('var ANSWER_FIELDS = ["t","c","csrf","view","weeks","on"];');
  expect(text).not.toMatch(/console\.|https?:\/\//);
});
