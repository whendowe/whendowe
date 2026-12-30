// SPDX-License-Identifier: AGPL-3.0-or-later
import { env } from "cloudflare:test";
import { d1StoragePort } from "../../src/db/d1.js";
import { runLimitsContract } from "../contract/limits.suite.js";

// The same limits contract against a real D1 binding in workerd.
runLimitsContract(async () => d1StoragePort(env.DB));
