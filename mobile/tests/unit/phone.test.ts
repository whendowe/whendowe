// SPDX-License-Identifier: AGPL-3.0-or-later
import { readdirSync, readFileSync } from "node:fs";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { entriesOf, whenOf } from "../../src/calendar/entries";
import { look, makeCalendar, removeCalendar } from "../../src/calendar/phone";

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
    delete: async () => {
      phone.deleted.push(c.id);
      phone.calendars.delete(c.id);
    },
  });
  return {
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
      "CalendarAccessLevel",
      "createCalendar",
      "EntityTypes",
      "ExpoCalendar",
      "getCalendarPermissions",
      "requestCalendarPermissions",
    ]);
  });
});

describe("its entries", () => {
  const at = (iso: string) => new Date(iso);

  test("each once, soonest first, with what other apps leave out", () => {
    const list = entriesOf([
      {
        id: "2",
        title: null,
        startDate: "2026-12-26T10:00:00.000Z",
        endDate: "2026-12-26T11:00:00.000Z",
      },
      {
        id: "1",
        title: " A ",
        location: "B",
        startDate: "2026-12-25T10:00:00.000Z",
        endDate: "2026-12-25T11:00:00.000Z",
      },
      {
        id: "2",
        title: null,
        startDate: "2027-01-02T10:00:00.000Z",
        endDate: "2027-01-02T11:00:00.000Z",
      },
    ]);
    expect(list.map((e) => [e.id, e.title, e.place])).toEqual([
      ["1", "A", "B"],
      ["2", "Untitled", ""],
    ]);
  });

  test("one that can't be read is an error, not a shorter list", () => {
    expect(() =>
      entriesOf([{ id: "3", title: "No time", startDate: "?", endDate: "?" }]),
    ).toThrow();
  });

  test("say when, in the phone's zone; all day by its own dates", () => {
    const e = { id: "1", title: "", place: "", notes: "", allDay: false };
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
