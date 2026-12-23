// SPDX-License-Identifier: AGPL-3.0-or-later
import { env } from "cloudflare:test";
import { d1StoragePort } from "../../src/db/d1.js";
import { runSavedContract } from "../contract/saved.suite.js";

// Events saved from a page against a real D1 binding in workerd.
runSavedContract(async () => d1StoragePort(env.DB));
