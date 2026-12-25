// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { LOOK, type Seen, seenIn, step, type Waiting, waitFor } from "../../src/share-waiting";

const ORIGIN = "https://w.example";
const NOW = 1_000_000;
const FORM = `${ORIGIN}/save?title=Concert&url=https%3A%2F%2Fe.example%2F`;
const shared = { title: "Concert", link: "https://e.example/" };
const page = (path: string, more: Partial<Seen> = {}): Seen => ({
  origin: ORIGIN,
  path,
  form: false,
  signedIn: false,
  ...more,
});
const home = page("/", { signedIn: true });
const form = page("/save", { form: true, signedIn: true });
const signedOut = page("/save");

/** What is opened as the person goes through these pages, and whether anything still waits. */
function through(pages: readonly Seen[], now = NOW) {
  let waiting: Waiting | null = waitFor(shared, NOW);
  const opened: string[] = [];
  for (const seen of pages) {
    if (waiting === null) break;
    const next = step(waiting, seen, ORIGIN, now);
    waiting = next.waiting;
    if (next.open !== null) opened.push(next.open);
  }
  return { opened, waits: waiting !== null };
}

describe("a share that waits for its form", () => {
  test("signed in: the form at once, and then it is done", () => {
    expect(through([home, form, home])).toEqual({ opened: [FORM], waits: false });
  });

  test("signed out: nothing of it is sent until after signing in, and then once", () => {
    const pages = [page("/"), signedOut, page("/auth/sign-in"), page("/auth/confirm")];
    expect(through(pages)).toEqual({ opened: [`${ORIGIN}/save`], waits: true });
    expect(through([...pages, home, form, home])).toEqual({
      opened: [`${ORIGIN}/save`, FORM],
      waits: false,
    });
  });

  test("a page from before a sign-out: the form is opened again after signing in", () => {
    expect(through([home, signedOut, page("/auth/sign-in"), home, form])).toEqual({
      opened: [FORM, FORM],
      waits: false,
    });
  });

  test("never more than twice, whatever the pages say", () => {
    const odd = page("/save", { signedIn: true });
    const { opened, waits } = through([home, odd, home, odd, home, odd, home]);
    expect(opened.length).toBeLessThanOrEqual(2);
    expect(waits).toBe(false);
  });

  test("a page still on its way out says nothing while the form loads", () => {
    expect(through([home, home, home])).toEqual({ opened: [FORM], waits: true });
  });

  test("connecting the calendar is not interrupted, and other sites aren't listened to", () => {
    const elsewhere = { ...home, origin: "https://evil.test" };
    expect(through([page("/app/connect", { signedIn: true }), elsewhere])).toEqual({
      opened: [],
      waits: true,
    });
  });

  test("after an hour it is forgotten", () => {
    expect(through([home], NOW + 3_599_999).opened).toEqual([FORM]);
    expect(through([home], NOW + 3_600_000)).toEqual({ opened: [], waits: false });
  });
});

test("only what LOOK says is taken from a page's message", () => {
  expect(seenIn(JSON.stringify(home))).toEqual(home);
  for (const text of ["", "x", "null", "{}", "[]", '{"path":1}']) expect(seenIn(text)).toBeNull();
});

test("the two forms LOOK looks for are where the website sends them", () => {
  const server = (file: string) =>
    readFileSync(new URL(`../../../src/web/${file}`, import.meta.url), "utf8");
  const [, signOut] = /SIGN_OUT_PATH = "([^"]+)"/.exec(server("layout.ts")) ?? [];
  const [, save] = /SAVE_PATH = "([^"]+)"/.exec(server("routes/save.ts")) ?? [];
  expect(LOOK).toContain(`form[action="${signOut}"]`);
  expect(LOOK).toContain(`form[action="${save}"]`);
});
