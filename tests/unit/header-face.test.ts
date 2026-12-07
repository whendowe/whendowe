// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { FACE_SVG } from "../../src/web/icons/icons.js";
import { OFFLINE_PATH } from "../../src/web/offline.js";
import { VOTE_PATH } from "../../src/web/routes/respond.js";
import { addAccount, browser } from "../property/one-browser.js";

// The header and home (DESIGN §10 rc67), H1: the icon's face before the wordmark, on every page.
// The face is the one piece of markup the layout takes as it is, so it is pinned here to the
// committed drawing and to drawing elements only.

const LINK_HOME =
  '<a class="wd-home" href="/"><span class="wd-face" aria-hidden="true"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">';

it("the face is icon.svg's own drawing, and nothing but a drawing", () => {
  const file = readFileSync(new URL("../../src/web/icons/icon.svg", import.meta.url), "utf8");
  // The same shapes, in the same order, as the committed icon (icons.ts is not stale).
  const shapes = (svg: string) =>
    svg.match(/<(?:rect|polyline|path)\b[^>]*>/g)?.map((t) => t.replace(/\s+/g, " "));
  expect(shapes(FACE_SVG)).toEqual(shapes(file));
  expect(shapes(FACE_SVG)?.length).toBe(7);
  // Only drawing elements; no script, link, style, event handler or text.
  const tags = new Set([...FACE_SVG.matchAll(/<\/?([a-zA-Z]+)/g)].map((m) => m[1]));
  expect([...tags].sort()).toEqual(["g", "path", "polyline", "rect", "svg"]);
  expect(FACE_SVG).not.toMatch(/\son[a-z]+=|href|style|<!--|<title/i);
});

it("every page leads with the face and the wordmark, signed in or not", async () => {
  const b = await browser();
  const pages = async () => [
    await (await b.request("/")).text(),
    await (await b.request(OFFLINE_PATH)).text(),
    await (await b.request(`${VOTE_PATH}?t=nothing`)).text(),
  ];
  for (const page of await pages()) {
    expect(page).toContain(LINK_HOME);
    expect(page.split(LINK_HOME)).toHaveLength(2);
    expect(page).toMatch(/<\/svg><\/span>WhenDoWe<\/a>/);
  }
  await addAccount(b, "mara@example.org");
  for (const page of await pages()) expect(page.split(LINK_HOME)).toHaveLength(2);
  // Signed in, it leads the account header.
  expect(await (await b.request("/")).text()).toMatch(
    /<header class="wd-top">\s*<a class="wd-home"/,
  );
});
