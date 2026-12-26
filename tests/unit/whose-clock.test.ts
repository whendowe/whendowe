// SPDX-License-Identifier: AGPL-3.0-or-later
import { runInNewContext } from "node:vm";
import { Temporal } from "temporal-polyfill";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { stmt } from "../../src/db/port.js";
import { instants } from "../../src/events/day-list.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { acceptPlan, createPollThread, questionThreadStatements } from "../../src/plans/plan.js";
import { issueShareLink } from "../../src/plans/share.js";
import { findThreadForMember } from "../../src/plans/thread.js";
import { issueVoteLinks } from "../../src/plans/vote-link.js";
import { EVENTS_PATH } from "../../src/web/routes/events.js";
import { PLANS_PATH } from "../../src/web/routes/plans.js";
import { VOTE_PATH } from "../../src/web/routes/respond.js";
import { SHARE_PATH } from "../../src/web/routes/share.js";
import {
  clockAssets,
  clockLine,
  listClock,
  listClockLine,
  timeIn,
  whenTime,
  type Zoned,
  zonePlace,
} from "../../src/web/whose-clock.js";
import { addAccount, type Browser, browser, post } from "../property/one-browser.js";

// Whose clock (DESIGN §10 rc73): the page names its zone once and carries each time's instants;
// the script says when that is on the reader's clock. The script is extracted from the rendered
// assets and run without a document, so these check exactly what browsers get. The page itself
// is driven in tests/browser/whose-clock.spec.ts.

const assets = clockAssets().value;
const source = assets.slice(assets.indexOf("<script>") + 8, assets.lastIndexOf("</script>"));
const sandbox: { WhenDoWeClock?: unknown } = {};
runInNewContext(source, sandbox);
const fn = z.custom<(...args: unknown[]) => unknown>((v) => typeof v === "function");
const api = z.object({ read: fn, agrees: fn, yours: fn }).parse(sandbox.WhenDoWeClock);

const at = (startLocal: string, endLocal: string, tzid = "Europe/Prague"): Zoned => ({
  allDay: false,
  startLocal,
  endLocal,
  tzid,
});

