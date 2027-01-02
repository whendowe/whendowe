// SPDX-License-Identifier: AGPL-3.0-or-later
import { type BrowserContext, expect, type Locator, type Page, test } from "@playwright/test";
import { z } from "zod";
import { type Busy, busyAccount } from "./busy-account.js";

// How long the main pages of a busy account take (DESIGN §9 rc83), on something like a slow phone
// with a slow connection. A baseline: it fails when a page becomes annoying, and says nothing about
// one that is merely slower than it was. `test` is Playwright's own here, not fixtures.ts's, whose
// recording of coverage would be measured too.

/** The main content is there; a tap is answered; nothing moves much while the page loads. */
const LIMITS = { contentMs: 2500, tapMs: 200, shift: 0.1 };

/**
 * How often each page waits for storage, one call after another. What each takes now: lower it
 * when a page takes fewer, and say why in the PR when one has to take more.
 */
const WAITS: Readonly<Record<string, number>> = {
  home: 8,
  calendar: 8,
  hours: 8,
  "what's on": 7,
  event: 25,
  question: 17,
  group: 6,
  "new event": 4,
  "a guest's question": 6,
};

const LOADS = 5;
const STORAGE_MS = 5;

const middle = (all: readonly number[]) =>
  [...all].sort((a, b) => a - b)[Math.floor(all.length / 2)] ?? Number.NaN;

// As text: the tests are typed without a page's globals.
const RECORD = `
  window.measured = { content: 0, shift: 0, taps: [] };
  const see = (type, each, more) => new PerformanceObserver((list) => list.getEntries().forEach(each))
    .observe({ type, buffered: true, ...more });
  see("largest-contentful-paint", (e) => { window.measured.content = e.startTime; });
  see("layout-shift", (e) => { if (!e.hadRecentInput) window.measured.shift += e.value; });
  see("event", (e) => { if (e.name === "click") window.measured.taps.push(e.duration); }, { durationThreshold: 16 });
`;
const measured = z.object({
  content: z.number(),
  shift: z.number(),
  taps: z.array(z.number()),
});
/** Two frames on, so that what was just drawn is counted. */
const READ = `new Promise((done) => setTimeout(() => done(window.measured), 300))`;

let a: Busy;
test.beforeAll(async () => {
  a = await busyAccount(STORAGE_MS);
});
test.afterAll(() => a.close());

async function slowPhone(page: Page, context: BrowserContext): Promise<void> {
  await context.addCookies([{ ...a.cookie, url: a.origin }]);
  await page.addInitScript(RECORD);
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 150,
    downloadThroughput: (1.6 * 1024 * 1024) / 8,
    uploadThroughput: (750 * 1024) / 8,
  });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
}

test.describe("on a slow phone", () => {
  test.beforeEach(({ page: _ }, info) => {
    test.skip(info.project.name !== "phone-light", "once is enough: colours cost nothing");
    test.setTimeout(120_000);
  });

  test("the main pages are there soon, and stay where they are", async ({ page, context }) => {
    await slowPhone(page, context);
    for (const [name, path] of Object.entries(a.pages)) {
      const content: number[] = [];
      const shift: number[] = [];
      const waits: number[] = [];
      for (let i = 0; i < LOADS; i += 1) {
        a.waits();
        const answer = await page.goto(a.origin + path);
        expect(answer?.status(), name).toBe(200);
        const m = measured.parse(await page.evaluate(READ));
        content.push(m.content);
        shift.push(m.shift);
        waits.push(a.waits());
      }
      const now = {
        content: Math.round(middle(content)),
        shift: middle(shift),
        waits: middle(waits),
      };
      // In the log of every run, to see what a page takes before it takes too much.
      console.log(
        `${name}: ${now.content} ms, moved ${now.shift.toFixed(3)}, waited ${now.waits} times`,
      );
      expect
        .soft(now.content, `${name}: ms to its main content`)
        .toBeLessThanOrEqual(LIMITS.contentMs);
      expect.soft(now.shift, `${name}: how much it moves`).toBeLessThanOrEqual(LIMITS.shift);
      expect.soft(now.waits, `${name}: waits for storage`).toBeLessThanOrEqual(WAITS[name] ?? 0);
    }
  });

  test("a tap is answered soon", async ({ page, context }) => {
    await slowPhone(page, context);
    const views = page.getByRole("group", { name: "View" });
    let before = 0;
    const day = (n: number) => page.locator("[data-view=calendar] [data-pick]").nth(n);
    const view = (name: string) => views.getByRole("link", { name });
    const [list, calendar] = [view("List"), view("Calendar")];
    // Each is tapped as often as the next, so that a slow one isn't hidden among quick ones.
    const taps: readonly {
      readonly path: string;
      readonly on: Readonly<Record<string, readonly Locator[]>>;
    }[] = [
      {
        path: "/?view=list",
        on: { "to the calendar": Array(5).fill(calendar), "back to the list": Array(5).fill(list) },
      },
      { path: "/?view=calendar", on: { "a day of the calendar": [12, 13, 14, 15, 16].map(day) } },
    ];
    for (const { path, on } of taps) {
      await page.goto(a.origin + path);
      const took = new Map<string, number[]>(Object.keys(on).map((name) => [name, []]));
      for (let i = 0; i < 5; i += 1)
        for (const [name, what] of Object.entries(on)) {
          await what[i]?.click();
          const { taps: all } = measured.parse(await page.evaluate(READ));
          // One quicker than a frame isn't recorded.
          took.get(name)?.push(all.length > before ? (all.at(-1) ?? 0) : 0);
          before = all.length;
        }
      before = 0;
      for (const [name, ms] of took) {
        console.log(`${name}: ${middle(ms)} ms to answer`);
        expect.soft(middle(ms), `${name}: ms to answer`).toBeLessThanOrEqual(LIMITS.tapMs);
      }
    }
  });
});
