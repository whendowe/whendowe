// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { createTokenCipher } from "../../src/crypto/tokens.js";
import { stmt } from "../../src/db/port.js";
import { createEvent, eventFieldsSchema, findEventForParticipant } from "../../src/events/event.js";
import { decideProposal, listProposals } from "../../src/events/proposal.js";
import { isTimeZone } from "../../src/events/range.js";
import { issueFeedLink } from "../../src/feeds/feed.js";
import { serializeFeed } from "../../src/feeds/ics.js";
import { readFeed } from "../../src/following/read.js";
import { createGroup, findGroupForMember } from "../../src/people/group.js";
import { ThreadInputError, threadStatements } from "../../src/plans/thread.js";
import { retentionPass } from "../../src/privacy/purge.js";
import { type EventForRetention, isEventDue, lastDay } from "../../src/privacy/retention.js";
import { feedPath } from "../../src/web/routes/feeds.js";
import { addAccount, browser } from "../property/one-browser.js";

// The dates and zones an event may have (DESIGN §10): a form refuses what no calendar can be
// written with, and a list leaves out one stored before it did, or brought in from elsewhere,
// so that it never costs anyone the rest of the list.

const NOW = "2027-01-04T10:00:00.000Z";
const GIG = {
  title: "Gig",
  description: null,
  location: null,
  allDay: false,
  startLocal: "2027-01-16T19:00",
  endLocal: "2027-01-16T22:00",
  tzid: "Europe/Prague",
};

const why = (over: object) => {
  const parsed = eventFieldsSchema.safeParse({ ...GIG, ...over });
  return parsed.success ? null : parsed.error.issues[0]?.message;
};

it("takes years from 1900 to 2200, for the start, the end and the last date of a series", () => {
  const years = "Choose a year from 1900 to 2200.";
  const day = { allDay: true, tzid: null };
  for (const over of [
    { startLocal: "+012000-01-01T10:00", endLocal: "+012000-01-01T11:00" },
    { startLocal: "+275760-09-13T23:00", endLocal: "+275760-09-13T23:30" },
    { ...day, startLocal: "+275760-09-12", endLocal: "+275760-09-13" },
    { startLocal: "-000100-01-01T10:00" },
    { startLocal: "1899-12-31T10:00" },
    { startLocal: "2201-01-01T00:00", endLocal: "2201-01-01T01:00" },
    { endLocal: "2202-01-01T00:00" },
    { endLocal: "9999-12-31T23:59" },
    { rrule: "FREQ=YEARLY;UNTIL=99991231T235959" },
    { startLocal: "+275760-09-01T23:00", endLocal: "+275760-09-01T23:30", rrule: "FREQ=WEEKLY" },
  ])
    expect(why(over), JSON.stringify(over)).toBe(years);
  for (const over of [
    {},
    { startLocal: "1900-01-01T00:00" },
    { endLocal: "2200-12-31T23:59" },
    // Found by the picker's property: a stretch of whole days is stored as ending the day after.
    { ...day, startLocal: "2199-12-17", endLocal: "2200-01-01" },
    // What starts on the last evening, or the last day, ends in the year after.
    { startLocal: "2200-12-31T21:00", endLocal: "2201-01-01T01:00" },
    { ...day, startLocal: "2200-12-31", endLocal: "2201-01-01" },
    { rrule: "FREQ=YEARLY;UNTIL=21991231T235959" },
  ])
    expect(why(over), JSON.stringify(over)).toBeNull();
});

it("takes a time zone by its name, never an offset", () => {
  for (const tzid of ["+05:00", "-05:00", "+0500", "+05", "Mars/Base", "", " UTC", "UTC\n"]) {
    expect(isTimeZone(tzid), tzid).toBe(false);
    expect(why({ tzid })).toBe("Choose a valid time zone.");
    expect(() =>
      threadStatements({
        name: "Jam",
        tzid,
        creatorId: "a",
        memberIds: ["b"],
        verified: false,
        now: NOW,
      }),
    ).toThrow(ThreadInputError);
  }
  for (const tzid of ["UTC", "Europe/Prague", "Etc/GMT+5", "America/Argentina/Buenos_Aires"])
    expect(isTimeZone(tzid), tzid).toBe(true);
});

