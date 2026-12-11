// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import {
  AVATAR_COLOURS,
  avatarColour,
  html,
  initialOf,
  renderPage,
  type Viewer,
} from "../../src/web/layout.js";
import { addAccount, browser, home, nameActive } from "../property/one-browser.js";

// The header and home (DESIGN §10 rc67), H2: who you are, as an avatar with its initial and
// its own colour; the address beside it only when several accounts share the browser.

const ann: Viewer = {
  email: "ann@example.org",
  name: null,
  colour: 2,
  pictureId: null,
  csrfToken: "csrf-ann",
  others: [],
  canAddAccount: true,
  here: "/",
  deletesAt: null,
  reconnect: null,
};

const summaryOf = (page: string) => /<summary>([\s\S]*?)<\/summary>/.exec(page)?.[1] ?? "";

it("an account's colour is one of the six people colours, the same for the same address", () => {
  const addresses = Array.from({ length: 600 }, (_, i) => `person${i}@example.org`);
  const colours = addresses.map(avatarColour);
  for (const c of colours) {
    expect(Number.isInteger(c)).toBe(true);
    expect(c).toBeGreaterThanOrEqual(1);
    expect(c).toBeLessThanOrEqual(AVATAR_COLOURS);
  }
  // Every colour is used: addresses that differ by a character or two still spread out.
  expect(new Set(colours).size).toBe(AVATAR_COLOURS);
  expect(addresses.map(avatarColour)).toEqual(colours);
});

it("the initial is the name's first character, else the address's", () => {
  expect(initialOf({ name: "mara", email: "x@example.org" })).toBe("M");
  expect(initialOf({ name: "  Ölga ", email: "x@example.org" })).toBe("Ö");
  expect(initialOf({ name: null, email: "lea@example.org" })).toBe("L");
  expect(initialOf({ name: "   ", email: "lea@example.org" })).toBe("L");
  // One character as a person sees it, not half of one.
  expect(initialOf({ name: "👩🏽‍🚀 Ada", email: "x@example.org" })).toBe("👩🏽‍🚀");
});

it("alone on the browser, the avatar stands alone, and says who it is to a screen reader", () => {
  const page = renderPage("x", html`<p>x</p>`, ann);
  const summary = summaryOf(page);
  expect(summary).toBe(
    '<span class="wd-av wd-f2" aria-hidden="true">A</span><span class="wd-sr">Signed in as </span><strong>ann@example.org</strong>',
  );
  // The address is read out, not shown: the menu is not one of several.
  expect(page).toContain('<details class="wd-who">');
  expect(page).not.toContain("Sign out of all");
  expect(page).not.toContain('class="wd-acct"');
});

it("with several accounts, the address shows beside the avatar, and each other account has its own", () => {
  const page = renderPage("x", html`<p>x</p>`, {
    ...ann,
    name: "Ann",
    others: [
      {
        sessionId: "s-bob",
        email: "bob@example.org",
        name: "<b>Bob</b>",
        colour: 5,
        pictureId: null,
      },
      { sessionId: "s-cy", email: "cy@example.org", name: null, colour: 2, pictureId: null },
    ],
  });
  expect(page).toContain('<details class="wd-who wd-many">');
  expect(summaryOf(page)).toContain("<strong>ann@example.org</strong>");
  // The account in use, large, with its name over its address.
  expect(page).toContain(
    '<div class="wd-me"><span class="wd-av wd-f2 wd-big" aria-hidden="true">A</span><span class="wd-id"><strong>Ann</strong><span class="muted">ann@example.org</span></span></div>',
  );
  // Another account: its avatar, its name (escaped) and address, and Switch.
  expect(page).toContain('<span class="wd-av wd-f5" aria-hidden="true">&lt;</span>');
  expect(page).toContain("<strong>&lt;b&gt;Bob&lt;/b&gt;</strong>");
  expect(page).not.toContain("<b>Bob</b>");
  expect(page).toContain(
    '<span class="wd-av wd-f2" aria-hidden="true">C</span><span class="wd-id"><span class="muted">cy@example.org</span></span>',
  );
  expect(page).toContain('Switch<span class="wd-sr"> to cy@example.org</span>');
  expect(page).toContain("Sign out of all accounts on this browser");
});

it("the header shows the name the account gave itself, and its colour on every page", async () => {
  const b = await browser();
  await addAccount(b, "mara@example.org");
  await nameActive(b, "mara@example.org");
  await addAccount(b, "lea@example.org");
  const { text } = await home(b);
  // Lea is in use, unnamed; Mara is the other, named "mara" by nameActive.
  expect(summaryOf(text)).toMatch(/^<span class="wd-av wd-f[1-6]" aria-hidden="true">L<\/span>/);
  expect(text).toMatch(
    /<span class="wd-av wd-f[1-6]" aria-hidden="true">M<\/span><span class="wd-id"><strong>mara<\/strong><span class="muted">mara@example\.org<\/span><\/span>/,
  );
  const colourOf = (page: string, letter: string) =>
    new RegExp(`wd-av (wd-f[1-6])" aria-hidden="true">${letter}<`).exec(page)?.[1];
  const groups = await (await b.request("/groups")).text();
  expect(colourOf(groups, "L")).toBe(colourOf(text, "L"));
  expect(colourOf(groups, "M")).toBe(colourOf(text, "M"));
  // The colour is the address's, so another browser draws it the same.
  expect(colourOf(text, "L")).toBe(`wd-f${avatarColour("lea@example.org")}`);
  expect(colourOf(text, "M")).toBe(`wd-f${avatarColour("mara@example.org")}`);
});
