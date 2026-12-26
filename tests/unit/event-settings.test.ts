// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { createEvent } from "../../src/events/event.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { shellSignInLink } from "../../src/people/setup.js";
import { CONFIRM_PATH } from "../../src/web/routes/auth.js";
import { EVENTS_PATH } from "../../src/web/routes/events.js";
import {
  addAccount,
  type Browser,
  browser,
  home,
  nameActive,
  post,
} from "../property/one-browser.js";

// rc73 S1 (DESIGN §10 *After the first answer*, *Settings on pages of their own*): an event's
// page is for what people come to it for, and its settings are a page of their own — yours
// first, then the event's for its editors. Nobody can do more or less than before; every form
// comes back to its section there, a refused one too, with why.

const NOW = "2101-10-01T10:00:00.000Z";

/** Ann's party: Bea sees everything, Cid only that the time is taken. Eve isn't on it. */
async function setUp() {
  const ann = await browser({ now: () => NOW });
  const phones: Record<string, Browser> = {};
  for (const name of ["ann", "bea", "cid", "eve"]) {
    const b = name === "ann" ? ann : ann.another();
    await addAccount(b, `${name}@example.org`);
    await nameActive(b, `${name}@example.org`);
    phones[name] = b;
  }
  const id = async (name: string) =>
    (await findOrCreatePerson(ann.storage, `${name}@example.org`, { now: NOW })).id;
  const event = await createEvent(ann.storage, {
    creatorId: await id("ann"),
    group: null,
    fields: {
      title: "Party",
      description: "SECRET-NOTE",
      location: null,
      allDay: false,
      startLocal: "2101-11-21T20:00",
      endLocal: "2101-11-21T23:00",
      tzid: "Europe/Prague",
    },
    people: [
      { personId: await id("bea"), editTier: "view", visibility: "FULL" },
      { personId: await id("cid"), editTier: "view", visibility: "BUSY" },
    ],
    now: NOW,
  });
  const path = `${EVENTS_PATH}/${event.id}`;
  return { b: (name: string) => phones[name] ?? ann, path, settings: `${path}/settings` };
}

const text = async (b: Browser, path: string) => (await b.request(path)).text();
const send = async (b: Browser, path: string, fields: Record<string, string> = {}) =>
  b.request(path, post({ csrf: (await home(b)).csrf, ...fields }));
/** The settings page's sections, in order. */
const sections = (page: string) => [...page.matchAll(/<section id="([^"]+)">/g)].map((m) => m[1]);
const inOrder = (page: string, parts: readonly string[]) => {
  const at = parts.map((p) => page.indexOf(p));
  expect(at, parts.join(" < ")).not.toContain(-1);
  expect(at).toEqual([...at].sort((a, b) => a - b));
};

it("on a wide screen the event is beside its people; with nobody to show, one column (rc75)", async () => {
  const { b, path } = await setUp();
  const columns = '<div class="wd-two wd-roomy">';
  const ann = await text(b("ann"), path);
  // The same page in the same order: its parts are plain blocks around what was there.
  inOrder(ann, [
    "<h1>Party",
    columns,
    "<h2>Are you coming?</h2>",
    '</div><div>\n<h2 id="people">Taking part</h2>',
    "</div><div>\n<h2>Notes</h2>",
    "</div><div>\n<h2>History</h2>",
    "Leave this event</a></p></div></div>",
  ]);
  expect(await text(b("cid"), path)).not.toContain(columns);
});

it("a name on a calendar's day says what its row does: Busy, and cancelled (rc75)", async () => {
  const { b, path } = await setUp();
  const month = "/?show=mine&view=calendar&m=2101-11";
  expect(await text(b("bea"), month)).toContain('<span class="nm">20:00 Party</span>');
  const cid = await text(b("cid"), month);
  expect(cid).toContain('<span class="nm">20:00 Busy</span>');
  expect(cid).not.toContain("Party");
  await send(b("ann"), `${path}/cancel`);
  const ann = await text(b("ann"), month);
  expect(ann).toContain('<s class="nm">20:00 Party</s>');
  expect(ann).toContain(': 20:00 Party (cancelled)"');
});

