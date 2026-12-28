// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { StoragePort } from "../../src/db/port.js";
import { stmt } from "../../src/db/port.js";
import {
  approve,
  decline,
  directoryLog,
  isCurator,
  type ListingFields,
  listCurators,
  listings,
  MAX_WAITING,
  nameCurator,
  removeCurator,
  removeListing,
  suggest,
  waitingSuggestions,
  withdraw,
  yourSuggestions,
} from "../../src/following/directory.js";
import { calendarsDue, follow, stopFollowing } from "../../src/following/follow.js";
import { EVERYTHING, listCapabilityChanges } from "../../src/people/capability.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { retentionPass } from "../../src/privacy/purge.js";
import { pullTurn } from "../../src/reconcile/tick.js";

// The instance's directory of calendars (DESIGN §10 rc71 *Around here*, D2a) on BOTH drivers:
// a member suggests, a curator approves, declines or removes, and the log says what happened
// and who did it — never who suggested what. A listed calendar is fetched and kept while nobody
// follows it; removing it keeps it for whoever does.

const T0 = "2026-12-20T12:00:00.000Z";
const T1 = "2026-12-20T13:00:00.000Z";
const FIELDS: ListingFields = { name: "Blues night", area: "Brno", topics: ["dance"] };

async function people(port: StoragePort, tag: string) {
  const id = async (who: string) =>
    (await findOrCreatePerson(port, `${who}-${tag}@example.org`, { now: T0 })).id;
  return { ann: await id("ann"), bea: await id("bea"), kim: await id("kim") };
}

const calendarRow = async (port: StoragePort, id: string) =>
  (await port.query(stmt("SELECT id FROM followed_calendar WHERE id = ?", id)))[0];
const dueAtItsTurn = async (port: StoragePort, calendarId: string) =>
  (await calendarsDue(port, new Date(pullTurn(calendarId) * 60_000).toISOString())).includes(
    calendarId,
  );

/** D1 keeps one database for a file's tests: each test looks only at its own links. */
const own = <T extends { readonly url: string }>(rows: readonly T[], tag: string) =>
  rows.filter((r) => r.url.includes(`/${tag}`));

async function suggested(port: StoragePort, personId: string, url: string) {
  const s = await suggest(port, { personId, url, fields: FIELDS, now: T0 });
  if (!s.ok) throw new Error(s.reason);
  return s;
}

