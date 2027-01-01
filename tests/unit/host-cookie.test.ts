// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import {
  buildFlowClearCookie,
  buildFlowSetCookie,
  readFlowCookie,
} from "../../src/oauth/flow-cookie.js";
import { issueLoginToken } from "../../src/people/login.js";
import { pageMarkCookie } from "../../src/web/page-mark.js";
import { CONFIRM_PATH } from "../../src/web/routes/auth.js";
import { sessionCookie } from "../../src/web/session.js";
import { addAccount, browser, home, post, tokensIn } from "../property/one-browser.js";

// The cookies that decide who a browser is signed in as can be set by this host alone (DESIGN
// §13). Another host of the same domain can set a cookie only under the plain name, which an
// instance on https doesn't read.

const NOW = "2101-10-01T10:00:00.000Z";

/** What a browser asks of a `__Host-` name, or it drops the cookie. */
function kept(set: string): boolean {
  const attributes = set.split(";").map((a) => a.trim().toLowerCase());
  return (
    attributes.includes("secure") &&
    attributes.includes("path=/") &&
    !attributes.some((a) => a.startsWith("domain"))
  );
}

it("a session another host put in the browser signs nobody in, beside one's own or without", async () => {
  const mallory = await browser({ now: () => NOW });
  await addAccount(mallory, "mallory@example.org");
  const planted = tokensIn(mallory.cookie)[0] ?? "";

  const ann = mallory.another();
  ann.jar.set("wdw_session", planted);
  expect(await (await ann.request("/")).text()).not.toContain("mallory@example.org");
  expect((await ann.request("/account")).status).toBe(303);

  await addAccount(ann, "ann@example.org");
  ann.jar.set("wdw_session", planted);
  const page = await (await ann.request("/account")).text();
  expect(page).toContain("ann@example.org");
  expect(page).not.toContain("mallory@example.org");
});

it("a mark another host put in the browser doesn't vouch for a form that signs in", async () => {
  const b = await browser({ now: () => NOW });
  const issued = await issueLoginToken(b.storage, "mallory@example.org", { now: NOW });
  if (!issued.ok) throw new Error("no link");
  const mark = "m".repeat(43);
  b.jar.set("wdw_page", mark);
  const form = post({ t: issued.token, page: mark });
  const res = await b.request(CONFIRM_PATH, {
    ...form,
    headers: { ...Object.fromEntries(new Headers(form.headers)), origin: "null" },
  });
  expect(res.headers.get("location")).toContain(`${CONFIRM_PATH}?t=`);
  expect(b.cookie).toBe("");
});

it("a Google sign-in begun elsewhere isn't read from the plain name", () => {
  expect(readFlowCookie("wdw_oauth_flow=planted")).toBeNull();
  expect(readFlowCookie("wdw_oauth_flow=planted; __Host-wdw_oauth_flow=own")).toBe("own");
});

it("over https each is set and cleared as a browser requires of the name", async () => {
  const b = await browser({ now: () => NOW });
  const sets: string[] = [buildFlowSetCookie("v"), buildFlowClearCookie()];
  const issued = await issueLoginToken(b.storage, "ann@example.org", { now: NOW });
  if (!issued.ok) throw new Error("no link");
  const asked = await b.request(`${CONFIRM_PATH}?t=${issued.token}`);
  sets.push(...asked.headers.getSetCookie());
  const signedIn = await b.request(CONFIRM_PATH, post({ t: issued.token }));
  sets.push(...signedIn.headers.getSetCookie());
  const out = await b.request("/auth/sign-out", post({ csrf: (await home(b)).csrf }));
  sets.push(...out.headers.getSetCookie());
  for (const name of [sessionCookie(true), pageMarkCookie(true), "__Host-wdw_oauth_flow"])
    expect(sets.some((s) => s.startsWith(`${name}=`))).toBe(true);
  for (const set of sets) expect({ set, kept: kept(set) }).toEqual({ set, kept: true });
  expect(sets.filter((s) => !s.startsWith("__Host-"))).toEqual([]);
  expect(b.cookie).toBe("");
});

it("an instance on http, which can't have such names, keeps the plain ones", () => {
  expect([sessionCookie(false), pageMarkCookie(false)]).toEqual(["wdw_session", "wdw_page"]);
  expect(buildFlowSetCookie("v", { secure: false })).toMatch(/^wdw_oauth_flow=v; Path=\/oauth;/);
  expect(readFlowCookie("wdw_oauth_flow=own", { secure: false })).toBe("own");
});
