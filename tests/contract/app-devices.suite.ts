// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import {
  A_PHONE,
  disconnectPhone,
  exchangeCode,
  issueCode,
  listPhones,
  MAX_PHONES,
  phoneName,
  phoneOf,
} from "../../src/app-api/device.js";
import { type StoragePort, stmt } from "../../src/db/port.js";
import { saveEvent } from "../../src/following/saved.js";
import { createPkcePair } from "../../src/oauth/pkce.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { eraseAccount, keepOwnAccount, requestDeletion } from "../../src/privacy/erasure.js";
import { exportPerson } from "../../src/privacy/export.js";
import { retentionPass } from "../../src/privacy/purge.js";

// The phones let in to the app's calendar part (DESIGN §10 rc74) on BOTH drivers: the code once,
// for two minutes and only with its verifier; the key, its day of use and its end; and what goes
// with a phone, its account and time.

const T0 = "2027-01-04T10:00:00.000Z";
const at = (ms: number) => new Date(Date.parse(T0) + ms).toISOString();
const DAY = 24 * 60 * 60 * 1000;

const person = async (port: StoragePort, name: string) =>
  (await findOrCreatePerson(port, `phone-${name}@example.org`, { now: T0 })).id;

export async function connectPhone(
  port: StoragePort,
  personId: string,
  now = T0,
  name = "Pixel 9",
): Promise<string> {
  const { verifier, challenge } = await createPkcePair();
  const code = await issueCode(port, { personId, name, challenge, now });
  const key = await exchangeCode(port, { code: code ?? "", verifier, now });
  if (key === null) throw new Error("connected");
  return key;
}

const rows = (port: StoragePort, personId: string) =>
  port.query(stmt("SELECT * FROM app_device WHERE person_id = ?", personId));

/** The same storage, counting what is written through it. */
function counting(port: StoragePort) {
  const seen = { writes: 0 };
  const writes = (sql: string) => !/^\s*SELECT\b/i.test(sql);
  const counted: StoragePort = {
    query: (s) => {
      if (writes(s.sql)) seen.writes += 1;
      return port.query(s);
    },
    batch: (list) => {
      seen.writes += list.filter((s) => writes(s.sql)).length;
      return port.batch(list);
    },
  };
  return { seen, counted };
}