export function runDirectoryContract(makePort: () => Promise<StoragePort>): void {
  describe("the instance's directory (rc71)", () => {
    it("a suggestion waits for a curator, who sees who made it; the calendar is fetched meanwhile", async () => {
      const port = await makePort();
      const { ann } = await people(port, "wait");
      const s = await suggested(port, ann, "https://blues.example/wait.ics");
      expect(s.fetchNow).toBe(true);
      expect(await dueAtItsTurn(port, s.calendarId)).toBe(true);
      const [w] = own(await waitingSuggestions(port), "wait");
      expect(w).toMatchObject({
        id: s.requestId,
        name: "Blues night",
        area: "Brno",
        topics: ["dance"],
        url: "https://blues.example/wait.ics",
        suggestedBy: "ann-wait@example.org",
        events: 0,
      });
      expect((await yourSuggestions(port, ann)).map((x) => x.id)).toEqual([s.requestId]);
      expect(own(await listings(port), "wait")).toEqual([]);
    });

    it("one suggestion per link, anyone's; at most MAX_WAITING of one member's waiting", async () => {
      const port = await makePort();
      const { ann, bea } = await people(port, "once");
      await suggested(port, ann, "https://blues.example/once.ics");
      expect(
        await suggest(port, {
          personId: bea,
          url: "https://blues.example/once.ics",
          fields: FIELDS,
          now: T0,
        }),
      ).toEqual({ ok: false, reason: "waiting" });
      for (let i = 1; i < MAX_WAITING; i++)
        await suggested(port, ann, `https://blues.example/many-${i}.ics`);
      const over = await suggest(port, {
        personId: ann,
        url: "https://blues.example/one-more.ics",
        fields: FIELDS,
        now: T0,
      });
      expect(over).toEqual({ ok: false, reason: "too-many" });
      // A refused suggestion leaves no calendar behind.
      expect(
        await port.query(
          stmt(
            "SELECT id FROM followed_calendar WHERE url = ?",
            "https://blues.example/one-more.ics",
          ),
        ),
      ).toEqual([]);
    });

    it("withdrawing a suggestion takes the calendar too, when nobody else wants it", async () => {
      const port = await makePort();
      const { ann, bea } = await people(port, "withdraw");
      const s = await suggested(port, ann, "https://blues.example/withdraw.ics");
      expect(await withdraw(port, bea, s.requestId)).toBe(false);
      expect(await withdraw(port, ann, s.requestId)).toBe(true);
      expect(await yourSuggestions(port, ann)).toEqual([]);
      expect(await calendarRow(port, s.calendarId)).toBeUndefined();
    });

    it("approving lists it as suggested by a member, and the log never says by whom", async () => {
      const port = await makePort();
      const { ann, kim } = await people(port, "approve");
      const s = await suggested(port, ann, "https://blues.example/approve.ics");
      expect(await approve(port, { requestId: s.requestId, curatorId: kim, now: T1 })).toBe(
        "approved",
      );
      expect(await approve(port, { requestId: s.requestId, curatorId: kim, now: T1 })).toBe(
        "missing",
      );
      expect(own(await listings(port), "approve")).toEqual([
        {
          calendarId: s.calendarId,
          name: "Blues night",
          area: "Brno",
          topics: ["dance"],
          addedBy: "member",
          url: "https://blues.example/approve.ics",
          status: "ok",
        },
      ]);
      expect(own(await waitingSuggestions(port), "approve")).toEqual([]);
      expect(await yourSuggestions(port, ann)).toEqual([]);
      expect(own(await directoryLog(port), "approve")).toEqual([
        {
          at: T1,
          action: "approved",
          actor: "curator",
          actorEmail: "kim-approve@example.org",
          url: "https://blues.example/approve.ics",
          name: "Blues night",
        },
      ]);
      const logged = JSON.stringify(await port.query(stmt("SELECT * FROM directory_log")));
      expect(logged).not.toContain(ann);
      expect(logged).not.toContain("ann-approve");
      // Listed, nobody following: it is still fetched, and the retention pass keeps it.
      expect(await dueAtItsTurn(port, s.calendarId)).toBe(true);
      await retentionPass(port, T1);
      expect(await calendarRow(port, s.calendarId)).toBeDefined();
      // A listed link can't be suggested again.
      expect(
        await suggest(port, {
          personId: ann,
          url: "https://blues.example/approve.ics",
          fields: FIELDS,
          now: T1,
        }),
      ).toEqual({ ok: false, reason: "listed" });
    });

    it("declining logs it and lets the calendar go", async () => {
      const port = await makePort();
      const { ann, kim } = await people(port, "decline");
      const s = await suggested(port, ann, "https://blues.example/decline.ics");
      expect(await decline(port, { requestId: s.requestId, curatorId: kim, now: T1 })).toBe(
        "declined",
      );
      expect(own(await waitingSuggestions(port), "decline")).toEqual([]);
      expect(await calendarRow(port, s.calendarId)).toBeUndefined();
      expect(own(await directoryLog(port), "decline").map((l) => [l.action, l.name])).toEqual([
        ["declined", "Blues night"],
      ]);
    });

    it("removing a listing is at once; whoever follows it keeps it, and hidden rows go", async () => {
      const port = await makePort();
      const { ann, bea, kim } = await people(port, "remove");
      const kept = await suggested(port, ann, "https://blues.example/remove-kept.ics");
      const gone = await suggested(port, ann, "https://blues.example/remove-gone.ics");
      for (const s of [kept, gone])
        await approve(port, { requestId: s.requestId, curatorId: kim, now: T0 });
      const f = await follow(
        port,
        { kind: "person", personId: bea },
        "https://blues.example/remove-kept.ics",
        T0,
      );
      if (!f.ok) throw new Error("followed");
      await port.batch([
        stmt(
          "INSERT INTO directory_hidden (person_id, calendar_id) VALUES (?, ?)",
          ann,
          kept.calendarId,
        ),
      ]);
      for (const s of [kept, gone])
        expect(
          await removeListing(port, { calendarId: s.calendarId, curatorId: kim, now: T1 }),
        ).toBe("removed");
      expect(
        await removeListing(port, { calendarId: kept.calendarId, curatorId: kim, now: T1 }),
      ).toBe("missing");
      expect(own(await listings(port), "remove-")).toEqual([]);
      expect(await calendarRow(port, kept.calendarId)).toBeDefined();
      expect(await calendarRow(port, gone.calendarId)).toBeUndefined();
      expect(
        await port.query(stmt("SELECT * FROM directory_hidden WHERE person_id = ?", ann)),
      ).toEqual([]);
      // Bea still follows it, and when she stops, it goes.
      await stopFollowing(port, { kind: "person", personId: bea }, f.followId);
      expect(await calendarRow(port, kept.calendarId)).toBeUndefined();
      expect(
        own(await directoryLog(port), "remove-").filter((l) => l.action === "removed"),
      ).toHaveLength(2);
    });

    it("the log keeps a curator's action after their account goes, naming nobody", async () => {
      const port = await makePort();
      const { ann, kim } = await people(port, "former");
      const s = await suggested(port, ann, "https://blues.example/former.ics");
      await approve(port, { requestId: s.requestId, curatorId: kim, now: T1 });
      await port.batch([stmt("DELETE FROM person WHERE id = ?", kim)]);
      expect(own(await directoryLog(port), "former").map((l) => [l.action, l.actorEmail])).toEqual([
        ["approved", null],
      ]);
    });

    it("curators: the operators, and whom they name, logged as a grant is", async () => {
      const port = await makePort();
      const { ann, bea, kim } = await people(port, "curators");
      const me = (personId: string, email: string) => ({ personId, email });
      const config = { ...EVERYTHING, operators: ["kim-curators@example.org"] };
      expect(await isCurator(port, config, me(kim, "kim-curators@example.org"))).toBe(true);
      expect(await isCurator(port, config, me(ann, "ann-curators@example.org"))).toBe(false);
      await port.batch([
        stmt(
          "INSERT INTO instance_operator (person_id, added_at, added_by) VALUES (?, ?, NULL)",
          bea,
          T0,
        ),
      ]);
      expect(await isCurator(port, EVERYTHING, me(bea, "bea-curators@example.org"))).toBe(true);
      // Everyone having every capability doesn't make anyone a curator.
      expect(await isCurator(port, EVERYTHING, me(ann, "ann-curators@example.org"))).toBe(false);

      const named = await nameCurator(port, {
        email: "ann-curators@example.org",
        actorId: kim,
        now: T0,
      });
      expect(named).toBe("named");
      expect(
        await nameCurator(port, { email: "ann-curators@example.org", actorId: kim, now: T0 }),
      ).toBe("already");
      expect(await isCurator(port, EVERYTHING, me(ann, "ann-curators@example.org"))).toBe(true);
      expect(await listCurators(port)).toEqual([
        { personId: ann, email: "ann-curators@example.org" },
      ]);
      // Someone with no account yet is lined up, as a grant is.
      // A minute later: two changes at the same instant have no order in the log.
      const later = "2026-12-20T12:01:00.000Z";
      expect(
        await nameCurator(port, { email: "new-curators@example.org", actorId: kim, now: later }),
      ).toBe("named");
      expect(await removeCurator(port, { personId: ann, actorId: kim, now: T1 })).toBe("removed");
      expect(await removeCurator(port, { personId: ann, actorId: kim, now: T1 })).toBe("absent");
      expect(await isCurator(port, EVERYTHING, me(ann, "ann-curators@example.org"))).toBe(false);
      const log = await listCapabilityChanges(port);
      expect(log.map((x) => [x.capability, x.action, x.email])).toEqual([
        ["curate", "revoked", "ann-curators@example.org"],
        ["curate", "granted", "new-curators@example.org"],
        ["curate", "granted", "ann-curators@example.org"],
      ]);
    });
  });
}
