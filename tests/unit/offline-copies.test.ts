// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { findOrCreatePerson } from "../../src/people/person.js";
import { createPollThread } from "../../src/plans/plan.js";
import { findThreadForMember } from "../../src/plans/thread.js";
import { issueVoteLinks } from "../../src/plans/vote-link.js";
import {
  ICONS,
  iconUrl,
  KEEP_HEADER,
  OFFLINE_PATH,
  serviceWorkerSource,
} from "../../src/web/offline.js";
import { SPACE_GROTESK_URL } from "../../src/web/routes/fonts.js";
import { PLANS_PATH } from "../../src/web/routes/plans.js";
import { VOTE_PATH, waitingMarkup } from "../../src/web/routes/respond.js";
import { SHARE_PATH } from "../../src/web/routes/share.js";
import { addAccount, type Browser, browser, home, post } from "../property/one-browser.js";

// Works offline (DESIGN §10 rc66), P2 reading offline: only pages that say so are kept on the
// phone — home, the mailed answer link, the shared link and a thread's own page — and every page
// has the place where a copy says it is one. The worker itself is tested in the browser tier
// (tests/browser/offline.spec.ts), offline for real.

const NOW = "2101-12-01T09:00:00.000Z";

/** Mara, signed in on `b`, asks Lea about two evenings; Lea's mailed link and a shared link. */
async function poll(b: Browser) {
  await addAccount(b, "mara@example.org");
  const mara = await findOrCreatePerson(b.storage, "mara@example.org", { now: NOW });
  const lea = await findOrCreatePerson(b.storage, "lea@example.org", { now: NOW });
  const { threadId, planIds } = await createPollThread(b.storage, {
    creatorId: mara.id,
    group: null,
    fields: {
      title: "Pizza",
      location: null,
      description: null,
      allDay: false,
      tzid: "Europe/Prague",
    },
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
  const token = issued.links.find((l) => l.personId === lea.id)?.token ?? "";
  const { csrf } = await home(b);
  const made = await (await b.request(`${PLANS_PATH}/${threadId}/share`, post({ csrf }))).text();
  const shared = /https:\/\/whendowe\.example(\/s\?t=[^\s<]+)/.exec(made)?.[1] ?? "";
  expect(shared).not.toBe("");
  return {
    thread: `${PLANS_PATH}/${threadId}`,
    plan: `${PLANS_PATH}/${threadId}/p/${planIds[0] ?? ""}`,
    vote: `${VOTE_PATH}?t=${encodeURIComponent(token)}`,
    shared: shared.replaceAll("&amp;", "&"),
  };
}

const kept = async (b: Browser, path: string) => (await b.request(path)).headers.get(KEEP_HEADER);

it("home and the answer pages are kept; signed out, a dead link or any other page isn't", async () => {
  const b = await browser({ now: () => NOW });
  expect(await kept(b, "/")).toBeNull();
  const f = await poll(b);
  expect(await kept(b, "/")).toBe("copy");
  expect(await kept(b, f.thread)).toBe("copy");
  expect(await kept(b, f.vote)).toBe("copy");
  expect(await kept(b, f.shared)).toBe("copy");
  // The same pages after an answer, as the redirect shows them, are the same pages.
  expect(await kept(b, `${f.vote}&took=x&view=table`)).toBe("copy");
  // Not kept: a plan's own page, the account page, the offline page, a dead link.
  expect(await kept(b, f.plan)).toBeNull();
  expect(await kept(b, "/account")).toBeNull();
  expect(await kept(b, OFFLINE_PATH)).toBeNull();
  const dead = await b.request(`${VOTE_PATH}?t=nothing-at-all`);
  expect(dead.status).toBe(404);
  expect(dead.headers.get(KEEP_HEADER)).toBeNull();
  // Another browser, signed out, is never sent home's copy to keep.
  expect(await kept(b.another(), "/")).toBeNull();
});

it("every page has the place a copy says it is one, at its top; the offline page, home's link", async () => {
  const b = await browser({ now: () => NOW });
  const f = await poll(b);
  for (const path of ["/", f.thread, f.vote, f.shared, "/account", OFFLINE_PATH]) {
    const page = await (await b.request(path)).text();
    expect(page).toContain("<body>\n<!--wd:copy-->\n");
    expect(page.match(/<!--wd:copy-->/g)?.length).toBe(1);
  }
  const offline = await (await b.request(OFFLINE_PATH)).text();
  expect(offline.match(/<!--wd:home-->/g)?.length).toBe(1);
});

it("the worker keeps the offline page, the font and the icons, and asks only this instance", () => {
  const source = serviceWorkerSource("whendowe-test", {
    paths: [VOTE_PATH, SHARE_PATH],
    markup: waitingMarkup(),
  });
  for (const path of [OFFLINE_PATH, SPACE_GROTESK_URL, ...ICONS.map(iconUrl)])
    expect(source).toContain(JSON.stringify(path));
  expect(source).toContain('var KEEP = "whendowe-keep";');
  expect(source).toContain('var PASSING = ["took","view","weeks","on","saved"];');
  expect(source).toContain("if (url.origin !== self.location.origin) return;");
  expect(source).not.toMatch(/console\.|https?:\/\//);
});
