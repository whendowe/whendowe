// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { peoplePicker } from "../../src/web/people-picker.js";
import { PLAN_STYLE } from "../../src/web/plan-editor.js";
import { addAccount, browser } from "../property/one-browser.js";

// rc64 L4 and L5 (DESIGN §10 *One look*): lists of lines, not cards or tiles — home and What's
// on (L4), the Ask page, the answer pages and the people picker (L5).

it("home's days are numerals over a rule, and a day the script hides stays hidden", async () => {
  const b = await browser();
  await addAccount(b, "dm@example.org");
  const page = await (await b.request("/")).text();
  expect(page).toMatch(/h2\.day \.n \{ order: -1; font-family: var\(--display\); font-size: 36px;/);
  // The heading is display: flex; without this, hidden (what Google's busy times took out,
  // rc58) would not hide it.
  expect(page).toContain("h2.day[hidden] { display: none; }");
  expect(page).toContain(".needs strong.attn { display: inline-block;");
});

it("the Ask page draws a day as its numeral on a hairline and an option under a rule", () => {
  const plan = PLAN_STYLE.value;
  const day = /\.pl\.ask \.day \{[^}]*\}/.exec(plan)?.[0] ?? "";
  expect(day).toContain("background: transparent;");
  expect(day).toContain("border-bottom: 1px solid var(--line);");
  expect(day).toContain("min-height: 46px;");
  const option = /\.pl\.ask \.option \{[^}]*\}/.exec(plan)?.[0] ?? "";
  expect(option).toContain("border: 0; border-top: 1px solid var(--rule);");
  // The answers' list keeps the left padding of an option still waiting for you.
  expect(plan).toContain(
    ".pl h2 + ul.stack > li { padding-top: 12px; padding-bottom: 12px; border-top: 1px solid var(--rule); }",
  );
});

it("the people picker is a section under a rule, in the page's colours only", () => {
  const style = /<style>[\s\S]*?<\/style>/.exec(
    String(
      peoplePicker({
        chips: [],
        known: [],
        levers: { terms: false, asking: false },
        filter: null,
        lead: "Who?",
        group: null,
        exclude: new Set(),
      }),
    ),
  )?.[0];
  expect(style).toContain(".people { border: 0; border-top: 1px solid var(--rule);");
  expect(style).not.toMatch(/#[0-9a-f]{3,8}\b/i);
});
