// SPDX-License-Identifier: AGPL-3.0-or-later
// What somebody does on the website while the emulated phone looks on, done to the instance's
// database by the server's own functions. run.mjs runs it, from the repo root:
//   node --import tsx mobile/tests/emulator/instance.mjs saved          what they have saved, as JSON
//   node --import tsx mobile/tests/emulator/instance.mjs go             go to the one they saved
//   node --import tsx mobile/tests/emulator/instance.mjs repeat <day>   a weekly event, three times
//   node --import tsx mobile/tests/emulator/instance.mjs disconnect     disconnect their phones
//   node --import tsx mobile/tests/emulator/instance.mjs sign-out       sign them out everywhere
import { createClient } from "@libsql/client";
import { disconnectPhone, listPhones } from "../../../src/app-api/device.js";
import { stmt } from "../../../src/db/port.js";
import { sqliteStoragePort } from "../../../src/db/sqlite.js";
import { createEvent } from "../../../src/events/event.js";
import { go } from "../../../src/following/going.js";
import { SAVED } from "../../../src/following/saved.js";
import { followedEvent } from "../../../src/following/whats-on.js";
import { revokeAllSessions } from "../../../src/people/session.js";

const [what, day] = process.argv.slice(2);
const client = createClient({ url: process.env.DATABASE_URL });
const storage = sqliteStoragePort(client);
const now = new Date().toISOString();
const [person] = await storage.query(stmt("SELECT id FROM person"));
const saved = await storage.query(
  stmt("SELECT id, title, location, url FROM saved_event WHERE person_id = ?", person.id),
);
switch (what) {
  case "saved":
    console.log(
      JSON.stringify(saved.map(({ title, location, url }) => ({ title, location, url }))),
    );
    break;
  case "go": {
    const event = await followedEvent(storage, person.id, SAVED, saved[0].id, now);
    const went = await go(storage, { personId: person.id, event, now });
    if (went.kind !== "made") throw new Error(`going: ${went.kind}`);
    break;
  }
  case "repeat":
    await createEvent(storage, {
      creatorId: person.id,
      group: null,
      fields: {
        title: "Choir",
        location: null,
        description: null,
        allDay: false,
        startLocal: `${day}T19:00`,
        endLocal: `${day}T21:00`,
        tzid: "Europe/Prague",
        rrule: "FREQ=WEEKLY;COUNT=3",
      },
      now,
    });
    break;
  case "disconnect":
    for (const phone of await listPhones(storage, person.id, now))
      await disconnectPhone(storage, person.id, phone.id);
    break;
  case "sign-out":
    await revokeAllSessions(storage, person.id, now);
    break;
  default:
    throw new Error(`no such thing to do: ${what}`);
}
client.close();
