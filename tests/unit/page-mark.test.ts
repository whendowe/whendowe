// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { createGroup, findGroupForMember } from "../../src/people/group.js";
import { createInvite } from "../../src/people/invite.js";
import { issueLoginToken } from "../../src/people/login.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { makeSetupLink } from "../../src/people/setup.js";
import { pageMarkCookie } from "../../src/web/page-mark.js";
import { CONFIRM_PATH } from "../../src/web/routes/auth.js";
import { INVITE_PATH } from "../../src/web/routes/groups.js";
import { SETUP_PATH } from "../../src/web/routes/setup.js";
import { type Browser, browser, home, post } from "../property/one-browser.js";

// A link signs a browser in only from the link's own page, open in that browser (DESIGN §13):
// a sign-in link's, a group invite's and the setup link's.

const NOW = "2027-01-04T10:00:00.000Z";
const capabilities = { default: "all", operators: [] } as const;

/** Each kind of link: how it is made, and what else its form asks. */
const LINKS: Record<
  string,
  {
    readonly path: string;
    readonly make: (b: Browser) => Promise<string>;
    readonly fields: Record<string, string>;
    readonly as: string;
  }
> = {
  "a sign-in link": {
    path: CONFIRM_PATH,
    make: async (b) => {
      const issued = await issueLoginToken(b.storage, "kim@example.org", { now: NOW });
      if (!issued.ok) throw new Error("no link");
      return issued.token;
    },
    fields: {},
    as: "kim@example.org",
  },
  "a group invite": {
    path: INVITE_PATH,
    make: async (b) => {
      const dm = await findOrCreatePerson(b.storage, "dm@example.org", { now: NOW });
      const { id } = await createGroup(b.storage, { name: "Table", creatorId: dm.id, now: NOW });
      const access = await findGroupForMember(b.storage, id, dm.id);
      if (access === null) throw new Error("no group");
      const made = await createInvite(b.storage, access, {
        email: "lee@example.org",
        invitedBy: dm.id,
        editTier: "view",
        visibility: "FULL",
        now: NOW,
      });
      if (!made.ok) throw new Error("no invite");
      return made.token;
    },
    fields: {},
    as: "lee@example.org",
  },
  "the setup link": {
    path: SETUP_PATH,
    make: async (b) => {
      const made = await makeSetupLink(b.storage, capabilities, { now: NOW });
      if (!made.ok) throw new Error("no setup link");
      return made.token;
    },
    fields: { name: "Ann", email: "ann@example.org" },
    as: "ann@example.org",
  },
};

/** A form as a browser sends it: these pages send no referrer, so the origin is "null". */
const sent = (fields: Record<string, string>): RequestInit => {
  const init = post(fields);
  return { ...init, headers: { ...init.headers, origin: "null" } };
};
const markIn = (page: string) => /name="page" value="([^"]+)"/.exec(page)?.[1] ?? "";

it.each(Object.entries(LINKS))("%s signs in from its own page and no other", async (_, link) => {
  const b = await browser({ now: () => NOW, capabilities });
  const t = await link.make(b);
  const page = `${link.path}?t=${t}`;

  // No page of ours was open here: the link's page is shown, which asks; nothing was used.
  const before = b.writes;
  const guesses: Record<string, string>[] = [{}, { page: "" }, { page: "A".repeat(43) }];
  for (const guess of guesses) {
    const res = await b.request(link.path, sent({ t, ...link.fields, ...guess }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(page);
    expect(res.headers.get("set-cookie")).toBeNull();
  }
  expect(b.writes).toBe(before);
  expect((await home(b)).active).toBeNull();

  // Open here, a form that doesn't carry this browser's mark still isn't that page's.
  const shown = await b.request(page);
  const cookie = shown.headers.get("set-cookie") ?? "";
  expect(cookie).toContain(`${pageMarkCookie(true)}=`);
  for (const part of ["HttpOnly", "Secure", "SameSite=Lax"]) expect(cookie).toContain(part);
  const mark = markIn(await shown.text());
  const elsewhere = b.another();
  const theirs = markIn(await (await elsewhere.request(page)).text());
  expect(theirs).not.toBe(mark);
  const other = await b.request(link.path, sent({ t, ...link.fields, page: theirs }));
  expect(other.headers.get("location")).toBe(page);
  expect((await home(b)).active).toBeNull();

  // A second page open beside it shares the mark, so either works.
  expect(markIn(await (await b.request(page)).text())).toBe(mark);
  const done = await b.request(link.path, sent({ t, ...link.fields, page: mark }));
  expect(done.status).toBe(303);
  expect(done.headers.get("location")).not.toBe(page);
  expect((await home(b)).active).toBe(link.as);
});
