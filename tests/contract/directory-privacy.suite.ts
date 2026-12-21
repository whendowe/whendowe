// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { StoragePort } from "../../src/db/port.js";
import { stmt } from "../../src/db/port.js";
import {
  approve,
  directoryLog,
  hideFromAroundHere,
  listings,
  nameCurator,
  suggest,
} from "../../src/following/directory.js";
import type { PublicGet, PublicResponse } from "../../src/following/fetch.js";
import { refreshCalendar } from "../../src/following/follow.js";
import { claim } from "../../src/following/organizer.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { eraseAccount } from "../../src/privacy/erasure.js";
import { exportPerson } from "../../src/privacy/export.js";
import { DIRECTORY_LOG_DAYS, retentionPass } from "../../src/privacy/purge.js";
import { everywhere } from "./erasure.suite.js";

// The directory's part in the export, the erasure and the retention pass (DESIGN §10 rc71
// *Around here*, D5) on BOTH drivers: your export lists what you listed, what of yours waits and
// what you left out of your Around here; deleting your account deletes those, keeps what you
// listed as listed, and leaves your id in no row anywhere; the curators' log keeps a year.

const T0 = "2101-11-01T10:00:00.000Z";
const T1 = "2101-11-02T10:00:00.000Z";

function serving(text: string): PublicGet {
  return async () =>
    ({
      status: 200,
      header: () => null,
      body: {
        getReader: () => {
          const chunks = [new TextEncoder().encode(text)];
          return {
            read: async () => {
              const value = chunks.shift();
              return value === undefined ? { done: true } : { done: false, value };
            },
            cancel: async () => {},
          };
        },
      },
    }) satisfies PublicResponse;
}

const withCode = (code: string) =>
  ["BEGIN:VCALENDAR", `X-WR-CALDESC:${code}`, "END:VCALENDAR"].join("\r\n");

/**
 * Tom, in every part of the directory: he lists a calendar as its organizer, has a code and a
 * suggestion waiting, is named a curator and approves Ann's suggestion, and hides a calendar.
 * D1 keeps one database for a file's tests: `tag` keeps each test's links and people its own.
 */
async function busyTom(port: StoragePort, tag: string) {
  const id = async (who: string) => {
    const p = await findOrCreatePerson(port, `${who}-${tag}@example.org`, { now: T0 });
    return { id: p.id, email: p.email };
  };
  const tom = await id("tom");
  const ann = await id("ann");
  const op = await id("op");
  const link = (name: string) => `https://${name}.example/${tag}.ics`;
  const fields = (name: string) => ({ name, area: "Brno", topics: ["dance"] });

  const listed = await claim(port, {
    personId: tom.id,
    url: link("swing"),
    fields: fields("Swing school"),
    now: T0,
    newCode: () => "whendowe-7KQ2-M9XD",
  });
  if (!listed.ok) throw new Error(listed.reason);
  await refreshCalendar(port, serving(withCode("whendowe-7KQ2-M9XD")), listed.calendarId, T0);
  const waiting = await claim(port, {
    personId: tom.id,
    url: link("tango"),
    fields: fields("Tango milonga"),
    now: T0,
    newCode: () => "whendowe-2345-6789",
  });
  if (!waiting.ok) throw new Error(waiting.reason);
  const suggested = await suggest(port, {
    personId: tom.id,
    url: link("salsa"),
    fields: fields("Salsa nights"),
    now: T0,
  });
  if (!suggested.ok) throw new Error(suggested.reason);

  await nameCurator(port, { email: tom.email, actorId: op.id, now: T0 });
  const annSuggests = await suggest(port, {
    personId: ann.id,
    url: link("climb"),
    fields: fields("Boulder hall"),
    now: T0,
  });
  if (!annSuggests.ok) throw new Error(annSuggests.reason);
  await approve(port, { requestId: annSuggests.requestId, curatorId: tom.id, now: T0 });
  expect(await hideFromAroundHere(port, tom.id, annSuggests.calendarId)).toBe(true);
  return { tom, ann, link, listedCalendar: listed.calendarId };
}

