// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync, writeFileSync } from "node:fs";
import { test as base, type Page } from "@playwright/test";
import { z } from "zod";
import { createApp } from "../../src/web/app.js";
import { RAW_NAME, type runSchema, SCRIPTS } from "./coverage.js";

// Every browser test imports `test` from here. It records which parts of the pages' scripts
// ran — the picker's and, rc47, the Ask page's drag — (Chromium's JS coverage) and leaves
// the record in the test's output directory, for coverage.ts to merge after the run
// (DESIGN §9 rc17).
//
// V8 drops a script's counts when its page navigates away, so a test that opens the
// page more than once (the state machine) calls `pickerCoverage.flush()` before each
// navigation; everything recorded so far is kept, and recording starts afresh.

type Run = z.infer<typeof runSchema>;

/**
 * Hides the whole page for two frames and shows it again, then waits two more: everything is
 * drawn afresh, at once. A page can be painted before it has all been read — more often with
 * coverage slowing its scripts — and what is drawn later is drawn over what was there, so an
 * edge at a fraction of a pixel comes out a shade different from one load to the next. The
 * screenshots compare to zero pixels (playwright.config.ts), so each page is shown as it is
 * when drawn whole, whatever order it arrived in. It changes nothing on the page.
 *
 * rc64: first it waits for the page's fonts. Space Grotesk swaps in when it arrives
 * (`font-display: swap`), and a headline redrawn in it moves what is below by a fraction of a
 * pixel; the page is drawn whole only once it is in its final font.
 */
const REDRAW = `document.fonts.ready.then(() => new Promise((done) => {
  const frame = (f) => requestAnimationFrame(() => requestAnimationFrame(f));
  document.documentElement.style.visibility = "hidden";
  frame(() => {
    document.documentElement.style.visibility = "";
    frame(() => done(0));
  });
}))`;

async function collect(page: Page, into: Run[]): Promise<void> {
  for (const e of await page.coverage.stopJSCoverage()) {
    const script = SCRIPTS.find((s) => e.source?.includes(s.marker) === true);
    if (script !== undefined && e.source !== undefined) {
      into.push({ script: script.name, source: e.source, functions: e.functions });
    }
  }
}

/**
 * rc64: the pages are opened as files, so the font they link (`/fonts/…`) is asked for at
 * `file:///fonts/…`. It is answered by the app's own font route, so the screenshots are drawn
 * in the font as served — the same bytes, the same headers, a 404 for any other name.
 */
async function serveFonts(page: Page): Promise<void> {
  const app = createApp();
  await page.route("file:///fonts/**", async (route) => {
    const res = await app.request(new URL(route.request().url()).pathname);
    await route.fulfill({
      status: res.status,
      headers: Object.fromEntries(res.headers),
      body: Buffer.from(await res.arrayBuffer()),
    });
  });
}

/**
 * rc68: a picture the pages link (`/picture/<id>`) is asked for at `file:///picture/<id>`, and
 * answered with the bytes the app served for it when pages.ts made the pages (the one example
 * picture, a PNG); any other id is a 404, as the route answers.
 */
const PICTURES = new URL("./.pages/picture/", import.meta.url);
async function servePictures(page: Page): Promise<void> {
  await page.route("file:///picture/**", async (route) => {
    const id = new URL(route.request().url()).pathname.split("/").pop() ?? "";
    let body: Buffer | null = null;
    try {
      body = /^[A-Za-z0-9_-]{22}$/.test(id) ? readFileSync(new URL(id, PICTURES)) : null;
    } catch {
      body = null;
    }
    await route.fulfill(
      body === null
        ? { status: 404 }
        : { status: 200, headers: { "content-type": "image/png" }, body },
    );
  });
}

export const test = base.extend<{ pickerCoverage: { flush: () => Promise<void> } }>({
  // Every navigation by URL ends with the page drawn whole (REDRAW). Not without JavaScript:
  // no frame callback runs there, and with no script nothing is drawn over the first paint.
  page: async ({ page, javaScriptEnabled }, use) => {
    await serveFonts(page);
    await servePictures(page);
    if (!javaScriptEnabled) {
      await use(page);
      return;
    }
    const goto = page.goto.bind(page);
    page.goto = async (url, options) => {
      const response = await goto(url, options);
      await page.evaluate(REDRAW);
      return response;
    };
    await use(page);
  },
  pickerCoverage: [
    async ({ page, javaScriptEnabled }, use, testInfo) => {
      // With scripts off there is nothing to record, and Chromium refuses to try.
      if (!javaScriptEnabled) {
        await use({ flush: () => Promise.resolve() });
        return;
      }
      const runs: Run[] = [];
      await page.coverage.startJSCoverage();
      await use({
        flush: async () => {
          await collect(page, runs);
          await page.coverage.startJSCoverage();
        },
      });
      await collect(page, runs);
      if (runs.length > 0) writeFileSync(testInfo.outputPath(RAW_NAME), JSON.stringify(runs));
    },
    { auto: true },
  ],
});

export { expect, type Page } from "@playwright/test";

/**
 * Before a screenshot of one element: scroll so the element's top sits a whole pixel, and 8 px,
 * below the top of the window, so it is in view with room around it and the screenshot need not
 * scroll. Left to the screenshot, the element lands flush with an edge of the window, and some of
 * its antialiased edges come out a shade different from one run to the next (rc64: group-shared,
 * then ask-edit, each 1/255 on a few pixels). Returns whether the element fits whole.
 */
export async function scrollIntoPlace(page: Page, selector: string): Promise<boolean> {
  return z.boolean().parse(
    await page.evaluate(`(() => {
      const e = document.querySelector(${JSON.stringify(selector)});
      window.scrollTo(0, Math.floor(e.getBoundingClientRect().top + window.scrollY) - 8);
      return e.getBoundingClientRect().bottom <= window.innerHeight;
    })()`),
  );
}
