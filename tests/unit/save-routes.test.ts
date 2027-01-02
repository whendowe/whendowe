// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { createEvent } from "../../src/events/event.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { eventOf, formOf, SAVE_PATH } from "../../src/web/routes/save.js";
import { listPath, WHATS_ON_PATH, WHATS_ON_VIEW } from "../../src/web/routes/whats-on.js";
import { addAccount, type Browser, browser, home, post, written } from "../property/one-browser.js";

// Saving an event from a page (DESIGN §10 rc61): GET /save draws what the bookmarklet read as a
// form, changing nothing; its POST saves it to What's on. What was read is somebody else's page:
// never refused, never trusted, and escaped wherever it is drawn.

const NOW = "2026-11-21T12:00:00.000Z"; // a Saturday; What's on reaches through 31 December

const form = (query: Record<string, string>) => formOf((k) => query[k]);
const times = (query: Record<string, string>) => {
  const { day, from, to, last, tzid } = form(query);
  return { day, from, to, last, tzid };
};
const PRAGUE = { tz: "Europe/Prague" };

it("reads an instant in the browser's zone, and a wall clock as it is", () => {
  const evening = {
    day: "2026-11-26",
    from: "19:00",
    to: "22:00",
    last: "",
    tzid: "Europe/Prague",
  };
  expect(
    times({ start: "2026-11-26T18:00:00Z", end: "2026-11-26T21:00:00.000Z", ...PRAGUE }),
  ).toEqual(evening);
  expect(
    times({ start: "2026-11-26T13:00:00-05:00", end: "2026-11-26T16:00-0500", ...PRAGUE }),
  ).toEqual(evening);
  expect(times({ start: "2026-11-26T19:00", end: "2026-11-26T22:00:00", ...PRAGUE })).toEqual(
    evening,
  );
  // No zone, or none we know: an instant is in UTC, and the form says so.
  for (const tz of ["", "Mars/Base"])
    expect(times({ start: "2026-11-26T18:00:00Z", tz })).toEqual({
      day: "2026-11-26",
      from: "18:00",
      to: "20:00",
      last: "",
      tzid: "UTC",
    });
});

it("a start with no end after it is two hours; past midnight is the next day; longer says its last day", () => {
  const start = "2026-11-26T19:00";
  for (const end of ["", "2026-11-26T19:00", "2026-11-25T23:00", "2026-11-26", "soon"])
    expect(times({ start, end, ...PRAGUE })).toMatchObject({
      from: "19:00",
      to: "21:00",
      last: "",
    });
  const late = { start: "2026-11-26T23:00", ...PRAGUE };
  expect(times(late)).toMatchObject({ day: "2026-11-26", to: "01:00", last: "" });
  expect(eventOf(form(late)).endLocal).toBe("2026-11-27T01:00");
  const weekend = { start, end: "2026-11-28T14:00", ...PRAGUE };
  expect(times(weekend)).toMatchObject({ from: "19:00", to: "14:00", last: "2026-11-28" });
  expect(eventOf(form(weekend)).endLocal).toBe("2026-11-28T14:00");
  // A day and an hour on: the same clock time would read as the same day, so it is said.
  const day = { start, end: "2026-11-27T20:00", ...PRAGUE };
  expect(eventOf(form(day)).endLocal).toBe("2026-11-27T20:00");
  // An empty To at the POST is two hours too.
  expect(eventOf({ ...form({ start, ...PRAGUE }), to: "" }).endLocal).toBe("2026-11-26T21:00");
});

it("a date with no time is all day, to its last day; no time at all is left to fill in", () => {
  expect(times({ start: "2026-11-26", ...PRAGUE })).toMatchObject({ from: "", to: "", last: "" });
  expect(eventOf(form({ start: "2026-11-26" }))).toMatchObject({
    allDay: true,
    startLocal: "2026-11-26",
    endLocal: "2026-11-27",
    tzid: null,
  });
  expect(eventOf(form({ start: "2026-11-26", end: "2026-11-28" })).endLocal).toBe("2026-11-29");
  expect(form({ title: "A page", url: "https://x.example/" })).toEqual({
    title: "A page",
    emoji: "",
    day: "",
    from: "",
    to: "",
    last: "",
    tzid: "",
    location: "",
    description: "",
    url: "https://x.example/",
  });
});