export function runDirectoryPrivacyContract(makePort: () => Promise<StoragePort>): void {
  describe("the directory in the export, the erasure and retention (rc71)", () => {
    it("your export lists what you listed, what waits, your curator's place and what you left out", async () => {
      const port = await makePort();
      const f = await busyTom(port, "exp");
      const doc = await exportPerson(port, f.tom.id, T1);
      expect(doc.directory).toEqual({
        listed_by_you: [
          {
            link: f.link("swing"),
            name: "Swing school",
            area: "Brno",
            topics: ["dance"],
            listed_at: T0,
          },
        ],
        waiting: [
          {
            what: "a code to be found in it",
            link: f.link("tango"),
            name: "Tango milonga",
            area: "Brno",
            topics: ["dance"],
            code: "whendowe-2345-6789",
            asked_at: T0,
          },
          {
            what: "a suggestion for a curator",
            link: f.link("salsa"),
            name: "Salsa nights",
            area: "Brno",
            topics: ["dance"],
            asked_at: T0,
          },
        ],
        named_curator: T0,
        left_out_of_around_here: [f.link("climb")],
      });
      // Ann's export: her suggestion was decided, so it no longer says it was hers.
      const ann = await exportPerson(port, f.ann.id, T1);
      expect(ann.directory).toEqual({
        listed_by_you: [],
        waiting: [],
        named_curator: null,
        left_out_of_around_here: [],
      });
    });

    it("deleting the account leaves its id nowhere; what it listed stays listed, and the log stays", async () => {
      const port = await makePort();
      const f = await busyTom(port, "era");
      const own = <T extends { readonly url: string }>(rows: readonly T[]) =>
        rows.filter((r) => r.url.endsWith("/era.ics"));
      const logBefore = own(await directoryLog(port)).length;
      expect(await everywhere(port)).toContain(f.tom.id);

      await eraseAccount(port, f.tom.id, { now: T1 });
      const after = await everywhere(port);
      expect(after).not.toContain(f.tom.id);
      expect(after).not.toContain(f.tom.email);

      // Listed still: the swing school as added by its organizer, now with none; Ann's as approved.
      expect(own(await listings(port)).map((l) => [l.name, l.addedBy])).toEqual([
        ["Boulder hall", "member"],
        ["Swing school", "organizer"],
      ]);
      const [organizer] = await port.query(
        stmt("SELECT organizer_id FROM directory_listing WHERE calendar_id = ?", f.listedCalendar),
      );
      expect(organizer?.organizer_id).toBeNull();
      // The log keeps every line, by a former curator or its organizer.
      const log = own(await directoryLog(port));
      expect(log).toHaveLength(logBefore);
      expect(log.map((x) => [x.action, x.actor, x.actorEmail])).toEqual(
        expect.arrayContaining([
          ["approved", "curator", null],
          ["listed", "organizer", null],
        ]),
      );
      // What he asked for is gone, and so is what he hid.
      const left = await port.query(
        stmt(
          `SELECT (SELECT COUNT(*) FROM directory_request r JOIN followed_calendar c ON c.id = r.calendar_id
                   WHERE c.url LIKE '%/era.ics') AS requests,
                  (SELECT COUNT(*) FROM directory_hidden h JOIN followed_calendar c ON c.id = h.calendar_id
                   WHERE c.url LIKE '%/era.ics') AS hidden`,
        ),
      );
      expect(left[0]).toEqual({ requests: 0, hidden: 0 });
    });

    it("the curators' log keeps a year, then the retention pass takes it; nothing due writes nothing", async () => {
      const port = await makePort();
      const f = await busyTom(port, "year");
      const own = async () =>
        (await directoryLog(port)).filter((x) => x.url.endsWith("/year.ics")).length;
      expect(await own()).toBeGreaterThan(0);
      const day = 24 * 60 * 60 * 1000;
      const inAYear = new Date(Date.parse(T0) + (DIRECTORY_LOG_DAYS - 1) * day).toISOString();
      await retentionPass(port, inAYear);
      expect(await own()).toBeGreaterThan(0);
      const after = new Date(Date.parse(T0) + (DIRECTORY_LOG_DAYS + 1) * day).toISOString();
      await retentionPass(port, after);
      expect(await own()).toBe(0);
      // The listings themselves aren't the log's: still listed.
      expect(
        (await listings(port)).filter((l) => l.url === f.link("swing")).map((l) => l.name),
      ).toEqual(["Swing school"]);
    });
  });
}
