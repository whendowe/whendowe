// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { ASK_PATH } from "../../src/web/routes/ask.js";
import { addAccount, browser, home, post } from "../property/one-browser.js";

// rc63 K3 (DESIGN §10 *The Ask page, shorter*): one hint line for the page, saying what the next
// tap does, in place of a hint under each button; and Time zone, the Note and Their name each
// folded to a line until there is something in them.

const NOW = "2101-12-01T09:00:00.000Z";

const PIZZA = {
  title: "Pizza",
  tzid: "Europe/Prague",
  o0e0day: "2101-12-17",
  o0e0from: "19:00",
  o0e0to: "21:00",
  new_from: "19:00",
  new_hours: "2",
};

async function question() {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "mara@example.org");
  const res = await b.request(ASK_PATH, post({ csrf: (await home(b)).csrf }));
  const path = res.headers.get("location") ?? "";
  const send = async (fields: Record<string, string>) => {
    const r = await b.request(path, post({ csrf: (await home(b)).csrf, ...fields }));
    return (await b.request(r.headers.get("location") ?? path)).text();
  };
  return { b, path, send, get: async () => (await b.request(path)).text() };
}

const hints = (page: string) => [...page.matchAll(/<p class="hint">(.*?)<\/p>/g)].map((m) => m[1]);

it("the one hint line says what the next tap does, by the view", async () => {
  const q = await question();
  expect(hints(await q.get())).toEqual(["Tap a day to add it as an option."]);
  const one = await q.send({ ...PIZZA, act: "save" });
  expect(hints(one)).toEqual(["Tap another day for another option, or + and to add to A."]);
  const hours = await q.send({ ...PIZZA, act: "view:hours" });
  expect(hints(hours)).toEqual(["Tap another hour for another option, or + and to add to A."]);
});

it("the buttons lose their own hints", async () => {
  const q = await question();
  const page = await q.send({ ...PIZZA, act: "save" });
  expect(page).not.toContain("another event, in this option");
  expect(page).not.toContain("another option to choose between");
  expect(page).not.toContain("No times yet");
});

it("ten options: the hint says it is the most, and + and adds to one", async () => {
  const q = await question();
  for (let i = 0; i < 9; i++) await q.send({ ...PIZZA, act: "option" });
  const page = await q.send({ ...PIZZA, act: "save" });
  expect(hints(page)).toEqual(["That's 10 options, the most: + and adds to one of them."]);
});

it("a time zone folds to its line, Change opening the field; blank, the field is open", async () => {
  const q = await question();
  const blank = await q.get();
  expect(blank).toMatch(
    /<p><label>Time zone<br \/><input id="tzid" name="tzid" list="zones" value=""/,
  );
  expect(blank).not.toContain("Times are in");
  const set = await q.send({ ...PIZZA, act: "save" });
  expect(set).toContain(
    '<details class="more"><summary><span class="dots">Times are in Europe/Prague · Change</span></summary><p><label>Time zone<br /><input id="tzid" name="tzid" list="zones" value="Europe/Prague"',
  );
});

it("the note folds to + Add a note until one is written; a written one stays open", async () => {
  const q = await question();
  const none = await q.send({ ...PIZZA, act: "save" });
  expect(none).toContain(
    '<details class="more"><summary><span class="dots">+ Add a note for everyone asked</span></summary><p><label>Note',
  );
  const written = await q.send({ ...PIZZA, note: "Bring a <dip>", act: "save" });
  expect(written).not.toContain("+ Add a note");
  expect(written).toContain('class="wide">Bring a &lt;dip&gt;</textarea>');
});

it("Their name folds to its line on the Ask page", async () => {
  const q = await question();
  const page = await q.get();
  expect(page).toContain(
    '<details class="more"><summary><span class="dots">+ Their name, for one address</span></summary><p><label>Their name',
  );
  expect(page).toContain('name="newName"');
});
