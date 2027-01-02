// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { readingOf, readTyped, readTypedEvent } from "../../src/events/typed.js";
import { loadTyped } from "../property/typed-script.js";

// What is typed beside Add (DESIGN §10 rc79, E1), by example: times and lengths in figures, and
// what isn't guessed at. That the page's script agrees is tests/property/typed.property.test.ts.

const clock = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** "dentist 14:30-15:30" for what was understood and is sure; "?" before it when it isn't. */
function understood(text: string): string {
  const { title, times, sure } = readTyped(text);
  const when = times === null ? "" : ` ${clock(times.from)}-${clock(times.to)}`;
  return `${sure ? "" : "?"}${title}${when}`;
}

it.each([
  ["dentist 14:30 1h", "dentist 14:30-15:30"],
  ["dentist", "dentist"],
  ["Dentist 14:30", "Dentist 14:30-15:30"],
  ["  14:30   dentist,  90 min ", "dentist, 14:30-16:00"],
  ["dentist at 2pm for 1.5h", "dentist 14:00-15:30"],
  ["dentist 2:30 pm", "dentist 14:30-15:30"],
  ["zubař v 14:30 na 1h 30min", "zubař 14:30-16:00"],
  ["oběd 12:00, 1h30", "oběd 12:00-13:30"],
  ["shift 9:00-17:00", "shift 09:00-17:00"],
  ["shift 9am - 5pm", "shift 09:00-17:00"],
  // Past midnight, minutes of the day after.
  ["party 22:00–02:00", "party 22:00-26:00"],
  ["Tea for 6 at 17:00", "Tea for 6 17:00-18:00"],
  ["Room 12", "Room 12"],
  ["March for climate", "March for climate"],
])("understands %j", (text, expected) => {
  expect(understood(text)).toBe(expected);
});

it.each([
  // Another day than the one picked, or one that repeats.
  ["dentist tomorrow 14:30", "?dentist tomorrow 14:30-15:30"],
  ["zubař zítra", "?zubař zítra"],
  ["dentist 5 March 14:30", "?dentist 5 March 14:30-15:30"],
  ["výlet 29. října", "?výlet 29. října"],
  ["dentist 29.10.", "?dentist 29.10."],
  ["yoga every week", "?yoga every week"],
  // Times that could be others, or aren't any.
  ["dentist 2:30", "?dentist 2:30"],
  ["dentist at 7", "?dentist at 7"],
  ["dentist 14.30", "?dentist 14.30"],
  ["dentist 2-4", "?dentist 2-4"],
  ["dentist 2:30-4pm", "?dentist 2:30-4pm"],
  ["dentist 25:00", "?dentist 25:00"],
  ["dentist 13pm", "?dentist 13pm"],
  // Two times, two lengths, a length alone, none at all, more than a day.
  ["call 14:30 or 15:30", "?call 14:30 or 15:30"],
  ["call 14:30 1h 2h", "?call 14:30 1h 2h"],
  ["call 14:30-15:30 2h", "?call 14:30-15:30 2h"],
  ["run 30min", "?run 30min"],
  ["call 14:30 0min", "?call 14:30 0min"],
  ["call 14:30 25h", "?call 14:30 25h"],
  // Nothing to call it.
  ["14:30 1h", "? 14:30-15:30"],
  ["", "?"],
])("isn't sure of %j", (text, expected) => {
  expect(understood(text)).toBe(expected);
});

it("says what Add will save: its day, the day after when it ends there, another year", () => {
  const { said } = loadTyped();
  const line = (text: string, day: string) => said(readTyped(text), day, "2026");
  expect(line("dentist 14:30 1h", "2026-10-29")).toBe("dentist · Thu 29 Oct, 14:30–15:30");
  expect(line("dentist", "2026-10-29")).toBe("dentist · Thu 29 Oct, all day");
  expect(line("party 10pm-2am", "2026-10-31")).toBe("party · Sat 31 Oct, 22:00 – Sun 02:00");
  expect(line("party 22:00-0:00", "2026-10-31")).toBe("party · Sat 31 Oct, 22:00–00:00");
  expect(line("dentist 9:00", "2027-01-04")).toBe("dentist · Mon 4 Jan 2027, 09:00–10:00");
});

it("an emoji first is taken (rc84) from the name, and what Add will save says it", () => {
  const script = loadTyped();
  const typed = readTypedEvent("🧗 climbing 18:00");
  expect(typed).toEqual({
    emoji: "🧗",
    title: "climbing",
    times: { from: 1080, to: 1140 },
    sure: true,
  });
  expect(readingOf(typed, "2027-01-07")).toBe("2027-01-07|1080-1140|🧗 climbing");
  expect(script.said(script.readEvent("🧗 climbing 18:00"), "2027-01-07", "2027")).toBe(
    "🧗 climbing · Thu 7 Jan, 18:00–19:00",
  );
  // Nothing but an emoji and a time has no name yet: the form opens, with both.
  expect(readTypedEvent("🧗 18:00")).toMatchObject({ emoji: "🧗", title: "", sure: false });
});

it("an hour tapped moves what is typed there, its emoji still first", () => {
  const script = loadTyped();
  const moved = (text: string) => script.movedTo(text, "14:00");
  expect(moved("🧗 climbing 18:00 90min")).toBe("🧗 14:00 climbing 90min");
  expect(moved("🧗 climbing")).toBe("🧗 14:00 climbing");
  expect(moved("climbing 18:00")).toBe("14:00 climbing");
  expect(readTypedEvent(moved("🧗 climbing"))).toMatchObject({
    emoji: "🧗",
    title: "climbing",
    times: { from: 840, to: 900 },
  });
});
