// SPDX-License-Identifier: AGPL-3.0-or-later
import { readdirSync, readFileSync } from "node:fs";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { addedIn, entriesOf, whenOf } from "../../src/calendar/entries";
import {
  changeEntry,
  look,
  makeCalendar,
  makeEntry,
  removeCalendar,
  removeEntry,
} from "../../src/calendar/phone";
import type { Details } from "../../src/sync/convert";
import { newMemory } from "../../src/sync/memory";

// The app reads and writes only the calendar it made (DESIGN §10 rc74). The phone here has other
// people's calendars too, and notes every one that is listed or deleted.

interface FakeCalendar {
  id: string;
  name: string;
  isVisible: boolean;
  source: { name: string; isLocalAccount: boolean };
  details: Record<string, unknown>;
}
const phone = vi.hoisted(() => ({
  calendars: new Map<string, unknown>(),
  listed: [] as string[],
  deleted: [] as string[],
  events: [] as unknown[],
  /** Events by id, of every calendar on the phone. */
  byId: new Map<string, object>(),
  touched: [] as string[],
  broken: false,
}));

// Only what phone.ts may use is here, so importing anything more would fail.
vi.mock("expo-calendar", () => {
  const withMethods = (c: FakeCalendar) => ({
    ...c,
    listEvents: async () => {
      phone.listed.push(c.id);
      return phone.events;
    },
    createEvent: async (details: object) => {
      const id = String(100 + phone.byId.size);
      phone.byId.set(id, { ...details, id, calendarId: c.id });
      return { id };
    },
    delete: async () => {
      phone.deleted.push(c.id);
      phone.calendars.delete(c.id);
    },
  });
  return {
    AlarmMethod: { ALERT: "alert" },
    CalendarAccessLevel: { OWNER: "owner" },
    EntityTypes: { EVENT: "event" },
    getCalendarPermissions: async () => ({ granted: true, canAskAgain: true }),
    requestCalendarPermissions: async () => ({ granted: true, canAskAgain: true }),
    createCalendar: async (details: Omit<FakeCalendar, "id" | "details">) => {
      const id = String(phone.calendars.size + 1);
      const made = withMethods({ ...details, id, details });
      phone.calendars.set(id, made);
      return made;
    },
    ExpoCalendar: {
      get: async (id: string) => {
        if (phone.broken) throw new Error("Calendar permission is needed");
        // As expo-calendar 58 does with the null it is given.
        return Object.setPrototypeOf(phone.calendars.get(id) ?? null, Object.prototype);
      },
    },
    ExpoCalendarEvent: {
      get: async (id: string) => {
        const event = Object.setPrototypeOf(phone.byId.get(id) ?? null, Object.prototype);
        return {
          ...event,
          update: async (details: object) => {
            phone.touched.push(id);
            phone.byId.set(id, { ...event, ...details });
          },
          delete: async () => {
            phone.touched.push(id);
            phone.byId.delete(id);
          },
        };
      },
    },
  };
});

const ME = { id: "org.whendowe.app.dev", name: "WhenDoWe Test" };
const NOW = new Date("2026-12-24T12:00:00Z");
const HOLIDAYS = {
  id: "1",
  name: "holidays",
  isVisible: true,
  source: { name: "someone@example.org", isLocalAccount: false },
};

beforeEach(() => {
  phone.calendars.clear();
  phone.calendars.set("1", { ...HOLIDAYS });
  phone.listed = [];
  phone.deleted = [];
  phone.events = [];
  phone.byId.clear();
  phone.touched = [];
  phone.broken = false;
});

