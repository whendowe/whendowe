// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { stmt } from "../../src/db/port.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { type OptionEventInput, questionThreadStatements } from "../../src/plans/plan.js";
import { issueShareLink } from "../../src/plans/share.js";
import { findThreadForMember } from "../../src/plans/thread.js";
import { issueVoteLinks } from "../../src/plans/vote-link.js";
import { spanText, whenText } from "../../src/plans/weeks.js";
import { PLANS_PATH } from "../../src/web/routes/plans.js";
import { VOTE_PATH } from "../../src/web/routes/respond.js";
import { SHARE_PATH } from "../../src/web/routes/share.js";
import { addAccount, type Browser, browser } from "../property/one-browser.js";

// Every event of an option (DESIGN §10 rc78): whoever is asked by a link sees each one's day,
// time, name and place before they answer. The page is driven in tests/browser/plans.spec.ts.

const NOW = "2101-11-01T09:00:00.000Z";
const evening = (day: string, title?: string): OptionEventInput => ({
  startLocal: `${day}T19:00`,
  endLocal: `${day}T21:00`,
  allDay: false,
  ...(title === undefined ? {} : { title }),
});

/** Mara asks David and Ana which of these options suit: a mailed link's page and the shared one's. */
async function asked(
  b: Browser,
  options: OptionEventInput[][],
  fields: { title?: string; location?: string | null } = {},
) {
  await addAccount(b, "mara@example.org");
  const person = (n: string) => findOrCreatePerson(b.storage, `${n}@example.org`, { now: NOW });
  const [mara, david, ana] = [await person("mara"), await person("david"), await person("ana")];
  const { threadId, statements } = await questionThreadStatements(b.storage, {
    creatorId: mara.id,
    group: null,
    fields: {
      title: "Course",
      location: null,
      description: null,
      tzid: "Europe/Prague",
      rrule: null,
      ...fields,
    },
    options,
    people: [david.id, ana.id],
    now: NOW,
  });
  await b.storage.batch(statements);
  const access = await findThreadForMember(b.storage, threadId, mara.id);
  if (access === null) throw new Error("mara's question");
  const links = await issueVoteLinks(b.storage, access, { now: NOW });
  if (links.kind !== "issued") throw new Error(links.kind);
  const shared = await issueShareLink(b.storage, access, { now: NOW });
  if (shared.kind !== "issued") throw new Error(shared.kind);
  const mine = links.links.find((l) => l.personId === david.id)?.token ?? "";
  const get = async (path: string) => (await b.request(path)).text();
  return {
    thread: () => get(`${PLANS_PATH}/${threadId}`),
    /** The shared link as a chat reads it, signed in to nothing. */
    unknown: async () =>
      (await b.another().request(`${SHARE_PATH}?t=${encodeURIComponent(shared.token)}`)).text(),
    /** Both links' pages: they must say the same. */
    links: async () => [
      await get(`${VOTE_PATH}?t=${encodeURIComponent(mine)}`),
      await get(`${SHARE_PATH}?t=${encodeURIComponent(shared.token)}`),
    ],
  };
}

/** The list view's options, one string each: what stands before the answer buttons. */
function before(page: string): string[] {
  const list = page.slice(page.indexOf('data-view="list"'), page.indexOf('data-view="table"'));
  return list
    .split('<div class="opt">')
    .slice(1)
    .map((o) => o.slice(0, o.indexOf('<div class="seg answer"')));
}

/** The words of some markup, its tags dropped; each item of a list ends with a bar. */
const words = (s: string) =>
  s
    .replace(/<\/(li|ul|summary)>/g, "|")
    .replace(/<[^>]+>/g, "")
    .replace(/\|+/g, "|");

it("lists each event's day, time, own name and the place they share, before the buttons", async () => {
  const b = await browser({ now: () => NOW });
  const q = await asked(
    b,
    [
      [evening("2101-11-10"), evening("2101-11-17", "<i>Bring shoes</i>"), evening("2101-11-24")],
      [evening("2101-11-12"), evening("2101-11-19")],
    ],
    { location: "The <b>hall</b>" },
  );
  for (const page of await q.links()) {
    const [a = "", second = "", ...more] = before(page);
    expect(more).toEqual([]);
    expect(words(a)).toMatch(
      /^ACourse · 3 eventsThu 10 Nov, 19:00–21:00\|Thu 17 Nov, 19:00–21:00 · &lt;i&gt;Bring shoes&lt;\/i&gt;\|Thu 24 Nov, 19:00–21:00\|📍 The &lt;b&gt;hall&lt;\/b&gt;from /,
    );
    expect(words(second)).toMatch(/^BCourse · 2 eventsSat 12 Nov, .*\|Sat 19 Nov, .*\|📍 The /);
    expect(a).not.toContain("<details");
    // Each is a time the reader's own clock is said beside, and the page names its zone once.
    expect(a.match(/<time datetime="[^"]+" data-until="[^"]+">/g)).toHaveLength(3);
    expect(a).toContain('<time datetime="2101-11-10T19:00+01:00"');
    expect(page.split("Times are in Prague.")).toHaveLength(2);
  }
});

