// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import {
  listingFields,
  MAX_AREA,
  MAX_LISTING_NAME,
  MAX_TOPIC,
} from "../../src/following/directory.js";

// A directory listing's fields as typed (DESIGN §10 rc71 *Around here*): a name, an area, and up
// to three topics separated by commas. The suggestion and the organizer's own listing both use it.

it("trims, lowercases topics and keeps each once; an empty area is none", () => {
  expect(
    listingFields({ name: "  Blues night ", area: "  ", topics: " Dance, blues ,DANCE,, " }),
  ).toEqual({
    ok: true,
    fields: { name: "Blues night", area: null, topics: ["dance", "blues"] },
  });
  expect(listingFields({ name: "Gym", area: "Brno", topics: "" })).toEqual({
    ok: true,
    fields: { name: "Gym", area: "Brno", topics: [] },
  });
});

it("refuses no name, a long name or area, and more than three topics or a long one", () => {
  const f = (name: string, area: string, topics: string) => listingFields({ name, area, topics });
  expect(f("  ", "", "")).toEqual({ ok: false, problem: "no-name" });
  expect(f("N".repeat(MAX_LISTING_NAME + 1), "", "")).toEqual({
    ok: false,
    problem: "name-too-long",
  });
  expect(f("N".repeat(MAX_LISTING_NAME), "A".repeat(MAX_AREA), "").ok).toBe(true);
  expect(f("N", "A".repeat(MAX_AREA + 1), "")).toEqual({ ok: false, problem: "area-too-long" });
  expect(f("N", "", "a, b, c, d")).toEqual({ ok: false, problem: "topics" });
  expect(f("N", "", "a, b, c, a").ok).toBe(true);
  expect(f("N", "", "t".repeat(MAX_TOPIC + 1))).toEqual({ ok: false, problem: "topics" });
});
