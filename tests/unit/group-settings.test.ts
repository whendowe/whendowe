// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { createTokenCipher } from "../../src/crypto/tokens.js";
import { createGroup, findGroupForMember } from "../../src/people/group.js";
import { acceptInvite, createInvite } from "../../src/people/invite.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { shellSignInLink } from "../../src/people/setup.js";
import { CONFIRM_PATH, SWITCH_PATH } from "../../src/web/routes/auth.js";
import { GROUPS_PATH } from "../../src/web/routes/groups.js";
import {
  addAccount,
  type Browser,
  browser,
  home,
  nameActive,
  post,
} from "../property/one-browser.js";

// rc73 S2 (DESIGN §10 *After the first answer*, *Settings on pages of their own*): a group's
// page is for its events, its people and inviting, and its settings are a page of their own —
// yours first, then the group's. Nobody can do more or less than before; every form comes back
// to its section there, a refused one too, with why.

const NOW = "2101-10-01T10:00:00.000Z";
const KEY = `${"A".repeat(43)}=`;

/** Ann's group, with Bea in it. Eve isn't. */
async function setUp() {
  const feedCipher = await createTokenCipher([{ id: 1, material: KEY }], 1);
  const ann = await browser({ now: () => NOW, feedCipher });
  const bea = ann.another();
  const eve = ann.another();
  for (const [b, email] of [
    [ann, "ann@example.org"],
    [bea, "bea@example.org"],
    [eve, "eve@example.org"],
  ] as const) {
    await addAccount(b, email);
    await nameActive(b, email);
  }
  const annId = (await findOrCreatePerson(ann.storage, "ann@example.org", { now: NOW })).id;
  const { id } = await createGroup(ann.storage, { name: "Table", creatorId: annId, now: NOW });
  const membership = await findGroupForMember(ann.storage, id, annId);
  if (membership === null) throw new Error("membership");
  const invite = await createInvite(ann.storage, membership, {
    email: "bea@example.org",
    invitedBy: annId,
    editTier: "view",
    visibility: "FULL",
    now: NOW,
  });
  if (!invite.ok) throw new Error(invite.reason);
  await acceptInvite(ann.storage, invite.token, NOW);
  const path = `${GROUPS_PATH}/${id}`;
  return { ann, bea, eve, id, path, settings: `${path}/settings` };
}

const text = async (b: Browser, path: string) => (await b.request(path)).text();
const send = async (b: Browser, path: string, fields: Record<string, string> = {}) =>
  b.request(path, post({ csrf: (await home(b)).csrf, ...fields }));
/** An upload to the group's picture, as the settings page's form sends it. */
async function upload(b: Browser, path: string, bytes: number) {
  const form = new FormData();
  form.set("csrf", (await home(b)).csrf);
  form.set("picture", new File([new Uint8Array(bytes)], "photo.jpg", { type: "image/jpeg" }));
  return b.request(`${path}/picture`, { method: "POST", body: form });
}
/** The settings page's sections, in order. */
const sections = (page: string) => [...page.matchAll(/<section id="([^"]+)">/g)].map((m) => m[1]);
/** Where a page's forms post to, without the header's. */
const posts = (page: string, path: string) =>
  [...page.matchAll(/action="([^"]+)"/g)]
    .map((m) => m[1] ?? "")
    .filter((a) => a.startsWith(path))
    .map((a) => a.slice(path.length));
const inOrder = (page: string, parts: readonly string[]) => {
  const at = parts.map((p) => page.indexOf(p));
  expect(at, parts.join(" < ")).not.toContain(-1);
  expect(at).toEqual([...at].sort((a, b) => a - b));
};
const SECTIONS = [
  "picture",
  "feed",
  "in-my-calendar",
  "appear",
  "own-answers",
  "emoji",
  "shared",
  "verifying",
  "kept",
];
const MINE = [
  "/picture/choice#picture",
  "/picture#picture",
  "/feed#feed",
  "/calendar-as#in-my-calendar",
  "/me",
  "/own-answers#own-answers",
];

