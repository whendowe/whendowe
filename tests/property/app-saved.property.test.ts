// SPDX-License-Identifier: AGPL-3.0-or-later
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { createClient } from "@libsql/client";
import { test } from "vitest";
import { exchangeCode, issueCode, phoneOf } from "../../src/app-api/device.js";
import { phoneEvents } from "../../src/app-api/events.js";
import { saveFromPhone } from "../../src/app-api/saved.js";
import { stmt } from "../../src/db/port.js";
import { sqliteStoragePort } from "../../src/db/sqlite.js";
import { go, undoGoing } from "../../src/following/going.js";
import { removeSaved, SAVED, saveEvent } from "../../src/following/saved.js";
import { followedEvent } from "../../src/following/whats-on.js";
import { createPkcePair } from "../../src/oauth/pkce.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { loadMigrationSql } from "../conftest.js";

// What is added on a phone (DESIGN §10 rc74), through any order of sending, sending again
// changed, sending twice at once, removing, going, undoing and saving the same page elsewhere:
//   - an entry is at most one saved event, and the list says exactly which entries stand;
//   - one that was gone to or removed never stands again;
//   - no saved event is left that no entry, no Undo and no page put there;
//   - one sent as yours (rc79 E3) is one event, made once, and never a saved one; one that stood
//     already stays the maybe it is;
//   - what an entry stands as is what was last sent for it, or for another entry of that page.

// Every case is a fresh database, so the budgets are smaller than the pure properties'.
const SOAK = process.env.SOAK !== undefined;
const CASES = SOAK ? 500 : 40;
const STEPS = SOAK ? 40 : 14;
const T0 = "2027-01-04T10:00:00.000Z";
const ENTRIES = ["a", "b", "c", "d"];
const DAYS = ["2027-01-16", "2027-01-17"];
const PAGES = [null, "https://x.example/1", "https://x.example/2"];

test("an entry is at most one saved event, and one gone to or removed never comes back", async () =>
  hegel.testAsync(
    async (tc) => {
      const pick = (max: number) => tc.draw(gs.integers({ minValue: 0, maxValue: max }));
      const from = <T>(items: readonly T[]): T => {
        const item = items[pick(items.length - 1)];
        if (item === undefined) throw new Error("empty");
        return item;
      };
      const client = createClient({ url: ":memory:" });
      for (const sql of await loadMigrationSql()) await client.executeMultiple(sql);
      const port = sqliteStoragePort(client);
      const { id: personId } = await findOrCreatePerson(port, "ann@example.org", { now: T0 });
      const { verifier, challenge } = await createPkcePair();
      const code = await issueCode(port, { personId, name: "x", challenge, now: T0 });
      const key = await exchangeCode(port, { code: code ?? "", verifier, now: T0 });
      const phone = await phoneOf(port, key ?? "", T0);
      if (phone === null) throw new Error("connected");

      const log: string[] = [];
      const gone = new Set<string>();
      const stands = new Set<string>();
      let own = 0; // events made at once of what was sent as yours
      const undone: { calendarId: string; uid: string }[] = [];
      let others = 0; // saved events a page or an Undo put there, at most
      const fail: (what: string) => never = (what) => {
        throw new Error(`${what}\n  after: ${log.join(" → ")}`);
      };
      const links = async () =>
        new Map(
          (
            await port.query(
              stmt(
                "SELECT e.entry_id, s.id FROM app_entry e JOIN saved_event s ON s.id = e.saved_id",
              ),
            )
          ).map((r) => [String(r.entry_id), String(r.id)]),
        );

      for (let step = 0; step < STEPS; step += 1) {
        const day = from(DAYS);
        const event = {
          title: `t${step}`,
          location: null,
          description: null,
          url: from(PAGES),
          allDay: false,
          startLocal: `${day}T19:00`,
          endLocal: `${day}T22:00`,
          tzid: "Europe/Prague",
        };
        const entryId = from(ENTRIES);
        const was = await links();
        const id = was.get(entryId);
        const kind = from([
          "send",
          "send",
          "send",
          "twice",
          "yours",
          "yours twice",
          "remove",
          "go",
          "undo",
          "page",
        ] as const);
        log.push(`${kind} ${entryId} ${event.url} ${day}`);
        if (kind === "send" || kind === "twice") {
          const send = () => saveFromPhone(port, phone, [{ entryId, event }], T0);
          const results = (
            await Promise.all(kind === "twice" ? [send(), send()] : [send()])
          ).flat();
          const want = gone.has(entryId) ? "gone" : "saved";
          for (const r of results) if (r.result !== want) fail(`answered ${r.result}, not ${want}`);
          if (want === "saved") {
            stands.add(entryId);
            const [now] = await port.query(
              stmt(
                "SELECT title FROM saved_event WHERE id = ?",
                (await links()).get(entryId) ?? "",
              ),
            );
            if (now?.title !== event.title) fail("it isn't as it was sent");
          }
        } else if (kind === "yours" || kind === "yours twice") {
          const send = () => saveFromPhone(port, phone, [{ entryId, event, as: "yours" }], T0);
          const both = kind === "yours" ? [send()] : [send(), send()];
          const want = stands.has(entryId) ? "saved" : "gone";
          for (const r of (await Promise.all(both)).flat())
            if (r.result !== want) fail(`answered ${r.result}, not ${want}`);
          if (want === "gone" && !gone.has(entryId)) own += 1;
          if (want === "gone") gone.add(entryId);
          const made = await port.query(
            stmt("SELECT id FROM canonical_event WHERE followed_from IS NULL"),
          );
          if (made.length !== own) fail(`${made.length} events of theirs, not ${own}`);
        } else if (kind === "page") {
          await saveEvent(port, { personId, event, now: T0 });
          others += 1;
        } else if (kind === "undo") {
          const last = undone.pop();
          if (last !== undefined) {
            await undoGoing(port, { personId, event: last, now: T0 });
            others += 1;
          }
        } else if (id !== undefined) {
          if (kind === "remove") await removeSaved(port, personId, id);
          else {
            const saved = await followedEvent(port, personId, SAVED, id, T0);
            if (saved === null) fail("it stood, and isn't there to go to");
            await go(port, { personId, event: saved, now: T0 });
            undone.push({ calendarId: SAVED, uid: id });
          }
          for (const [e, s] of was)
            if (s === id) {
              stands.delete(e);
              gone.add(e);
            }
        }
        const listed = (await phoneEvents(port, phone, { now: T0, eventUrl: () => "" })).saved
          .map((s) => s.entryId)
          .join();
        if (listed !== [...stands].sort().join())
          fail(`listed ${listed}, expected ${[...stands].sort().join()}`);
        const all = await port.query(stmt("SELECT id FROM saved_event"));
        const held = new Set((await links()).values());
        if (all.filter((r) => !held.has(String(r.id))).length > others)
          fail("a saved event nothing stands for was left behind");
      }
      client.close();
    },
    { testCases: CASES },
  ));
