// SPDX-License-Identifier: AGPL-3.0-or-later
import { type ServerType, serve } from "@hono/node-server";
import { z } from "zod";
import { coverOfEvent } from "../../src/events/cover.js";
import { createEvent } from "../../src/events/event.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { pictureById } from "../../src/people/picture.js";
import { checkPicture } from "../../src/people/picture-file.js";
import { addAccount, type Browser, browser, nameActive } from "../property/one-browser.js";
import { closed } from "./closed.js";
import { expect, type Page, test } from "./fixtures.js";

// The top of an event's page (DESIGN §10 *A picture and an emoji*, rc84 P1), against the app itself:
// a large photo chosen or pasted is made smaller here, whole and small, and saved; the band shows
// its middle and a tap all of it; without JavaScript a small enough one is sent as it is. And the
// lower band of an emoji.

const NOW = "2026-10-24T08:00:00.000Z";

let b: Browser;
let server: ServerType;
let origin: string;
let event: string;

test.beforeEach(async () => {
  b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  await nameActive(b, "Ann");
  const ann = (await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW })).id;
  event = (
    await createEvent(b.storage, {
      creatorId: ann,
      group: null,
      fields: {
        title: "Winter swing",
        emoji: "🕺",
        description: "Live band, everyone dances.",
        location: "Community hall",
        allDay: false,
        startLocal: "2026-11-21T19:30",
        endLocal: "2026-11-21T23:30",
        tzid: "Europe/Prague",
      },
      now: NOW,
    })
  ).id;
  const fetch = async (req: Request) => {
    const url = new URL(req.url);
    const body = req.method === "GET" ? null : await req.arrayBuffer();
    return b.request(url.pathname + url.search, { method: req.method, headers: req.headers, body });
  };
  server = await new Promise<ServerType>((started) => {
    const s = serve({ fetch, port: 0, hostname: "127.0.0.1" }, () => started(s));
  });
  const { port } = z.object({ port: z.number() }).parse(server.address());
  origin = `http://localhost:${port}`;
});
test.afterEach(() => closed(server));

test.use({ contextOptions: { reducedMotion: "reduce" } });

const open = async (page: Page) => {
  await page.clock.setFixedTime(new Date(NOW));
  await page.goto(`${origin}/events/${event}`);
};
const field = "input[data-picture-cover]";
const save = (page: Page) => page.getByRole("button", { name: "Save picture" });
const band = (page: Page) => page.getByRole("link", { name: /See all of the picture/ });

/** A poster drawn by the browser: taller than the band, its three parts in three colours. */
const poster = async (page: Page, width: number, height: number, type = "image/jpeg") =>
  z.string().parse(
    await page.evaluate(`(() => {
      const c = document.createElement("canvas");
      c.width = ${width}; c.height = ${height};
      const g = c.getContext("2d");
      ["#b0413e", "#e0a458", "#2f5d62"].forEach((colour, i) => {
        g.fillStyle = colour; g.fillRect(0, i * c.height / 3, c.width, c.height / 3 + 1);
      });
      return c.toDataURL("${type}", 0.95).split(",")[1];
    })()`),
  );

/** The sizes kept: of the whole one and the small one. */
async function kept() {
  const cover = await coverOfEvent(b.storage, event);
  const sizes = [];
  for (const id of [cover?.id, cover?.smallId]) {
    const picture = id == null ? null : await pictureById(b.storage, id);
    const checked = picture === null ? null : checkPicture(picture.bytes);
    sizes.push(checked?.ok === true ? [checked.width, checked.height] : null);
  }
  return sizes;
}

test("a large picture is made smaller, whole, with a small copy; the band is a link to all of it", async ({
  page,
}) => {
  await open(page);
  await page.getByText("Add a picture", { exact: true }).click();
  await page.setInputFiles(field, {
    name: "poster.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.from(await poster(page, 1600, 2400), "base64"),
  });
  await expect(page.locator(field)).toHaveAttribute("data-shrunk", "");
  await page.getByLabel("What it shows").fill("A poster in three colours");
  await save(page).click();
  await expect(band(page)).toBeVisible();
  expect(await kept()).toEqual([
    [800, 1200],
    [213, 320],
  ]);
  const size = z
    .object({ width: z.number(), height: z.number() })
    .parse(await page.getByRole("img", { name: "A poster in three colours" }).boundingBox());
  expect(size.width / size.height).toBeCloseTo(1.91, 1);
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("event-cover.png", { fullPage: true });

  await band(page).click();
  await expect(page).toHaveURL(/\/picture\/[\w-]{22}$/);
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Winter swing");
  await page.getByText("Change the picture", { exact: true }).click();
  await page.getByRole("button", { name: "Remove the picture" }).click();
  await expect(band(page)).toHaveCount(0);
});

test("a picture pasted anywhere on the page goes in the form; pasted text doesn't", async ({
  page,
}) => {
  await open(page);
  const paste = (png: string | null) =>
    page.evaluate(`(() => {
      const data = new DataTransfer();
      const png = ${JSON.stringify(png)};
      if (png === null) data.setData("text/plain", "hello");
      else data.items.add(new File([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], "image.png", { type: "image/png" }));
      const ev = new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true });
      document.body.dispatchEvent(ev);
      return ev.defaultPrevented;
    })()`);
  expect(await paste(null)).toBe(false);
  await expect(save(page)).toBeHidden();
  expect(await paste(await poster(page, 600, 300, "image/png"))).toBe(true);
  await expect(page.locator("[data-picture-said]")).toHaveText(
    "Your pasted picture is ready. Save picture puts it on the page.",
  );
  await expect(page.locator(field)).toHaveAttribute("data-shrunk", "");
  await save(page).click();
  await expect(band(page)).toBeVisible();
  // Never made larger than it was.
  expect(await kept()).toEqual([
    [600, 300],
    [320, 160],
  ]);
});

test("the emoji alone is large in a lower band", async ({ page }) => {
  await open(page);
  await page.getByText("Add a picture", { exact: true }).click();
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("event-emoji.png", { fullPage: true });
});

test.describe("without JavaScript (DESIGN rc15)", () => {
  test.use({ javaScriptEnabled: false });

  test("a picture is sent as it is, and there is no small copy", async ({ page, browser: app }) => {
    const drawing = await (await app.newContext({ javaScriptEnabled: true })).newPage();
    const jpeg = await poster(drawing, 900, 500);
    await open(page);
    await page.getByText("Add a picture", { exact: true }).click();
    await page.setInputFiles(field, {
      name: "poster.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.from(jpeg, "base64"),
    });
    await save(page).click();
    await expect(band(page)).toBeVisible();
    expect(await kept()).toEqual([[900, 500], null]);
  });
});
