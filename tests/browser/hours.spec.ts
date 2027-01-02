// SPDX-License-Identifier: AGPL-3.0-or-later
import { type ServerType, serve } from "@hono/node-server";
import { z } from "zod";
import type { Browser } from "../property/one-browser.js";
import { busyWeek, NOW } from "./busy-week.js";
import { closed } from "./closed.js";
import { expect, type Page, test } from "./fixtures.js";

// Hours, beside the month (DESIGN §10 rc79, H1), against the app itself: a busy week, where it
// opens, an empty hour tapped and something typed on it; and all of it but the last without a script.

let server: ServerType | null = null;

async function serving(b: Browser): Promise<string> {
  const fetch = async (req: Request) => {
    const url = new URL(req.url);
    const body = req.method === "GET" ? null : await req.arrayBuffer();
    return b.request(url.pathname + url.search, { method: req.method, headers: req.headers, body });
  };
  server = await new Promise<ServerType>((started) => {
    const s = serve({ fetch, port: 0, hostname: "127.0.0.1" }, () => started(s));
  });
  const { port } = z.object({ port: z.number() }).parse(server.address());
  return `http://localhost:${port}`;
}
test.afterEach(async () => {
  if (server !== null) await closed(server);
  server = null;
});

test.use({ contextOptions: { reducedMotion: "reduce" } });

const WEEK = "/?view=calendar&hours=2026-10-28";
const grid = (page: Page) => page.locator(".hg").filter({ visible: true });
const box = z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() });
const empty = (page: Page, name: string) => grid(page).getByRole("link", { name, exact: true });

test("a busy week, on a phone four days of it", async ({ page }) => {
  await page.clock.setFixedTime(new Date(NOW));
  await page.goto((await serving(await busyWeek())) + WEEK);
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("hours.png", { fullPage: true });
  // Every hour, and the whole day in its box.
  await page.addStyleTag({ content: ".hg .scroll { height: 1154px !important; }" });
  await expect(grid(page)).toHaveScreenshot("hours-whole-day.png");
});

test("its links are big enough to tap, and nothing covers anything else", async ({ page }) => {
  await page.goto((await serving(await busyWeek())) + WEEK);
  const height = async (name: string) =>
    box.parse(await grid(page).getByRole("link", { name }).first().boundingBox()).height;
  for (const name of ["Later", "Fri 30 Oct", "Add on Fri 30 Oct, 14:00", "Pottery"])
    expect(await height(name), name).toBeGreaterThanOrEqual(44);
  for (const name of ["Days", "Hours"]) {
    const link = page.getByRole("group", { name: "Days or hours" }).getByRole("link", { name });
    expect(box.parse(await link.boundingBox()).height).toBeGreaterThanOrEqual(44);
  }
  // As text: the tests are typed without a page's globals.
  const all = z
    .array(box)
    .parse(
      await page.evaluate(
        `[...document.querySelectorAll(".hg .hcol a")].map((a) => a.getBoundingClientRect().toJSON()).filter((r) => r.width > 0)`,
      ),
    );
  expect(all.length).toBeGreaterThan(50);
  const over = all.flatMap((a, i) =>
    all
      .slice(i + 1)
      .filter(
        (b) =>
          a.x + a.width > b.x &&
          b.x + b.width > a.x &&
          a.y + a.height > b.y &&
          b.y + b.height > a.y,
      )
      .map((b) => [a, b]),
  );
  expect(over).toEqual([]);
});

test("an empty hour tapped is in the field, and what is typed after it goes there", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date(NOW));
  const origin = await serving(await busyWeek(false));
  await page.goto(`${origin}/?view=calendar`);
  // Hours opens at the day tapped in Days.
  await page.locator("[data-pick='2026-10-30']").click();
  await page.getByRole("link", { name: "Hours", exact: true }).click();
  await expect(page).toHaveURL(`${origin}/?view=calendar&hours=2026-10-30`);

  await empty(page, "Add on Fri 30 Oct, 14:00").click();
  const field = page.getByLabel("What are you planning?");
  const said = page.locator("[data-said]");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("14:00 ");
  await expect(said).toHaveText("On Fri 30 Oct, 14:00.");
  await page.keyboard.type("dentist 30min");
  await expect(said).toHaveText("Add saves: dentist · Fri 30 Oct, 14:00–14:30");
  // Another hour, tapped after it was typed, moves it there, as long as it was.
  await empty(page, "Add on Sat 31 Oct, 09:00").click();
  await expect(said).toHaveText("Add saves: dentist · Sat 31 Oct, 09:00–09:30");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  // Back in the same hours, with it there.
  await expect(page).toHaveURL(`${origin}/?view=calendar&hours=2026-10-30`);
  await expect(grid(page).getByRole("link", { name: "dentist" })).toBeInViewport();
});

for (const javaScriptEnabled of [true, false])
  test.describe(javaScriptEnabled ? "with its script" : "without JavaScript", () => {
    test.use({ javaScriptEnabled });

    test("opens at the first event of its days, and links lead on and back", async ({ page }) => {
      const origin = await serving(await busyWeek());
      await page.goto(origin + WEEK);
      // At 09:00, not at the call at 01:00, which the line says is there.
      const nine = grid(page).getByRole("link", { name: "Writing the report" });
      await expect(nine).toBeInViewport();
      await expect(grid(page).getByRole("link", { name: "Call with Kim" })).not.toBeInViewport();
      await expect(grid(page).locator(".earlier")).toHaveText(
        "There is more before 09:00 on Thu and Sat.",
      );
      await grid(page)
        .getByRole("link", { name: /^Later/ })
        .click();
      await expect(page).toHaveURL(/hours=2026-11-0[12]$/);
      // Nothing on them: in the morning, with the night out of sight above.
      const day = (await page.viewportSize())?.width === 390 ? "Tue 3 Nov" : "Thu 5 Nov";
      await expect(empty(page, `Add on ${day}, 07:00`)).toBeInViewport({ ratio: 0.9 });
      await expect(empty(page, `Add on ${day}, 06:00`)).not.toBeInViewport();
      await grid(page)
        .getByRole("link", { name: /^Earlier/ })
        .click();
      await expect(nine).toBeInViewport();
      await empty(page, "Add on Fri 30 Oct, 06:00").click();
      await expect(page.getByLabel("What are you planning?")).toHaveValue("06:00 ");
    });
  });