it("cuts what is too long, and leaves out what can't be read", () => {
  const f = form({
    title: "t".repeat(5000),
    place: "p".repeat(5000),
    about: "a".repeat(5000),
    url: `https://x.example/${"u".repeat(5000)}`,
  });
  expect([f.title, f.location, f.description, f.url].map((s) => s.length)).toEqual([
    200, 500, 1000, 0,
  ]);
  for (const start of [
    "2026-02-30",
    "2026-13-01T10:00",
    "2026-11-26T25:00",
    "9999-12-31T23:59:00Z",
    "0000-01-01",
    "+275760-09-13T00:00:00Z",
    "20261126",
    "tomorrow",
    "9".repeat(10_000),
  ])
    expect(times({ start, ...PRAGUE }), start.slice(0, 40)).toMatchObject({ day: "", from: "" });
  for (const url of ["javascript:alert(1)", "data:text/html,x", "//x.example", "x.example"])
    expect(form({ url }).url).toBe("");
});

async function signedIn(): Promise<{ b: Browser; csrf: string }> {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  return { b, csrf: (await home(b)).csrf };
}

const count = async (b: Browser) =>
  (await b.storage.query({ sql: "SELECT id FROM saved_event", params: [] })).length;

const HOSTILE = {
  title: `Gig</title><script>alert("t")</script>`,
  description: `</textarea><img src=x onerror=alert(1)>`,
  location: `"><b>hall</b>`,
  url: `https://x.example/"><script>alert(2)</script>`,
};
const GIG = {
  title: "Gig",
  day: "2026-11-26",
  from: "19:00",
  to: "22:00",
  last: "",
  tzid: "Europe/Prague",
  location: "Club",
  description: "Doors at seven",
  url: "https://www.venue.example/gig",
};

it("GET draws the form and writes nothing; it isn't kept, and sends no referrer", async () => {
  const { b, csrf } = await signedIn();
  const before = b.writes;
  const query = new URLSearchParams({
    title: HOSTILE.title,
    start: "2026-11-26T18:00:00Z",
    tz: "Europe/Prague",
    place: HOSTILE.location,
    about: HOSTILE.description,
    url: HOSTILE.url,
  });
  const res = await b.request(`${SAVE_PATH}?${query}`);
  expect(res.status).toBe(200);
  expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  expect(res.headers.get("cache-control")).toBe("no-store");
  const text = await res.text();
  expect(b.writes).toBe(before);
  expect(text).toContain(`name="csrf" value="${csrf}"`);
  expect(text).toContain('name="day" required value="2026-11-26"');
  expect(text).toContain('name="from" value="19:00"');
  expect(text).toContain('name="to" value="21:00"');
  expect(text).not.toContain("<script>alert");
  expect(text).not.toContain("<img src=x");
  expect(text).not.toContain("<b>hall</b>");
  // Nothing at all is an empty form, and so is junk.
  expect((await b.request(SAVE_PATH)).status).toBe(200);
  expect((await b.request(`${SAVE_PATH}?start=%00%ff&title=%F0%9F&tz=..`)).status).toBe(200);
});

it("signed out, it asks you to sign in and press the bookmarklet again, holding nothing", async () => {
  const b = await browser({ now: () => NOW });
  const res = await b.request(`${SAVE_PATH}?title=Secret+gig&start=2026-11-26`);
  expect(res.status).toBe(200);
  expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  const text = await res.text();
  expect(text).toContain("press <strong>Add to WhenDoWe</strong> again");
  expect(text).not.toContain("Secret gig");
  const refused = await b.request(SAVE_PATH, post({ csrf: "x", ...GIG }));
  expect(refused.status).toBe(303);
  expect(await count(b)).toBe(0);
});

it("saves with the CSRF token only, to its sheet and What's on; again updates it", async () => {
  const { b, csrf } = await signedIn();
  expect((await b.request(SAVE_PATH, post({ csrf: "wrong", ...GIG }))).status).toBe(403);
  expect(await count(b)).toBe(0);
  const res = await b.request(SAVE_PATH, post({ csrf, ...GIG }));
  expect(res.status).toBe(303);
  const at = res.headers.get("location") ?? "";
  expect(at).toMatch(/^\/whats-on\/saved\?e=[0-9a-f-]{36}$/);
  const sheet = await (await b.request(at)).text();
  expect(sheet).toContain("Thursday 26 November · 19:00–22:00");
  expect(sheet).toContain("Saved · from venue.example. It isn't an event of yours");
  expect(sheet).toContain('<a href="https://www.venue.example/gig" rel="noreferrer noopener">');
  for (const list of ["/", WHATS_ON_VIEW, "/?view=calendar"]) {
    const text = await (await b.request(list)).text();
    expect(text, list).toContain(`<a href="${at}">Gig</a>`);
    expect(text, list).toContain("· Saved · from venue.example");
    expect(text, list).toContain('class="on fc-saved"');
  }
  expect(await (await b.request("/?show=mine")).text()).not.toContain(at);
  const again = await b.request(SAVE_PATH, post({ csrf, ...GIG, title: "Gig, indoors" }));
  expect(again.headers.get("location")).toBe(at);
  expect(await count(b)).toBe(1);
});

