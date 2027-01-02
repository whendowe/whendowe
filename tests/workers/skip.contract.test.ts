// SPDX-License-Identifier: AGPL-3.0-or-later
import { env } from "cloudflare:test";
import { d1StoragePort } from "../../src/db/d1.js";
import { runSkipContract } from "../contract/skip.suite.js";

// Skipping a date against a real D1 binding in workerd.
runSkipContract(async () => d1StoragePort(env.DB));
