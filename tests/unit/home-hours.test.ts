// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { ADD_PATH } from "../../src/web/add-typed.js";
import { backTo } from "../../src/web/views.js";
import { busyWeek } from "../browser/busy-week.js";
import { type Browser, home, post, written } from "../property/one-browser.js";

// Hours, beside the month (DESIGN §10 rc79, H1), as the server draws them: a page that is right
// without a script, moved through by links. Where things go in it is hour-grid.test.ts's; how it
// looks, and what a tap does in place, tests/browser/hours.spec.ts's.

const page = async (b: Browser, path: string) => written(await (await b.request(path)).text());

/** What a link says, its tags taken out: the words a screen reader has. */
const words = (html: string) =>
  html
    .replace(/<[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** The two grids: four days, and the week they are in. */
function grids(text: string): { readonly four: string; readonly week: string } {
  const [, four = "", week = ""] = text.split(/<div class="cal hg wd-(?:narrow|wide)">/);
  return { four, week: week.slice(0, week.indexOf("Tap an empty hour")) };
}

/** What is in the grid, in the page's order, in words. */
const said = (grid: string) =>
  [...grid.matchAll(/<li class="(?:blk|bar)[^>]*>(.*?)<\/li>/gs)].map((m) => words(m[1] ?? ""));

it("is beside the month by two links, from the day picked, and writes nothing", async () => {
  const b = await busyWeek();
  const before = b.writes;
  const days = await page(b, "/?view=calendar&m=2026-10-27&day=2026-10-29");
  expect(days).toContain(
    '<a href="/?view=calendar" aria-current="true">Days</a><a href="/?view=calendar&amp;hours=2026-10-29" data-hours="/?view=calendar&amp;hours=" aria-current="false">Hours</a>',
  );
  const hours = await page(b, "/?view=calendar&hours=2026-10-29");
  expect(b.writes).toBe(before);
  expect(hours).toContain(
    '<a href="/?view=calendar&amp;m=2026-10-29&amp;day=2026-10-29" aria-current="false">Days</a>',
  );
  expect(hours).toContain('data-show="calendar" aria-current="true"');
  const mine = await page(b, "/?show=mine&view=calendar&hours=2026-10-29");
  expect(mine).toContain('href="/?show=mine&amp;view=calendar&amp;hours=2026-11-02"');
  expect(grids(mine).week).not.toContain("Lindy social");
});

it("has four days, or their week, and links to those before and after", async () => {
  const { four, week } = grids(await page(await busyWeek(), "/?view=calendar&hours=2026-10-29"));
  const names = (grid: string) =>
    [...grid.matchAll(/<a class="dy[^>]*>([^<]*)</g)].map((m) => m[1]);
  expect(names(four)).toEqual(["Thu 29 Oct", "Fri 30 Oct", "Sat 31 Oct", "Sun 1 Nov"]);
  expect(names(week)).toHaveLength(7);
  expect(names(week)[0]).toBe("Mon 26 Oct");
  expect(four).toContain(
    '<a href="/?view=calendar&amp;hours=2026-10-25" aria-label="Earlier days">‹</a><strong>Thu 29 Oct – Sun 1 Nov</strong><a href="/?view=calendar&amp;hours=2026-11-02" aria-label="Later days">›</a>',
  );
  expect(week).toContain(
    '<a href="/?view=calendar&amp;hours=2026-10-19" aria-label="Earlier week">‹</a><strong>Mon 26 Oct – Sun 1 Nov</strong><a href="/?view=calendar&amp;hours=2026-11-02" aria-label="Later week">›</a>',
  );
});

it("says each as the month does: a maybe, an option's letter, what is off, whose it is", async () => {
  const { week } = grids(await page(await busyWeek(), "/?view=calendar&hours=2026-10-27"));
  const all = said(week);
  expect(all).toContain("19:00–21:30 Cinema · maybe");
  expect(all).toContain("18:00–21:00 A Board games · you: yes");
  expect(all).toContain("17:00–18:00 Yoga (cancelled)");
  expect(all.filter((s) => s.includes("Lindy"))).toEqual([
    "20:00–22:00 Lindy social · Swing school · Clashes with Autumn holidays",
  ]);
  expect(week).toMatch(/<li class="blk opt"[^>]*><a href="\/plans\//);
  expect(week).toMatch(/<li class="blk on fc-f1 clash" [^>]* data-start="2026-10-29T19:00/);
  // Over midnight, in both days; above the hours, once, with its dates.
  expect(all).toContain("20:00 – Sat 01:30 Halloween party");
  expect(all).toContain("until 01:30 Halloween party");
  expect(all.filter((s) => s.startsWith("Autumn holidays"))).toEqual([
    "Autumn holidays · Wed 28 Oct – Fri 30 Oct",
  ]);
  expect(all).toContain("10:00 Weekend at the cottage · Sat 31 Oct · 10:00 – Sun 16:00");
  // Four at once on Thursday: two, and how many more, which the day's own page lists.
  expect(all).toContain("+2 more on Thu 29 Oct");
});

it("says its own day, time and place where another clock puts it on another day", async () => {
  const b = await busyWeek();
  const { week } = grids(await page(b, "/?view=calendar&hours=2026-10-27"));
  expect(said(week)).toContain("Call with Kim · 01:00 here, Wed 28 Oct 20:00–21:00 (New York)");
  // The month has it on its own day, by its own clock.
  const month = await page(b, "/?view=calendar");
  const rows = month.slice(month.indexOf('data-rows="2026-10-28"'));
  expect(words(rows.slice(0, rows.indexOf("</section>")))).toContain(
    "20:00–21:00 (New York time)Call with Kim",
  );
});

it("an empty hour is a link that puts it in the field; one with something in it isn't", async () => {
  const b = await busyWeek();
  const text = await page(b, "/?view=calendar&hours=2026-10-29");
  const { four } = grids(text);
  const link =
    'href="/?view=calendar&amp;hours=2026-10-29&amp;day=2026-10-30&amp;at=14:00#start-title" data-pick="2026-10-30" data-at="14:00"';
  expect(four).toContain(`${link} aria-label="Add on Fri 30 Oct, 14:00"></a>`);
  expect(four).not.toContain('data-pick="2026-10-29" data-at="10:00"');
  const tapped = await page(b, "/?view=calendar&hours=2026-10-29&day=2026-10-30&at=14:00");
  expect(tapped).toContain(`${link} aria-current="true"`);
  expect(tapped).toContain('name="day" value="2026-10-30"');
  expect(tapped).toContain('name="hours" value="2026-10-29"');
  expect(tapped).toMatch(/id="start-title"[^>]* value="14:00 "/);

  // Without a script, Add opens the form with that day and hour in it, and saves nothing.
  const { csrf } = await home(b);
  const before = b.writes;
  const form = await b.request(
    ADD_PATH,
    post({ csrf, day: "2026-10-30", m: "2026-10-29", read: "", tzid: "", title: "14:00 Tea" }),
  );
  const filled = await form.text();
  expect(b.writes).toBe(before);
  expect(filled).toContain('value="2026-10-30T14:00"');
  expect(filled).toContain('value="2026-10-30T15:00"');
});

it("Add comes back to the hours it was tapped in, or to those with its day; else to the month", async () => {
  const b = await busyWeek(false);
  const { csrf } = await home(b);
  const added = async (day: string, more: Record<string, string>) => {
    const read = `${day}|840-900|Tea`;
    const form = { csrf, day, m: "2026-10-29", read, tzid: "Europe/Prague", title: "14:00 Tea" };
    return (await b.request(ADD_PATH, post({ ...form, ...more }))).headers.get("location");
  };
  const hours = "2026-10-29";
  expect(await added("2026-10-30", { hours })).toBe("/?view=calendar&hours=2026-10-29");
  expect(await added("2026-10-30", { hours, show: "mine" })).toBe(
    "/?show=mine&view=calendar&hours=2026-10-29",
  );
  expect(await added("2026-11-20", { hours })).toBe("/?view=calendar&hours=2026-11-20");
  expect(await added("2026-10-30", { hours: "nonsense" })).toBe(
    "/?view=calendar&m=2026-10-29&day=2026-10-30#cal-day",
  );
});

it("shows the month when a link asks for hours of a day that isn't one, and no hour that isn't", async () => {
  const b = await busyWeek(false);
  for (const asked of ["2026-02-31", "x", "9999-12-31", ""])
    expect(await page(b, `/?view=calendar&hours=${asked}`)).toContain('<div class="calbox">');
  const odd = await page(b, "/?view=calendar&hours=2026-10-29&day=2026-10-29&at=%22%3E25:00");
  expect(odd).toContain('class="cal hg wd-wide"');
  expect(odd).not.toContain('aria-current="true" aria-label="Add');
  expect(odd).toMatch(/id="start-title"[^>]* autocomplete="off" \/>/);
});

it("leads back to the hours from an event opened there", () => {
  const from = (query: string) => backTo("/", `https://when.example/?view=calendar&${query}`);
  expect(from("hours=2026-10-29")).toBe("/?view=calendar&hours=2026-10-29");
  expect(from("hours=2026-10-29&day=2026-10-30&at=14:00")).toBe("/?view=calendar&hours=2026-10-29");
  expect(from("hours=nonsense")).toBe("/?view=calendar");
});
