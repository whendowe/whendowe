// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { dayLabel } from "../../src/plans/weeks.js";
import { ASK_PATH } from "../../src/web/routes/ask.js";
import { addAccount, browser, home, post } from "../property/one-browser.js";

// rc63 K2 (DESIGN §10 *The Ask page, shorter*): an event is one line until you open it, as a
// <details>, so it opens without JavaScript. A new event and one still being typed are open;
// after a save the rest are closed. Their fields stay in the form, and Remove is inside.

const NOW = "2101-12-01T09:00:00.000Z";
const DAY = "2101-12-17";

const PIZZA = {
  title: "Pizza",
  tzid: "Europe/Prague",
  o0e0day: DAY,
  o0e0from: "19:00",
  o0e0to: "21:00",
  email: "lea@example.org",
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
  return { b, path, send };
}

/** Each event's <details> opening tag and its summary line, in order. */
function lines(page: string) {
  return [
    ...page.matchAll(
      /<details class="evline" name="ev" id="(o\d+e\d+)"( open)?><summary><span class="dots">(.*?)<\/span><\/summary>/g,
    ),
  ].map((m) => ({ id: m[1], open: m[2] !== undefined, line: m[3] }));
}

it("a saved event is its one line, closed, its fields still in the form", async () => {
  const q = await question();
  const page = await q.send({ ...PIZZA, act: "save" });
  expect(lines(page)).toEqual([
    { id: "o0e0", open: false, line: `${dayLabel(DAY)} · 19:00–21:00` },
  ]);
  expect(page).toContain(`name="o0e0day" value="${DAY}"`);
  expect(page).toContain('name="o0e0from" value="19:00"');
});

it("a new question's event, with no day yet, is open", async () => {
  const q = await question();
  const page = await (await q.b.request(q.path)).text();
  expect(lines(page)).toEqual([{ id: "o0e0", open: true, line: "No day yet" }]);
});

it("+ and opens the new event; the one before it closes", async () => {
  const q = await question();
  const page = await q.send({ ...PIZZA, act: "and:0" });
  expect(lines(page).map((l) => [l.id, l.open])).toEqual([
    ["o0e0", false],
    ["o0e1", true],
  ]);
});

it("a tapped day is open, to see what it became; the others are closed", async () => {
  const q = await question();
  const page = await q.send({ ...PIZZA, act: "add:2101-12-19" });
  expect(lines(page)).toEqual([
    { id: "o0e0", open: false, line: `${dayLabel(DAY)} · 19:00–21:00` },
    { id: "o1e0", open: true, line: `${dayLabel("2101-12-19")} · 19:00–21:00` },
  ]);
  // Saved again, it closes.
  const saved = await q.send({
    ...PIZZA,
    o1e0day: "2101-12-19",
    o1e0from: "19:00",
    o1e0to: "21:00",
    act: "save",
  });
  expect(lines(saved).every((l) => !l.open)).toBe(true);
});

it("the line names the event when it has a name of its own, escaped", async () => {
  const q = await question();
  const page = await q.send({ ...PIZZA, o0e0name: "Dough <first>", act: "save" });
  expect(lines(page)[0]?.line).toBe(`Dough &lt;first&gt; · ${dayLabel(DAY)} · 19:00–21:00`);
});

it("all day, several days, and past midnight read as such", async () => {
  const q = await question();
  await q.send({ ...PIZZA, act: "and:0" });
  await q.send({ ...PIZZA, act: "and:0" });
  await q.send({ ...PIZZA, act: "and:0" });
  const page = await q.send({
    ...PIZZA,
    o0e1day: "2101-12-18",
    o0e1from: "",
    o0e1to: "",
    o0e1last: "2101-12-19",
    o0e2day: "2101-12-20",
    o0e2from: "22:00",
    o0e2to: "01:00",
    o0e3day: "2101-12-21",
    o0e3from: "",
    o0e3to: "",
    act: "save",
  });
  expect(lines(page).map((l) => l.line)).toEqual([
    `${dayLabel(DAY)} · 19:00–21:00`,
    `${dayLabel("2101-12-18")} – ${dayLabel("2101-12-19")} · all day`,
    `${dayLabel("2101-12-20")} · 22:00–01:00 (next day)`,
    `${dayLabel("2101-12-21")} · all day`,
  ]);
});

it("Remove is inside the event, never on its line", async () => {
  const q = await question();
  const page = await q.send({ ...PIZZA, act: "and:0" });
  const first = page.slice(page.indexOf('id="o0e0"'), page.indexOf('id="o0e1"'));
  const summary = first.slice(0, first.indexOf("</summary>"));
  expect(summary).not.toContain("Remove");
  expect(first).toContain('value="drop:0:0">Remove</button></div></details>');
});
