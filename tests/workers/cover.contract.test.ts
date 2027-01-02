// SPDX-License-Identifier: AGPL-3.0-or-later
import { env } from "cloudflare:test";
import { d1StoragePort } from "../../src/db/d1.js";
import { runCoverContract } from "../contract/cover.suite.js";

// The picture on top of an event against a real D1 binding.
runCoverContract(async () => d1StoragePort(env.DB));
