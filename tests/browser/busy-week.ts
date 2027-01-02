// SPDX-License-Identifier: AGPL-3.0-or-later
import { createEvent, findEventForParticipant, setCancelled } from "../../src/events/event.js";
import { SIGNED_IN, setAttendance } from "../../src/events/response.js";
import type { PublicGet } from "../../src/following/fetch.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { createPollThread } from "../../src/plans/plan.js";
import { FOLLOWING_PATH } from "../../src/web/routes/following.js";
import { addAccount, type Browser, browser, home, post } from "../property/one-browser.js";

// Ann's week (DESIGN §10 rc79, *Hours, beside the month*), for the unit tests of its hours and the
// pictures of them: what overlaps, two and more at once; over midnight; above the hours; a maybe, an
// option, a cancelled one, one from a calendar; and a call on New York's clock.

export const NOW = "2026-10-27T08:00:00.000Z"; // a Tuesday

const FEED = [
  "BEGIN:VCALENDAR",
  "X-WR-CALNAME:Swing school",
  "X-WR-TIMEZONE:Europe/Prague",
  "BEGIN:VEVENT",
  "UID:social",
  "DTSTART:20261029T190000Z",
  "DTEND:20261029T210000Z",
  "SUMMARY:Lindy social",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

const serving: PublicGet = async () => ({
  status: 200,
  header: () => null,
  body: {
    getReader: () => {
      const chunks = [new TextEncoder().encode(FEED)];
      return {
        read: async () => {
          const value = chunks.shift();
          return value === undefined ? { done: true } : { done: false, value };
        },
        cancel: async () => {},
      };
    },
  },
});

/** An empty account, or Ann's with her week in it. */
export async function busyWeek(full = true): Promise<Browser> {
  const b = await browser({ now: () => NOW, publicGet: serving });
  await addAccount(b, "ann@example.org");
  if (!full) return b;
  const { csrf } = await home(b);
  await b.request(
    FOLLOWING_PATH,
    post({ csrf, link: "https://club.example/swing.ics", for: "me" }),
  );
  const idOf = async (address: string) =>
    (await findOrCreatePerson(b.storage, address, { now: NOW })).id;
  const [ann, bob] = [await idOf("ann@example.org"), await idOf("bob@example.org")];
  const mine = async (title: string, startLocal: string, endLocal: string, tzid?: string) => {
    const allDay = startLocal.length === 10;
    const { id } = await createEvent(b.storage, {
      creatorId: ann,
      group: null,
      fields: {
        title,
        description: null,
        location: null,
        allDay,
        startLocal,
        endLocal,
        tzid: allDay ? null : (tzid ?? "Europe/Prague"),
      },
      now: NOW,
    });
    const access = await findEventForParticipant(b.storage, id, ann);
    if (access === null) throw new Error("not hers");
    return access;
  };
  await mine("Planning", "2026-10-26T09:30", "2026-10-26T11:00");
  await mine("Lunch with Bea", "2026-10-26T12:00", "2026-10-26T13:00");
  await mine("Writing the report", "2026-10-28T09:00", "2026-10-28T13:00");
  await mine("Call the plumber", "2026-10-28T10:00", "2026-10-28T10:15");
  await mine("Stand-up", "2026-10-29T09:00", "2026-10-29T09:30");
  await mine("Workshop", "2026-10-29T09:15", "2026-10-29T12:00");
  await mine("Dentist", "2026-10-29T10:00", "2026-10-29T11:00");
  await mine("Parcel", "2026-10-29T10:30", "2026-10-29T11:30");
  await mine("Courier", "2026-10-29T10:45", "2026-10-29T11:15");
  await mine("Pottery", "2026-10-29T18:00", "2026-10-29T20:00");
  await mine("Halloween party", "2026-10-30T20:00", "2026-10-31T01:30");
  // 20:00 on Wednesday there is 01:00 on Thursday here: New York is five hours behind that week.
  await mine("Call with Kim", "2026-10-28T20:00", "2026-10-28T21:00", "America/New_York");
  await mine("Autumn holidays", "2026-10-28", "2026-10-31");
  await mine("Weekend at the cottage", "2026-10-31T10:00", "2026-11-01T16:00");
  const cinema = await mine("Cinema", "2026-10-27T19:00", "2026-10-27T21:30");
  await setAttendance(b.storage, cinema, {
    attendance: "maybe",
    now: NOW,
    arrival: SIGNED_IN,
  });
  const yoga = await mine("Yoga", "2026-10-27T17:00", "2026-10-27T18:00");
  await setCancelled(b.storage, yoga, { cancelled: true, now: NOW });
  await createPollThread(b.storage, {
    creatorId: ann,
    group: null,
    fields: {
      title: "Board games",
      description: null,
      location: null,
      allDay: false,
      tzid: "Europe/Prague",
    },
    candidates: [
      { startLocal: "2026-10-28T18:00", endLocal: "2026-10-28T21:00" },
      { startLocal: "2026-10-30T19:00", endLocal: "2026-10-30T22:00" },
    ],
    people: [bob],
    now: NOW,
  });
  return b;
}
