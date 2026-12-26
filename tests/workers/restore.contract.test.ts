// SPDX-License-Identifier: AGPL-3.0-or-later
import { env } from "cloudflare:test";
import { d1StoragePort } from "../../src/db/d1.js";
import { runRestoreContract } from "../contract/restore.suite.js";

// Restoring a backup against a real D1 binding in workerd.
runRestoreContract(async () => d1StoragePort(env.DB));
