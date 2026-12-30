// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { createTokenCipher, type TokenCipher } from "../../src/crypto/tokens.js";
import type { StoragePort } from "../../src/db/port.js";
import {
  createEvent,
  type EventAccess,
  type EventFieldsInput,
  findEventForParticipant,
  setCancelled,
} from "../../src/events/event.js";
import { removeParticipant, setCalendarAs, setInCalendar } from "../../src/events/participation.js";
import {
  FEED_CANCELLED_DAYS,
  feedEntries,
  issueFeedLink,
  listFeeds,
  listKeptLinks,
  listSharedLinks,
  makeSharedLink,
  replaceSharedLink,
  resolveFeed,
  resolveSharedLink,
  sharedEntries,
  shownFeedLink,
  shownSharedLinks,
  stopSharedLink,
} from "../../src/feeds/feed.js";
import {
  createGroup,
  findGroupForMember,
  leaveGroup,
  removeMember,
  setGroupCalendarAs,
} from "../../src/people/group.js";
import { acceptInvite, createInvite } from "../../src/people/invite.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { eraseAccount } from "../../src/privacy/erasure.js";
import { exportPerson } from "../../src/privacy/export.js";

// Calendar feeds (DESIGN §10 rc34) on BOTH drivers: making and replacing a link, every
// way one stops working, and what a feed holds — agreed events at your tier, the
// recently cancelled, a group's own events — worked out on every read.

const T0 = "2101-10-01T10:00:00.000Z";
const T1 = "2101-10-02T10:00:00.000Z";
const T0_LATER = "2101-10-01T11:00:00.000Z"; // between T0 and T1
const KEY = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="; // 32 zero bytes: a test key
const url = (id: string) => `https://whendowe.example/events/${id}`;

const DINNER: EventFieldsInput = {
  title: "Dinner",
  description: "Bring wine",
  location: "Ann's",
  allDay: false,
  startLocal: "2101-11-21T18:00",
  endLocal: "2101-11-21T20:00",
  tzid: "Europe/Prague",
};

async function table(port: StoragePort, tag: string) {
  const ann = await findOrCreatePerson(port, `feed-ann-${tag}@example.org`, { now: T0 });
  const group = await createGroup(port, { name: `Jam ${tag}`, creatorId: ann.id, now: T0 });
  const membership = await findGroupForMember(port, group.id, ann.id);
  if (membership === null) throw new Error("membership");
  // `at` orders members who must not tie: ids made in the same millisecond sort at random.
  const join = async (
    who: string,
    visibility: "FULL" | "DETAILS" | "BUSY" | "HIDDEN",
    at: string = T0,
  ) => {
    const invite = await createInvite(port, membership, {
      email: `feed-${who}-${tag}@example.org`,
      invitedBy: ann.id,
      editTier: "view",
      visibility,
      now: at,
    });
    if (!invite.ok) throw new Error(invite.reason);
    const accepted = await acceptInvite(port, invite.token, at);
    if (accepted === null) throw new Error("accept");
    return accepted.personId;
  };
  return { ann: ann.id, group: group.id, membership, join };
}

async function access(port: StoragePort, eventId: string, personId: string): Promise<EventAccess> {
  const a = await findEventForParticipant(port, eventId, personId);
  if (a === null) throw new Error("access");
  return a;
}

