// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { stmt } from "../../src/db/port.js";
import { createEvent } from "../../src/events/event.js";
import { listParticipants } from "../../src/events/participation.js";
import {
  createGroup,
  findGroupForMember,
  leaveGroup,
  listMembers,
  removeMember,
} from "../../src/people/group.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import {
  chooseGroupPicture,
  keepAccountPicture,
  keepGroupPicture,
} from "../../src/people/picture.js";
import { acceptPlan, agreedEvents, createPollThread } from "../../src/plans/plan.js";
import { findThreadForMember, threadMembers } from "../../src/plans/thread.js";
import { EXPORT_PATH } from "../../src/web/routes/account.js";
import { ASK_PATH } from "../../src/web/routes/ask.js";
import { EVENTS_PATH } from "../../src/web/routes/events.js";
import { GROUPS_PATH } from "../../src/web/routes/groups.js";
import {
  addAccount,
  type Browser,
  browser,
  home,
  nameActive,
  post,
} from "../property/one-browser.js";

// rc68 R5 (DESIGN §10 *A different picture in a group*): in a group's settings, "Your picture in
// this group" — the account's, one of its own, or none. The group's choice holds in its members
// and in the events and questions that belong to it; everywhere else, and in the header, the
// account's picture is shown. Leaving the group takes its picture with the membership.

const NOW = "2101-12-01T09:00:00.000Z";
const be16 = (n: number) => [(n >>> 8) & 0xff, n & 0xff];
const segment = (marker: number, data: number[]) => [
  0xff,
  marker,
  ...be16(data.length + 2),
  ...data,
];

/** A small JPEG that passes the check; `fill` makes each one different. */
function photo(fill: number): Uint8Array {
  return Uint8Array.from([
    0xff,
    0xd8,
    ...segment(0xdb, [0, ...Array.from({ length: 64 }, () => 1)]),
    ...segment(0xc0, [8, ...be16(30), ...be16(40), 1, 1, 0x11, 0]),
    ...segment(0xda, [1, 1, 0, 0, 63, 0]),
    ...Array.from({ length: 40 }, () => fill),
    0xff,
    0xd9,
  ]);
}

async function upload(b: Browser, path: string, file: Uint8Array | string) {
  const form = new FormData();
  form.set("csrf", (await home(b)).csrf);
  form.set("picture", new File([file], "photo.jpg", { type: "image/jpeg" }));
  return b.request(path, { method: "POST", body: form });
}

/** Mara and Lea, each on her own phone; two groups both are in; Lea has an account picture. */
async function setUp() {
  const mara = await browser({ now: () => NOW });
  await addAccount(mara, "mara@example.org");
  await nameActive(mara, "mara@example.org");
  const lea = mara.another();
  await addAccount(lea, "lea@example.org");
  await nameActive(lea, "lea@example.org");
  const id = async (email: string) =>
    (await findOrCreatePerson(mara.storage, email, { now: NOW })).id;
  const ids = { mara: await id("mara@example.org"), lea: await id("lea@example.org") };
  const group = async (name: string) => {
    const made = await mara.request(GROUPS_PATH, post({ csrf: (await home(mara)).csrf, name }));
    const g = made.headers.get("location")?.split("/").at(-1) ?? "";
    await mara.storage.batch([
      stmt(
        "INSERT INTO group_member (group_id, person_id, role, joined_at) VALUES (?, ?, 'member', ?)",
        g,
        ids.lea,
        NOW,
      ),
    ]);
    return g;
  };
  const groups = { table: await group("Table"), band: await group("Band") };
  const account = await keepAccountPicture(
    mara.storage,
    ids.lea,
    { type: "image/jpeg", bytes: photo(0x11) },
    { now: NOW, limit: 20 },
  );
  if (account.kind !== "kept") throw new Error("not kept");
  return { mara, lea, ids, groups, account: account.id };
}

/** The picture shown for Lea, as Mara sees her in each list. */
async function shown(f: Awaited<ReturnType<typeof setUp>>) {
  const inGroup = async (g: string) => {
    const membership = await findGroupForMember(f.mara.storage, g, f.ids.mara);
    if (membership === null) throw new Error("member");
    return (await listMembers(f.mara.storage, membership)).find((m) => m.personId === f.ids.lea)
      ?.shown.pictureId;
  };
  return { table: await inGroup(f.groups.table), band: await inGroup(f.groups.band) };
}