/** What a row could hold: start, end, zone, rule, all day; and whether lists still show it. */
const STORED: Record<string, readonly [string, string, string | null, string | null, 0 | 1]> = {
  "a year of five digits": ["+012000-01-01T10:00:00", "+012000-01-01T11:00:00", "UTC", null, 0],
  "the last instant": ["+275760-09-13T23:00:00", "+275760-09-13T23:30:00", "UTC", null, 0],
  "the last day": ["+275760-09-12", "+275760-09-13", null, null, 1],
  "a year before any": ["-000100-01-01T10:00:00", "2027-01-20T11:00:00", "UTC", null, 0],
  "a series out there": [
    "+275760-09-01T23:00:00",
    "+275760-09-01T23:30:00",
    "UTC",
    "FREQ=WEEKLY",
    0,
  ],
  "the end of 9999": ["9999-12-31T23:00:00", "9999-12-31T23:30:00", "America/New_York", null, 0],
  "until 9999": [
    "2027-01-05T10:00:00",
    "2027-01-05T11:00:00",
    "America/New_York",
    "FREQ=YEARLY;UNTIL=99991231T235959",
    0,
  ],
  "an offset": ["2027-01-05T10:00:00", "2027-01-05T11:00:00", "+05:00", null, 0],
  "an offset, weekly": ["2027-01-05T10:00:00", "2027-01-05T11:00:00", "+05:00", "FREQ=WEEKLY", 0],
  "a count past any year": [
    "2020-01-05T10:00:00",
    "2020-01-05T11:00:00",
    "UTC",
    "FREQ=YEARLY;INTERVAL=366;COUNT=1000",
    0,
  ],
  "a count to the last year": [
    "2020-12-31T10:00:00",
    "2021-01-01T11:00:00",
    "UTC",
    "FREQ=YEARLY;INTERVAL=100;COUNT=400",
    0,
  ],
};

for (const [name, [start, end, tzid, rrule, allDay]] of Object.entries(STORED))
  it(`one stored with ${name} costs nobody a list, a feed or the retention pass`, async () => {
    const cipher = await createTokenCipher([{ id: 1, material: `${"A".repeat(43)}=` }], 1);
    const b = await browser({ now: () => NOW, feedCipher: cipher });
    await addAccount(b, "ann@example.org");
    const [row] = await b.storage.query(stmt("SELECT id FROM person"));
    const me = String(row?.id);
    const { id: groupId } = await createGroup(b.storage, { name: "Jam", creatorId: me, now: NOW });
    const group = await findGroupForMember(b.storage, groupId, me);
    const make = (title: string, fields: object = {}) =>
      createEvent(b.storage, {
        creatorId: me,
        group,
        fields: { ...GIG, title, ...fields },
        now: NOW,
      });
    await make("Gig");
    const old = await make("Old", { startLocal: "2020-01-01T10:00", endLocal: "2020-01-01T11:00" });
    const bad = await make("Bad");
    await b.storage.batch([
      stmt(
        `UPDATE canonical_event SET start_local = ?, end_local = ?, tzid = ?, rrule = ?, all_day = ?
         WHERE id = ?`,
        start,
        end,
        tzid,
        rrule,
        allDay,
        bad.id,
      ),
    ]);
    const feed = await issueFeedLink(b.storage, cipher, { personId: me, groupId: null, now: NOW });
    for (const path of [
      "/",
      "/?view=calendar",
      `/groups/${groupId}`,
      `/groups/${groupId}?view=calendar`,
      feedPath(feed ?? ""),
      "/account/export",
    ]) {
      const res = await b.request(path);
      expect([path, res.status]).toEqual([path, 200]);
      expect(await res.text(), path).toContain("Gig");
    }
    for (const path of [
      "/?show=on",
      `/events/${bad.id}`,
      "/busy?from=2027-01-01&to=2027-01-30&tz=UTC",
    ])
      expect([path, (await b.request(path)).status]).toEqual([path, 200]);
    const busy = await (await b.request("/busy?from=2027-01-01&to=2027-01-30&tz=UTC")).text();
    expect(busy).toContain("2027-01-16T18:00");
    // What is due still goes, and the odd one isn't taken for over.
    expect((await retentionPass(b.storage, NOW)).events).toBe(1);
    const left = await b.storage.query(stmt("SELECT id FROM canonical_event"));
    expect(left.map((r) => r.id)).toContain(bad.id);
    expect(left.map((r) => r.id)).not.toContain(old.id);
  });