it("yours first, then the group's: its organizer sets everything, a member their own", async () => {
  const { ann, bea, path, settings } = await setUp();
  const asAnn = await text(ann, settings);
  expect(sections(asAnn)).toEqual(SECTIONS);
  inOrder(asAnn, [
    "<h2>Yours</h2>",
    '<section id="own-answers">',
    "<h2>The group's</h2>",
    "These are for everyone in it.",
    '<section id="shared">',
  ]);
  expect(posts(asAnn, path)).toEqual([
    ...MINE,
    "/emoji#emoji",
    "/shared#shared",
    "/verified#verifying",
    "/retention#kept",
  ]);
  // Bea reads what is set for everyone, as she did on the group's page, and changes only hers.
  const asBea = await text(bea, settings);
  // rc84: nobody has given the group an emoji, so there is none to read.
  expect(sections(asBea)).toEqual(SECTIONS.filter((s) => s !== "emoji"));
  expect(posts(asBea, path)).toEqual(MINE);
  expect(asBea).toContain("These are for everyone in it. Its organizers set them.");
  expect(asBea).toContain("Nobody outside the group can see its calendar.");
  expect(asBea).toContain("New events in this group aren't verified");
  expect(asBea).toContain("Events made in this group are kept for <strong>1 year</strong>");
});

it("the group's page has its events, people and inviting, and only links to Settings", async () => {
  const { ann, bea, path, settings } = await setUp();
  const asAnn = await text(ann, path);
  inOrder(asAnn, [
    "<h1>Table</h1>",
    "<h2>Events with these people</h2>",
    "<h2>People</h2>",
    "<h2>Invite people</h2>",
    `<a href="${settings}">Settings</a>`,
    "Leave this group</a>",
  ]);
  expect(posts(asAnn, path)).toEqual(["/invites"]);
  const asBea = await text(bea, path);
  inOrder(asBea, ["<h2>People</h2>", `<a href="${settings}">Settings</a>`, "Leave this group</a>"]);
  expect(asBea).not.toContain("Invite people");
  expect(posts(asBea, path)).toEqual([]);
});

it("each form comes back to its section, saved; a return address in the form is not read", async () => {
  const { ann, bea, path, settings } = await setUp();
  for (const [form, fields, section] of [
    ["picture/choice", { choice: "none" }, "picture"],
    ["feed", {}, "feed"],
    ["calendar-as", { as: "busy", line: "" }, "in-my-calendar"],
    ["me", { handle: "Annie" }, "appear"],
    ["own-answers", { on: "1" }, "own-answers"],
    ["shared", { label: "Grandparents", tier: "BUSY" }, "shared"],
    ["verified", { on: "1" }, "verifying"],
    ["retention", { retain_days: "90" }, "kept"],
  ] as const) {
    const res = await send(ann, `${path}/${form}`, fields);
    expect(res.status, form).toBe(303);
    expect(res.headers.get("location"), form).toBe(`${settings}#${section}`);
  }
  const saved = await text(ann, settings);
  for (const now of [
    'value="none" checked',
    'value="busy" checked',
    "You appear here as <strong>Annie</strong>",
    "<strong>Grandparents</strong> · busy only",
    "kept for <strong>3 months</strong>",
  ])
    expect(saved).toContain(now);
  const elsewhere = await send(bea, `${path}/own-answers`, {
    on: "1",
    back: "https://elsewhere.example/",
    next: "/account",
  });
  expect(elsewhere.headers.get("location")).toBe(`${settings}#own-answers`);
});

