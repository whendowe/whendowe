// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { stmt } from "../../src/db/port.js";
import { go } from "../../src/following/going.js";
import { followedEvent } from "../../src/following/whats-on.js";
import { createGroup } from "../../src/people/group.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { exportPerson } from "../../src/privacy/export.js";
import { EVENTS_PATH } from "../../src/web/routes/events.js";
import { WHATS_ON_VIEW } from "../../src/web/routes/whats-on.js";
import {
  addAccount,
  type Browser,
  browser,
  home,
  nameActive,
  post,
} from "../property/one-browser.js";

// rc70 T4 (DESIGN §10 *Who reads your answer*): With people I know, a filter in What's on — rows
// where someone whose answer you may read is going, still in order of time; and your export
// lists whom you told, never who told you.

const NOW = "2101-10-01T10:00:00.000Z";
const CAL = "0190a000-0000-7000-8000-00000000ca03";

/** A dance school both follow, with a social Ann goes to and tells about, and a tango night. */
async function setUp() {
  const ann = await browser({ now: () => NOW });
  const phones: Record<string, Browser> = {};
  for (const name of ["ann", "bea"]) {
    const b = name === "ann" ? ann : ann.another();
    await addAccount(b, `${name}@example.org`);
    await nameActive(b, `${name}@example.org`);
    phones[name] = b;
  }
  const id = async (name: string) =>
    (await findOrCreatePerson(ann.storage, `${name}@example.org`, { now: NOW })).id;
  const ids = { ann: await id("ann"), bea: await id("bea") };
  const group = await createGroup(ann.storage, { name: "Dancers", creatorId: ids.ann, now: NOW });
  const event = (uid: string, title: string, day: string) =>
    stmt(
      `INSERT INTO followed_event (calendar_id, uid, title, location, description, url, start_local, end_local, tzid, all_day, status)
       VALUES (?, ?, ?, NULL, NULL, NULL, ?, ?, 'Europe/Prague', 0, 'confirmed')`,
      CAL,
      uid,
      title,
      `${day}T20:00:00`,
      `${day}T23:00:00`,
    );
  await ann.storage.batch([
    stmt(
      "INSERT INTO group_member (group_id, person_id, role, joined_at) VALUES (?, ?, 'member', ?)",
      group.id,
      ids.bea,
      NOW,
    ),
    stmt(
      "INSERT INTO followed_calendar (id, url, name, created_at) VALUES (?, 'https://dance.example/c3.ics', 'Dance school', ?)",
      CAL,
      NOW,
    ),
    ...[ids.ann, ids.bea].map((personId, i) =>
      stmt(
        "INSERT INTO calendar_follow (id, calendar_id, person_id, group_id, name, colour, created_at) VALUES (?, ?, ?, NULL, NULL, 'f1', ?)",
        `follow-k${i}`,
        CAL,
        personId,
        NOW,
      ),
    ),
    event("tango@dance.example", "Tango night", "2101-10-02"),
    event("blues@dance.example", "Blues social", "2101-10-03"),
  ]);
  const e = await followedEvent(ann.storage, ids.ann, CAL, "blues@dance.example", NOW);
  if (e === null) throw new Error("followed");
  const made = await go(ann.storage, { personId: ids.ann, event: e, now: NOW });
  if (made.kind !== "made") throw new Error(made.kind);
  const annB = phones.ann ?? ann;
  const readers: readonly Record<string, string>[] = [{ person: ids.bea }, { group: group.id }];
  for (const fields of readers) {
    await annB.request(
      `${EVENTS_PATH}/${made.eventId}/tell`,
      post({ csrf: (await home(annB)).csrf, ...fields }),
    );
  }
  return { b: (name: string) => phones[name] ?? ann, ann, ids };
}

const listed = (page: string) =>
  ["Tango night", "Blues social"].filter((t) => page.includes(`>${t}</a>`));

it("With people I know keeps the rows someone she may read is going to, and says so", async () => {
  const { b } = await setUp();
  const all = await (await b("bea").request(WHATS_ON_VIEW)).text();
  expect(listed(all)).toEqual(["Tango night", "Blues social"]);
  expect(all).toContain(
    `<p class="filters"><strong>Everything</strong> · <a href="${WHATS_ON_VIEW}&amp;known=1">With people I know</a></p>`,
  );
  const known = await (await b("bea").request(`${WHATS_ON_VIEW}&known=1`)).text();
  expect(listed(known)).toEqual(["Blues social"]);
  expect(known).toContain("<strong>With people I know</strong>");
  // Ann told nobody she's going to the tango, and nobody told Ann: for her, nothing is left.
  const annKnown = await (await b("ann").request(`${WHATS_ON_VIEW}&known=1`)).text();
  expect(listed(annKnown)).toEqual([]);
  expect(annKnown).toContain("Nobody whose answer you may read is going");
});

it("the export lists whom you told, never who told you", async () => {
  const { ann, ids } = await setUp();
  const mine = await exportPerson(ann.storage, ids.ann, NOW);
  const told = mine.events.flatMap((e) => e.you_told);
  expect(told).toEqual([{ person: "bea" }, { group: "Dancers" }]);
  const hers = JSON.stringify(await exportPerson(ann.storage, ids.bea, NOW));
  expect(hers).not.toContain("you_told");
  expect(hers).not.toContain("Blues social");
});
