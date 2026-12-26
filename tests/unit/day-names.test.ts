// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { html } from "../../src/web/layout.js";
import {
  type CalendarDay,
  dayCalled,
  type Mark,
  monthCalendar,
  timedName,
} from "../../src/web/views.js";

// Names on a calendar's days (DESIGN §10 rc75): what a day is called, and what is drawn on it.

const dot = (name?: string): Mark => ({
  kind: "dot",
  colour: null,
  ...(name === undefined ? {} : { name }),
});

it("a day is called by its date and the names drawn on it, then how many more", () => {
  expect(dayCalled("Friday 30 October", [])).toBe("Friday 30 October");
  expect(dayCalled("Friday 30 October", [dot()])).toBe("Friday 30 October");
  expect(dayCalled("Friday 30 October", [dot("Tea"), dot("Social")])).toBe(
    "Friday 30 October: Tea, Social",
  );
  expect(dayCalled("Friday 30 October", ["A", "B", "C", "D", "E"].map(dot))).toBe(
    "Friday 30 October: A, B, C and 2 more",
  );
});

it("a name has the time it starts, on the day it does, and its end on its last; all day has none", () => {
  const night = { allDay: false, startLocal: "2026-10-30T22:00", endLocal: "2026-10-31T02:00" };
  expect(timedName(night, "2026-10-30", "Night walk")).toBe("22:00 Night walk");
  expect(timedName(night, "2026-10-31", "Night walk")).toBe("until 02:00 Night walk");
  const fair = { allDay: true, startLocal: "2026-10-30", endLocal: "2026-10-31" };
  expect(timedName(fair, "2026-10-30", "Fair")).toBe("Fair");
});

it("a name is escaped, and only a page with room has the day beside the month", () => {
  const marks = [dot("<b>Tea</b> & cake")];
  const day: CalendarDay = {
    marks,
    label: dayCalled("Friday", marks),
    heading: html`Friday`,
    rows: [],
  };
  const drawn = (roomy: boolean) =>
    monthCalendar({
      m: "2026-10",
      today: "2026-10-24",
      days: new Map([["2026-10-30", day]]),
      picked: null,
      href: (m) => `/?m=${m}`,
      roomy,
    }).value;
  expect(drawn(true)).toContain('<span class="nm">&lt;b&gt;Tea&lt;/b&gt; &amp; cake</span>');
  expect(drawn(true)).toContain('aria-label="Friday: &lt;b&gt;Tea&lt;/b&gt; &amp; cake"');
  expect(drawn(true)).toMatch(/^<div class="calbox"><div class="cal">/);
  expect(drawn(false)).toMatch(/^<div class="cal">/);
});
