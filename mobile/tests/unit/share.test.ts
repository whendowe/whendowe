// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, test } from "vitest";
import { savePage, sharedIn } from "../../src/share";

describe("what another app shares", () => {
  test.each([
    ["https://example.org/a", null, "https://example.org/a"],
    [
      "Winter concert https://example.org/a?b=1&c=2",
      "Winter concert",
      "https://example.org/a?b=1&c=2",
    ],
    ["Winter concert – https://example.org/a.", "Winter concert", "https://example.org/a"],
    [
      "https://example.org/a\n\nWinter concert\nDoors at 7",
      "Winter concert",
      "https://example.org/a",
    ],
    ["Winter concert", "Winter concert", null],
    ["HTTP://EXAMPLE.org/A", null, "http://example.org/A"],
    ["One https://a.example two https://b.example", "One", "https://a.example/"],
  ])("%j", (text, title, link) => {
    expect(sharedIn(text)).toEqual({ title, link });
  });

  test("only http and https are links, and never one with a name and password in it", () => {
    for (const text of ["javascript:alert(1)", "intent://x#Intent;end", "file:///sdcard/a"])
      expect(sharedIn(text)?.link).toBeNull();
    expect(sharedIn("Bank https://bank.example@evil.test/")).toEqual({ title: "Bank", link: null });
  });

  test("nothing in it is nothing", () => {
    for (const text of ["", " \n\t ", "https://", " - "]) expect(sharedIn(text)).toBeNull();
  });

  test("the title is one plain line, cut to size, never through a character", () => {
    expect(sharedIn("a‮b\u0000c​d")?.title).toBe("a b c d");
    const long = sharedIn("😀".repeat(500))?.title ?? "";
    expect(long).toBe("😀".repeat(100));
    expect(sharedIn(`x https://example.org/${"a".repeat(2000)}`)).toEqual({
      title: "x",
      link: null,
    });
  });

  test("fills in the save form, and can put nothing else in its address", () => {
    const page = savePage("https://w.example", {
      title: "A&url=x#y",
      link: "https://e.example/?a=1&b=2",
    });
    const url = new URL(page);
    expect(url.origin + url.pathname).toBe("https://w.example/save");
    expect([...url.searchParams]).toEqual([
      ["title", "A&url=x#y"],
      ["url", "https://e.example/?a=1&b=2"],
    ]);
    expect(url.hash).toBe("");
  });
});
