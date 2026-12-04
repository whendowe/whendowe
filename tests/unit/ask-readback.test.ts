// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { ASK_PATH } from "../../src/web/routes/ask.js";
import { addAccount, browser, home, post } from "../property/one-browser.js";

// rc63 K1 (DESIGN §10 *The Ask page, shorter*): the read-back is one sentence written whole for
// each case. It names who is asked, up to three, then counts the rest; an address given a name
// reads as that name; and the second line under the button is gone.

const NOW = "2101-12-01T09:00:00.000Z";

const PIZZA = {
  title: "Pizza",
  tzid: "Europe/Prague",
  o0e0day: "2101-12-17",
  o0e0from: "19:00",
  o0e0to: "21:00",
  new_from: "19:00",
  new_hours: "2",
};

async function asking(fields: Record<string, string>) {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "mara@example.org");
  const res = await b.request(ASK_PATH, post({ csrf: (await home(b)).csrf }));
  const path = res.headers.get("location") ?? "";
  await b.request(path, post({ csrf: (await home(b)).csrf, ...PIZZA, ...fields, act: "save" }));
  const page = await (await b.request(path)).text();
  return /<p class="readback">(.*?)<\/p>/s.exec(page)?.[1] ?? "";
}

it("names one, two and three people whole, then counts the rest", async () => {
  expect(await asking({ email: "a@example.org" })).toBe(
    "Emails a@example.org in a minute, asking whether <strong>A</strong> works for “Pizza”. If it does, it happens.",
  );
  expect(await asking({ email: "a@example.org b@example.org c@example.org" })).toContain(
    "Emails a@example.org, b@example.org and c@example.org in a minute,",
  );
  expect(
    await asking({ email: "a@example.org b@example.org c@example.org d@example.org" }),
  ).toContain("Emails a@example.org, b@example.org, c@example.org and 1 other in a minute,");
  expect(
    await asking({
      email: "a@example.org b@example.org c@example.org d@example.org e@example.org",
    }),
  ).toContain("Emails a@example.org, b@example.org, c@example.org and 2 others in a minute,");
});

it("an address given a name reads as the name, escaped", async () => {
  const said = await asking({
    pc_0: "e:ann@example.org",
    pn_0: "Ann <b>",
    pc_1: "e:bo@example.org",
  });
  expect(said).toContain("Emails Ann &lt;b&gt; and bo@example.org in a minute,");
});

it("without a title it asks whether A works, and says nothing about what for", async () => {
  expect(await asking({ title: "", email: "a@example.org" })).toBe(
    "Emails a@example.org in a minute, asking whether <strong>A</strong> works. If it does, it happens.",
  );
});

it("the line under the button is gone", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "mara@example.org");
  const res = await b.request(ASK_PATH, post({ csrf: (await home(b)).csrf }));
  const path = res.headers.get("location") ?? "";
  await b.request(
    path,
    post({ csrf: (await home(b)).csrf, ...PIZZA, email: "a@example.org", act: "save" }),
  );
  const page = await (await b.request(path)).text();
  expect(page).not.toContain("a minute later");
  expect(page).not.toContain("until then you can undo it");
});