it("yours first, then the event's: its editor sets everything, a guest their own", async () => {
  const { b, settings } = await setUp();
  const ann = await text(b("ann"), settings);
  expect(sections(ann)).toEqual([
    "in-my-calendar",
    "appear",
    "own-answers",
    "whos-coming",
    "bringing",
    "line",
    "verifying",
    "kept",
  ]);
  inOrder(ann, [
    "<h2>Yours</h2>",
    '<section id="own-answers">',
    "<h2>The event's</h2>",
    "These are for everyone on it.",
    '<section id="whos-coming">',
    "Delete it for everyone</a>",
  ]);
  const bea = await text(b("bea"), settings);
  expect(sections(bea)).toEqual(["in-my-calendar", "appear", "own-answers", "kept"]);
  // How long it is kept is hers to read, as before, and not to change.
  expect(bea).toContain("This event is kept for <strong>1 year</strong>");
  for (const theirs of ["/retention", "/verify", "/bringing", "/delete", "/line"])
    expect(bea, theirs).not.toContain(`${theirs}#`);
  expect(bea).not.toContain("Delete it for everyone");
  // Someone who sees only busy time sees no title here either, nor a name to appear under.
  const cid = await text(b("cid"), settings);
  expect(sections(cid)).toEqual(["in-my-calendar", "own-answers", "kept"]);
  for (const hidden of ["Party", "SECRET-NOTE"]) expect(cid).not.toContain(hidden);
});

it("the event's page asks whether you're coming, then says who is; it only links to Settings", async () => {
  const { b, path, settings } = await setUp();
  await send(b("bea"), `${path}/attendance`, { attendance: "going" });
  inOrder(await text(b("ann"), path), [
    "<h1>Party",
    "<h2>Are you coming?</h2>",
    '<h2 id="people">Taking part</h2>',
    "Add and email them a link</button>",
    "<h2>Notes</h2>",
    `<a href="${path}/edit">Edit</a>`,
    "Cancel the event</button>",
    `<a href="${settings}">Settings</a>`,
    "<h2>History</h2>",
    "Leave this event</a>",
  ]);
  inOrder(await text(b("bea"), path), [
    "<h2>Are you coming?</h2>",
    '<h2 id="people">Taking part</h2>',
    '<h2 id="bring">Bring someone</h2>',
    "<h2>Notes</h2>",
    `<a href="${settings}">Settings</a>`,
    "<h2>History</h2>",
  ]);
  for (const name of ["ann", "bea", "cid"]) {
    const page = await text(b(name), path);
    expect(page).toContain(`<a href="${settings}">Settings</a>`);
    for (const moved of [
      "/people-shown",
      "/bringing",
      "/line#",
      "/verify",
      "/retention",
      "/me",
      "/own-answers",
      "/calendar-as",
      "/in-calendar",
      "/delete",
    ])
      expect(page, `${name} ${moved}`).not.toContain(`${path}${moved}`);
  }
});

it("each form comes back to its section, saved", async () => {
  const { b, path, settings } = await setUp();
  for (const [form, fields, section] of [
    ["people-shown", { people_shown: "answered" }, "whos-coming"],
    ["bringing", { bringing: "off" }, "bringing"],
    ["line", { line: "Out" }, "line"],
    ["retention", { retain_days: "90" }, "kept"],
    ["me", { handle: "Annie" }, "appear"],
    ["own-answers", { on: "1" }, "own-answers"],
    ["calendar-as", { as: "busy", line: "" }, "in-my-calendar"],
    ["in-calendar", { in: "0" }, "in-my-calendar"],
    ["verify", {}, "verifying"],
  ] as const) {
    const res = await send(b("ann"), `${path}/${form}`, fields);
    expect(res.status, form).toBe(303);
    expect(res.headers.get("location"), form).toBe(`${settings}#${section}`);
  }
  // A return address in the form is not read.
  const elsewhere = await send(b("bea"), `${path}/in-calendar`, {
    in: "0",
    back: "https://elsewhere.example/",
    next: "/account",
  });
  expect(elsewhere.headers.get("location")).toBe(`${settings}#in-my-calendar`);
  expect(sections(await text(b("ann"), settings))).not.toContain("own-answers"); // verified now
});

