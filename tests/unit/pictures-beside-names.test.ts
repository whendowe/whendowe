// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { stmt } from "../../src/db/port.js";
import { listParticipants } from "../../src/events/participation.js";
import { findGroupForMember, listMembers } from "../../src/people/group.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { keepAccountPicture, removeAccountPicture } from "../../src/people/picture.js";
import { findThreadForMember, threadMembers } from "../../src/plans/thread.js";
import { issueVoteLinks } from "../../src/plans/vote-link.js";
import { ASK_PATH } from "../../src/web/routes/ask.js";
import { EVENTS_PATH } from "../../src/web/routes/events.js";
import { GROUPS_PATH } from "../../src/web/routes/groups.js";
import { VOTE_PATH } from "../../src/web/routes/respond.js";
import { addAccount, browser, home, nameActive, post } from "../property/one-browser.js";

// rc68 R4 (DESIGN §10 *An account's picture*, "Where others see it"): beside a name where
// people are listed — a group's members, an event's Taking part, the answer pages' name
// stickers — a small round picture before the name. Someone without one gets nothing new.

const NOW = "2101-12-01T09:00:00.000Z";

/** `<img class="wd-namepic" …>` right before the name, as the lists draw it. */
const faceBefore = (id: string, name: string) =>
  `<img class="wd-namepic" src="/picture/${id}" alt="" />${name}`;
const anyPicture = /class="wd-namepic"/g;

it("Lea's picture is beside her name in the group, on the event and on the answer page; Mara has none", async () => {
  const b = await browser({ now: () => NOW });
  const id = async (email: string) => (await findOrCreatePerson(b.storage, email, { now: NOW })).id;
  await addAccount(b, "lea@example.org");
  await nameActive(b, "lea@example.org");
  await addAccount(b, "mara@example.org");
  await nameActive(b, "mara@example.org");
  const [mara, lea] = [await id("mara@example.org"), await id("lea@example.org")];
  const kept = await keepAccountPicture(
    b.storage,
    lea,
    { type: "image/jpeg", bytes: Uint8Array.from([1, 2, 3]) },
    { now: NOW, limit: 20 },
  );
  if (kept.kind !== "kept") throw new Error("not kept");
  const pic = kept.id;
  const csrf = async () => (await home(b)).csrf;

  // A group: Mara made it, Lea is in it.
  const group =
    (await b.request(GROUPS_PATH, post({ csrf: await csrf(), name: "Table" }))).headers
      .get("location")
      ?.split("/")
      .at(-1) ?? "";
  await b.storage.batch([
    stmt(
      "INSERT INTO group_member (group_id, person_id, role, joined_at) VALUES (?, ?, 'member', ?)",
      group,
      lea,
      NOW,
    ),
  ]);
  const membership = await findGroupForMember(b.storage, group, mara);
  if (membership === null) throw new Error("no membership");
  const members = await listMembers(b.storage, membership);
  expect(members.find((m) => m.personId === lea)?.shown.pictureId).toBe(pic);
  expect(members.find((m) => m.personId === mara)?.shown).not.toHaveProperty("pictureId");
  const groupPage = await (await b.request(`${GROUPS_PATH}/${group}`)).text();
  expect(groupPage).toContain(faceBefore(pic, "lea"));

  // An event with Lea taking part.
  const event =
    (
      await b.request(
        EVENTS_PATH,
        post({
          csrf: await csrf(),
          title: "Board games",
          location: "",
          description: "",
          start: "2101-12-20T19:00",
          end: "2101-12-20T22:00",
          tzid: "Europe/Prague",
          email: "lea@example.org",
        }),
      )
    ).headers
      .get("location")
      ?.split("/")
      .at(-1) ?? "";
  // Typed there, so her name and picture come with her answer (rc82).
  await b.storage.batch([
    stmt(
      "UPDATE event_participation SET attendance = 'going', attendance_via = 'mailed' WHERE canonical_event_id = ? AND person_id = ?",
      event,
      lea,
    ),
  ]);
  const people = await listParticipants(b.storage, event, mara);
  expect(people.find((p) => p.personId === lea)?.shown.pictureId).toBe(pic);
  const eventPage = await (await b.request(`${EVENTS_PATH}/${event}`)).text();
  const takingPart = eventPage.slice(eventPage.indexOf('id="people"'));
  expect(takingPart).toContain(faceBefore(pic, "lea"));

  // A question to Lea: her sticker under each option carries it.
  const path =
    (await b.request(ASK_PATH, post({ csrf: await csrf() }))).headers.get("location") ?? "";
  const asked = await b.request(
    path,
    post({
      csrf: await csrf(),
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
  // Typed there, so her name and picture come with her answer (rc82).
  await b.storage.batch([
    stmt(
      `INSERT INTO plan_vote (plan_id, person_id, answer, responded_at, answered_via)
       SELECT id, ?, 'yes', ?, 'mailed' FROM plan WHERE thread_id = ?`,
      lea,
      NOW,
      thread,
    ),
  ]);
  expect(
    (await threadMembers(b.storage, thread, mara)).find((m) => m.personId === lea)?.shown,
  ).toEqual({ name: "lea", email: null, pictureId: pic });
  // Lea's answer page, opened from her link: she is "you", with her picture; Mara has none.
  const access = await findThreadForMember(b.storage, thread, mara);
  if (access === null) throw new Error("no thread");
  const issued = await issueVoteLinks(b.storage, access, { now: NOW, only: lea, copy: true });
  if (issued.kind !== "issued") throw new Error(issued.kind);
  const token = issued.links.find((l) => l.personId === lea)?.token ?? "";
  const answerPath = `${VOTE_PATH}?t=${encodeURIComponent(token)}`;
  const answerPage = await (await b.request(answerPath)).text();
  const stickers = answerPage.slice(answerPage.indexOf('class="said-people"'));
  expect(stickers).toContain(`<li class="a-yes">${faceBefore(pic, "you")}<span class="vh">`);
  expect(stickers).toMatch(/<li class="a-[a-z]+">mara<span class="vh">/);

  // Removed: every list is back to the name alone, and the old address answers 404.
  await removeAccountPicture(b.storage, lea);
  for (const page of [`${GROUPS_PATH}/${group}`, `${EVENTS_PATH}/${event}`, answerPath]) {
    const text = await (await b.request(page)).text();
    expect(text.match(anyPicture) ?? [], page).toEqual([]);
  }
  expect((await b.request(`/picture/${pic}`)).status).toBe(404);
});
