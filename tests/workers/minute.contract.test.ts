// SPDX-License-Identifier: AGPL-3.0-or-later
import { env } from "cloudflare:test";
import { d1StoragePort } from "../../src/db/d1.js";
import { runMinuteContract } from "../contract/minute.suite.js";

// The scheduled pass against a real D1 binding in workerd.
runMinuteContract(async () => d1StoragePort(env.DB));
