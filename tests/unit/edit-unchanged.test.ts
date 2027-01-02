// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { createEvent, findEventForParticipant } from "../../src/events/event.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { EVENTS_PATH } from "../../src/web/layout.js";
import { addAccount, browser, home, post } from "../property/one-browser.js";

// An event's edit form sent back as it was changes nothing (DESIGN §11), whatever a browser does to
// the ends of its lines. An event gone to from a followed calendar has the calendar's own text, and
// a change nobody made would stop it following (rc59), which giving it an emoji mustn't (rc84).

const NOW = "2101-11-01T10:00:00.000Z";
const FIELDS = {
  title: "Swing\nsocial",
  location: "The mill\nRiver street 5",
  description: "Bring shoes.\n\nDoors at seven.",
  allDay: false,
  startLocal: "2101-11-21T18:00",
  endLocal: "2101-11-21T20:00",
  tzid: "Europe/Prague",
};

it("lines ended as a browser ends them are no change; a word more is", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const { csrf } = await home(b);
  const { id } = await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW });
  const made = await createEvent(b.storage, {
    creatorId: id,
    group: null,
    fields: FIELDS,
    now: NOW,
  });
  const event = async () => {
    const access = await findEventForParticipant(b.storage, made.id, id);
    if (access === null) throw new Error("expected to take part");
    return access;
  };
  const sent = {
    csrf,
    title: "Swingsocial",
    location: "The millRiver street 5",
    description: "Bring shoes.\r\n\r\nDoors at seven.",
    start: FIELDS.startLocal,
    end: FIELDS.endLocal,
    tzid: FIELDS.tzid,
  };
  const save = (fields: Record<string, string>) =>
    b.request(`${EVENTS_PATH}/${made.id}`, post({ ...sent, ...fields }));
  expect((await save({ revision: "1" })).status).toBe(303);
  expect((await event()).event).toMatchObject({
    ...FIELDS,
    revision: 1,
    startLocal: `${FIELDS.startLocal}:00`,
    endLocal: `${FIELDS.endLocal}:00`,
  });
  expect((await save({ revision: "1", description: `${sent.description} Late.` })).status).toBe(
    303,
  );
  expect((await event()).event).toMatchObject({ title: FIELDS.title, revision: 2 });
  // Emptied, it is emptied.
  expect((await save({ revision: "2", description: "", location: "" })).status).toBe(303);
  expect((await event()).event).toMatchObject({ description: null, location: null, revision: 3 });
});
