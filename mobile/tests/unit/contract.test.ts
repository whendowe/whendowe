// SPDX-License-Identifier: AGPL-3.0-or-later
import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

// src/contract.ts is the server's src/app-api/contract.ts, copied while that isn't on this
// branch. Once it is, the two must be the same, until the app imports that one and this goes.
const server = new URL("../../../src/app-api/contract.ts", import.meta.url);

test.skipIf(!existsSync(server))("the app's contract is the server's", () => {
  const ours = new URL("../../src/contract.ts", import.meta.url);
  expect(readFileSync(ours, "utf8")).toBe(readFileSync(server, "utf8"));
});