/** What a reader in `zone` is told beside a time, or null when their clock agrees with it. */
function reader(zone: string, e: Zoned): string | null {
  const [, start, end] = /datetime="([^"]+)" data-until="([^"]+)"/.exec(String(whenTime(e))) ?? [];
  const ahead = (ms: number) =>
    Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(zone).offsetNanoseconds / 6e10;
  const [a, b] = [api.read(start), api.read(end)];
  return z.boolean().parse(api.agrees(a, b, ahead))
    ? null
    : z.string().parse(api.yours(a, b, ahead));
}

const evening = at("2026-12-29T19:00", "2026-12-29T21:00");

it("holds nothing a tagged template would cook (backslash, backtick, dollar-brace)", () => {
  expect(source).not.toMatch(/[\\`]|\$\{/);
});

describe("the reader's own time", () => {
  it("is said nowhere where the clock agrees, whatever its zone is called", () => {
    expect(reader("Europe/Prague", evening)).toBeNull();
    expect(reader("Europe/Berlin", evening)).toBeNull();
    // Lagos has Prague's clock in winter, and not in summer.
    expect(reader("Africa/Lagos", evening)).toBeNull();
    expect(reader("Africa/Lagos", at("2026-07-14T19:00", "2026-07-14T21:00"))).toBe("18:00–20:00");
  });

  it("is the time alone on the same day, and has its day when that differs", () => {
    expect(reader("America/New_York", evening)).toBe("13:00–15:00");
    expect(reader("Asia/Tokyo", evening)).toBe("Wed 30 Dec, 03:00–05:00");
    expect(reader("America/New_York", at("2026-12-29T03:00", "2026-12-29T05:00"))).toBe(
      "Mon 28 Dec, 21:00–23:00",
    );
  });

  it("has both days when midnight comes between, on their clock or on the event's", () => {
    expect(reader("Asia/Kolkata", evening)).toBe("Tue 29 Dec 23:30 – Wed 30 Dec 01:30");
    // Two days in Prague, one evening in New York.
    expect(reader("America/New_York", at("2026-12-29T22:00", "2026-12-30T02:00"))).toBe(
      "Tue 29 Dec, 16:00–20:00",
    );
    // Over new year.
    expect(reader("Asia/Tokyo", at("2026-12-31T15:00", "2026-12-31T17:00"))).toBe(
      "Thu 31 Dec 23:00 – Fri 1 Jan 01:00",
    );
  });

  it("reads zones with half and quarter hours, ahead and behind", () => {
    expect(reader("Asia/Kolkata", at("2026-12-29T10:00", "2026-12-29T11:00"))).toBe("14:30–15:30");
    expect(reader("Asia/Kathmandu", at("2026-12-29T10:00", "2026-12-29T11:00"))).toBe(
      "14:45–15:45",
    );
    const stJohns = at("2026-12-29T10:00", "2026-12-29T11:00", "America/St_Johns");
    expect(reader("Europe/Prague", stJohns)).toBe("14:30–15:30");
    expect(reader("America/St_Johns", stJohns)).toBeNull();
  });

  it("follows each clock's own changes, between two times and within one", () => {
    // Between Europe's change (25 October) and America's (1 November), five hours, not six.
    expect(reader("America/New_York", at("2026-10-28T19:00", "2026-10-28T21:00"))).toBe(
      "14:00–16:00",
    );
    expect(reader("America/New_York", at("2026-11-04T19:00", "2026-11-04T21:00"))).toBe(
      "13:00–15:00",
    );
    // The night Prague's clocks go back: 01:00 to 04:00 is four hours, and Lagos agrees at its
    // end only.
    const night = at("2026-10-25T01:00", "2026-10-25T04:00");
    expect(reader("Africa/Lagos", night)).toBe("00:00–04:00");
    expect(reader("Europe/Prague", night)).toBeNull();
  });

  it("takes nothing that isn't an instant with its offset", () => {
    expect(api.read("2026-12-29T19:00")).toBeNull();
    expect(api.read("2026-12-29T18:00Z")).toBeNull();
    expect(api.read("soon+01:00")).toBeNull();
    expect(api.read(null)).toBeNull();
  });
});

describe("the page's line", () => {
  const day = { allDay: true, startLocal: "2026-12-29", endLocal: "2026-12-30", tzid: null };

  it("names the place, or the offset of a zone that has none", () => {
    expect(zonePlace("Europe/Prague")).toBe("Prague");
    expect(zonePlace("America/Argentina/Buenos_Aires")).toBe("Buenos Aires");
    expect(zonePlace("UTC")).toBe("UTC");
    // Its sign is the other way round: GMT-2 is two hours ahead.
    expect(zonePlace("Etc/GMT-2")).toBe("UTC+2");
    expect(zonePlace("Etc/GMT+11")).toBe("UTC-11");
  });

  it("is there once for any timed one, and not when all are all-day", () => {
    expect(String(clockLine([day, evening, evening]))).toContain(">Times are in Prague.</p>");
    expect(String(clockLine([day]))).toBe("");
    expect(String(clockLine([]))).toBe("");
    expect(whenTime(day)).toBe("Tue 29 Dec, all day");
  });

  it("isn't there for times in several zones: each says its own", () => {
    const london = at("2026-12-29T19:00", "2026-12-29T21:00", "Europe/London");
    const line = String(clockLine([evening, london]));
    expect(line).not.toContain("Times are in");
    expect(line).toContain("<script>");
    expect(String(whenTime(london, true))).toBe(
      '<time datetime="2026-12-29T19:00+00:00" data-until="2026-12-29T21:00+00:00">Tue 29 Dec, 19:00–21:00</time> (London time)',
    );
  });
});

// --- A list of events, on one clock (its pages: list-clock.test.ts) --------------------------

const NEW_YORK =
  '<time datetime="2026-11-24T10:00-05:00" data-until="2026-11-24T11:00-05:00" data-apart>10:00–11:00 (New York time)</time>';
const timed = (start: string, end: string, tzid: string | null) => ({
  allDay: false,
  startLocal: start,
  endLocal: end,
  tzid,
});

it("a list's zone is the one most of the first times are in; another clock's time names its own", () => {
  const prague = timed("2026-11-24T10:00", "2026-11-24T11:00", "Europe/Prague");
  const york = { ...prague, tzid: "America/New_York" };
  const berlin = { ...prague, tzid: "Europe/Berlin" };
  const clock = listClock(instants(), [york, prague, prague], [york, york, york]);
  expect(clock.zone).toBe("Europe/Prague");
  expect(String(timeIn(york, "10:00–11:00", clock))).toBe(NEW_YORK);
  // Berlin's clock is Prague's: the page's line is true of it.
  for (const e of [prague, berlin])
    expect(String(timeIn(e, "at ten", clock))).toBe(
      '<time datetime="2026-11-24T10:00+01:00" data-until="2026-11-24T11:00+01:00">at ten</time>',
    );
  expect(String(listClockLine(clock))).toContain(
    `data-clock>Times are in Prague, unless one says otherwise.</p>`,
  );
  const one = listClock(instants(), [prague, berlin]);
  expect(String(listClockLine(one))).toContain("data-clock>Times are in Prague.</p>");
  // The second only when none of the first has a clock.
  const day = { allDay: true, startLocal: "2026-11-24", endLocal: "2026-11-25", tzid: null };
  expect(listClock(instants(), [day], [york]).zone).toBe("America/New_York");
  const none = listClock(instants(), [day]);
  expect(listClockLine(none)).toBe("");
  expect(timeIn(day, "All day", none)).toBe("All day");
  // A time no clock can show stands as it is written.
  const odd = timed("not a time", "2026-11-24T11:00", "America/New_York");
  expect(timeIn(odd, "odd", clock)).toBe("odd");
});

// --- The pages ----------------------------------------------------------------------------

const NOW = "2101-11-01T10:00:00.000Z";
const LINE = "Times are in Prague.";

/** Mara asks David about two evenings, or two whole days; with a shared link too. */
async function question(b: Browser, allDay = false) {
  await addAccount(b, "mara@example.org");
  const mara = await findOrCreatePerson(b.storage, "mara@example.org", { now: NOW });
  const david = await findOrCreatePerson(b.storage, "david@example.org", { now: NOW });
  const { threadId, planIds } = await createPollThread(b.storage, {
    creatorId: mara.id,
    group: null,
    fields: {
      title: "Dinner",
      location: null,
      description: null,
      allDay,
      tzid: allDay ? null : "Europe/Prague",
    },
    candidates: allDay
      ? [
          { startLocal: "2101-12-04", endLocal: "2101-12-05" },
          { startLocal: "2101-12-05", endLocal: "2101-12-06" },
        ]
      : [
          { startLocal: "2101-12-04T19:00", endLocal: "2101-12-04T21:00" },
          { startLocal: "2101-12-05T19:00", endLocal: "2101-12-05T21:00" },
        ],
    people: [david.id],
    now: NOW,
  });
  const as = async () => {
    const access = await findThreadForMember(b.storage, threadId, mara.id);
    if (access === null) throw new Error("mara's question");
    return access;
  };
  const votes = await issueVoteLinks(b.storage, await as(), { now: NOW });
  if (votes.kind !== "issued") throw new Error(votes.kind);
  const shared = await issueShareLink(b.storage, await as(), { now: NOW });
  if (shared.kind !== "issued") throw new Error(shared.kind);
  const token = votes.links.find((l) => l.personId === david.id)?.token ?? "";
  const thread = `${PLANS_PATH}/${threadId}`;
  return {
    as,
    planId: planIds[0] ?? "",
    guest: [
      `${VOTE_PATH}?t=${encodeURIComponent(token)}`,
      `${SHARE_PATH}?t=${encodeURIComponent(shared.token)}`,
    ],
    member: [thread, `${thread}/p/${planIds[0] ?? ""}`],
    shareToken: shared.token,
  };
}

const TIME =
  '<time datetime="2101-12-04T19:00+01:00" data-until="2101-12-04T21:00+01:00">Sun 4 Dec, 19:00–21:00</time>';

it("every page of a question names its zone once, with each time's instants, and writes nothing", async () => {
  const b = await browser({ now: () => NOW });
  const q = await question(b);
  const before = b.writes;
  for (const path of [...q.guest, ...q.member]) {
    const page = await (await b.request(path)).text();
    expect(page.split(LINE), path.slice(0, 12)).toHaveLength(2);
    expect(page).toContain(TIME);
    expect(page).not.toContain("Europe/Prague</");
    expect(page).not.toContain("· Europe/Prague");
  }
  expect(b.writes).toBe(before);
});

it("a question of whole days names no zone", async () => {
  const b = await browser({ now: () => NOW });
  const q = await question(b, true);
  for (const path of [...q.guest, ...q.member]) {
    const page = await (await b.request(path)).text();
    expect(page).toContain("Sun 4 Dec, all day");
    expect(page).not.toContain("Times are in");
    expect(page).not.toContain("<time");
  }
});

it("the question and its link both show the times of options of several events, and say the zone", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "mara@example.org");
  const mara = await findOrCreatePerson(b.storage, "mara@example.org", { now: NOW });
  const david = await findOrCreatePerson(b.storage, "david@example.org", { now: NOW });
  const evening = (day: string) => ({
    startLocal: `${day}T19:00`,
    endLocal: `${day}T21:00`,
    allDay: false,
  });
  const { threadId, planIds, statements } = await questionThreadStatements(b.storage, {
    creatorId: mara.id,
    group: null,
    fields: {
      title: "Course",
      location: null,
      description: null,
      tzid: "Europe/Prague",
      rrule: null,
    },
    options: [
      [evening("2101-12-04"), evening("2101-12-05")],
      [evening("2101-12-11"), evening("2101-12-12")],
    ],
    people: [david.id],
    typed: new Map(),
    now: NOW,
  });
  await b.storage.batch(statements);
  const access = await findThreadForMember(b.storage, threadId, mara.id);
  if (access === null) throw new Error("mara's question");
  const shared = await issueShareLink(b.storage, access, { now: NOW });
  if (shared.kind !== "issued") throw new Error(shared.kind);
  const thread = `${PLANS_PATH}/${threadId}`;
  const own = await (await b.request(thread)).text();
  // rc78: the question's page lists every one of them, as the link's does.
  expect(own).toMatch(/<time [^>]+>Sun 4 Dec, 19:00–21:00<\/time>/);
  expect(own).toContain("Times are in Prague");
  // rc78: whoever has only the link reads every one of them there, so it says the zone.
  const link = await (
    await b.request(`${SHARE_PATH}?t=${encodeURIComponent(shared.token)}`)
  ).text();
  expect(link).toContain('<time datetime="2101-12-04T19:00+01:00"');
  expect(link.split(LINE)).toHaveLength(2);
  const page = await (await b.request(`${thread}/p/${planIds[0] ?? ""}`)).text();
  expect(page).toContain('<time datetime="2101-12-04T19:00+01:00"');
  expect(page.split(LINE)).toHaveLength(2);

  // Decided, and its second evening moved to London: no one line is true, so each says its own.
  // Mara decides since she shared it (rc29), so as she is in it now.
  const now = await findThreadForMember(b.storage, threadId, mara.id);
  if (now === null) throw new Error("mara's question");
  const chosen = await acceptPlan(b.storage, now, { planId: planIds[0] ?? "", now: NOW });
  expect(chosen.kind).toBe("accepted");
  await b.storage.batch([
    stmt(
      "UPDATE canonical_event SET tzid = ? WHERE start_local LIKE ?",
      "Europe/London",
      "2101-12-05%",
    ),
  ]);
  for (const path of [thread, `${SHARE_PATH}?t=${encodeURIComponent(shared.token)}`]) {
    const decided = await (await b.request(path)).text();
    expect(decided).not.toContain("Times are in");
    expect(decided).toContain("Sun 4 Dec, 19:00–21:00</time> (Prague time)");
    expect(decided).toContain("Mon 5 Dec, 19:00–21:00</time> (London time)");
  }
});

it("the page that asks for a name says it for the time tapped", async () => {
  const b = await browser({ now: () => NOW });
  const q = await question(b);
  const res = await b
    .another()
    .request(SHARE_PATH, post({ t: q.shareToken, [`plan_${q.planId}`]: "yes" }));
  const page = await res.text();
  expect(page).toContain(`<strong>yes</strong> to ${TIME}`);
  expect(page.split(LINE)).toHaveLength(2);
});

it("decided, the links, the question and the event say it; moved to another zone, that one", async () => {
  const b = await browser({ now: () => NOW });
  const q = await question(b);
  expect((await acceptPlan(b.storage, await q.as(), { planId: q.planId, now: NOW })).kind).toBe(
    "accepted",
  );
  const [row] = await b.storage.query(stmt("SELECT id FROM canonical_event"));
  const { id } = z.object({ id: z.string() }).parse(row);
  const [thread = ""] = q.member;
  for (const path of [...q.guest, thread, `${EVENTS_PATH}/${id}`]) {
    const page = await (await b.request(path)).text();
    expect(page.split(LINE), path.slice(0, 12)).toHaveLength(2);
    expect(page).toContain(TIME);
  }
  await b.storage.batch([
    stmt("UPDATE canonical_event SET tzid = ? WHERE id = ?", "Europe/London", id),
  ]);
  for (const path of [...q.guest, thread, `${EVENTS_PATH}/${id}`]) {
    const page = await (await b.request(path)).text();
    expect(page.split("Times are in London.")).toHaveLength(2);
    expect(page).toContain('datetime="2101-12-04T19:00+00:00"');
  }
});