it("a refused form is the settings page again, saying why in its section", async () => {
  const { b, path } = await setUp();
  for (const [form, fields, section, why] of [
    ["line", { line: "x".repeat(201) }, "line", "Keep the line to 200 characters."],
    ["bringing", { bringing: "maybe" }, "bringing", "Choose who may bring someone."],
    ["people-shown", {}, "whos-coming", "Choose who sees who's coming."],
    ["retention", { retain_days: "31" }, "kept", "Choose one of the periods."],
    ["calendar-as", { as: "maybe" }, "in-my-calendar", "Choose one."],
    ["in-calendar", { in: "maybe" }, "in-my-calendar", "Choose one."],
  ] as const) {
    const res = await send(b("ann"), `${path}/${form}`, fields);
    expect(res.status, form).toBe(400);
    const page = await res.text();
    expect(page, form).toContain("<h1>Settings</h1>");
    expect(page, form).toContain(
      `<section id="${section}"><p class="error">${why.replaceAll("'", "&#39;")}</p>`,
    );
  }
  // A guest who posts an editor's form is refused, and told at the top: no such section is hers.
  const guest = await send(b("bea"), `${path}/bringing`, { bringing: "off" });
  expect(guest.status).toBe(403);
  const page = await guest.text();
  expect(page).toContain("Only the event&#39;s editors can change this.");
  expect(sections(page)).not.toContain("bringing");
});

it("a cancelled event keeps what it offered: yours, verifying, keeping, deleting; and Restore", async () => {
  const { b, path, settings } = await setUp();
  await send(b("ann"), `${path}/cancel`);
  const page = await text(b("ann"), settings);
  expect(sections(page)).toEqual(["in-my-calendar", "appear", "own-answers", "verifying", "kept"]);
  expect(page).toContain("Delete it for everyone</a>");
  const event = await text(b("ann"), path);
  expect(event).toContain("Restore the event</button>");
  expect(event).toContain(`<a href="${path}/edit">Edit</a>`);
  expect(event).not.toContain("Are you coming?");
  // From a page drawn before it was cancelled.
  const late = await send(b("ann"), `${path}/bringing`, { bringing: "off" });
  expect(late.status).toBe(409);
  expect(await late.text()).toContain("This event can&#39;t be changed now.");
});

it("someone who can't open the event can't tell its settings are there", async () => {
  const { b, path, settings } = await setUp();
  const there = await b("eve").request(settings);
  const not = await b("eve").request(`${EVENTS_PATH}/no-such-event/settings`);
  expect([there.status, not.status]).toEqual([404, 404]);
  const id = path.slice(EVENTS_PATH.length + 1);
  const page = await there.text();
  expect(page).not.toContain("Party");
  expect(page).toContain("<h1>Not found</h1>");
  expect(await not.text()).toBe(page.replaceAll(id, "no-such-event"));
  const signedOut = await browser({ now: () => NOW });
  expect((await signedOut.request(settings)).headers.get("location")).toBe(
    `/auth/sign-in?next=${encodeURIComponent(settings)}`,
  );
  // Looking writes nothing.
  const writes = b("ann").writes;
  await b("ann").request(settings);
  expect(b("ann").writes).toBe(writes);
});

it("with no email, Only my own email says nothing of links sent to an address", async () => {
  const mailed = await setUp();
  expect(await text(mailed.b("bea"), mailed.settings)).toContain(
    "Links sent to your address, and signing in, still work.",
  );
  const silent = await browser({ now: () => NOW, noMail: true });
  await findOrCreatePerson(silent.storage, "bea@example.org", { now: NOW });
  const link = await shellSignInLink(silent.storage, "bea@example.org", { now: NOW });
  if (!link.ok) throw new Error(link.reason);
  await silent.request(CONFIRM_PATH, post({ t: link.token }));
  await nameActive(silent, "bea@example.org");
  const made = await silent.request(
    EVENTS_PATH,
    post({
      csrf: (await home(silent)).csrf,
      title: "Party",
      start: "2101-11-21T20:00",
      end: "2101-11-21T23:00",
      tzid: "Europe/Prague",
    }),
  );
  const page = await text(silent, `${made.headers.get("location") ?? ""}/settings`);
  expect(page).toContain("a link that answers as you. Signing in still works.");
  expect(page).not.toContain("Links sent to your address");
});