export function runFeedsContract(makePort: () => Promise<StoragePort>): void {
  describe("calendar feeds (rc34)", () => {
    it("a link opens its person's feed; a new one replaces it; it shows again, decrypted", async () => {
      const port = await makePort();
      const cipher = await createTokenCipher([{ id: 1, material: KEY }], 1);
      const { ann } = await table(port, "link");
      const first = await issueFeedLink(port, cipher, { personId: ann, groupId: null, now: T0 });
      if (first === null) throw new Error("issued");
      expect(await resolveFeed(port, first)).toEqual({
        personId: ann,
        groupId: null,
        groupName: null,
      });
      expect(await shownFeedLink(port, cipher, { personId: ann, groupId: null })).toBe(first);

      const second = await issueFeedLink(port, cipher, { personId: ann, groupId: null, now: T1 });
      expect(second).not.toBe(first);
      expect(await resolveFeed(port, first)).toBeNull(); // dead at once
      expect(await resolveFeed(port, second ?? "")).not.toBeNull();
      expect(await shownFeedLink(port, cipher, { personId: ann, groupId: null })).toBe(second);
      const stored = await port.query({
        sql: "SELECT token_hash, token_enc FROM feed_token WHERE person_id = ?",
        params: [ann],
      });
      expect(stored).toHaveLength(1);
      expect(JSON.stringify(stored)).not.toContain(second ?? "?"); // never in the clear
      expect(await resolveFeed(port, "not-a-token")).toBeNull();
    });

    it("shows only the link its row opens by, and nothing once the key is another", async () => {
      const port = await makePort();
      const cipher = await createTokenCipher([{ id: 1, material: KEY }], 1);
      const { ann, group } = await table(port, "kept");
      const link = await issueFeedLink(port, cipher, { personId: ann, groupId: null, now: T0 });
      const shared = await makeSharedLink(port, cipher, {
        groupId: group,
        organizerId: ann,
        label: "Grandparents",
        tier: "BUSY",
        now: T0,
      });
      expect(shared).not.toBeNull();
      const shown = async (key: TokenCipher) => [
        await shownFeedLink(port, key, { personId: ann, groupId: null }),
        [...(await shownSharedLinks(port, key, group)).values()],
      ];
      expect(await shown(cipher)).toEqual([link, [shared]]);
      const other = await createTokenCipher([{ id: 1, material: `${"B".repeat(43)}=` }], 1);
      expect(await shown(other)).toEqual([null, []]);
      await port.query({
        sql: "UPDATE feed_token SET token_enc = ? WHERE person_id = ?",
        params: [await cipher.encrypt("something else kept here"), ann],
      });
      expect(await shown(cipher)).toEqual([null, []]);
      expect(await resolveFeed(port, link ?? "")).not.toBeNull(); // it still works
    });

    it("a group's feed is a member's own link; leaving the group ends it", async () => {
      const port = await makePort();
      const cipher = await createTokenCipher([{ id: 1, material: KEY }], 1);
      const { ann, group, join } = await table(port, "group");
      const bob = await join("bob", "FULL");
      const stranger = await findOrCreatePerson(port, "feed-stranger@example.org", { now: T0 });
      expect(
        await issueFeedLink(port, cipher, { personId: stranger.id, groupId: group, now: T0 }),
      ).toBeNull();
      const own = await issueFeedLink(port, cipher, { personId: bob, groupId: null, now: T0 });
      const bobs = await issueFeedLink(port, cipher, { personId: bob, groupId: group, now: T0 });
      const anns = await issueFeedLink(port, cipher, { personId: ann, groupId: group, now: T0 });
      expect(new Set([own, bobs, anns]).size).toBe(3);
      expect(await resolveFeed(port, bobs ?? "")).toEqual({
        personId: bob,
        groupId: group,
        groupName: "Jam group",
      });
      expect((await listFeeds(port, bob)).map((f) => f.group)).toEqual([null, "Jam group"]);
      // The export says which feeds, never the links themselves.
      const exported = await exportPerson(port, bob, T0);
      expect(exported.calendar_feeds).toEqual([
        { feed: "your events", made_at: T0 },
        { feed: "events from Jam group", made_at: T0 },
      ]);
      expect(JSON.stringify(exported)).not.toContain(bobs ?? "?");

      const membership = await findGroupForMember(port, group, bob);
      if (membership === null) throw new Error("membership");
      await leaveGroup(port, membership, bob, T1);
      expect(await resolveFeed(port, bobs ?? "")).toBeNull();
      // Deleted, not just refused: resolveFeed's membership check alone would hide it.
      expect(
        await port.query({
          sql: "SELECT 1 AS present FROM feed_token WHERE person_id = ? AND group_id = ?",
          params: [bob, group],
        }),
      ).toEqual([]);
      expect(await resolveFeed(port, own ?? "")).not.toBeNull(); // his own feed stays
      expect(await resolveFeed(port, anns ?? "")).not.toBeNull();

      // However a membership ends, the link ends with it: the lookup checks it too.
      await port.batch([
        {
          sql: "DELETE FROM group_member WHERE group_id = ? AND person_id = ?",
          params: [group, ann],
        },
      ]);
      expect(await resolveFeed(port, anns ?? "")).toBeNull();
    });

    it("holds agreed events at each tier, the recently cancelled, and never HIDDEN", async () => {
      const port = await makePort();
      const { ann, membership, join } = await table(port, "tiers");
      const full = await join("full", "FULL");
      const details = await join("details", "DETAILS");
      const busy = await join("busy", "BUSY");
      const hidden = await join("hidden", "HIDDEN");
      const dinner = await createEvent(port, {
        creatorId: ann,
        group: membership,
        fields: DINNER,
        now: T0,
      });
      const cancelled = await createEvent(port, {
        creatorId: ann,
        group: membership,
        fields: {
          ...DINNER,
          title: "Off",
          startLocal: "2101-11-22T18:00",
          endLocal: "2101-11-22T20:00",
        },
        now: T0,
      });
      await setCancelled(port, await access(port, cancelled.id, ann), { cancelled: true, now: T1 });
      // Waiting for agreement: an open question, not in any feed.
      await createEvent(port, {
        creatorId: ann,
        group: membership,
        fields: { ...DINNER, title: "Maybe" },
        requests: new Map([[full, "accept"]]),
        now: T0,
      });

      const feed = (personId: string, now = T1) =>
        feedEntries(port, { personId, groupId: null }, { now, eventUrl: url });
      const titles = async (personId: string, now = T1) =>
        (await feed(personId, now)).map((e) => [e.title, e.status, e.visibility]);
      expect(await titles(full)).toEqual([
        ["Dinner", "scheduled", "FULL"],
        ["Off", "cancelled", "FULL"],
      ]);
      expect((await feed(details))[0]).toMatchObject({
        visibility: "DETAILS",
        url: url(dinner.id),
        allDay: false,
        startLocal: "2101-11-21T18:00:00",
        tzid: "Europe/Prague",
      });
      expect((await feed(busy))[0]).toMatchObject({ visibility: "BUSY", url: null });
      expect(await feed(hidden)).toEqual([]);
      // Still there 29 days on, so calendars that have it learn it was cancelled…
      const soon = new Date(Date.parse(T1) + (FEED_CANCELLED_DAYS - 1) * 86_400_000).toISOString();
      expect((await titles(full, soon)).map(([t]) => t)).toEqual(["Dinner", "Off"]);
      // …and left out a month on.
      const later = new Date(Date.parse(T1) + (FEED_CANCELLED_DAYS + 1) * 86_400_000).toISOString();
      expect(await titles(full, later)).toEqual([["Dinner", "scheduled", "FULL"]]);

      // Removed from it, it's gone on the next read: nothing was written to any feed.
      await removeParticipant(port, await access(port, dinner.id, ann), {
        personId: full,
        now: T1,
      });
      expect((await titles(full)).map(([t]) => t)).toEqual(["Off"]);
    });

    it("a group's feed holds only that group's events; yours holds them all", async () => {
      const port = await makePort();
      const a = await table(port, "ga");
      const b = await table(port, "gb");
      const bob = await a.join("bob", "FULL");
      // Bob is in b's group too: the same person, invited by address.
      const invite = await createInvite(port, b.membership, {
        email: "feed-bob-ga@example.org",
        invitedBy: b.ann,
        editTier: "view",
        visibility: "FULL",
        now: T0,
      });
      if (!invite.ok) throw new Error(invite.reason);
      await acceptInvite(port, invite.token, T0);
      await createEvent(port, {
        creatorId: a.ann,
        group: a.membership,
        fields: { ...DINNER, title: "A" },
        now: T0,
      });
      await createEvent(port, {
        creatorId: b.ann,
        group: b.membership,
        fields: { ...DINNER, title: "B" },
        now: T0,
      });
      const titles = async (groupId: string | null) =>
        (await feedEntries(port, { personId: bob, groupId }, { now: T1, eventUrl: url })).map(
          (e) => e.title,
        );
      await createEvent(port, {
        creatorId: a.ann,
        group: a.membership,
        fields: {
          ...DINNER,
          title: "A2",
          allDay: true,
          startLocal: "2101-11-25",
          endLocal: "2101-11-26",
          tzid: null,
        },
        now: T0,
      });
      const a2 = (
        await feedEntries(port, { personId: bob, groupId: a.group }, { now: T1, eventUrl: url })
      ).find((e) => e.title === "A2");
      expect(a2).toMatchObject({
        allDay: true,
        startLocal: "2101-11-25",
        endLocal: "2101-11-26",
        tzid: null,
      });
      expect((await titles(a.group)).filter((t) => t !== "A2")).toEqual(["A"]);
      expect(await titles(b.group)).toEqual(["B"]);
      expect((await titles(null)).sort()).toEqual(["A", "A2", "B"]);
    });

    it("deleting an account deletes its feed links", async () => {
      const port = await makePort();
      const cipher = await createTokenCipher([{ id: 1, material: KEY }], 1);
      const { group, join } = await table(port, "erase");
      const bob = await join("bob", "FULL");
      const own = await issueFeedLink(port, cipher, { personId: bob, groupId: null, now: T0 });
      const grp = await issueFeedLink(port, cipher, { personId: bob, groupId: group, now: T0 });
      await eraseAccount(port, bob, { now: T1 });
      expect(await resolveFeed(port, own ?? "")).toBeNull();
      expect(await resolveFeed(port, grp ?? "")).toBeNull();
      expect(
        await port.query({
          sql: "SELECT 1 AS present FROM feed_token WHERE person_id = ?",
          params: [bob],
        }),
      ).toEqual([]);
    });
  });

  describe("in my calendar as (rc69), once out of the group", () => {
    it.each([
      "leaving",
      "being removed",
    ])("whatever was chosen for an event and for its group, %s changes nothing in the calendar", async (how) => {
      const port = await makePort();
      const { ann, group, membership, join } = await table(port, how.replace(" ", "-"));
      const choices = [null, "as_is", "line", "busy"] as const;
      for (const [i, groupAs] of choices.entries())
        for (const groupLine of [null, "Rehearsal"]) {
          const bob = await join(`bob${i}${groupLine === null ? "" : "line"}`, "FULL");
          for (const eventAs of choices)
            for (const eventLine of [null, "Mine"]) {
              const made = await createEvent(port, {
                creatorId: bob,
                group: null,
                fields: DINNER,
                now: T0,
              });
              // Bob's own alone, made of the group: nobody else's rows to write.
              await port.batch([
                {
                  sql: "UPDATE canonical_event SET group_id = ? WHERE id = ?",
                  params: [group, made.id],
                },
              ]);
              await setCalendarAs(port, await access(port, made.id, bob), eventAs, eventLine);
            }
          // And one outside the group, which its default never touched.
          const lunch = await createEvent(port, {
            creatorId: bob,
            group: null,
            fields: { ...DINNER, title: "Lunch" },
            now: T0,
          });
          await setGroupCalendarAs(port, group, bob, groupAs, groupLine);
          const own = () =>
            feedEntries(
              port,
              { personId: bob, groupId: null, ownCalendar: true },
              { now: T1, eventUrl: url },
            );
          const before = await own();
          expect(before).toHaveLength(9);
          const his = await findGroupForMember(port, membership.group.id, bob);
          if (his === null) throw new Error("membership");
          if (how === "leaving") await leaveGroup(port, his, bob, T1);
          else
            expect(
              await removeMember(port, {
                groupId: group,
                organizerId: ann,
                personId: bob,
                now: T1,
              }),
            ).toBe(true);
          expect(await own()).toEqual(before);
          expect((await access(port, lunch.id, bob)).participation.calendarAs).toBeNull();
        }
    });
  });

  describe("not in my calendar (rc40, MVP-4 G3)", () => {
    it("an event kept out of your calendar leaves your own feeds only, and comes back", async () => {
      const port = await makePort();
      const cipher = await createTokenCipher([{ id: 1, material: KEY }], 1);
      const { ann, group, membership, join } = await table(port, "out");
      const bob = await join("bob", "FULL");
      const dinner = await createEvent(port, {
        creatorId: ann,
        group: membership,
        fields: DINNER,
        now: T0,
      });
      // Another of Ann's events, which stays in: only the one she chose goes.
      const lunch = await createEvent(port, {
        creatorId: ann,
        group: null,
        fields: {
          ...DINNER,
          title: "Lunch",
          startLocal: "2101-11-22T12:00",
          endLocal: "2101-11-22T13:00",
        },
        now: T0,
      });
      const own = (personId: string, groupId: string | null = null) =>
        feedEntries(port, { personId, groupId, ownCalendar: true }, { now: T1, eventUrl: url });
      const counts = (personId: string) =>
        feedEntries(port, { personId, groupId: null }, { now: T1, eventUrl: url });
      const link = await resolveSharedLink(
        port,
        (await makeSharedLink(port, cipher, {
          groupId: group,
          organizerId: ann,
          label: "Grandparents",
          tier: "DETAILS",
          now: T0,
        })) ?? "",
      );
      if (link === null) throw new Error("link");

      const writes = await port.query({ sql: "SELECT count(*) AS n FROM change_log", params: [] });
      await setInCalendar(port, await access(port, dinner.id, ann), false);
      expect((await access(port, dinner.id, ann)).participation.inCalendar).toBe(false);
      // Out of Ann's own feeds, her personal one and the group's.
      expect((await own(ann)).map((e) => e.id)).toEqual([lunch.id]);
      expect(await own(ann, group)).toEqual([]);
      // Still hers where it counts for her (busy times) or is someone else's view.
      expect((await counts(ann)).map((e) => e.id)).toEqual([dinner.id, lunch.id]);
      expect((await sharedEntries(port, link, T1)).map((e) => e.id)).toEqual([dinner.id]);
      // Nobody else's changes, and it is no edit of the event.
      expect((await own(bob)).map((e) => e.id)).toEqual([dinner.id]);
      expect((await access(port, dinner.id, bob)).participation.inCalendar).toBe(true);
      expect(await port.query({ sql: "SELECT count(*) AS n FROM change_log", params: [] })).toEqual(
        writes,
      );
      // Her export says so.
      const exported = await exportPerson(port, ann, T1);
      expect(JSON.stringify(exported)).toContain('"in_your_calendar":false');

      await setInCalendar(port, await access(port, dinner.id, ann), true);
      expect((await own(ann)).map((e) => e.id)).toEqual([dinner.id, lunch.id]);
      expect(JSON.stringify(await exportPerson(port, ann, T1))).toContain(
        '"in_your_calendar":true',
      );
    });
  });

  describe("group calendar links (rc36)", () => {
    const cipherOf = () => createTokenCipher([{ id: 1, material: KEY }], 1);
    const make = async (
      port: StoragePort,
      groupId: string,
      organizerId: string,
      tier: "DETAILS" | "BUSY" = "DETAILS",
      label = "Grandparents",
    ) => makeSharedLink(port, await cipherOf(), { groupId, organizerId, label, tier, now: T0 });

    it("only an organizer makes one, as many as they like, each labelled, listed for the group", async () => {
      const port = await makePort();
      const { ann, group, join } = await table(port, "make");
      const bob = await join("bob", "FULL");
      expect(await make(port, group, bob)).toBeNull(); // a member, not an organizer
      const grand = await make(port, group, ann);
      const sitter = await make(port, group, ann, "BUSY", "Babysitter");
      const third = await make(port, group, ann, "BUSY", "Band website");
      expect(new Set([grand, sitter, third]).size).toBe(3);
      expect(
        (await listSharedLinks(port, group)).map((l) => [l.label, l.tier, l.keeperId, l.madeBy]),
      ).toEqual([
        ["Grandparents", "DETAILS", ann, ann],
        ["Babysitter", "BUSY", ann, ann],
        ["Band website", "BUSY", ann, ann],
      ]);
      const shown = await shownSharedLinks(port, await cipherOf(), group);
      expect([...shown.values()].sort()).toEqual([grand, sitter, third].sort());
      await expect(make(port, group, ann, "DETAILS", "   ")).rejects.toThrow(/who the link is for/);
      // Making your own feed of the group leaves the group's links alone.
      await issueFeedLink(port, await cipherOf(), { personId: ann, groupId: group, now: T1 });
      expect(await listSharedLinks(port, group)).toHaveLength(3);
      expect((await listKeptLinks(port, ann)).map((k) => k.label)).toEqual([
        "Grandparents",
        "Babysitter",
        "Band website",
      ]);
      const exported = await exportPerson(port, ann, T1);
      expect(exported.calendar_links_you_keep).toEqual([
        { group: "Jam make", for: "Grandparents", shows: "details" },
        { group: "Jam make", for: "Babysitter", shows: "busy only" },
        { group: "Jam make", for: "Band website", shows: "busy only" },
      ]);
      expect(JSON.stringify(exported)).not.toContain(grand ?? "?");
    });

    it("never shows more than its keeper sees: their events, at the lower of the two tiers", async () => {
      const port = await makePort();
      const { ann, membership, group, join } = await table(port, "cap");
      const bob = await join("bob", "FULL");
      const bobsMembership = await findGroupForMember(port, group, bob);
      if (bobsMembership === null) throw new Error("membership");
      // Ann's event, which she sees in full; and one Bob made that she sees only as busy.
      await createEvent(port, { creatorId: ann, group: membership, fields: DINNER, now: T0 });
      const busyForAnn = await createEvent(port, {
        creatorId: bob,
        group: bobsMembership,
        fields: {
          ...DINNER,
          title: "Bob's",
          startLocal: "2101-11-23T18:00",
          endLocal: "2101-11-23T20:00",
        },
        now: T0,
      });
      await port.batch([
        {
          sql: "UPDATE event_participation SET visibility = 'BUSY' WHERE canonical_event_id = ? AND person_id = ?",
          params: [busyForAnn.id, ann],
        },
      ]);
      // And one Ann isn't in at all.
      const notAnns = await createEvent(port, {
        creatorId: bob,
        group: bobsMembership,
        fields: {
          ...DINNER,
          title: "Not Ann's",
          startLocal: "2101-11-24T18:00",
          endLocal: "2101-11-24T20:00",
        },
        now: T0,
      });
      await removeParticipant(port, await access(port, notAnns.id, bob), {
        personId: ann,
        now: T0,
      });

      const details = await resolveSharedLink(port, (await make(port, group, ann)) ?? "");
      if (details === null) throw new Error("resolve");
      expect(details).toMatchObject({
        groupId: group,
        groupName: "Jam cap",
        keeperId: ann,
        tier: "DETAILS",
      });
      const shown = await sharedEntries(port, details, T1);
      expect(shown.map((e) => [e.title, e.visibility, e.url])).toEqual([
        ["Dinner", "DETAILS", null],
        ["Bob's", "BUSY", null],
      ]);
      const busy = await resolveSharedLink(port, (await make(port, group, ann, "BUSY")) ?? "");
      if (busy === null) throw new Error("resolve");
      expect((await sharedEntries(port, busy, T1)).map((e) => e.visibility)).toEqual([
        "BUSY",
        "BUSY",
      ]);
      // A link isn't a feed, and a feed isn't a link.
      expect(await resolveFeed(port, (await make(port, group, ann)) ?? "")).toBeNull();
      const own = await issueFeedLink(port, await cipherOf(), {
        personId: ann,
        groupId: group,
        now: T1,
      });
      expect(await resolveSharedLink(port, own ?? "")).toBeNull();
    });

    it("an organizer replaces or stops one; nobody else can, and not from another group", async () => {
      const port = await makePort();
      const { ann, group, join } = await table(port, "stop");
      const other = await table(port, "stop2");
      const bob = await join("bob", "FULL");
      const first = await make(port, group, ann, "BUSY", "Babysitter");
      const [row] = await listSharedLinks(port, group);
      const hash = row?.hash ?? "";
      const cipher = await cipherOf();
      expect(
        await replaceSharedLink(port, cipher, { groupId: group, organizerId: bob, hash, now: T1 }),
      ).toBeNull();
      expect(
        await replaceSharedLink(port, cipher, {
          groupId: other.group,
          organizerId: other.ann,
          hash,
          now: T1,
        }),
      ).toBeNull();
      expect(await resolveSharedLink(port, first ?? "")).not.toBeNull();
      const second = await replaceSharedLink(port, cipher, {
        groupId: group,
        organizerId: ann,
        hash,
        now: T1,
      });
      expect(await resolveSharedLink(port, first ?? "")).toBeNull();
      expect(await resolveSharedLink(port, second ?? "")).toMatchObject({ tier: "BUSY" });
      expect(
        (await listSharedLinks(port, group)).map((l) => [l.label, l.tier, l.createdAt]),
      ).toEqual([["Babysitter", "BUSY", T1]]);
      const newHash = (await listSharedLinks(port, group))[0]?.hash ?? "";
      expect(await stopSharedLink(port, { groupId: group, organizerId: bob, hash: newHash })).toBe(
        false,
      );
      expect(
        await stopSharedLink(port, { groupId: other.group, organizerId: other.ann, hash: newHash }),
      ).toBe(false);
      expect(await stopSharedLink(port, { groupId: group, organizerId: ann, hash: newHash })).toBe(
        true,
      );
      expect(await resolveSharedLink(port, second ?? "")).toBeNull();
      expect(await listSharedLinks(port, group)).toEqual([]);
    });

    it("when its keeper leaves or is erased, a link moves to the organizer who takes over", async () => {
      const port = await makePort();
      const { ann, group, membership, join } = await table(port, "move");
      const bob = await join("bob", "FULL");
      const cat = await join("cat", "FULL", T0_LATER);
      await createEvent(port, { creatorId: ann, group: membership, fields: DINNER, now: T0 });
      const link = (await make(port, group, ann)) ?? "";
      // Ann's own feed of the group must go with her, not move: only shared links move.
      await issueFeedLink(port, await cipherOf(), { personId: ann, groupId: group, now: T0 });
      // Ann leaves: Bob, the longest-standing member, becomes the organizer and keeps it.
      await leaveGroup(port, membership, ann, T1);
      expect(
        await port.query({
          sql: "SELECT person_id FROM feed_token WHERE kind = 'feed' AND group_id = ?",
          params: [group],
        }),
      ).toEqual([]);
      const moved = await resolveSharedLink(port, link);
      expect(moved?.keeperId).toBe(bob);
      expect((await listSharedLinks(port, group))[0]).toMatchObject({ keeperId: bob, madeBy: ann });
      // Bob was on Ann's dinner (group events copy their members), so it is still shown.
      expect(
        (
          await sharedEntries(
            port,
            moved ?? { groupId: group, groupName: "", keeperId: bob, tier: "DETAILS" },
            T1,
          )
        ).map((e) => e.title),
      ).toEqual(["Dinner"]);
      // Bob is erased: Cat takes over, and the link with it.
      await eraseAccount(port, bob, { now: T1 });
      expect((await resolveSharedLink(port, link))?.keeperId).toBe(cat);
      // Ann, who made it, is erased too: it was made by a former member now.
      await eraseAccount(port, ann, { now: T1 });
      expect((await listSharedLinks(port, group))[0]).toMatchObject({
        keeperId: cat,
        madeBy: null,
      });
      // However someone stops being an organizer, a link they still keep stops working.
      await port.batch([
        {
          sql: "UPDATE group_member SET role = 'member' WHERE group_id = ? AND person_id = ?",
          params: [group, cat],
        },
      ]);
      expect(await resolveSharedLink(port, link)).toBeNull();
    });

    it("with another organizer already there, a link moves to them, not to the oldest member", async () => {
      const port = await makePort();
      const { ann, group, membership, join } = await table(port, "move2");
      const bob = await join("bob", "FULL"); // the longest-standing member
      const cat = await join("cat", "FULL", T0_LATER);
      await port.batch([
        {
          sql: "UPDATE group_member SET role = 'organizer' WHERE group_id = ? AND person_id = ?",
          params: [group, cat],
        },
      ]);
      const link = (await make(port, group, ann)) ?? "";
      await leaveGroup(port, membership, ann, T1);
      expect((await resolveSharedLink(port, link))?.keeperId).toBe(cat);
      expect((await findGroupForMember(port, group, bob))?.role).toBe("member");
    });
  });
}
