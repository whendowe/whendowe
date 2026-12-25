// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, test } from "vitest";
import { parseAddress, placeOf, shortAddress, wayTo } from "../../src/address";

describe("the instance's address", () => {
  test.each([
    ["whendowe.example.org", "https://whendowe.example.org", "/"],
    [" https://WhenDoWe.example.org/a/1?x=y#z ", "https://whendowe.example.org", "/a/1?x=y#z"],
    ["whendowe.example.org:8443", "https://whendowe.example.org:8443", "/"],
    ["https://whendowe.example.org:443/", "https://whendowe.example.org", "/"],
  ])("%s", (typed, origin, page) => {
    expect(parseAddress(typed, false)).toEqual({ ok: true, origin, page });
  });

  test.each([
    ["", "empty"],
    ["two words", "not-an-address"],
    ["ftp://whendowe.example.org", "not-an-address"],
    ["https://me:secret@whendowe.example.org", "not-an-address"],
    ["http://whendowe.example.org", "not-https"],
  ])("refuses %j", (typed, why) => {
    expect(parseAddress(typed, false)).toEqual({ ok: false, why });
  });

  test("http only in a test build", () => {
    expect(parseAddress("http://10.0.2.2:8080/", true)).toEqual({
      ok: true,
      origin: "http://10.0.2.2:8080",
      page: "/",
    });
  });

  test("is shown without https, and with http", () => {
    expect(shortAddress("https://a.example")).toBe("a.example");
    expect(shortAddress("http://a.example")).toBe("http://a.example");
  });
});

describe("where a link goes", () => {
  const origin = "https://whendowe.example";
  test.each([
    ["https://whendowe.example/account", "here"],
    ["about:blank", "here"],
    ["https://whendowe.example.evil.test/", "outside"],
    ["https://whendowe.example@evil.test/", "outside"],
    ["https://whendowe.example:8443/", "outside"],
    ["http://whendowe.example/", "outside"],
    ["webcal://whendowe.example/feed/x.ics", "outside"],
    ["mailto:a@example.org", "outside"],
    ["javascript:alert(1)", "nowhere"],
    ["file:///etc/hosts", "nowhere"],
    ["intent://x#Intent;scheme=http;end", "nowhere"],
    ["not a link", "nowhere"],
  ])("%s: %s", (link, place) => {
    expect(placeOf(link, origin)).toBe(place);
  });
});

test("a page is opened again when it is the one there, or the last one asked for", () => {
  const home = "https://w.example/";
  const save = "https://w.example/save";
  expect(wayTo(save, { at: home, given: home })).toBe("tell");
  expect(wayTo(home, { at: home, given: home })).toBe("reload");
  expect(wayTo(home, { at: home, given: save })).toBe("reload");
  expect(wayTo(home, { at: save, given: home })).toBe("go");
  expect(wayTo(home, { at: null, given: home })).toBe("go");
});