describe("the phone's calendar", () => {
  test("is made on the phone's local account, where other apps can write to it and see it", async () => {
    const id = await makeCalendar(ME);
    expect(phone.calendars.get(id)).toMatchObject({
      title: "WhenDoWe",
      accessLevel: "owner",
      isVisible: true,
      isSynced: true,
      source: { isLocalAccount: true, name: "WhenDoWe Test" },
    });
  });

  test("is read by its id, and no other calendar is", async () => {
    const id = await makeCalendar(ME);
    phone.events = [{ id: "9", title: "Concert", startDate: NOW, endDate: NOW, allDay: false }];
    expect(await look(id, ME, NOW)).toMatchObject({
      kind: "there",
      entries: [{ title: "Concert" }],
    });
    expect(phone.listed).toEqual([id]);
  });

  test("an id that is another calendar's now is neither read nor deleted", async () => {
    expect(await look("1", ME, NOW)).toEqual({ kind: "gone" });
    await removeCalendar("1", ME);
    expect(phone.listed).toEqual([]);
    expect(phone.deleted).toEqual([]);
  });

  test("the test build's is not the real one's", async () => {
    const id = await makeCalendar(ME);
    expect(await look(id, { id: "org.whendowe.app", name: "WhenDoWe" }, NOW)).toEqual({
      kind: "gone",
    });
  });

  test("gone, hidden and unreadable are told apart", async () => {
    expect(await look("404", ME, NOW)).toEqual({ kind: "gone" });
    const id = await makeCalendar(ME);
    phone.broken = true;
    await expect(look(id, ME, NOW)).rejects.toThrow("permission");
    phone.broken = false;
    const made = phone.calendars.get(id);
    phone.calendars.set(id, { ...(typeof made === "object" ? made : {}), isVisible: false });
    expect(await look(id, ME, NOW)).toEqual({ kind: "hidden" });
    expect(phone.listed).toEqual([]);
  });

  const details: Details = {
    title: "Dinner",
    place: "",
    notes: "https://a.example/events/e1",
    allDay: false,
    start: NOW.getTime(),
    end: NOW.getTime() + 3_600_000,
    zone: "Europe/Prague",
  };

  test("an entry is made, found again by its id outside the listed years, changed and removed", async () => {
    const id = await makeCalendar(ME);
    const entry = await makeEntry(id, ME, details, null, null);
    const at = { startDate: new Date(details.start), endDate: new Date(details.end) };
    expect(phone.byId.get(entry)).toMatchObject({
      title: "Dinner",
      ...at,
      timeZone: "Europe/Prague",
    });
    const seen = await look(id, ME, NOW, [entry, "404"]);
    expect(seen).toEqual({ kind: "there", entries: [{ ...details, id: entry, repeats: false }] });
    await changeEntry(id, entry, { ...details, allDay: true, zone: null, title: "Lunch" }, "leave");
    expect(phone.byId.get(entry)).toMatchObject({ title: "Lunch", allDay: true, timeZone: "UTC" });
    await removeEntry(id, entry);
    expect(phone.byId.size).toBe(0);
  });

  test("a reminder is written on an entry, left as it is, taken away, or taken over (rc79 E3)", async () => {
    const id = await makeCalendar(ME);
    const rings = (entry: string) => Reflect.get(phone.byId.get(entry) ?? {}, "alarms");
    const hour = [{ relativeOffset: -60, method: "alert" }];
    const entry = await makeEntry(id, ME, details, 60, null);
    expect(rings(entry)).toEqual(hour);
    await changeEntry(id, entry, { ...details, title: "Lunch" }, "leave");
    expect(phone.byId.get(entry)).toMatchObject({ title: "Lunch", alarms: hour });
    await changeEntry(id, entry, details, null);
    expect(rings(entry)).toEqual([]);

    // What somebody set on what they added goes on to the event's own entry, unless one is set for all.
    const added = { id: "50", calendarId: id, title: "Dentist", startDate: NOW, endDate: NOW };
    phone.byId.set("50", { ...added, alarms: [{ relativeOffset: -120, method: "default" }] });
    expect(rings(await makeEntry(id, ME, details, "leave", "50"))).toEqual([
      { relativeOffset: -120, method: "alert" },
    ]);
    expect(rings(await makeEntry(id, ME, details, 60, "50"))).toEqual(hour);
    // Never those of an event in another calendar.
    phone.byId.set("50", { ...added, calendarId: "1", alarms: hour });
    expect(rings(await makeEntry(id, ME, details, "leave", "50"))).toEqual([]);
  });

  test("an event in another calendar is not read, changed or removed by its id", async () => {
    const id = await makeCalendar(ME);
    phone.byId.set("5", {
      id: "5",
      calendarId: "1",
      title: "Private",
      startDate: NOW,
      endDate: NOW,
    });
    expect(await look(id, ME, NOW, ["5"])).toEqual({ kind: "there", entries: [] });
    await expect(changeEntry(id, "5", details, 60)).rejects.toThrow("gone");
    await removeEntry(id, "5");
    expect(phone.touched).toEqual([]);
  });

  test("one that repeats begins on its first date, not the first in the listed years", async () => {
    const id = await makeCalendar(ME);
    const first = new Date("2020-01-06T18:00:00Z");
    const rule = { recurrenceRule: { frequency: "weekly" }, title: "Choir", timeZone: "UTC" };
    // Android gives a repeating event a length in place of an end.
    phone.byId.set("7", { id: "7", calendarId: id, ...rule, startDate: first, endDate: first });
    phone.events = [
      {
        id: "7",
        ...rule,
        startDate: "2026-12-21T18:00:00.000Z",
        endDate: "2026-12-21T20:00:00.000Z",
      },
      {
        id: "7",
        ...rule,
        startDate: "2026-12-28T18:00:00.000Z",
        endDate: "2026-12-28T20:00:00.000Z",
      },
    ];
    expect(await look(id, ME, NOW)).toMatchObject({
      entries: [
        { id: "7", repeats: true, start: first.getTime(), end: first.getTime() + 7_200_000 },
      ],
    });
  });

  test("only calendar/phone.ts uses expo-calendar, and never what takes in other calendars", () => {
    const src = new URL("../../src/", import.meta.url);
    const using = readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file))
      .filter((file) => readFileSync(new URL(file, src), "utf8").includes('from "expo-calendar'));
    expect(using).toEqual(["calendar/phone.ts"]);
    const code = readFileSync(new URL("calendar/phone.ts", src), "utf8");
    const imported = /import \{([^}]*)\} from "expo-calendar";/.exec(code)?.[1] ?? "";
    expect(
      imported
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s !== ""),
    ).toEqual([
      "AlarmMethod",
      "CalendarAccessLevel",
      "createCalendar",
      "EntityTypes",
      "ExpoCalendar",
      "ExpoCalendarEvent",
      "getCalendarPermissions",
      "requestCalendarPermissions",
    ]);
  });
});

