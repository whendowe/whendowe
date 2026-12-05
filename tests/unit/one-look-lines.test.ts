// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { peoplePicker } from "../../src/web/people-picker.js";
import { PLAN_STYLE } from "../../src/web/plan-editor.js";
import { SIGN_IN_PATH } from "../../src/web/routes/auth.js";
import { tone } from "../../src/web/routes/plans.js";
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

it("in the week rows a person's colour is a calendar colour, and on the Ask page the option's (rc64 L6)", () => {
  expect(tone("person", 0)).toBe("var(--f1)");
  expect(tone("person", 6)).toBe("var(--f1)");
  expect(tone("option", 3)).toBe("var(--o3)");
  // A one-day bar shows its day as a third of the bar: no outline around the other two.
  expect(PLAN_STYLE.value).toContain(".pl .rib.one.plan, .pl .rib.one.right.plan { border: 0;");
  expect(PLAN_STYLE.value).toMatch(/\.pl \.rib \{[^}]*min-height: 44px;/);
});

it("a bar's label breaks between words, two lines at most, and its grips stay 24 px to grab (owner, 2026-12-05)", () => {
  const plan = PLAN_STYLE.value;
  expect(plan).toContain(
    ".pl .rib:not(.one) .t { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }",
  );
  // Not anywhere: a word breaks only when it is longer than the bar.
  expect(/\.pl \.rib \{[^}]*\}/.exec(plan)?.[0]).toContain("overflow-wrap: break-word;");
  expect(plan).toContain(".pl .grip { position: absolute; top: 0; bottom: 0; width: 14px;");
  expect(plan).toContain(
    ".pl .grip.s::before { left: 0; right: -10px; } .pl .grip.e::before { left: -10px; right: 0; }",
  );
});

it("every page's plain lists are lines, and the last pages' main actions are the main button (rc64 L7)", async () => {
  const b = await browser();
  const signIn = await (await b.request(SIGN_IN_PATH)).text();
  expect(signIn).toContain("ul:not([class]), ul.lines { list-style: none; padding: 0;");
  expect(signIn).toContain(
    "li ul:not([class]) > li, li ul:not([class]) > li:first-child { padding: 2px 0; border: 0; }",
  );
  expect(signIn).toContain(
    '<button class="primary" type="submit">Email me a sign-in link</button>',
  );
});
