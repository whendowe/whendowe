// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { findOrCreatePerson } from "../../src/people/person.js";
import { findAskDraft } from "../../src/plans/ask.js";
import { ASK_PATH } from "../../src/web/routes/ask.js";
import { addAccount, type Browser, browser, home, post } from "../property/one-browser.js";

// Ask when, with what it's for (DESIGN §10 rc72, P2): home's "What are you planning?" beside the
// button names the question, optional; the Ask page no longer refuses every tap until a name is
// typed, and asks for one only when the question is sent, keeping all that was picked.

const NOW = "2101-12-01T09:00:00.000Z";

const PICKED = {
  location: "Ann's",
  tzid: "Europe/Prague",
  o0e0day: "2101-12-17",
  o0e0from: "19:00",
  o0e0to: "21:00",
  email: "lea@example.org",
  new_from: "19:00",
  new_hours: "2",
};

async function started(b: Browser, title?: string) {
  await addAccount(b, "mara@example.org");
  const h = await home(b);
  const res = await b.request(
    ASK_PATH,
    post(title === undefined ? { csrf: h.csrf } : { csrf: h.csrf, title }),
  );
  expect(res.status).toBe(303);
  const path = res.headers.get("location") ?? "";
  const mara = await findOrCreatePerson(b.storage, "mara@example.org", { now: NOW });
  const send = async (fields: Record<string, string>) =>
    b.request(path, post({ csrf: (await home(b)).csrf, ...fields }));
  return { path, id: path.split("/").at(-1) ?? "", mara: mara.id, send };
}

it("home asks what you're planning, beside Ask when, and the Ask page opens with it", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "mara@example.org");
  const h = await home(b);
  expect(h.text).toContain(
    '<label for="start-title">What are you planning? <span class="muted">(optional)</span></label>',
  );
  expect(h.text).toMatch(/<input id="start-title" name="title" maxlength="200" [^>]*\/>/);
  expect(h.text).not.toMatch(/<input id="start-title"[^>]* required/);

  const f = await started(b, "  Board games at ours  ");
  const page = await (await b.request(f.path)).text();
  expect(page).toContain('value="Board games at ours"');
  expect((await findAskDraft(b.storage, { id: f.id, authorId: f.mara }))?.body.title).toBe(
    "Board games at ours",
  );
  // Capped as the Ask page's own field is.
  const long = await started(b, "x".repeat(300));
  expect(
    (await findAskDraft(b.storage, { id: long.id, authorId: long.mara }))?.body.title,
  ).toHaveLength(200);
});

it("with no name, the Ask page opens unnamed, and What never blocks picking", async () => {
  const b = await browser({ now: () => NOW });
  const f = await started(b);
  const page = await (await b.request(f.path)).text();
  const what = /<input name="title"[^>]*>/.exec(page)?.[0] ?? "";
  expect(what).toContain('value=""');
  expect(what).not.toContain("required");
  // A day picked and saved with no name is kept.
  const saved = await f.send({ ...PICKED, title: "", act: "save" });
  expect(saved.status).toBe(303);
  const draft = await findAskDraft(b.storage, { id: f.id, authorId: f.mara });
  expect(draft?.body.title).toBe("");
  expect(draft?.body.options[0]?.[0]?.startLocal).toBe("2101-12-17T19:00");
});

it("sending asks for the name, on the page, keeping what was picked; named, it is asked", async () => {
  const b = await browser({ now: () => NOW });
  const f = await started(b);
  const refused = await f.send({ ...PICKED, title: "  ", act: "ask" });
  expect(refused.status).toBe(400);
  const page = await refused.text();
  expect(page).toContain(
    '<p class="error">Give it a name before asking: what are you planning?</p>',
  );
  expect(page).toContain('value="Ann&#39;s"');
  expect(page).toContain('name="pc_0" value="e:lea@example.org"');
  expect(await findAskDraft(b.storage, { id: f.id, authorId: f.mara })).not.toBeNull();

  const asked = await f.send({ ...PICKED, title: "Board games", act: "ask" });
  expect(asked.status).toBe(303);
  expect(asked.headers.get("location")).toMatch(/^\/plans\//);
  expect(await findAskDraft(b.storage, { id: f.id, authorId: f.mara })).toBeNull();
});
