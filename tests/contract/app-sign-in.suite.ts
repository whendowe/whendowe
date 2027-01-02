// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { exchangeCode, issueCode } from "../../src/app-api/device.js";
import { issueSignInCode, peekSignIn, takeSignIn } from "../../src/app-api/sign-in.js";
import { type StoragePort, stmt } from "../../src/db/port.js";
import { createPkcePair } from "../../src/oauth/pkce.js";
import { findOrCreatePerson } from "../../src/people/person.js";
import { createSession } from "../../src/people/session.js";
import { eraseAccount, requestDeletion } from "../../src/privacy/erasure.js";
import { retentionPass } from "../../src/privacy/purge.js";

// Continue in the app's code (DESIGN §10 rc74) on BOTH drivers: one per account, used once, by
// the app that asked, within two minutes, and never found among the calendar's codes.

const T0 = "2027-01-04T10:00:00.000Z";
const LATE = "2027-01-04T10:02:00.000Z";

const person = async (port: StoragePort, name: string) =>
  (await findOrCreatePerson(port, `signin-${name}@example.org`, { now: T0 })).id;

export function runAppSignInContract(makePort: () => Promise<StoragePort>): void {
  describe("a code that signs the app in (rc74)", () => {
    it("is one person's, used once, in time, with its verifier", async () => {
      const port = await makePort();
      const ann = await person(port, "ann");
      const { verifier, challenge } = await createPkcePair();
      const other = await createPkcePair();
      const old = await issueSignInCode(port, { personId: ann, challenge, now: T0 });
      const code = await issueSignInCode(port, { personId: ann, challenge, now: T0 });
      expect(await takeSignIn(port, { code: old, verifier, now: T0 })).toBeNull();
      expect(await takeSignIn(port, { code, verifier: other.verifier, now: T0 })).toBeNull();
      expect(await takeSignIn(port, { code, verifier, now: LATE })).toBeNull();
      expect(await peekSignIn(port, { code, verifier, now: T0 })).toBe(ann);
      const both = await Promise.all(
        [1, 2].map(() => takeSignIn(port, { code, verifier, now: T0 })),
      );
      expect(both.filter((p) => p !== null)).toEqual([ann]);
      expect(await peekSignIn(port, { code, verifier, now: T0 })).toBeNull();
    });

    it("is no code for a calendar key, nor the other way round", async () => {
      const port = await makePort();
      const ann = await person(port, "apart-ann");
      const { verifier, challenge } = await createPkcePair();
      const whole = await issueSignInCode(port, { personId: ann, challenge, now: T0 });
      const calendar =
        (await issueCode(port, { personId: ann, name: "x", challenge, now: T0 })) ?? "";
      expect(await exchangeCode(port, { code: whole, verifier, now: T0 })).toBeNull();
      expect(await takeSignIn(port, { code: calendar, verifier, now: T0 })).toBeNull();
      expect(await exchangeCode(port, { code: calendar, verifier, now: T0 })).not.toBeNull();
      expect(await takeSignIn(port, { code: whole, verifier, now: T0 })).toBe(ann);
    });

    it("goes with the account, its asked-for deletion, and a day after it ran out", async () => {
      const port = await makePort();
      const ann = await person(port, "gone-ann");
      await createSession(port, ann, { now: T0, via: "magic" }); // an account, which stays
      const { challenge } = await createPkcePair();
      const make = () => issueSignInCode(port, { personId: ann, challenge, now: T0 });
      const left = async () =>
        (await port.query(stmt("SELECT 1 FROM app_sign_in WHERE person_id = ?", ann))).length;
      await make();
      await retentionPass(port, "2027-01-05T10:01:00.000Z");
      expect(await left()).toBe(1);
      await retentionPass(port, "2027-01-05T10:03:00.000Z");
      expect(await left()).toBe(0);
      await make();
      await requestDeletion(port, ann, T0);
      expect(await left()).toBe(0);
      await make();
      await eraseAccount(port, ann, { now: T0 });
      expect(await left()).toBe(0);
    });
  });
}
