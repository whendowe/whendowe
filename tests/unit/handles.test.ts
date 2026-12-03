// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { guestName, handleSchema, shownAs } from "../../src/people/person.js";

// How a person appears to others (DESIGN §10 rc21): the pure part.

const row = (over: Partial<Parameters<typeof shownAs>[1]> = {}) => ({
  email: "lena@example.org",
  display_name: null,
  handle: null,
  show_email: 0,
  added_by: null,
  ...over,
});

it("the container's handle wins, then the account's, then a guest name", () => {
  expect(shownAs("p1", row({ handle: "Kestrel", display_name: "Lena" }), "g1", null).name).toBe(
    "Kestrel",
  );
  expect(shownAs("p1", row({ display_name: "Lena" }), "g1", null).name).toBe("Lena");
  expect(shownAs("p1", row(), "g1", null).name).toBe(guestName("g1", "p1"));
});

it("an address is shown only where its owner turned it on", () => {
  expect(shownAs("p1", row(), "g1", null).email).toBeNull();
  expect(shownAs("p1", row({ show_email: null }), "g1", null).email).toBeNull(); // no row here
  expect(shownAs("p1", row({ show_email: 1 }), "g1", null).email).toBe("lena@example.org");
});

it("the adder's name is a default: the person's own names come first (rc62)", () => {
  const given = { handle: "Mara", added_by: "adder" };
  // While added_by is set, the handle is the name the adder gave: it beats only a guest name.
  expect(shownAs("p1", row(given), "g1", null).name).toBe("Mara");
  expect(shownAs("p1", row({ ...given, display_name: "Lena" }), "g1", null).name).toBe("Lena");
  // Nothing given: a guest name, as before.
  expect(shownAs("p1", row({ added_by: "adder" }), "g1", null).name).toBe(guestName("g1", "p1"));
});

it("whoever typed the address sees it, until the person has a name of their own (rc62)", () => {
  const given = { handle: "Mara", added_by: "adder" };
  expect(shownAs("p1", row(given), "g1", "adder")).toEqual({
    name: "Mara",
    email: "lena@example.org",
  });
  // Nobody else does: not someone else, not a guest's view.
  expect(shownAs("p1", row(given), "g1", "other").email).toBeNull();
  expect(shownAs("p1", row(given), "g1", null).email).toBeNull();
  // An account name of their own ends it.
  expect(shownAs("p1", row({ ...given, display_name: "Lena" }), "g1", "adder").email).toBeNull();
  // A row with no adder shows nobody the address, whoever is looking.
  expect(shownAs("p1", row({ handle: "Kestrel" }), "g1", "adder").email).toBeNull();
});

it("a guest name is stable in one place, differs between places, and holds nothing of the address", () => {
  expect(guestName("g1", "p1")).toBe(guestName("g1", "p1"));
  expect(guestName("g1", "p1")).toMatch(/^Guest \d{4}$/);
  // Different containers give (almost always) different names: try a few.
  const names = new Set(["g1", "g2", "g3", "g4", "g5"].map((g) => guestName(g, "p1")));
  expect(names.size).toBeGreaterThan(1);
});

it("a handle is 1–40 characters of text, trimmed", () => {
  expect(handleSchema.parse("  Kestrel ")).toBe("Kestrel");
  expect(handleSchema.safeParse("").success).toBe(false);
  expect(handleSchema.safeParse("   ").success).toBe(false);
  expect(handleSchema.safeParse("x".repeat(41)).success).toBe(false);
  expect(handleSchema.safeParse("a\u0000b").success).toBe(false);
  expect(handleSchema.safeParse("a\nb").success).toBe(false);
  expect(handleSchema.parse("Zoë 🌙")).toBe("Zoë 🌙");
});
