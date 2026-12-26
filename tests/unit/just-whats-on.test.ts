// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { EVENTS_PATH, NEW_IN_WHATS_ON } from "../../src/web/routes/events.js";
import { WHATS_ON_PATH, WHATS_ON_VIEW } from "../../src/web/routes/whats-on.js";
import { addAccount, type Browser, browser, home, post } from "../property/one-browser.js";

// One New event form (DESIGN §10 rc78): it goes in your calendar, or just in What's on as a
// maybe only you see (rc61's saved event). Which is chosen first depends on where it was opened.

const NOW = "2026-11-21T12:00:00.000Z";
const GIG = {
  title: "Gig",
  location: "Club",
  description: "Doors at seven",
  start: "2026-11-26T19:00",
  end: "2026-11-26T22:00",
  tzid: "Europe/Prague",
};
const HERE = { ...GIG, to: "whats-on" };
const LINK = `<a href="${NEW_IN_WHATS_ON}">New event</a>`;
const HIDES = ".mine-only:not(:has(:invalid)) { display: none; }";

async function signedIn(): Promise<{ b: Browser; csrf: string }> {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  return { b, csrf: (await home(b)).csrf };
}
const text = async (b: Browser, path: string) => (await b.request(path)).text();
const chosen = (page: string) => /name="to" value="([^"]+)" checked/.exec(page)?.[1];
const counts = async (b: Browser) => ({
  saved: (await b.storage.query({ sql: "SELECT id FROM saved_event", params: [] })).length,
  events: (await b.storage.query({ sql: "SELECT id FROM canonical_event", params: [] })).length,
});

it("the same link on both pages, in every view and with nothing on, opens the form its own way", async () => {
  const { b, csrf } = await signedIn();
  const views = ["", "&view=calendar", "&view=calendar&m=2026-12&day=2026-12-04", "&view=year"];
  const look = async () => {
    for (const view of views) {
      expect(await text(b, `${WHATS_ON_VIEW}${view}`), view).toContain(LINK);
      for (const yours of [`/?show=all${view}`, `/?show=mine${view}`]) {
        const page = await text(b, yours);
        expect(page, yours).toContain(`<a href="${EVENTS_PATH}/new">New event</a>`);
        expect(page, yours).not.toContain(LINK);
      }
    }
  };
  await look();
  await b.request(EVENTS_PATH, post({ csrf, ...HERE }));
  await look();
  const mine = await text(b, `${EVENTS_PATH}/new`);
  expect(chosen(mine)).toBe("calendar");
  expect(mine).toContain('<a href="/">← Your events</a>');
  expect(chosen(await text(b, `${EVENTS_PATH}/new?to=nowhere`))).toBe("calendar");
  const here = await text(b, NEW_IN_WHATS_ON);
  expect(chosen(here)).toBe("whats-on");
  expect(here).toContain(`<a href="${WHATS_ON_VIEW}">← What's on</a>`);
  // First in the form, and said there: what it can't have.
  expect(here.indexOf('name="to"')).toBeLessThan(here.indexOf('name="title"'));
  expect(here).toContain("it can&#39;t repeat or have people");
  expect(here).toContain(HIDES);
});

