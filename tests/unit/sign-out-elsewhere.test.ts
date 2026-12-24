// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { stmt } from "../../src/db/port.js";
import { ACCOUNT_PATH } from "../../src/web/layout.js";
import { SIGN_IN_PATH, SIGN_OUT_PATH } from "../../src/web/routes/auth.js";
import { SIGN_OUT_ELSEWHERE_PATH } from "../../src/web/routes/sessions.js";
import { addAccount, type Browser, browser, home, post } from "../property/one-browser.js";

// Sign out beside each place you're signed in (DESIGN §10 rc60's list, rc74 "revocable"): only
// your own, by POST with the page's token, and never the session you are looking from by mistake.

const NOW = "2027-01-04T10:00:00.000Z";

/** The list's rows: where each form goes, its session, and whether it is this browser. */
async function rows(b: Browser) {
  const page = await (await b.request(ACCOUNT_PATH)).text();
  const list = /<h2 id="signed-in">[\s\S]*?<\/ul>/.exec(page)?.[0] ?? "";
  return [...list.matchAll(/<li>([\s\S]*?)<\/li>/g)].map(([, li = ""]) => ({
    to: /action="([^"]+)"/.exec(li)?.[1],
    session: /name="session" value="([^"]+)"/.exec(li)?.[1] ?? "",
    here: li.includes("this browser"),
  }));
}

async function two() {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const phone = b.another();
  await addAccount(phone, "ann@example.org");
  return { b, phone, csrf: (await home(b)).csrf };
}

it("signs out the other place, and leaves this one", async () => {
  const { b, phone, csrf } = await two();
  const listed = await rows(b);
  expect(listed.map((r) => [r.here, r.to]).sort()).toEqual([
    [false, SIGN_OUT_ELSEWHERE_PATH],
    [true, SIGN_OUT_PATH],
  ]);
  const other = listed.find((r) => !r.here)?.session ?? "";
  const res = await b.request(SIGN_OUT_ELSEWHERE_PATH, post({ csrf, session: other }));
  expect([res.status, res.headers.get("location")]).toEqual([303, `${ACCOUNT_PATH}#signed-in`]);
  expect((await home(phone)).active).toBeNull();
  expect((await home(b)).active).toBe("ann@example.org");
  expect(await rows(b)).toHaveLength(1);
});

it("this browser's own row is the header's Sign out; its id sent to the other changes nothing", async () => {
  const { b, phone, csrf } = await two();
  const mine = (await rows(b)).find((r) => r.here)?.session ?? "";
  await b.request(SIGN_OUT_ELSEWHERE_PATH, post({ csrf, session: mine }));
  expect((await home(b)).active).toBe("ann@example.org");
  await b.request(SIGN_OUT_PATH, post({ csrf, session: mine }));
  expect((await home(b)).active).toBeNull();
  expect((await home(phone)).active).toBe("ann@example.org");
});

it("never someone else's, nor without the page's token, nor by a GET", async () => {
  const { b, phone, csrf } = await two();
  const bob = b.another();
  await addAccount(bob, "bob@example.org");
  const [bobs] = await rows(bob);
  const other = (await rows(b)).find((r) => !r.here)?.session ?? "";
  await b.request(SIGN_OUT_ELSEWHERE_PATH, post({ csrf, session: bobs?.session ?? "" }));
  expect((await home(bob)).active).toBe("bob@example.org");
  const stranger = { csrf: (await home(bob)).csrf, session: other };
  await bob.request(SIGN_OUT_ELSEWHERE_PATH, post(stranger));
  expect((await b.request(SIGN_OUT_ELSEWHERE_PATH, post({ session: other }))).status).toBe(403);
  expect((await b.request(SIGN_OUT_ELSEWHERE_PATH, post(stranger))).status).toBe(403);
  expect((await b.request(`${SIGN_OUT_ELSEWHERE_PATH}?session=${other}`)).status).toBe(404);
  const out = await b.another().request(SIGN_OUT_ELSEWHERE_PATH, post({ csrf, session: other }));
  expect(out.headers.get("location")).toContain(SIGN_IN_PATH);
  await b.request(SIGN_OUT_ELSEWHERE_PATH, post({ csrf }));
  expect((await home(phone)).active).toBe("ann@example.org");
  const over = await b.storage.query(stmt("SELECT id FROM session WHERE revoked_at IS NOT NULL"));
  expect(over).toEqual([]);
});