it("one whose times say nothing is kept from its last change, for its period", () => {
  const odd: EventForRetention = {
    startLocal: "+012000-01-01T10:00:00",
    endLocal: "+012000-01-01T11:00:00",
    allDay: false,
    tzid: "UTC",
    rrule: null,
    status: "scheduled",
    updatedAt: NOW,
    retainDays: 30,
  };
  expect(isEventDue(odd, "2027-02-03T10:00:00.000Z")).toBe(false);
  expect(isEventDue(odd, "2027-02-05T10:00:00.000Z")).toBe(true);
  const count = { ...odd, startLocal: "2020-01-05T10:00:00", endLocal: "2020-01-05T11:00:00" };
  expect(lastDay({ ...count, rrule: "FREQ=YEARLY;INTERVAL=366;COUNT=1000" })).toBeNull();
});

it("a feed leaves out an entry it can't write, zones and all", () => {
  const entry = {
    id: "a",
    revision: 1,
    updatedAt: NOW,
    status: "scheduled" as const,
    visibility: "FULL" as const,
    title: "Gig",
    description: null,
    location: null,
    allDay: false,
    startLocal: "2027-01-16T19:00:00",
    endLocal: "2027-01-16T22:00:00",
    tzid: "Europe/Prague",
    rrule: null,
    exdates: [],
    url: null,
    busyLine: null,
  };
  const weekly = { rrule: "FREQ=WEEKLY" };
  const text = serializeFeed({
    name: "WhenDoWe",
    host: "whendowe.example",
    now: NOW,
    entries: [
      { ...entry, id: "b", tzid: "Mars/Base" },
      { ...entry, id: "c", tzid: "Mars/Base", ...weekly },
      { ...entry, id: "d", tzid: "+05:00", ...weekly },
      { ...entry, id: "e", startLocal: "+275760-09-13T23:00:00" },
      { ...entry, id: "f", url: "http://x" },
      { ...entry, ...weekly },
    ],
  });
  expect(text.match(/BEGIN:VEVENT/g)).toHaveLength(1);
  expect(text).toContain("UID:a@");
  expect(text.match(/TZID:.*/g)).toEqual(["TZID:Europe/Prague"]);
});

it("a proposal stored with such a time isn't shown, and can't be accepted", async () => {
  const b = await browser({ now: () => NOW });
  await addAccount(b, "ann@example.org");
  const [row] = await b.storage.query(stmt("SELECT id FROM person"));
  const me = String(row?.id);
  const made = await createEvent(b.storage, { creatorId: me, group: null, fields: GIG, now: NOW });
  const fields = JSON.stringify({ ...GIG, startLocal: "+012000-01-01T10:00:00" });
  await b.storage.batch([
    stmt(
      `INSERT INTO event_change_proposal
         (id, canonical_event_id, proposed_by, base_revision, fields, status, created_at)
       VALUES ('p1', ?, ?, 1, ?, 'pending', ?)`,
      made.id,
      me,
      fields,
      NOW,
    ),
  ]);
  const access = await findEventForParticipant(b.storage, made.id, me);
  if (access === null) throw new Error("access");
  expect(await listProposals(b.storage, access)).toEqual({ pending: [], mine: null });
  expect((await b.request(`/events/${made.id}`)).status).toBe(200);
  const decision = { proposalId: "p1", decision: "accept", now: NOW } as const;
  expect(await decideProposal(b.storage, access, decision)).toEqual({ kind: "closed" });
});

it("a followed calendar keeps a series until 9999, and leaves out an event out of any year", () => {
  const event = (uid: string, ...lines: string[]) => [
    "BEGIN:VEVENT",
    `UID:${uid}`,
    ...lines,
    "END:VEVENT",
  ];
  const read = readFeed(
    [
      "BEGIN:VCALENDAR",
      ...event(
        "weekly",
        "DTSTART;TZID=Asia/Tokyo:20270105T190000",
        "DTEND;TZID=Asia/Tokyo:20270105T200000",
        "RRULE:FREQ=WEEKLY;UNTIL=99991231T235959Z",
      ),
      ...event("birthday", "DTSTART;VALUE=DATE:16040110", "RRULE:FREQ=YEARLY"),
      ...event("long", "DTSTART:20270105T190000Z", "DTEND:99991231T235959Z"),
      ...event("longer", "DTSTART:20270105T190000Z", "DURATION:P9999999D"),
      "END:VCALENDAR",
    ].join("\r\n"),
    NOW,
  );
  if (!read.ok) throw new Error("a calendar");
  expect(read.leftOut).toBe(2);
  const uids = new Set(read.events.map((e) => e.uid.split("/")[0]));
  expect([...uids].sort()).toEqual(["birthday", "weekly"]);
});