it("just in What's on: saved for you alone, said on its page, and Going makes it yours", async () => {
  const { b, csrf } = await signedIn();
  expect((await b.request(EVENTS_PATH, post({ csrf: "wrong", ...HERE }))).status).toBe(403);
  expect(await counts(b)).toEqual({ saved: 0, events: 0 });
  const res = await b.request(EVENTS_PATH, post({ csrf, ...HERE }));
  expect(res.status).toBe(303);
  const at = res.headers.get("location") ?? "";
  expect(at).toMatch(/^\/whats-on\/saved\?e=[0-9a-f-]{36}&saved=1$/);
  expect(await counts(b)).toEqual({ saved: 1, events: 0 });
  const sheet = await text(b, at);
  expect(sheet).toContain("<strong>Saved in What's on.</strong> Only you see it.");
  expect(sheet).toContain("Thursday 26 November · 19:00–22:00");
  for (const kept of ["Gig", "Club", "Doors at seven", "Europe/Prague"])
    expect(sheet).toContain(kept);
  const plain = at.replace("&saved=1", "");
  expect(await text(b, plain)).not.toContain('role="status"');
  expect(await text(b, WHATS_ON_VIEW)).toContain(`<a href="${plain}">Gig</a>`);
  expect(await text(b, "/?show=mine")).not.toContain(plain);
  const bob = b.another();
  await addAccount(bob, "bob@example.org");
  expect((await bob.request(at)).status).toBe(404);
  const e = new URL(at, "https://x.example").searchParams.get("e") ?? "";
  const went = await b.request(`${WHATS_ON_PATH}/saved/going`, post({ csrf, e }));
  expect(went.headers.get("location")).toMatch(/^\/events\//);
  expect(await counts(b)).toEqual({ saved: 0, events: 1 });
});

it("all day is to its last day, as in my calendar", async () => {
  const { b, csrf } = await signedIn();
  const days = { start: "2026-11-26T00:00", end: "2026-11-28T00:00", allDay: "on" };
  const res = await b.request(EVENTS_PATH, post({ csrf, ...HERE, ...days }));
  expect(await text(b, res.headers.get("location") ?? "")).toContain(
    "All day, to Saturday 28 November",
  );
});

it("in my calendar, or with no choice sent, is an event of yours as before", async () => {
  const { b, csrf } = await signedIn();
  const choices: Record<string, string>[] = [{ to: "calendar" }, {}];
  for (const to of choices) {
    const res = await b.request(
      EVENTS_PATH,
      post({ csrf, ...GIG, ...to, repeat: "FREQ=WEEKLY", pc_0: "e:bob@example.org" }),
    );
    expect(res.headers.get("location")).toMatch(/^\/events\/[0-9a-f-]+$/);
  }
  expect(await counts(b)).toEqual({ saved: 0, events: 2 });
});

it("refuses what can't be saved there, keeping what was typed and the choice", async () => {
  const { b, csrf } = await signedIn();
  for (const [wrong, says] of [
    [{ title: " " }, "Give the event a title."],
    [{ start: "2026-02-30T10:00" }, "valid date or time"],
    [{ tzid: "" }, "Choose a valid time zone."],
    [{ start: "2026-11-20T19:00", end: "2026-11-20T22:00" }, "It's over already"],
    [{ description: "x".repeat(2001) }, "at most 2000"],
  ] as const) {
    const res = await b.request(EVENTS_PATH, post({ csrf, ...HERE, ...wrong }));
    expect(res.status, says).toBe(400);
    const page = await res.text();
    expect(page.replaceAll("&#39;", "'")).toContain(says);
    expect(chosen(page)).toBe("whats-on");
    expect(page).toContain('name="location" maxlength="500" value="Club"');
  }
  expect(await counts(b)).toEqual({ saved: 0, events: 0 });
});

it("never drops what What's on can't hold: it says so, and shows it to take out", async () => {
  const { b, csrf } = await signedIn();
  for (const [extra, says] of [
    [{ repeat: "FREQ=WEEKLY" }, "can't repeat."],
    [{ email: "bob@example.org" }, "can't have people."],
    [{ verified: "on" }, "can't be verified."],
    [{ people_shown: "editors" }, "can't say who sees who's coming."],
    [
      { repeat: "FREQ=DAILY", pc_0: "e:bob@example.org", verified: "on" },
      "can't repeat, have people or be verified.",
    ],
  ] as const) {
    const res = await b.request(EVENTS_PATH, post({ csrf, ...HERE, ...extra }));
    expect(res.status, says).toBe(400);
    const page = (await res.text()).replaceAll("&#39;", "'");
    expect(page).toContain(`An event just in What's on ${says} Take that out`);
    expect(chosen(page)).toBe("whats-on");
    expect(page).not.toContain(HIDES);
  }
  expect(await counts(b)).toEqual({ saved: 0, events: 0 });
  // Nobody was made for the address either.
  const people = await b.storage.query({ sql: "SELECT id FROM person", params: [] });
  expect(people).toHaveLength(1);
});

it("a people button keeps the choice, and makes nothing", async () => {
  const { b, csrf } = await signedIn();
  const typed = { csrf, ...HERE, email: "bob@example.org", pp: "add" };
  const res = await b.request(EVENTS_PATH, post(typed));
  expect(res.status).toBe(200);
  const page = await res.text();
  expect(chosen(page)).toBe("whats-on");
  expect(page).toContain('value="e:bob@example.org"');
  expect(page).not.toContain(HIDES);
  expect(await counts(b)).toEqual({ saved: 0, events: 0 });
});
