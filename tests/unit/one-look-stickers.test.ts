// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { pickerAssets } from "../../src/web/picker.js";
import { PLAN_STYLE } from "../../src/web/plan-editor.js";
import { browser } from "../property/one-browser.js";

// rc64 L3 (DESIGN §10 *One look*): stickers on what you act on and on state, and colour with
// fixed meanings. Options keep their hue as an outline and a letter on a light tint of it, from a
// reserved set that is none of tomato, forest and sun (amends rc46).

async function shell(): Promise<string> {
  const b = await browser();
  const page = await (await b.request("/")).text();
  return page.slice(page.indexOf("<style>"), page.indexOf("</style>"));
}

type Rgb = readonly [number, number, number];
const rgb = (hex: string): Rgb => [
  Number.parseInt(hex.slice(1, 3), 16),
  Number.parseInt(hex.slice(3, 5), 16),
  Number.parseInt(hex.slice(5, 7), 16),
];
const channel = (c: number) => {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]: Rgb) =>
  0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
const contrast = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
};
/** color-mix(in srgb, c p%, under), as a browser rounds it. */
const mix = (c: Rgb, p: number, under: Rgb): Rgb => [
  Math.round(c[0] * p + under[0] * (1 - p)),
  Math.round(c[1] * p + under[1] * (1 - p)),
  Math.round(c[2] * p + under[2] * (1 - p)),
];
const hue = ([r, g, b]: Rgb) => {
  const [x, y, z] = [r / 255, g / 255, b / 255];
  const max = Math.max(x, y, z);
  const d = max - Math.min(x, y, z);
  const h = max === x ? ((y - z) / d) % 6 : max === y ? (z - x) / d + 2 : (x - y) / d + 4;
  return (h * 60 + 360) % 360;
};
const apart = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

/** A token's light and dark values, as the page shell sets them. */
function token(style: string, name: string): { light: Rgb; dark: Rgb } {
  const m = new RegExp(`--${name}: light-dark\\((#[0-9a-f]{6}), (#[0-9a-f]{6})\\)`).exec(style);
  if (m?.[1] === undefined || m[2] === undefined) throw new Error(`no --${name}`);
  return { light: rgb(m[1]), dark: rgb(m[2]) };
}

const OPTIONS = ["o0", "o1", "o2", "o3", "o4", "o5", "o6", "o7"];

it("the option colours are set once, on every page, and nowhere else", async () => {
  const style = await shell();
  for (const o of OPTIONS) expect(style).toContain(`--${o}: light-dark(#`);
  // The plan editor and the picker take them from the page; neither writes out a hue of its own.
  expect(PLAN_STYLE.value).not.toMatch(/--o\d: /);
  expect(pickerAssets().value).not.toMatch(/\.wd-o\d \{ background: /);
  expect(pickerAssets().value).toContain(".wd-o0 { --x: var(--o0); }");
});

it("no option is tomato, forest or sun, in light or in dark", async () => {
  const style = await shell();
  const meanings = ["accent", "ok", "sun"].map((t) => token(style, t));
  for (const o of OPTIONS) {
    const own = token(style, o);
    for (const m of meanings)
      for (const theme of ["light", "dark"] as const)
        expect(apart(hue(own[theme]), hue(m[theme])), `${o} ${theme}`).toBeGreaterThan(30);
  }
});

it("an option's letter, in its colour on a 16% tint of it, passes 4.5:1 in both themes", async () => {
  const style = await shell();
  const paper = token(style, "paper");
  for (const o of OPTIONS) {
    const own = token(style, o);
    for (const theme of ["light", "dark"] as const) {
      const tint = mix(own[theme], 0.16, paper[theme]);
      expect(contrast(own[theme], tint), `${o} ${theme}`).toBeGreaterThanOrEqual(4.5);
    }
  }
  // The letter is drawn as the comment says: outline and letter in its colour, on its tint.
  const letter = /\.pl \.letter \{[^}]*\}/.exec(PLAN_STYLE.value)?.[0] ?? "";
  expect(letter).toContain("border: 2px solid var(--x); color: var(--x);");
  expect(letter).toContain("background: color-mix(in srgb, var(--x) 16%, var(--paper));");
});

it("the main button and the answer you chose are stickers; yes pressed is forest", async () => {
  const style = await shell();
  const plan = PLAN_STYLE.value;
  for (const css of [style, plan]) {
    expect(css).toMatch(
      /primary \{[^}]*border: 2px solid var\(--fill-edge\);[^}]*box-shadow: 3px 3px 0 var\(--shadow\);/,
    );
    expect(css).toMatch(/primary:active \{ transform: translate\(3px, 3px\); box-shadow: none; \}/);
  }
  expect(plan).toMatch(/\.pl \.seg\.answer button \{ min-height: 48px;/);
  expect(plan).toContain(
    ".pl .seg.answer button[aria-pressed=true][data-answer=yes] { background: var(--ok); color: var(--on); }",
  );
  expect(plan).toContain(".pl .status.accepted { background: var(--ok); color: var(--on);");
});