export function runAppDevicesContract(makePort: () => Promise<StoragePort>): void {
  describe("phones connected to the app's calendar (rc74)", () => {
    it("a code gives a key once, for two minutes, and only to who holds its verifier", async () => {
      const port = await makePort();
      const ann = await person(port, "code-ann");
      const { verifier, challenge } = await createPkcePair();
      const other = await createPkcePair();
      const ask = (now: string) =>
        issueCode(port, { personId: ann, name: "Pixel 9", challenge, now });

      const code = (await ask(T0)) ?? "";
      const { counted, seen } = counting(port);
      const wrong = { code, verifier: other.verifier, now: T0 };
      expect(await exchangeCode(counted, wrong)).toBeNull();
      expect(await exchangeCode(counted, { ...wrong, code: other.challenge })).toBeNull();
      expect(await exchangeCode(counted, { code, verifier, now: at(120_000) })).toBeNull();
      expect(seen.writes).toBe(0);
      // A wrong try spoils nothing for the app that asked; of two at once, one gets a key.
      const both = await Promise.all(
        [1, 2].map(() => exchangeCode(port, { code, verifier, now: at(119_000) })),
      );
      const [key, ...more] = both.filter((k) => k !== null);
      expect(more).toEqual([]);
      expect(await exchangeCode(port, { code, verifier, now: at(119_000) })).toBeNull();
      expect((await phoneOf(port, key ?? "", T0))?.personId).toBe(ann);

      const stored = JSON.stringify(await rows(port, ann));
      for (const secret of [code, key ?? "?", verifier, challenge])
        expect(stored).not.toContain(secret);
    });

    it("asking again ends the code before; another account's is left alone", async () => {
      const port = await makePort();
      const ann = await person(port, "again-ann");
      const bob = await person(port, "again-bob");
      const { verifier, challenge } = await createPkcePair();
      const ask = (personId: string) =>
        issueCode(port, { personId, name: "x", challenge, now: T0 });
      const first = (await ask(ann)) ?? "";
      const bobs = (await ask(bob)) ?? "";
      const second = (await ask(ann)) ?? "";
      expect(await exchangeCode(port, { code: first, verifier, now: T0 })).toBeNull();
      expect(await exchangeCode(port, { code: second, verifier, now: T0 })).not.toBeNull();
      expect(await exchangeCode(port, { code: bobs, verifier, now: T0 })).not.toBeNull();
      expect(await listPhones(port, ann, T0)).toHaveLength(1);
    });

    it("an account has at most ten", async () => {
      const port = await makePort();
      const ann = await person(port, "many-ann");
      for (let i = 0; i < MAX_PHONES; i += 1) await connectPhone(port, ann);
      const { challenge } = await createPkcePair();
      const ask = () => issueCode(port, { personId: ann, name: "x", challenge, now: T0 });
      expect(await ask()).toBeNull();
      const [one] = await listPhones(port, ann, T0);
      await disconnectPhone(port, ann, one?.id ?? "");
      expect(await ask()).not.toBeNull();
    });

    it("using a key writes once a day, and it ends after 180 days without use", async () => {
      const port = await makePort();
      const ann = await person(port, "use-ann");
      const key = await connectPhone(port, ann);
      const { seen, counted } = counting(port);
      expect(await phoneOf(counted, key, at(60_000))).not.toBeNull();
      expect(seen.writes).toBe(0);
      expect(await phoneOf(counted, key, at(DAY))).not.toBeNull();
      expect(await phoneOf(counted, key, at(DAY + 60_000))).not.toBeNull();
      expect(seen.writes).toBe(1);
      expect((await listPhones(port, ann, at(DAY)))[0]?.usedOn).toBe("2027-01-05");

      // Anything else due by then in a shared database goes first.
      const last = at(181 * DAY);
      await retentionPass(port, last);
      seen.writes = 0;
      expect((await retentionPass(counted, last)).sweeps).toBe(0);
      expect(seen.writes).toBe(0);
      expect(await listPhones(port, ann, last)).toHaveLength(1);
      const over = at(182 * DAY);
      expect(await phoneOf(counted, key, over)).toBeNull();
      expect(await listPhones(port, ann, over)).toEqual([]);
      expect(seen.writes).toBe(0);
      expect((await retentionPass(port, over)).sweeps).toBeGreaterThan(0);
      expect(await rows(port, ann)).toEqual([]);
    });

    it("one that never finished connecting goes a day later, and is not listed", async () => {
      const port = await makePort();
      const ann = await person(port, "half-ann");
      const { challenge } = await createPkcePair();
      await issueCode(port, { personId: ann, name: "x", challenge, now: T0 });
      expect(await listPhones(port, ann, T0)).toEqual([]);
      await retentionPass(port, at(DAY));
      expect(await rows(port, ann)).toHaveLength(1);
      await retentionPass(port, at(DAY + 121_000));
      expect(await rows(port, ann)).toEqual([]);
    });

    it("Disconnect ends yours, never someone else's, and what it saved stays", async () => {
      const port = await makePort();
      const ann = await person(port, "end-ann");
      const bob = await person(port, "end-bob");
      const key = await connectPhone(port, ann);
      const [phone] = await listPhones(port, ann, T0);
      const id = phone?.id ?? "";
      const saved = await saveEvent(port, {
        personId: ann,
        event: {
          title: "Gig",
          location: null,
          description: null,
          url: null,
          allDay: true,
          startLocal: "2027-02-01",
          endLocal: "2027-02-02",
          tzid: null,
        },
        now: T0,
      });
      await port.batch([
        stmt(
          `INSERT INTO app_entry (person_id, entry_id, saved_id, keep_until)
           VALUES (?, 'e1', ?, '2027-02-02')`,
          ann,
          saved,
        ),
      ]);
      await disconnectPhone(port, bob, id);
      expect(await phoneOf(port, key, T0)).not.toBeNull();
      await disconnectPhone(port, ann, id);
      expect(await phoneOf(port, key, T0)).toBeNull();
      const left = (table: "entry" | "saved") =>
        port.query(
          table === "entry"
            ? stmt("SELECT 1 FROM app_entry WHERE person_id = ?", ann)
            : stmt("SELECT 1 FROM saved_event WHERE id = ?", saved),
        );
      // What it added is remembered, for the phone to be connected again; not the phone.
      expect(await rows(port, ann)).toEqual([]);
      expect(await left("entry")).toHaveLength(1);
      expect(await left("saved")).toHaveLength(1);
    });

    it("asking for the account to be deleted ends every key; keeping it brings none back", async () => {
      const port = await makePort();
      const ann = await person(port, "gone-ann");
      const bob = await person(port, "gone-bob");
      const key = await connectPhone(port, ann);
      const bobs = await connectPhone(port, bob, T0, "Bob's");
      expect((await exportPerson(port, ann, T0)).phones_connected).toEqual([
        { name: "Pixel 9", connected_at: T0, last_used: "2027-01-04" },
      ]);
      await requestDeletion(port, ann, T0);
      expect(await phoneOf(port, key, T0)).toBeNull();
      await keepOwnAccount(port, ann);
      expect(await phoneOf(port, key, T0)).toBeNull();
      const again = await connectPhone(port, ann);
      await port.batch([
        stmt(
          "INSERT INTO app_entry (person_id, entry_id, keep_until) VALUES (?, 'e1', '2027-02-02')",
          ann,
        ),
      ]);
      await eraseAccount(port, ann, { now: T0 });
      expect(await phoneOf(port, again, T0)).toBeNull();
      expect(await rows(port, ann)).toEqual([]);
      expect(await port.query(stmt("SELECT 1 FROM app_entry WHERE person_id = ?", ann))).toEqual(
        [],
      );
      expect(await phoneOf(port, bobs, T0)).not.toBeNull();
    });
  });

  it("a phone's name is one line, cut to size, with nothing hidden in it", () => {
    expect(phoneName("  Ann's \n Pixel\t9 ")).toBe("Ann's Pixel 9");
    expect(phoneName("a‮b​c\u0000d")).toBe("a b c d");
    expect(phoneName("📱".repeat(100))).toBe("📱".repeat(60));
    for (const empty of ["", "   ", "‮​"]) expect(phoneName(empty)).toBe(A_PHONE);
  });
}
