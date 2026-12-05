// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { PLAN_STYLE } from "../../src/web/plan-editor.js";
import { browser } from "../property/one-browser.js";

// rc64 L1 (DESIGN §10 *One look*): one set of colours for every page, set once on :root by the
// page shell, the plan editor's included; plain buttons and fields styled everywhere; the brand
// colour on actions only (rc50).

async function shell(): Promise<string> {
  const b = await browser();
  const page = await (await b.request("/")).text();
  return page.slice(page.indexOf("<style>"), page.indexOf("</style>"));
}

it("every page carries one set of colours, with a light and a dark value each", async () => {
  const style = await shell();
  for (const token of [
    "paper",
    "fg",
    "muted",
    "line",
    "rule",
    "edge",
    "tile",
    "card",
    "accent",
    "on",
    "hi",
    "ok",
    "bad",
    "attn",
  ])
    expect(style).toMatch(new RegExp(`--${token}: light-dark\\(#[0-9a-f]{6}, #[0-9a-f]{6}\\)`));
  expect(style).toContain("background: var(--paper); color: var(--fg);");
});

it("the plan editor uses the page's colours instead of its own", () => {
  const plan = PLAN_STYLE.value;
  for (const token of ["fg", "muted", "line", "tile", "card", "accent", "on", "hi", "ok", "bad"])
    expect(plan).not.toMatch(new RegExp(`--${token}: light-dark`));
  // rc64 L3: the option hues moved to the page too (one-look-stickers.test.ts).
  expect(plan).not.toContain("--o0: light-dark(");
  expect(plan).not.toContain("color: Canvas;");
});

it("on every page the brand colour is the main button's, and nothing else's", async () => {
  const style = await shell();
  expect(
    [...style.matchAll(/^.*var\(--accent\).*$/gm)].map((m) => m[0].trim().split(" {")[0]),
  ).toEqual(["button.primary"]);
});

it("plain buttons and fields are styled on every page, each at least 44 px tall", async () => {
  const style = await shell();
  expect(style).toMatch(
    /\n {2}button \{[^}]*min-height: 44px;[^}]*border: 1.5px solid var\(--edge\);/,
  );
  expect(style).toMatch(/select, textarea \{[^}]*min-height: 44px;/);
});