it("a refused form is the settings page again, saying why in its section", async () => {
  const { ann, bea, path } = await setUp();
  const says = async (res: Response, status: number, section: string, why: string) => {
    expect(res.status, why).toBe(status);
    const page = await res.text();
    expect(page, why).toContain("<h1>Settings</h1>");
    expect(page, why).toContain(
      `<section id="${section}"><p class="error">${why.replaceAll("'", "&#39;")}</p>`,
    );
  };
  for (const [form, fields, section, why] of [
    ["picture/choice", { choice: "maybe" }, "picture", "Choose one of the three."],
    ["calendar-as", { as: "maybe" }, "in-my-calendar", "Choose one."],
    [
      "calendar-as",
      { as: "line", line: "x".repeat(201) },
      "in-my-calendar",
      "Keep your line to 200 characters.",
    ],
    ["retention", { retain_days: "31" }, "kept", "Choose one of the periods."],
  ] as const)
    await says(await send(ann, `${path}/${form}`, fields), 400, section, why);
  await says(
    await send(ann, `${path}/shared`, { label: " ", tier: "BUSY" }),
    409,
    "shared",
    "Say who the link is for, in up to 40 characters, and what it shows.",
  );
  await says(
    await send(ann, `${path}/shared/stop`, { link: "nope" }),
    409,
    "shared",
    "That link isn't this group's.",
  );
  const large = await upload(ann, path, 600 * 1024);
  expect(large.status).toBe(413);
  expect(await large.text()).toMatch(
    /<section id="picture"><p class="error">[^<]*larger than 512 KB/,
  );
  // A member who posts an organizer's form changes nothing.
  for (const [form, fields, section, why] of [
    ["verified", { on: "1" }, "verifying", "Only the group's organizers can change this."],
    ["retention", { retain_days: "30" }, "kept", "Only the group's organizers can change this."],
    [
      "shared",
      { label: "Mine", tier: "BUSY" },
      "shared",
      "Only the group's organizers share its calendar.",
    ],
  ] as const)
    await says(await send(bea, `${path}/${form}`, fields), 403, section, why);
  const after = await text(ann, path.concat("/settings"));
  expect(after).toContain("kept for <strong>1 year</strong>");
  expect(after).toContain("Nobody outside the group can see its calendar.");
});

it("someone not in the group can't tell its settings are there", async () => {
  const { ann, eve, id, path, settings } = await setUp();
  const there = await eve.request(settings);
  const not = await eve.request(`${GROUPS_PATH}/no-such-group/settings`);
  expect([there.status, not.status]).toEqual([404, 404]);
  const page = await there.text();
  expect(page).toContain("<h1>Not found</h1>");
  expect(page).not.toContain("Table");
  expect(await not.text()).toBe(page.replaceAll(id, "no-such-group"));
  // As for the group's page: another account here that is in it is offered.
  await addAccount(ann, "cat@example.org");
  expect((await ann.request(settings)).status).toBe(404);
  expect(await text(ann, settings)).toContain("This is visible to ann@example.org");
  const h = await home(ann);
  const back = h.others.find((o) => o.email === "ann@example.org")?.sessionId ?? "";
  await ann.request(SWITCH_PATH, post({ csrf: h.csrf, session: back, back: "/" }));

  const signedOut = await browser({ now: () => NOW });
  expect((await signedOut.request(settings)).headers.get("location")).toBe(
    `/auth/sign-in?next=${encodeURIComponent(settings)}`,
  );
  // Looking writes nothing.
  const writes = ann.writes;
  expect((await ann.request(settings)).status).toBe(200);
  expect((await ann.request(path)).status).toBe(200);
  expect(ann.writes).toBe(writes);
});

it("with no email, Only my own email says nothing of links sent to an address", async () => {
  const b = await browser({ now: () => NOW, noMail: true });
  await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW });
  const link = await shellSignInLink(b.storage, "ann@example.org", { now: NOW });
  if (!link.ok) throw new Error(link.reason);
  await b.request(CONFIRM_PATH, post({ t: link.token }));
  await nameActive(b, "ann@example.org");
  const made = await b.request(GROUPS_PATH, post({ csrf: (await home(b)).csrf, name: "Table" }));
  const page = await text(b, `${made.headers.get("location") ?? ""}/settings`);
  expect(page).toContain("a link that answers as you. Signing in still works.");
  expect(page).not.toContain("Links sent to your address");
});