it("its own picture in one group, none in another; the account's everywhere else and in the header", async () => {
  const f = await setUp();
  expect(await shown(f)).toEqual({ table: f.account, band: f.account });

  // Lea uploads one for the table, and chooses none for the band.
  const at = (g: string) => `${GROUPS_PATH}/${g}/picture`;
  const res = await upload(f.lea, at(f.groups.table), photo(0x22));
  expect(res.status).toBe(303);
  expect(res.headers.get("location")).toBe(`${GROUPS_PATH}/${f.groups.table}/settings#picture`);
  const none = await f.lea.request(
    `${at(f.groups.band)}/choice`,
    post({ csrf: (await home(f.lea)).csrf, choice: "none" }),
  );
  expect(none.status).toBe(303);
  const now = await shown(f);
  expect(now.table).toMatch(/^[A-Za-z0-9_-]{22}$/);
  expect(now.table).not.toBe(f.account);
  expect(now.band).toBeUndefined();
  const table = now.table ?? "";
  expect((await f.mara.request(`/picture/${table}`)).status).toBe(200);

  // Her settings there say which she chose, with the upload for another.
  const page = await (await f.lea.request(`${GROUPS_PATH}/${f.groups.table}/settings`)).text();
  expect(page).toContain("<h3>Your picture in this group</h3>");
  expect(page).toMatch(/value="own" checked \/> <img class="wd-namepic" src="\/picture\//);
  expect(page).toContain("Another picture for this group");
  const bandPage = await (await f.lea.request(`${GROUPS_PATH}/${f.groups.band}/settings`)).text();
  expect(bandPage).toContain('value="none" checked');
  expect(bandPage).not.toContain('value="own"');

  // The group's events and questions follow it; one of no group shows the account's.
  const event = async (group: string | null) => {
    const made = await f.mara.request(
      EVENTS_PATH,
      post({
        csrf: (await home(f.mara)).csrf,
        title: "Board games",
        location: "",
        description: "",
        start: "2101-12-20T19:00",
        end: "2101-12-20T22:00",
        tzid: "Europe/Prague",
        email: "lea@example.org",
      }),
    );
    const e = made.headers.get("location")?.split("/").at(-1) ?? "";
    await f.mara.storage.batch([
      stmt("UPDATE canonical_event SET group_id = ? WHERE id = ?", group, e),
      // Typed here, so her picture comes with her answer (rc82).
      stmt(
        "UPDATE event_participation SET attendance = 'going', attendance_via = 'mailed' WHERE canonical_event_id = ? AND person_id = ?",
        e,
        f.ids.lea,
      ),
    ]);
    return (await listParticipants(f.mara.storage, e, f.ids.mara)).find(
      (p) => p.personId === f.ids.lea,
    )?.shown.pictureId;
  };
  expect(await event(f.groups.table)).toBe(table);
  expect(await event(f.groups.band)).toBeUndefined();
  expect(await event(null)).toBe(f.account);

  const path =
    (await f.mara.request(ASK_PATH, post({ csrf: (await home(f.mara)).csrf }))).headers.get(
      "location",
    ) ?? "";
  const asked = await f.mara.request(
    path,
    post({
      csrf: (await home(f.mara)).csrf,
      title: "Pizza",
      tzid: "Europe/Prague",
      o0e0day: "2101-12-17",
      o0e0from: "19:00",
      o0e0to: "21:00",
      new_from: "19:00",
      new_hours: "2",
      email: "lea@example.org",
      act: "ask",
    }),
  );
  const thread = asked.headers.get("location")?.split("/").at(-1) ?? "";
  // Typed there, so her picture comes with her answer (rc82).
  await f.mara.storage.batch([
    stmt(
      `INSERT INTO plan_vote (plan_id, person_id, answer, responded_at, answered_via)
       SELECT id, ?, 'yes', ?, 'mailed' FROM plan WHERE thread_id = ?`,
      f.ids.lea,
      NOW,
      thread,
    ),
  ]);
  const inThread = async (group: string | null) => {
    await f.mara.storage.batch([
      stmt("UPDATE plan_thread SET group_id = ? WHERE id = ?", group, thread),
    ]);
    if ((await findThreadForMember(f.mara.storage, thread, f.ids.mara)) === null) throw new Error();
    return (await threadMembers(f.mara.storage, thread, f.ids.mara)).find(
      (m) => m.personId === f.ids.lea,
    )?.shown.pictureId;
  };
  expect(await inThread(f.groups.table)).toBe(table);
  expect(await inThread(f.groups.band)).toBeUndefined();
  expect(await inThread(null)).toBe(f.account);

  // The header says which account is in use: the account's picture, on the group's page too.
  const header = /<summary>([\s\S]*?)<\/summary>/.exec(bandPage)?.[1] ?? "";
  expect(header).toContain(`/picture/${f.account}`);

  // The export says what she chose in each.
  const exported = JSON.parse(await (await f.lea.request(EXPORT_PATH)).text());
  const here = Object.fromEntries(
    exported.groups.map((g: { name: string; your_picture_here: string }) => [
      g.name,
      g.your_picture_here.slice(0, 23),
    ]),
  );
  expect(here).toEqual({ Table: "data:image/jpeg;base64,", Band: "none" });

  // Back to the account's picture: the table's own goes, and its address answers 404.
  await f.lea.request(
    `${at(f.groups.table)}/choice`,
    post({ csrf: (await home(f.lea)).csrf, choice: "account" }),
  );
  expect((await shown(f)).table).toBe(f.account);
  expect((await f.mara.request(`/picture/${table}`)).status).toBe(404);
});

it("an upload anywhere else, refused or from outside the group, changes nothing", async () => {
  const f = await setUp();
  const at = `${GROUPS_PATH}/${f.groups.table}/picture`;
  const count = async () =>
    (await f.mara.storage.query({ sql: "SELECT count(*) AS n FROM picture", params: [] }))[0]?.n;
  expect(await count()).toBe(1);

  for (const [file, status, says] of [
    ["", 400, "Choose a photo to upload first."],
    ["<svg/>", 400, "isn't a JPEG, PNG or WebP"],
    [new Uint8Array(600 * 1024), 413, "larger than 512 KB"],
  ] as const) {
    const res = await upload(f.lea, at, file);
    expect(res.status).toBe(status);
    const page = await res.text();
    const error = /<p class="error">([^<]*)<\/p>/.exec(page)?.[1] ?? "";
    expect(error.replaceAll("&#39;", "'")).toContain(says);
    expect(page).toContain("<h3>Your picture in this group</h3>");
  }

  // Someone not in the group: the group isn't there for them.
  const cat = f.mara.another();
  await addAccount(cat, "cat@example.org");
  expect((await upload(cat, at, photo(0x33))).status).toBe(404);
  const choice = await cat.request(
    `${at}/choice`,
    post({ csrf: (await home(cat)).csrf, choice: "none" }),
  );
  expect(choice.status).toBe(404);
  // Without the form's token.
  const form = new FormData();
  form.set("csrf", "not-the-token");
  form.set("picture", new File([photo(0x44)], "photo.jpg"));
  expect((await f.lea.request(at, { method: "POST", body: form })).status).toBeGreaterThanOrEqual(
    400,
  );
  // Not one of the three.
  const odd = await f.lea.request(
    `${at}/choice`,
    post({ csrf: (await home(f.lea)).csrf, choice: "someone else's" }),
  );
  expect(odd.status).toBe(400);
  expect(await count()).toBe(1);
});

it("counts toward the account's pictures; leaving the group takes its picture", async () => {
  const f = await setUp();
  const limit = 2;
  const keep = (g: string, fill: number) =>
    keepGroupPicture(
      f.mara.storage,
      f.ids.lea,
      g,
      { type: "image/jpeg", bytes: photo(fill) },
      {
        now: NOW,
        limit,
      },
    );
  // The account's own and the table's make two: the band's would be a third.
  const table = await keep(f.groups.table, 0x22);
  expect(table.kind).toBe("kept");
  expect((await keep(f.groups.band, 0x33)).kind).toBe("full");
  // Replacing the table's needs no free place.
  expect((await keep(f.groups.table, 0x44)).kind).toBe("kept");

  // A new one there clears "No picture here".
  await f.mara.storage.batch([
    stmt(
      "UPDATE group_member SET no_picture = 1 WHERE group_id = ? AND person_id = ?",
      f.groups.table,
      f.ids.lea,
    ),
  ]);
  const again = await keep(f.groups.table, 0x55);
  if (again.kind !== "kept") throw new Error("full");
  expect((await shown(f)).table).toBe(again.id);

  const membership = await findGroupForMember(f.mara.storage, f.groups.table, f.ids.lea);
  if (membership === null) throw new Error("member");
  await leaveGroup(f.mara.storage, membership, f.ids.lea, NOW);
  expect((await f.mara.request(`/picture/${again.id}`)).status).toBe(404);
  expect((await f.mara.request(`/picture/${f.account}`)).status).toBe(200);
});

it.each([
  "leaving",
  "being removed",
])("after %s, whoever was shown without their account's picture stays without it on what they're still on", async (how) => {
  const { storage } = await browser({ now: () => NOW });
  const id = async (name: string) =>
    (await findOrCreatePerson(storage, `${name}@example.org`, { now: NOW })).id;
  const picture = { type: "image/jpeg", bytes: Uint8Array.from([1, 2, 3]) } as const;
  const keep = { now: NOW, limit: 20 };
  const mara = await id("mara");
  const group = await createGroup(storage, { name: "Table", creatorId: mara, now: NOW });
  const people = { account: await id("ann"), none: await id("lea"), own: await id("petra") };
  const accounts = new Map<string, string>();
  for (const [choice, personId] of Object.entries(people)) {
    await storage.batch([
      stmt(
        "INSERT INTO group_member (group_id, person_id, role, joined_at) VALUES (?, ?, 'member', ?)",
        group.id,
        personId,
        NOW,
      ),
    ]);
    const kept = await keepAccountPicture(storage, personId, picture, keep);
    if (kept.kind !== "kept") throw new Error("not kept");
    accounts.set(personId, kept.id);
    if (choice === "none") await chooseGroupPicture(storage, personId, group.id, "none");
    if (choice === "own") await keepGroupPicture(storage, personId, group.id, picture, keep);
  }
  const maras = await findGroupForMember(storage, group.id, mara);
  if (maras === null) throw new Error("no membership");
  const fields = { title: "Pizza", description: null, location: null, allDay: true, tzid: null };
  const day = { startLocal: "2101-12-20", endLocal: "2101-12-21" };
  const event = await createEvent(storage, {
    creatorId: mara,
    group: maras,
    fields: { ...fields, ...day },
    now: NOW,
  });
  const { threadId, planIds } = await createPollThread(storage, {
    creatorId: mara,
    group: maras,
    fields,
    candidates: [day],
    people: [],
    now: NOW,
  });
  const thread = async () => {
    const access = await findThreadForMember(storage, threadId, mara);
    if (access === null) throw new Error("not in it");
    return access;
  };
  for (const personId of Object.values(people)) {
    const theirs = await findGroupForMember(storage, group.id, personId);
    if (theirs === null) throw new Error("no membership");
    if (how === "leaving") await leaveGroup(storage, theirs, personId, NOW);
    else {
      const removal = { groupId: group.id, organizerId: mara, personId, now: NOW };
      expect(await removeMember(storage, removal)).toBe(true);
    }
  }
  // The question is decided after they left: its event shows them as the question did.
  const planId = planIds[0] ?? "";
  expect((await acceptPlan(storage, await thread(), { planId, now: NOW })).kind).toBe("accepted");
  const decided =
    (await agreedEvents(storage, await thread())).find((e) => e.planId === planId)?.eventId ?? "";
  for (const shown of [
    await listParticipants(storage, event.id, mara),
    (await thread()).members,
    await listParticipants(storage, decided, mara),
  ]) {
    const pictureOf = (personId: string) =>
      shown.find((m) => m.personId === personId)?.shown.pictureId ?? null;
    expect(pictureOf(people.account)).toBe(accounts.get(people.account));
    expect(pictureOf(people.none)).toBeNull();
    expect(pictureOf(people.own)).toBeNull();
  }
});
