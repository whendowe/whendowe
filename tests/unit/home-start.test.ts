// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { capabilityConfigOf, loadConfig } from "../../src/config.js";
import type { PublicGet } from "../../src/following/fetch.js";
import { ADD_PATH } from "../../src/web/add-typed.js";
import { ACCOUNT_PATH, WHATS_ON_VIEW } from "../../src/web/layout.js";
import { ASK_PATH } from "../../src/web/routes/ask.js";
import { SIGN_IN_PATH } from "../../src/web/routes/auth.js";
import { FOLLOWING_PATH } from "../../src/web/routes/following.js";
import { CONNECT_PATH } from "../../src/web/routes/oauth.js";
import { OPERATOR_PATH } from "../../src/web/routes/operator.js";
import { addAccount, browser, home, post } from "../property/one-browser.js";
import { harness as withGoogle } from "./google-harness.js";

// Home when there's nothing yet, and signed out (DESIGN §10 rc62): what WhenDoWe is in one
// line and Sign in; Google Calendar on the account page, and "not configured" for operators
// only; an empty list's starts; and, after following a calendar, See what's on.

const NOW = "2026-11-21T12:00:00.000Z";
const LINK = "https://club.example/swing.ics";
const LINE =
  "<p>Agree on a date with the people you do things with, without anyone installing anything.</p>";
const NOT_CONFIGURED = "Google credentials are not configured on this instance";

const OPERATED = capabilityConfigOf(
  loadConfig({ CAPABILITIES_DEFAULT: "granted", OPERATOR_EMAILS: "ann@example.org" }),
);

/** A calendar server answering one named calendar with no events. */
const swingWings: PublicGet = async () => {
  const chunks = [
    new TextEncoder().encode(
      ["BEGIN:VCALENDAR", "X-WR-CALNAME:Swing Wings", "END:VCALENDAR"].join("\r\n"),
    ),
  ];
  return {
    status: 200,
    header: () => null,
    body: {
      getReader: () => ({
        read: async () => {
          const value = chunks.shift();
          return value === undefined ? { done: true } : { done: false, value };
        },
        cancel: async () => {},
      }),
    },
  };
};

it("signed out, home says what WhenDoWe is in one line and offers Sign in, and nothing of Google", async () => {
  const h = await withGoogle();
  const google = await (await h.app.request("/")).text();
  const plain = await (await (await browser({ now: () => NOW })).request("/")).text();
  for (const text of [google, plain]) {
    expect(text).toContain(
      `<h1>WhenDoWe</h1>\n${LINE}\n<p><a href="${SIGN_IN_PATH}">Sign in</a></p>`,
    );
    expect(text).not.toContain("One canonical event");
    expect(text).not.toContain("MVP-1");
    expect(text).not.toContain(NOT_CONFIGURED);
    expect(text).not.toContain(CONNECT_PATH);
  }
});

it("signed in, Google Calendar is on the account page, not home; without credentials, on neither", async () => {
  const h = await withGoogle();
  const home = await h.page("/");
  expect(home).not.toContain("Connect Google Calendar");
  expect(home).not.toContain(`action="${CONNECT_PATH}"`);
  const account = await h.page(ACCOUNT_PATH);
  expect(account).toContain(`<h2 id="google">Google Calendar</h2>
<form method="post" action="${CONNECT_PATH}">
  <input type="hidden" name="csrf" value="${h.ann.csrf}" />
  <button type="submit">Connect Google Calendar</button>
</form>`);

  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  for (const path of ["/", ACCOUNT_PATH]) {
    const text = await (await b.request(path)).text();
    expect(text, path).not.toContain("Google Calendar");
    expect(text, path).not.toContain(NOT_CONFIGURED);
  }
});

it("only an operator is told Google credentials are not configured, on the operator page", async () => {
  const b = await browser({ now: () => NOW, capabilities: OPERATED });
  await addAccount(b, "ann@example.org");
  const page = await (await b.request(OPERATOR_PATH)).text();
  expect(page).toContain(
    `<p class="muted">${NOT_CONFIGURED}, so nobody can connect Google Calendar or sign in with Google.</p>`,
  );
  const h = await withGoogle({ capabilities: OPERATED });
  expect(await h.page(OPERATOR_PATH)).not.toContain(NOT_CONFIGURED);
});

it("an empty list offers its starts, Add and Ask when being its main buttons", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const { text, csrf } = await home(b);
  expect(text).toContain("Nothing planned yet.");
  expect(text.split('class="primary"')).toHaveLength(3);
  expect(text).toContain(
    `<form method="post" action="${ASK_PATH}"><input type="hidden" name="csrf" value="${csrf}" />`,
  );
  // Add, then Ask when, side by side (rc79).
  expect(text).toContain(
    `<label for="start-title">What are you planning? <span class="muted">(optional)</span></label><span class="pair"><input id="start-title" name="title" maxlength="200" autocomplete="off" /><span class="two"><button class="primary" type="submit" formaction="${ADD_PATH}">Add</button><button class="primary" type="submit">Ask when</button></span></span>`,
  );
  expect(text).toContain(
    "<li><strong>Add</strong>, above: put something in your own calendar.</li>",
  );
  expect(text).toContain("<li><strong>Ask when</strong>, beside it:");
  expect(text).toContain(`<li><a href="${FOLLOWING_PATH}">Follow a calendar</a>:`);
  expect(text).toContain(`<li><a href="${WHATS_ON_VIEW}#add">Add to WhenDoWe</a>:`);
});

it("after following a calendar, the page says so and leads to What's on; its GET writes nothing", async () => {
  const b = await browser({ now: () => NOW, publicGet: swingWings });
  await addAccount(b, "ann@example.org");
  const { csrf } = await home(b);
  const res = await b.request(FOLLOWING_PATH, post({ csrf, link: LINK, for: "me" }));
  expect(res.status).toBe(303);
  const location = res.headers.get("location") ?? "";
  const id = /^\/following\?followed=([0-9a-f-]+)#f-\1$/.exec(location)?.[1] ?? "";
  expect(id, location).not.toBe("");

  const before = b.writes;
  const shown = await (await b.request(location)).text();
  expect(b.writes).toBe(before);
  expect(shown).toContain(
    `<h1>Calendars you follow</h1>\n<p role="status"><strong>Following Swing Wings</strong> · <a href="${WHATS_ON_VIEW}">See what's on</a></p>`,
  );
  // Only once, and only for a follow of yours.
  expect(await (await b.request(FOLLOWING_PATH)).text()).not.toContain('role="status"');
  expect(await (await b.request(`${FOLLOWING_PATH}?followed=nope`)).text()).not.toContain(
    'role="status"',
  );
  const bob = b.another();
  await addAccount(bob, "bob@example.org");
  expect(await (await bob.request(location)).text()).not.toContain("Swing Wings");
});

it("looks the same on What's on with nothing on it", async () => {
  const b = await browser();
  await addAccount(b, "ann@example.org");
  for (const path of ["/", "/?show=on", "/?show=on&known=1"])
    expect(await (await b.request(path)).text()).toContain(".start .pair { display: flex;");
});
