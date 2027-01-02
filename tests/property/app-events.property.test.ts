// SPDX-License-Identifier: AGPL-3.0-or-later
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { test } from "vitest";
import { eventsResponseSchema } from "../../src/app-api/contract.js";
import { appEvents } from "../../src/app-api/events.js";
import type { FeedEntry } from "../../src/feeds/ics.js";
import { propertySettings } from "./budget.js";

// GET /api/app/events' list (DESIGN §10 rc74), whatever is stored: it is always one the app's own
// schema takes, as the app takes it whole or not at all, and an ordinary event is always in it.

test("the list always passes the contract, and no odd entry costs an ordinary one", () =>
  hegel.test((tc) => {
    const from = <T>(items: readonly T[]): T => {
      const item = items[tc.draw(gs.integers({ minValue: 0, maxValue: items.length - 1 }))];
      if (item === undefined) throw new Error("empty");
      return item;
    };
    const time = () =>
      from([
        "2027-01-16T19:00:00",
        "2027-03-28T02:30:00",
        "1900-01-01T00:00:00",
        "2199-12-31T23:59:59",
        "9999-12-31T23:59:59",
        "0000-01-01T00:00:00",
        "+012000-01-01T10:00:00",
        "+275760-09-13T23:00:00",
        "-271821-04-20T00:00:00",
        "2027-01-16",
        "2027-02-30T10:00:00",
        "2027-01-16T19:00",
        "",
        tc.draw(gs.text()),
      ]);
    const odd = (): FeedEntry => ({
      id: from(["a", tc.draw(gs.text())]),
      revision: 1,
      updatedAt: "2027-01-01T00:00:00.000Z",
      status: from(["scheduled", "cancelled"] as const),
      visibility: from(["FULL", "DETAILS", "BUSY"] as const),
      title: tc.draw(gs.text()),
      description: from([null, tc.draw(gs.text())]),
      location: from([null, tc.draw(gs.text())]),
      allDay: tc.draw(gs.booleans()),
      startLocal: time(),
      endLocal: time(),
      tzid: from([null, "UTC", "America/New_York", "Asia/Tokyo", "+05:00", "Mars/Base", ""]),
      rrule: from([
        null,
        "FREQ=WEEKLY;BYDAY=MO,WE",
        "FREQ=YEARLY;UNTIL=99991231T235959",
        "FREQ=DAILY;UNTIL=20270301T100000",
        "FREQ=MONTHLY;INTERVAL=2;BYDAY=-1FR;COUNT=5",
        "FREQ=HOURLY",
        "FREQ=DAILY;UNTIL=20270230T100000",
        tc.draw(gs.text()),
      ]),
      exdates: from([[], ["2027-01-23T19:00:00"], [tc.draw(gs.text())]]),
      url: from([null, "https://whendowe.example/events/a"]),
      busyLine: from([null, tc.draw(gs.text())]),
    });
    const ordinary: FeedEntry = {
      ...odd(),
      id: "ordinary",
      allDay: false,
      startLocal: "2027-01-16T19:00:00",
      endLocal: "2027-01-16T22:00:00",
      tzid: "Europe/Prague",
      rrule: from([null, "FREQ=WEEKLY;UNTIL=20270630T180000"]),
      exdates: from([[], ["2027-01-23T19:00:00"]]),
    };
    const events = appEvents([odd(), ordinary, odd()]);
    eventsResponseSchema.parse(JSON.parse(JSON.stringify({ events, saved: [] })));
    if (!events.some((e) => e.id === "ordinary")) throw new Error("the ordinary one is missing");
  }, propertySettings));