it("refuses what can't be an event, keeping what was typed", async () => {
  const { b, csrf } = await signedIn();
  for (const [wrong, says] of [
    [{ title: " " }, "Give the event a title."],
    [{ day: "2026-02-30" }, "valid date or time"],
    [{ from: "99:99" }, "valid date or time"],
    [{ to: "7pm" }, "valid date or time"],
    [{ tzid: "" }, "Choose a valid time zone."],
    [{ day: "2026-11-20" }, "It&#39;s over already"],
    [{ description: "x".repeat(2001) }, "at most 2000"],
  ] as const) {
    const res = await b.request(SAVE_PATH, post({ csrf, ...GIG, ...wrong }));
    expect(res.status, says).toBe(400);
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    const text = await res.text();
    expect(text).toContain(says);
    expect(text).toContain('name="location" maxlength="500" value="Club"');
  }
  expect(await count(b)).toBe(0);
});

it("escapes a hostile page wherever it is drawn, and keeps no script as its link", async () => {
  const { b, csrf } = await signedIn();
  const at = async (url: string) =>
    (await b.request(SAVE_PATH, post({ csrf, ...GIG, ...HOSTILE, url }))).headers.get("location") ??
    "";
  const sheet = await at(HOSTILE.url);
  for (const path of [sheet, "/", WHATS_ON_VIEW]) {
    const text = await (await b.request(path)).text();
    expect(text, path).toContain("&lt;script&gt;");
    expect(text, path).not.toContain("<script>alert");
    expect(text, path).not.toContain("<img src=x");
    expect(text, path).not.toContain("<b>hall</b>");
  }
  const noLink = await (await b.request(await at("javascript:alert(3)"))).text();
  expect(noLink).not.toContain("javascript:");
});

/** From the first month after the days (rc76), and what is before it. */
const further = (text: string) => {
  const at = text.indexOf('<h2 class="day later">');
  return at < 0
    ? { before: text, ahead: "" }
    : { before: text.slice(0, at), ahead: text.slice(at) };
};

it("past What's on's days, it is under its month's line (rc76), and in the calendar of that month", async () => {
  const { b, csrf } = await signedIn();
  const save = async (title: string, over: Partial<typeof GIG>) =>
    (await b.request(SAVE_PATH, post({ csrf, ...GIG, title, ...over }))).headers.get("location") ??
    "";
  const text = async (path: string) => written(await (await b.request(path)).text());
  const [march, january] = [
    await save("Spring ball", { day: "2027-03-04" }),
    await save("New year swim", { day: "2027-01-01", from: "", to: "" }),
  ];
  // Nothing is within reach, and nobody follows a calendar: they are shown all the same.
  const alone = further(await text(WHATS_ON_VIEW));
  expect(alone.before).toContain("follow and the events you saved, when you're free");
  expect(alone.before).toContain(
    `<p class="muted" data-none>Nothing on when you're free from now to the end of December.</p>`,
  );
  expect(alone.before).not.toContain("/whats-on/saved?e=");
  expect(alone.ahead.indexOf(january)).toBeGreaterThan(0);
  expect(alone.ahead.indexOf(january)).toBeLessThan(alone.ahead.indexOf(march));
  expect(alone.ahead).toContain('<span class="when">Fri 1 Jan · All day</span>');
  expect(alone.ahead).toContain('<span class="when">Thu 4 Mar · 19:00–22:00</span>');
  expect(alone.ahead).toContain(`<a href="${march}">Spring ball</a>`);
  expect(alone.ahead).toContain("· Saved · from venue.example");
  expect(alone.ahead).toContain(
    '<a href="/?show=on&amp;m=2027-01">January 2027 · 1 event</a></h2>',
  );
  expect(alone.ahead).toContain('<a href="/?show=on&amp;m=2027-03">March 2027 · 1 event</a></h2>');

  // The last evening within reach is on its day, not ahead; the rest stay after it.
  const eve = await save("Eve", { day: "2026-12-31" });
  const both = further(await text(WHATS_ON_VIEW));
  expect(both.before).toContain(eve);
  expect(both.before).not.toContain(march);
  expect(both.ahead).not.toContain(eve);
  expect(both.ahead).toContain(march);
  // A list of their own: outside what the page's script counts, and hidden with the list.
  const at = both.before.lastIndexOf("<div data-view=");
  expect(both.before.slice(at)).toBe('<div data-view="list">');
  const now = further(await text(`${WHATS_ON_VIEW}&view=calendar`));
  expect(now.before).not.toContain(march);
  expect(now.before.slice(now.before.lastIndexOf("<div data-view="))).toBe(
    '<div data-view="list" hidden>',
  );
  const calendar = await text(`${WHATS_ON_VIEW}&view=calendar&m=2027-03`);
  expect(calendar.slice(calendar.indexOf('data-view="calendar"'))).toContain(march);
  // Nor in Mine, nor among what people you know are going to; home has it by month (rc76).
  for (const path of ["/?show=mine", `${WHATS_ON_VIEW}&known=1`])
    expect(await text(path), path).not.toContain(march);
});

