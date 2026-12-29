// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { createEvent } from "../../src/events/event.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { EVENTS_PATH } from "../../src/web/routes/events.js";
import { addAccount, browser } from "../property/one-browser.js";

// Editing or cancelling an event that repeats changes every date (DESIGN §10 rc13), and says so
// beside the button that does it. One that doesn't repeat says nothing of dates.

const NOW = "2101-11-01T10:00:00.000Z";

it("Save, Propose and Cancel say they change every date, of an event that repeats alone", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const ann = await findOrCreatePerson(b.storage, "ann@example.org", { now: NOW });
  const zed = await findOrCreatePerson(b.storage, "zed@example.org", { now: NOW });
  const make = (rrule: string | null, by = ann.id, people: { personId: string }[] = []) =>
    createEvent(b.storage, {
      creatorId: by,
      group: null,
      fields: {
        title: "Class",
        description: null,
        location: null,
        allDay: false,
        startLocal: "2101-11-02T19:00",
        endLocal: "2101-11-02T21:00",
        tzid: "Europe/Prague",
        rrule,
      },
      people: people.map((p) => ({ ...p, editTier: "propose", visibility: "FULL" })),
      now: NOW,
    });
  const text = async (path: string) => (await b.request(`${EVENTS_PATH}/${path}`)).text();
  const weekly = (await make("FREQ=WEEKLY", ann.id, [{ personId: zed.id }])).id;
  const once = (await make(null)).id;
  const proposed = (await make("FREQ=WEEKLY", zed.id, [{ personId: ann.id }])).id;

  expect(await text(weekly)).toContain(
    '<button type="submit">Cancel the event</button> <span class="muted">Cancels every date.</span>',
  );
  expect(await text(`${weekly}/edit`)).toContain(
    '<button type="submit">Save</button> <span class="muted">Changes every date.</span>',
  );
  expect(await text(`${proposed}/edit`)).toContain(
    '<button type="submit">Propose this change</button> <span class="muted">Changes every date.</span>',
  );
  for (const path of [once, `${once}/edit`]) expect(await text(path)).not.toContain("every date");
});
