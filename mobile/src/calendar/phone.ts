// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  CalendarAccessLevel,
  createCalendar,
  EntityTypes,
  ExpoCalendar,
  getCalendarPermissions,
  requestCalendarPermissions,
} from "expo-calendar";
import { type Entry, entriesOf } from "./entries";

// The WhenDoWe calendar on the phone (DESIGN §10 rc74), and the only file that touches the
// phone's calendars. Android's permission covers every calendar there; the rule is that the app
// reads and writes only the one it made, found by the id it kept. So expo-calendar's functions
// that take in more than one calendar (`listEvents`, which with no ids lists them all, and
// `getCalendars`) are never imported: tests/unit/phone.test.ts holds this file to that.

export const CALENDAR_TITLE = "WhenDoWe";
/** The colour of an action on the website (layout.ts --accent), as its light pages have it. */
const COLOR = "#c23a1f";

/** The app making the calendar: a test build beside the real one has a calendar of its own. */
export interface Maker {
  readonly id: string;
  readonly name: string;
}

export type Permission = "granted" | "can-ask" | "refused";

export async function permission(): Promise<Permission> {
  const now = await getCalendarPermissions();
  return now.granted ? "granted" : now.canAskAgain ? "can-ask" : "refused";
}

export async function askPermission(): Promise<Permission> {
  const now = await requestCalendarPermissions();
  return now.granted ? "granted" : now.canAskAgain ? "can-ask" : "refused";
}

/**
 * Make it, under Android's local account: it stays on this phone and is copied nowhere. OWNER is
 * the access that lets other apps offer it when they add an event.
 */
export async function makeCalendar(maker: Maker): Promise<string> {
  const made = await createCalendar({
    title: CALENDAR_TITLE,
    name: maker.id,
    color: COLOR,
    entityType: EntityTypes.EVENT,
    source: { name: maker.name, isLocalAccount: true, type: "LOCAL" },
    ownerAccount: maker.name,
    accessLevel: CalendarAccessLevel.OWNER,
    isVisible: true,
    isSynced: true,
  });
  return made.id;
}

/** The calendar of that id, if it is there and is the one this app made: Android reuses ids. */
async function own(id: string, maker: Maker): Promise<ExpoCalendar | null> {
  let found: ExpoCalendar;
  try {
    found = await ExpoCalendar.get(id);
  } catch (error) {
    // expo-calendar 58 answers null for an id that isn't there, and trips over it with a
    // TypeError. Anything else is a calendar that can't be read now, which is not one that is gone.
    if (error instanceof TypeError) return null;
    throw error;
  }
  const ours =
    found.name === maker.id &&
    found.source.isLocalAccount === true &&
    found.source.name === maker.name;
  return ours ? found : null;
}

const YEAR_MS = 365 * 86_400_000;

export type Look =
  | { readonly kind: "gone" }
  /** Unticked in a calendar app. Android then lists nothing in it, which doesn't mean it's empty. */
  | { readonly kind: "hidden" }
  | { readonly kind: "there"; readonly entries: readonly Entry[] };

/** What is in it, from a year back to five years ahead. */
export async function look(id: string, maker: Maker, now: Date): Promise<Look> {
  const calendar = await own(id, maker);
  if (calendar === null) return { kind: "gone" };
  if (calendar.isVisible === false) return { kind: "hidden" };
  const listed = await calendar.listEvents(
    new Date(now.getTime() - YEAR_MS),
    new Date(now.getTime() + 5 * YEAR_MS),
  );
  const entries = entriesOf(
    listed.map((e) => ({
      id: e.id,
      title: e.title,
      location: e.location,
      notes: e.notes,
      startDate: e.startDate,
      endDate: e.endDate,
      allDay: e.allDay,
    })),
  );
  return { kind: "there", entries };
}

/** Remove it with everything in it. Nothing to do when it is gone already. */
export async function removeCalendar(id: string, maker: Maker): Promise<void> {
  await (await own(id, maker))?.delete();
}