it("one ahead says what it clashes with, and is never counted as left out (rc76)", async () => {
  const { b, csrf } = await signedIn();
  const ann = await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW });
  await createEvent(b.storage, {
    creatorId: ann.id,
    group: null,
    fields: {
      title: "Dinner",
      description: null,
      location: null,
      allDay: false,
      startLocal: "2027-03-04T20:00",
      endLocal: "2027-03-04T21:00",
      tzid: "Europe/Prague",
    },
    now: NOW,
  });
  await b.request(SAVE_PATH, post({ csrf, ...GIG }));
  await b.request(SAVE_PATH, post({ csrf, ...GIG, day: "2027-03-04", title: "Spring ball" }));
  const text = await (await b.request(WHATS_ON_VIEW)).text();
  expect(text).toContain('<p data-clash-toggle="0" hidden>');
  expect(further(text).ahead).toContain("Spring ball");
  expect(further(text).ahead).toContain("Clashes with Dinner");
});

it("with nothing saved, What's on says nothing of it", async () => {
  const { b } = await signedIn();
  const text = await (await b.request(WHATS_ON_VIEW)).text();
  expect(text).not.toContain("you saved");
  expect(further(text).ahead).toBe("");
});

it("nobody else finds it: not its sheet, nor Remove; and Remove takes the CSRF token", async () => {
  const { b, csrf } = await signedIn();
  const at = (await b.request(SAVE_PATH, post({ csrf, ...GIG }))).headers.get("location") ?? "";
  const id = at.split("e=")[1] ?? "";
  const bob = b.another();
  await addAccount(bob, "bob@example.org");
  const theirs = (await home(bob)).csrf;
  expect((await bob.request(at)).status).toBe(404);
  expect(await (await bob.request("/")).text()).not.toContain("Gig");
  const remove = `${WHATS_ON_PATH}/saved/remove`;
  await bob.request(remove, post({ csrf: theirs, e: id }));
  expect(await count(b)).toBe(1);
  expect((await b.request(remove, post({ csrf: theirs, e: id }))).status).toBe(403);
  expect(await count(b)).toBe(1);
  const res = await b.request(remove, post({ csrf, e: id }));
  expect(res.headers.get("location")).toBe(WHATS_ON_VIEW);
  expect(await count(b)).toBe(0);
  expect((await b.request(at)).status).toBe(404);
});

/** Ann has saved the gig: its id and sheet. */
async function saved(over: Partial<typeof GIG> = {}) {
  const { b, csrf } = await signedIn();
  const res = await b.request(SAVE_PATH, post({ csrf, ...GIG, ...over }));
  const sheet = res.headers.get("location") ?? "";
  return { b, csrf, sheet, id: sheet.split("e=")[1] ?? "" };
}