it("says each one's place where they differ", async () => {
  const b = await browser({ now: () => NOW });
  const q = await asked(b, [[evening("2101-11-10"), evening("2101-11-17")]], { location: "Hall" });
  await b.storage.batch([
    stmt(
      "UPDATE plan_event SET location = ? WHERE start_local LIKE ?",
      "Ann's garden",
      "2101-11-17%",
    ),
  ]);
  for (const page of await q.links()) {
    const [only = ""] = before(page);
    expect(words(only)).toMatch(
      /Thu 10 Nov, 19:00–21:00 · 📍 Hall\|Thu 17 Nov, 19:00–21:00 · 📍 Ann&#39;s garden\|from /,
    );
  }
});

it("puts the later ones of a long list behind a line that says which, and drops none", async () => {
  const b = await browser({ now: () => NOW });
  const days = ["12-01", "12-08", "12-15", "12-22", "12-29"].map((d) => `2101-${d}`);
  const next = ["01-05", "01-12", "01-19"].map((d) => `2102-${d}`);
  const q = await asked(b, [
    [...days, ...next].map((d) => evening(d)),
    [...days, ...next.slice(0, 2)].map((d) => evening(d)),
  ]);
  for (const page of await q.links()) {
    const [eight = "", seven = ""] = before(page);
    const [open = "", folded = "", ...more] = eight.split('<details class="dates-more">');
    expect(more).toEqual([]);
    expect(open.match(/<li>/g)).toHaveLength(6);
    // The year is said once it isn't this one, on the days and on the line over the rest.
    expect(words(open)).toContain("Thu 29 Dec, 19:00–21:00|Thu 5 Jan 2102, 19:00–21:00|");
    expect(words(folded)).toMatch(
      /^2 more, Thu 12 Jan 2102 – Thu 19 Jan 2102\|Thu 12 Jan 2102, 19:00–21:00\|Thu 19 Jan 2102, 19:00–21:00\|/,
    );
    // A tap that would show one line only costs what the line does.
    expect(seven).not.toContain("<details");
    expect(seven.match(/<li>/g)).toHaveLength(7);
  }
});

it("the question's own page lists them all too, for a member who answers there", async () => {
  const b = await browser({ now: () => NOW });
  const q = await asked(b, [
    [evening("2101-11-10"), evening("2101-11-17")],
    [evening("2101-11-12"), evening("2101-11-19")],
  ]);
  const page = await q.thread();
  const [a = "", second = ""] = before(page);
  expect(words(a)).toMatch(/^ACourse · 2 eventsThu 10 Nov, 19:00–21:00\|Thu 17 Nov, 19:00–21:00\|/);
  expect(words(second)).toMatch(/^BCourse · 2 eventsSat 12 Nov, 19:00–21:00\|Sat 19 Nov, /);
  expect(page.split("Times are in Prague.")).toHaveLength(2);
});

it("an option of one event says its year when it isn't this one, wherever it stands", async () => {
  const b = await browser({ now: () => NOW });
  const q = await asked(b, [[evening("2101-12-29")], [evening("2102-01-05")]]);
  const pages = [await q.thread(), ...(await q.links())];
  for (const page of pages) {
    const [a = "", second = ""] = before(page);
    expect(words(a)).toMatch(/^AThu 29 Dec, 19:00–21:00/);
    expect(words(second)).toMatch(/^BThu 5 Jan 2102, 19:00–21:00/);
    // In the list, the table and the calendar alike.
    expect(page).toContain("Thu 5 Jan 2102, ");
    expect(words(page)).not.toMatch(/Thu 5 Jan, 19:00/);
  }
  // The card a chat draws of the link.
  expect(await q.unknown()).toMatch(
    /og:description" content="[^"]*Thu 29 Dec, 19:00–21:00 · Thu 5 Jan 2102, 19:00/,
  );
});

it("a day says its year only when it isn't this one's", () => {
  const over = { allDay: false, startLocal: "2026-12-31T20:00", endLocal: "2027-01-01T02:00" };
  expect(whenText(over)).toBe("Thu 31 Dec 20:00 – Fri 1 Jan 02:00");
  expect(whenText(over, "2026-12-26")).toBe("Thu 31 Dec 20:00 – Fri 1 Jan 2027 02:00");
  expect(whenText(over, "2027-01-02")).toBe("Thu 31 Dec 2026 20:00 – Fri 1 Jan 02:00");
  const days = { allDay: true, startLocal: "2027-01-02", endLocal: "2027-01-03" };
  expect(whenText(days, "2026-12-26")).toBe("Sat 2 Jan 2027, all day");
  expect(whenText({ ...days, endLocal: "2027-01-05" }, "2026-12-26")).toBe(
    "Sat 2 Jan 2027 – Mon 4 Jan 2027",
  );
  expect(spanText([over, days], "2026-12-26")).toBe("Thu 31 Dec – Sat 2 Jan 2027");
  expect(spanText([days], "2026-12-26")).toBe("Sat 2 Jan 2027");
});