describe("its entries", () => {
  const at = (iso: string) => Date.parse(iso);
  const hour = { startDate: "2026-12-25T10:00:00.000Z", endDate: "2026-12-25T11:00:00.000Z" };

  test("each once, soonest first, with what other apps leave out", () => {
    const later = { startDate: "2026-12-26T10:00:00.000Z", endDate: "2026-12-26T11:00:00.000Z" };
    const list = entriesOf([
      { id: "2", title: null, ...later },
      { id: "1", title: " A ", location: "B", timeZone: "Europe/Prague", ...hour },
      { id: "2", title: null, startDate: "2027-01-02T10:00:00.000Z", endDate: later.endDate },
    ]);
    expect(list.map((e) => [e.id, e.title, e.place, e.zone])).toEqual([
      ["1", " A ", "B", "Europe/Prague"],
      ["2", "", "", null],
    ]);
  });

  test("one that can't be read is an error, not a shorter list", () => {
    expect(() =>
      entriesOf([{ id: "3", title: "No time", startDate: "?", endDate: "?" }]),
    ).toThrow();
  });

  test("the settings list what others added, and what became of it", () => {
    const one = (id: string, title = "A") => ({ id, title, ...hour });
    const entries = entriesOf([one("1"), one("2"), one("3"), one("4", " "), one("5"), one("6")]);
    const event = {
      title: "A",
      location: null,
      description: null,
      url: null,
      allDay: false,
      startLocal: "2026-12-25T10:00:00",
      endLocal: "2026-12-25T11:00:00",
      tzid: "UTC",
    };
    const added = { entryId: "p", saved: null, refused: null, send: "yes", done: false } as const;
    const memory = {
      ...newMemory("a"),
      shown: { e1: "1" },
      added: {
        "2": { ...added, saved: event },
        "3": { ...added, refused: { event, why: "over" as const } },
        "5": { ...added, send: "ask" as const },
      },
    };
    expect(addedIn(entries, memory).map((a) => [a.entry.id, a.fate])).toEqual([
      ["2", "saved"],
      ["3", "over"],
      ["4", "untitled"],
      ["5", "asking"],
      ["6", "waiting"],
    ]);
    expect(addedIn(entries, null)).toHaveLength(6);
  });

  test("say when, in the phone's zone; all day by its own dates", () => {
    const e = {
      id: "1",
      title: "",
      place: "",
      notes: "",
      allDay: false,
      zone: null,
      repeats: false,
    };
    const start = at("2026-12-30T23:30:00Z");
    expect(whenOf({ ...e, start, end: at("2026-12-31T01:00:00Z") }, "en-GB", "Europe/Prague")).toBe(
      "Thu, 31 Dec 2026, 0:30 – 2:00",
    );
    const day = { ...e, allDay: true, start: at("2026-12-30T00:00:00Z") };
    expect(whenOf({ ...day, end: at("2026-12-31T00:00:00Z") }, "en-GB", "America/New_York")).toBe(
      "Wed, 30 Dec 2026, all day",
    );
    expect(whenOf({ ...day, end: at("2027-01-01T00:00:00Z") }, "en-GB")).toBe(
      "Wed, 30 Dec 2026 – Thu, 31 Dec 2026",
    );
  });
});