it("Going from a row makes it yours, with Undo; from What's on or its sheet, to your event", async () => {
  const { b, csrf, sheet, id } = await saved();
  const going = `${WHATS_ON_PATH}/saved/going`;
  expect(await (await b.request("/")).text()).toContain(`action="${going}"`);
  expect(await (await b.request(sheet)).text()).toContain(`action="${going}"`);
  expect((await b.request(going, post({ csrf: "wrong", e: id, from: "all" }))).status).toBe(403);
  expect(await count(b)).toBe(1);

  const row = await b.request(going, post({ csrf, e: id, from: "all" }));
  const at = row.headers.get("location") ?? "";
  expect(at).toMatch(/^\/\?went=[0-9a-f-]{36}#went$/);
  expect(await count(b)).toBe(0);
  const list = await (await b.request(at.replace("#went", ""))).text();
  expect(list).toContain("You're going to Gig ·");
  expect(list).toContain(`action="${WHATS_ON_PATH}/saved/undo"`);
  expect(list).not.toContain(sheet);

  // A second tap, and the old sheet, say it's yours already.
  const eventId = at.slice("/?went=".length, -"#went".length);
  for (const res of [
    await b.request(going, post({ csrf, e: id, from: "all" })),
    await b.request(sheet),
  ]) {
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("It's yours already");
    expect(text).toContain(`<a href="/events/${eventId}">your event</a>`);
  }

  await b.request(`${WHATS_ON_PATH}/saved/undo`, post({ csrf, e: id, from: "all" }));
  expect(await count(b)).toBe(1);
  // It has left What's on, where its row would have said so: to your event instead.
  const again = await (await b.request(WHATS_ON_VIEW)).text();
  const next = /saved\?e=([0-9a-f-]{36})/.exec(again)?.[1] ?? "";
  const on = await b.request(going, post({ csrf, e: next, from: "on" }));
  expect(on.headers.get("location")).toMatch(/^\/events\/[0-9a-f-]{36}$/);
});

it("nobody else can go to it, undo it or invite to it", async () => {
  const { b, csrf, id } = await saved();
  const bob = b.another();
  await addAccount(bob, "bob@example.org");
  const theirs = (await home(bob)).csrf;
  for (const what of ["going", "invite"]) {
    const res = await bob.request(
      `${WHATS_ON_PATH}/saved/${what}`,
      post({ csrf: theirs, e: id, from: "all", act: "more" }),
    );
    expect(res.status, what).toBe(404);
  }
  expect((await bob.request(`${WHATS_ON_PATH}/saved/invite?e=${id}`)).status).toBe(404);
  expect(await count(b)).toBe(1);
  await b.request(`${WHATS_ON_PATH}/saved/going`, post({ csrf, e: id }));
  const undo = await bob.request(
    `${WHATS_ON_PATH}/saved/undo`,
    post({ csrf: theirs, e: id, from: "all" }),
  );
  expect(undo.headers.get("location")).toBe(listPath("all"));
  expect(
    await b.storage.query({ sql: "SELECT title FROM canonical_event", params: [] }),
  ).toHaveLength(1);
});

it("Invite people starts an Ask with its time, title, place and link, and keeps it saved", async () => {
  const { b, csrf, sheet, id } = await saved();
  const invite = `${WHATS_ON_PATH}/saved/invite`;
  expect(await (await b.request(sheet)).text()).toContain(`action="${invite}"`);
  const step = await (await b.request(`${invite}?e=${id}&from=all`)).text();
  expect(step).toContain("Who's coming?");
  expect(step).toContain("https://www.venue.example/gig");
  const res = await b.request(invite, post({ csrf, e: id, act: "more" }));
  expect(res.headers.get("location")).toMatch(/^\/ask\/[0-9a-f-]{36}$/);
  const ask = await (await b.request(res.headers.get("location") ?? "")).text();
  for (const has of [
    "Gig",
    "Club",
    "https://www.venue.example/gig",
    "2026-11-26",
    "19:00",
    "22:00",
  ])
    expect(ask).toContain(has);
  expect(await count(b)).toBe(1);
});

it("one further ahead has the same buttons; Going opens it as your event", async () => {
  const { b, csrf, id } = await saved({ day: "2027-03-04" });
  const text = await (await b.request(WHATS_ON_VIEW)).text();
  const { ahead } = further(text);
  expect(ahead).toContain(`action="${WHATS_ON_PATH}/saved/going"`);
  expect(ahead).toContain(`action="${WHATS_ON_PATH}/saved/invite"`);
  const res = await b.request(`${WHATS_ON_PATH}/saved/going`, post({ csrf, e: id, from: "on" }));
  expect(res.headers.get("location")).toMatch(/^\/events\/[0-9a-f-]{36}$/);
  expect(further(await (await b.request(WHATS_ON_VIEW)).text()).ahead).toBe("");
});
